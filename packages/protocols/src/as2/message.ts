/** AS2 messages (RFC 4130, RFC 5402, RFC 6362). */
import { compress, encrypt } from '../cms/index.ts';
import type { DigestName } from '../cms/types.ts';
import { calculateMic, formatAs2Name, formatDigest, isAs2Name, newMessageId, normalMessageId, parseAs2Name, parseDigest, signedEntity, toHeaderMap, type OutgoingEntity } from './common.ts';
import {
  base64Lines, canonicalLines, cleanHeader, contentDisposition, decodeText, decodeTransfer, encodeText, entityBytes, parseEntity, parseValue,
  safeFilename, splitMultipart, type Entity, type HeaderMap,
} from './mime.ts';
import {
  As2Error, type As2Attachment, type As2Compat, type As2Envelope, type As2Message, type As2MessageInput, type As2ParseOptions,
  type As2Problem, type As2Received, type HeadersInput, type MdnMode, type MdnRequest, type Mic,
} from './types.ts';
import { asBuffer, processedError, toProblem, unwrap, type Unwrapped } from './unwrap.ts';

const TOKEN = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+\s*(;.*)?$/;

export function buildAs2Message(input: As2MessageInput): As2Message {
  const { compat, sign, encrypt: encryption, mdn } = input;
  const contentType = cleanHeader(input.contentType ?? 'application/EDIFACT');
  if (!TOKEN.test(contentType) || !/^[\x20-\x7e]*$/.test(contentType)) throw new As2Error('content-type-invalid', `"${contentType}" is not a content type`);
  const messageId = input.messageId ? normalMessageId(input.messageId) : newMessageId();

  const encoding = compat?.payloadEncoding ?? 'binary';
  const payload: OutgoingEntity = {
    headers: [
      ['Content-Type', contentType],
      ['Content-Transfer-Encoding', encoding],
      ...(input.filename ? [['Content-Disposition', contentDisposition(input.filename)] as [string, string]] : []),
    ],
    body: encoding === 'base64' ? base64Lines(input.payload) : asBuffer(input.payload),
  };

  let entity = payload;
  let checked: Uint8Array = sign || encryption || input.compress ? entityBytes(payload.headers, payload.body) : input.payload;
  if (input.compress === 'before-signing') entity = compressedEntity(entity);
  if (sign) {
    const bytes = entityBytes(entity.headers, entity.body);
    checked = bytes;
    entity = signedEntity(bytes, sign, compat);
    // A blank line before the first boundary, which every reader has to skip. Without it mendelson AS2 takes the headers of the
    // first part for those of the message, finds "compressed", and loses the signature.
    if (input.compress === 'before-signing' && !encryption) entity = { ...entity, body: Buffer.concat([Buffer.from('\r\n'), entity.body]) };
  }
  if (input.compress === 'after-signing') entity = compressedEntity(entity);
  if (encryption) {
    entity = cmsEntity('enveloped-data', 'smime.p7m', encrypt(entityBytes(entity.headers, entity.body), encryption.recipients, encryption.cipher));
  }

  const digests = unique([...(sign ? [sign.digest] : []), ...(mdn?.digests ?? [])]);
  // Without a hint the receiver chooses: SHA-1 by the letter of RFC 4130, SHA-256 in newer software.
  const mics = unique<DigestName>([...digests, 'sha256', 'sha1']).map((d) => calculateMic(checked, d));

  const headers: Record<string, string> = {
    'AS2-Version': input.compress ? '1.1' : '1.0',
    'AS2-From': formatAs2Name(input.from),
    'AS2-To': formatAs2Name(input.to),
    'Message-ID': messageId,
    Date: new Date().toUTCString(),
    Subject: encodeText(input.subject || 'EDI message'),
    'MIME-Version': '1.0',
  };
  for (const [name, value] of entity.headers) {
    // HTTP is binary anyway. The header is needed when it says something else, or when the partner insists on it.
    if (name !== 'Content-Transfer-Encoding' || value === 'base64' || compat?.transferEncodingHeader) headers[name] = value;
  }
  if (compat?.transferEncodingHeader) headers['Content-Transfer-Encoding'] ??= 'binary';

  let mdnMode: MdnMode = 'none';
  if (mdn) {
    mdnMode = mdn.asyncUrl ? 'async' : 'sync';
    headers['Disposition-Notification-To'] = encodeText(mdn.notifyTo || input.from);
    if (mdn.signed) {
      headers['Disposition-Notification-Options'] = 'signed-receipt-protocol=optional, pkcs7-signature; '
        + `signed-receipt-micalg=optional, ${(digests.length ? digests : ['sha256' as const]).map((d) => formatDigest(d, compat)).join(', ')}`;
    }
    if (mdn.asyncUrl) headers['Receipt-Delivery-Option'] = checkAsyncUrl(mdn.asyncUrl).href;
  }
  return { headers, body: entity.body, messageId, mic: mics[0]!, mics, mdnMode, from: input.from, to: input.to };
}

const unique = <T>(list: T[]): T[] => [...new Set(list)];

const cmsEntity = (type: string, name: string, body: Uint8Array): OutgoingEntity => ({
  headers: [
    ['Content-Type', `application/pkcs7-mime; smime-type=${type}; name="${name}"`],
    ['Content-Transfer-Encoding', 'binary'],
    ['Content-Disposition', `attachment; filename="${name}"`],
  ],
  body: asBuffer(body),
});

const compressedEntity = (entity: OutgoingEntity): OutgoingEntity =>
  cmsEntity('compressed-data', 'smime.p7z', compress(entityBytes(entity.headers, entity.body)));

/**
 * The address of an asynchronous MDN comes from the other side, so only http and https are accepted. `allow` can narrow it
 * down further, for instance to the host of the partner.
 */
export function checkAsyncUrl(text: string, allow?: (url: URL) => boolean): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new As2Error('async-url-refused', 'The address for the asynchronous MDN is not a URL');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new As2Error('async-url-refused', 'The address for the asynchronous MDN must be a plain http or https URL');
  }
  if (allow && !allow(url)) throw new As2Error('async-url-refused', `An asynchronous MDN to ${url.host} is not allowed`);
  return url;
}

// ---- receiving ----------------------------------------------------------------------------------------------------

function parseMdnRequest(headers: HeaderMap): { request: MdnRequest; error?: As2Problem } {
  const requested = Boolean(headers.get('disposition-notification-to'));
  const request: MdnRequest = { requested, signed: false, digests: [] };
  if (!requested) return { request };
  let error: As2Problem | undefined;
  const failure = (code: string, detail: string, text: string): void => { error ??= { code, detail, disposition: { status: 'failed', modifier: 'failure', text } }; };
  for (const option of (headers.get('disposition-notification-options') ?? '').split(';')) {
    const [name = '', values = ''] = option.split('=');
    const list = values.split(',').map((v) => v.trim().replace(/^"|"$/g, '')).filter(Boolean);
    const required = list[0]?.toLowerCase() === 'required';
    if (name.trim().toLowerCase() === 'signed-receipt-protocol') {
      request.signed = list.some((v) => /^(application\/)?(x-)?pkcs7-signature$/i.test(v));
      if (required && !request.signed) failure('mdn-protocol-unsupported', 'The sender demands an unknown kind of signed MDN', 'unsupported format');
    } else if (name.trim().toLowerCase() === 'signed-receipt-micalg') {
      request.digests = unique(list.flatMap((v) => parseDigest(v) ?? []));
      // Only names that are safe to repeat in the MDN.
      request.digestNames = Object.fromEntries(list.filter((v) => parseDigest(v) && /^[A-Za-z0-9_-]{4,10}$/.test(v)).reverse().map((v) => [parseDigest(v)!, v]));
      if (required && request.digests.length === 0) failure('mdn-digest-unsupported', 'The sender demands an unknown MIC algorithm', 'unsupported MIC-algorithms');
    }
  }
  const asyncUrl = headers.get('receipt-delivery-option');
  if (asyncUrl) request.asyncUrl = cleanHeader(asyncUrl);
  return error ? { request, error } : { request };
}

/** Reads the HTTP headers only. Use it to find the partner, then call `parseAs2Message` with that partner's certificates. */
export function readAs2Envelope(headers: HeadersInput): As2Envelope {
  const map = toHeaderMap(headers);
  const from = parseAs2Name(map.get('as2-from'));
  const messageId = cleanHeader(map.get('message-id') ?? '').slice(0, 998);
  const subject = map.get('subject');
  return {
    from,
    to: parseAs2Name(map.get('as2-to')),
    messageId,
    ...(subject && { subject: cleanHeader(decodeText(subject)) }),
    mdnRequest: parseMdnRequest(map).request,
    dedupKey: `${from}\n${messageId}`,
  };
}

/** Never throws because of the message: problems are in `error`, together with the disposition for the MDN. */
export function parseAs2Message(headers: HeadersInput, body: Uint8Array, options: As2ParseOptions = {}): As2Received {
  const map = toHeaderMap(headers);
  const envelope = readAs2Envelope(headers);
  const raw = asBuffer(body);
  const opened = unwrap({ headers: map, body: raw, raw }, options);
  const result: As2Received = {
    ...envelope, attachments: [], signed: opened.signed, encrypted: opened.encrypted, compressed: opened.compressed,
    ...(opened.signer && { signer: opened.signer }),
    ...(opened.signingTime && { signingTime: opened.signingTime }),
    ...(opened.digest && { digest: opened.digest }),
    ...(opened.cipher && { cipher: opened.cipher }),
  };
  const error = opened.error ?? headerProblem(envelope) ?? parseMdnRequest(map).error ?? policyProblem(opened, options);
  if (error) return { ...result, error };
  try {
    const parts = readPayload(opened.entity);
    result.mic = receivedMic(opened, envelope.mdnRequest, parts[0]!.content, options.compat);
    result.payload = parts[0]!.content;
    result.contentType = parts[0]!.contentType;
    const filename = parts[0]!.filename ?? outerName(map);
    if (filename) result.filename = filename;
    result.attachments = parts.slice(1);
    return result;
  } catch (e) {
    return { ...result, error: toProblem(e) };
  }
}

/** mendelson AS2 names an encrypted file only in the headers of the whole message. Others put the name of the CMS object there. */
function outerName(headers: HeaderMap): string | undefined {
  const name = safeFilename(parseValue(headers.get('content-disposition')).params.get('filename'));
  return name && !/^smime(\.|$)|\.p7[mszc]$/i.test(name) ? name : undefined;
}

function headerProblem(envelope: As2Envelope): As2Problem | undefined {
  const bad = [
    ...(isAs2Name(envelope.from) ? [] : ['AS2-From']), ...(isAs2Name(envelope.to) ? [] : ['AS2-To']), ...(envelope.messageId ? [] : ['Message-ID']),
  ];
  return bad.length === 0 ? undefined : {
    code: 'header-missing', detail: `Missing or invalid header: ${bad.join(', ')}`, disposition: processedError('unexpected-processing-error'),
  };
}

function policyProblem(opened: Unwrapped, options: As2ParseOptions): As2Problem | undefined {
  const disposition = processedError('insufficient-message-security');
  if (options.requireSigned && !opened.signed) return { code: 'signature-required', detail: 'The message is not signed, but this partner has to sign', disposition };
  if (options.requireEncrypted && !opened.encrypted) return { code: 'encryption-required', detail: 'The message is not encrypted, but this partner has to encrypt', disposition };
  return undefined;
}

/** RFC 4130 section 7.3.1 and RFC 5402 section 4. */
function receivedMic(opened: Unwrapped, request: MdnRequest, content: Buffer, compat: As2Compat | undefined): Mic {
  if (opened.signedBytes) return calculateMic(opened.signedBytes, opened.digest ?? 'sha1');
  const digest = request.digests[0] ?? 'sha1';
  if (!opened.encrypted && !opened.compressed) return calculateMic(content, digest);
  // Only text encodings have line ends that may be fixed. Without a declaration the content counts as binary, as HTTP is.
  const encoding = opened.entity.headers.get('content-transfer-encoding')?.toLowerCase();
  const text = encoding === '7bit' || encoding === '8bit' || encoding === 'quoted-printable';
  return calculateMic(text && compat?.canonicalizeMic !== false ? canonicalLines(opened.entity.raw) : opened.entity.raw, digest);
}

function readPayload(entity: Entity): As2Attachment[] {
  const type = parseValue(entity.headers.get('content-type'));
  if (/^multipart\/(mixed|related)$/i.test(type.value)) {
    const parts = splitMultipart(entity.body, type.params.get('boundary')).map((part) => readPart(parseEntity(part)));
    if (parts.length === 0) throw new As2Error('message-malformed', 'The message has no content');
    return parts;
  }
  return [readPart(entity)];
}

function readPart(entity: Entity): As2Attachment {
  const type = parseValue(entity.headers.get('content-type'));
  const filename = safeFilename(parseValue(entity.headers.get('content-disposition')).params.get('filename') ?? type.params.get('name'));
  return {
    ...(filename && { filename }),
    contentType: type.value.toLowerCase() || 'application/octet-stream',
    content: decodeTransfer(entity.body, entity.headers.get('content-transfer-encoding')),
  };
}
