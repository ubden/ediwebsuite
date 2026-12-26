/** Message Disposition Notifications: the receipts of AS2 (RFC 4130 section 7, RFC 8098). */
import type { DigestName, Identity } from '../cms/types.ts';
import { formatAs2Name, formatMic, multipart, newMessageId, parseAs2Name, parseMic, PRODUCT, signedEntity, toHeaderMap } from './common.ts';
import { cleanHeader, decodeTransfer, encodeText, entityBytes, parseEntity, parseHeaderLines, parseValue, splitMultipart, type Entity } from './mime.ts';
import { As2Error, type As2Compat, type As2Problem, type As2Received, type Disposition, type HeadersInput, type Mic } from './types.ts';
import { asBuffer, unwrap } from './unwrap.ts';

export interface MdnInput {
  /** The received message, or what was stored of it. An `error` in it makes a negative MDN. */
  request: Pick<As2Received, 'from' | 'to' | 'messageId' | 'mdnRequest'> & Partial<Pick<As2Received, 'mic' | 'error' | 'subject'>>;
  /** Signs the MDN. Needed when the sender asked for a signed one. */
  identity?: Identity;
  chain?: Uint8Array[];
  /** Overrules the wish of the sender. */
  signed?: boolean;
  /** Overrules the disposition, for errors found after parsing such as an unknown partner. */
  disposition?: Disposition;
  /** Text for people. A plain English sentence by default. */
  text?: string;
  compat?: As2Compat;
}

export interface Mdn {
  headers: Record<string, string>;
  body: Buffer;
  messageId: string;
  signed: boolean;
  /** The value of the Disposition field. */
  disposition: string;
  /** Present: send it there with `sendAsyncMdn`. Absent: it is the answer to the HTTP request. */
  asyncUrl?: string;
}

/** `processed`, `processed/error: decryption-failed` and so on. */
export function formatDisposition(d: Disposition): string {
  const modifier = d.modifier ? `/${d.modifier}${d.text ? `: ${cleanHeader(d.text).replace(/[^\x20-\x7e]/g, '?')}` : ''}` : '';
  return `automatic-action/MDN-sent-automatically; ${d.status}${modifier}`;
}

export function parseDisposition(text: string): Disposition | undefined {
  const m = /;\s*([a-z-]+)\s*(?:\/\s*([a-z-]+)\s*(?::\s*(.*))?)?$/i.exec(text.trim());
  if (!m) return undefined;
  const modifier = m[2]?.toLowerCase();
  const result: Disposition = { status: m[1]!.toLowerCase() === 'processed' ? 'processed' : 'failed' };
  if (modifier === 'error' || modifier === 'failure' || modifier === 'warning') result.modifier = modifier;
  // An unknown modifier is no success. The colon is missing in some implementations.
  else if (modifier) { result.modifier = 'error'; result.text = m[2]!; }
  if (m[3]) result.text = m[3].trim();
  return result;
}

export function buildMdn(input: MdnInput): Mdn {
  const { request, compat } = input;
  const disposition = input.disposition ?? request.error?.disposition ?? { status: 'processed' };
  const signed = input.signed ?? request.mdnRequest.signed;
  if (signed && !input.identity) throw new As2Error('mdn-identity-missing', 'A signed MDN was requested, but there is no own certificate to sign with');
  const line = formatDisposition(disposition);
  const own = formatAs2Name(request.to);
  const originalId = cleanHeader(request.messageId);

  const text = cleanLines(input.text ?? (disposition.status === 'processed' && disposition.modifier !== 'error' && disposition.modifier !== 'failure'
    ? 'The message was received. This does not mean that its content was understood or accepted.'
    : `The message could not be processed: ${disposition.text ?? 'unknown error'}.`));
  const fields = [
    `Reporting-UA: ${PRODUCT}`,
    `Original-Recipient: rfc822; ${own}`,
    `Final-Recipient: rfc822; ${own}`,
    ...(originalId ? [`Original-Message-ID: ${originalId}`] : []),
    `Disposition: ${line}`,
    ...(request.mic ? [`Received-Content-MIC: ${formatMic(request.mic, compat, request.mdnRequest.digestNames)}`] : []),
  ];
  const ascii = /^[\x00-\x7f]*$/.test(text);
  let entity = multipart('multipart/report; report-type=disposition-notification', [
    entityBytes([['Content-Type', `text/plain; charset=${ascii ? 'us-ascii' : 'utf-8'}`], ['Content-Transfer-Encoding', ascii ? '7bit' : '8bit']], Buffer.from(`${text}\r\n`)),
    entityBytes([['Content-Type', 'message/disposition-notification'], ['Content-Transfer-Encoding', '7bit']], Buffer.from(`${fields.join('\r\n')}\r\n`, 'latin1')),
  ]);
  if (signed) {
    const digest: DigestName = request.mic?.digest ?? request.mdnRequest.digests[0] ?? 'sha256';
    entity = signedEntity(entityBytes(entity.headers, entity.body), { identity: input.identity!, digest, ...(input.chain && { chain: input.chain }) }, compat);
  }
  const messageId = newMessageId();
  const asyncUrl = request.mdnRequest.asyncUrl;
  return {
    headers: {
      'AS2-Version': '1.1',
      'AS2-From': own,
      'AS2-To': formatAs2Name(request.from),
      'Message-ID': messageId,
      Date: new Date().toUTCString(),
      Subject: encodeText(request.subject ? `Receipt: ${request.subject}` : 'Receipt'),
      'MIME-Version': '1.0',
      ...Object.fromEntries(entity.headers),
    },
    body: entity.body,
    messageId,
    signed,
    disposition: line,
    ...(asyncUrl && { asyncUrl }),
  };
}

const cleanLines = (text: string): string => text.split(/\r\n|\r|\n/).map(cleanHeader).join('\r\n');

// ---- receiving ----------------------------------------------------------------------------------------------------

export interface MdnExpectation {
  messageId?: string;
  /** `mics` of the built message, or the stored MIC. */
  mics?: Mic[];
}

export interface MdnParseOptions {
  expected?: MdnExpectation;
  /** Certificates of the partner. */
  trusted?: Uint8Array[];
  requireSigned?: boolean;
}

export type MicMatch = 'match' | 'mismatch' | 'other-digest' | 'missing' | 'not-checked';

export interface MdnResult {
  /** The partner has the message, unchanged, and accepts it. */
  ok: boolean;
  error?: Pick<As2Problem, 'code' | 'detail'>;
  signed: boolean;
  signer?: Uint8Array;
  signingTime?: Date;
  disposition?: Disposition;
  /** The Disposition field as received. */
  dispositionText?: string;
  originalMessageId?: string;
  mic?: Mic;
  micMatch: MicMatch;
  /** What the partner wrote for people. */
  text?: string;
  reportingUa?: string;
  from: string;
  to: string;
  messageId: string;
}

/** Is this POST a message, or an asynchronous MDN? */
export function kindOfAs2(headers: HeadersInput, body: Uint8Array): 'message' | 'mdn' {
  try {
    let entity: Entity = { headers: toHeaderMap(headers), body: asBuffer(body), raw: asBuffer(body) };
    if (typeOf(entity) === 'multipart/signed') entity = parseEntity(splitMultipart(entity.body, boundaryOf(entity))[0]!);
    return isReport(entity) ? 'mdn' : 'message';
  } catch {
    return 'message';
  }
}

const typeOf = (entity: Entity): string => parseValue(entity.headers.get('content-type')).value.toLowerCase();
const boundaryOf = (entity: Entity): string | undefined => parseValue(entity.headers.get('content-type')).params.get('boundary');
const isReport = (entity: Entity): boolean => typeOf(entity) === 'multipart/report' || typeOf(entity) === 'message/disposition-notification';

/** Never throws because of the MDN: what is wrong is in `error`. */
export function parseMdn(headers: HeadersInput, body: Uint8Array, options: MdnParseOptions = {}): MdnResult {
  const map = toHeaderMap(headers);
  const raw = asBuffer(body);
  const result: MdnResult = {
    ok: false, signed: false, micMatch: 'not-checked',
    from: parseAs2Name(map.get('as2-from')), to: parseAs2Name(map.get('as2-to')), messageId: cleanHeader(map.get('message-id') ?? ''),
  };
  const fail = (code: string, detail: string): MdnResult => ({ ...result, ok: false, error: { code, detail } });
  if (raw.length === 0) return fail('mdn-missing', 'The partner sent no MDN');

  const opened = unwrap({ headers: map, body: raw, raw }, { trusted: options.trusted ?? [] });
  result.signed = opened.signed;
  if (opened.signer) result.signer = opened.signer;
  if (opened.signingTime) result.signingTime = opened.signingTime;
  if (opened.error) return fail(`mdn-${opened.error.code}`, opened.error.detail);
  if (!isReport(opened.entity)) return fail('mdn-missing', `The partner answered with ${typeOf(opened.entity) || 'something'} instead of an MDN`);

  let fields;
  try {
    fields = readReport(opened.entity, result);
  } catch (e) {
    return fail('mdn-malformed', (e as Error).message);
  }
  const line = fields?.get('disposition');
  const disposition = line === undefined ? undefined : parseDisposition(line);
  if (!fields || !line || !disposition) return fail('mdn-malformed', 'The MDN contains no disposition');
  result.disposition = disposition;
  result.dispositionText = line;
  const originalId = fields.get('original-message-id');
  if (originalId) result.originalMessageId = originalId;
  const ua = fields.get('reporting-ua');
  if (ua) result.reportingUa = ua;
  const mic = parseMic(fields.get('received-content-mic'));
  if (mic) result.mic = mic;
  result.micMatch = compareMic(mic, options.expected?.mics);

  if (options.requireSigned && !opened.signed) return fail('mdn-not-signed', 'The MDN is not signed, although a signed one was requested');
  const wanted = options.expected?.messageId;
  if (wanted && originalId !== undefined && bare(originalId) !== bare(wanted)) {
    return fail('mdn-message-id-mismatch', `The MDN belongs to another message (${originalId})`);
  }
  if (disposition.status === 'failed' || disposition.modifier === 'error' || disposition.modifier === 'failure') {
    return fail('mdn-negative', `The partner refused the message: ${disposition.text ?? line}`);
  }
  if (result.micMatch === 'mismatch') return fail('mdn-mic-mismatch', 'The partner received a different content than the one that was sent');
  if (result.micMatch === 'other-digest') return fail('mdn-mic-digest', `The partner calculated the MIC with ${mic!.digest}, which was not offered`);
  // Mandatory in signed MDNs. Unsigned ones prove nothing anyway, and often go without.
  if (result.micMatch === 'missing' && opened.signed) return fail('mdn-mic-missing', 'The signed MDN does not say what was received');
  return { ...result, ok: true };
}

const bare = (id: string): string => id.trim().replace(/^<|>$/g, '');

function compareMic(mic: Mic | undefined, expected: Mic[] | undefined): MicMatch {
  if (!expected?.length) return 'not-checked';
  if (!mic) return 'missing';
  const same = expected.filter((e) => e.digest === mic.digest);
  if (same.length === 0) return 'other-digest';
  const strip = (v: string): string => v.replace(/=+$/, '');
  return same.some((e) => strip(e.value) === strip(mic.value)) ? 'match' : 'mismatch';
}

function readReport(report: Entity, result: MdnResult): Map<string, string> | undefined {
  const parts = typeOf(report) === 'multipart/report' ? splitMultipart(report.body, boundaryOf(report)).map(parseEntity) : [report];
  let fields: Map<string, string> | undefined;
  for (const part of parts) {
    const content = decodeTransfer(part.body, part.headers.get('content-transfer-encoding'));
    if (typeOf(part) === 'message/disposition-notification') fields ??= parseHeaderLines(content);
    else if (result.text === undefined && (typeOf(part) === 'text/plain' || typeOf(part) === '')) result.text = content.subarray(0, 20_000).toString('utf8').trim();
  }
  return fields;
}
