/** Opens the layers of a received message or MDN: encryption, compression and signature, in whatever order they come. */
import { CmsError, decompress, decrypt, DEFAULT_MAX_DECOMPRESSED, kindOf, recipientsOf, verify } from '../cms/index.ts';
import type { DigestName, ReadableCipher, VerifyResult } from '../cms/types.ts';
import { canonicalLines, decodeTransfer, parseEntity, parseValue, splitMultipart, type Entity } from './mime.ts';
import { As2Error, type As2ParseOptions, type As2Problem, type Disposition } from './types.ts';

export interface Unwrapped {
  /** The innermost part reached. */
  entity: Entity;
  /** What the outermost signature covers. */
  signedBytes?: Buffer;
  signed: boolean;
  encrypted: boolean;
  compressed: boolean;
  signer?: Uint8Array;
  signingTime?: Date;
  digest?: DigestName;
  cipher?: ReadableCipher;
  error?: As2Problem;
}

const MAX_LAYERS = 6;

export const processedError = (text: string): Disposition => ({ status: 'processed', modifier: 'error', text });

const SIGNATURE_DISPOSITION: Record<NonNullable<VerifyResult['error']>, Disposition> = {
  'digest-mismatch': processedError('integrity-check-failed'),
  'signature-invalid': processedError('authentication-failed'),
  'signer-untrusted': processedError('authentication-failed'),
  'signer-missing': processedError('authentication-failed'),
  malformed: processedError('authentication-failed'),
  'unsupported-algorithm': { status: 'failed', modifier: 'failure', text: 'unsupported MIC-algorithms' },
};

/** Marks a problem of the layer in work. Never leaves this file. */
class LayerError extends Error {
  readonly problem: As2Problem;
  constructor(problem: As2Problem) {
    super(problem.detail);
    this.problem = problem;
  }
}

export function toProblem(e: unknown): As2Problem {
  if (e instanceof LayerError) return e.problem;
  const code = e instanceof As2Error || e instanceof CmsError ? e.code : 'message-malformed';
  return { code, detail: e instanceof Error ? e.message : String(e), disposition: processedError('unexpected-processing-error') };
}

export function unwrap(top: Entity, options: As2ParseOptions): Unwrapped {
  const state: Unwrapped = { entity: top, signed: false, encrypted: false, compressed: false };
  try {
    for (let layer = 0; ; layer++) {
      const type = parseValue(state.entity.headers.get('content-type'));
      const name = type.value.toLowerCase();
      if (name !== 'multipart/signed' && !isCms(name)) {
        const inner = layer === 0 ? hiddenCms(state.entity) : undefined;
        if (!inner) return state;
        state.entity = inner;
      }
      if (layer >= MAX_LAYERS) throw new As2Error('message-malformed', 'The message is nested too deeply');
      if (name === 'multipart/signed') openSigned(state, type.params.get('boundary'), options);
      else openCms(state, options);
    }
  } catch (e) {
    state.error = toProblem(e);
    return state;
  }
}

const isCms = (type: string): boolean => /^application\/(x-)?pkcs7-mime$/.test(type);

/**
 * mendelson AS2 sends a message that is only compressed with the content type of the file inside, and the MIME headers of the compressed
 * part at the beginning of the body. Taken literally, the EDI file would be a heap of compressed bytes, and the partner would get a receipt for it.
 */
function hiddenCms(entity: Entity): Entity | undefined {
  const inner = parseEntity(entity.body);
  return isCms(parseValue(inner.headers.get('content-type')).value.toLowerCase()) && kindOf(cmsBytes(inner)) !== 'unknown' ? inner : undefined;
}

function openSigned(state: Unwrapped, boundary: string | undefined, options: As2ParseOptions): void {
  const parts = splitMultipart(state.entity.body, boundary);
  if (parts.length !== 2) throw new As2Error('message-malformed', `A signed message has two parts, this one has ${parts.length}`);
  const content = parts[0]!;
  const signature = cmsBytes(parseEntity(parts[1]!));
  const trusted = options.trusted ?? [];
  let covered = content;
  let result = verify(signature, { content, trusted });
  if (result.error === 'digest-mismatch') {
    // Some senders sign the text with CR LF, but transmit it with LF only.
    const canonical = canonicalLines(content);
    if (canonical !== content) {
      const second = verify(signature, { content: canonical, trusted });
      if (second.error !== 'digest-mismatch') {
        result = second;
        if (options.compat?.canonicalizeMic !== false) covered = canonical;
      }
    }
  }
  noteSignature(state, result, covered);
  state.entity = parseEntity(content);
}

function noteSignature(state: Unwrapped, result: VerifyResult, covered: Buffer): void {
  state.signed = true;
  if (result.signer) state.signer ??= result.signer;
  if (!result.ok) {
    const error = result.error ?? 'malformed';
    throw new LayerError({
      code: error === 'malformed' ? 'signature-malformed' : error,
      detail: result.detail ?? error,
      disposition: SIGNATURE_DISPOSITION[error],
    });
  }
  state.signedBytes ??= covered;
  if (result.digest) state.digest ??= result.digest;
  if (result.signingTime) state.signingTime ??= result.signingTime;
}

/** Body of an application/pkcs7-* part. Some senders use base64 without saying so. */
function cmsBytes(entity: Entity): Buffer {
  const body = decodeTransfer(entity.body, entity.headers.get('content-transfer-encoding'));
  if (body[0] === 0x30) return body;
  const start = entity.body.subarray(0, 200).toString('latin1').trimStart();
  return /^MI[A-Za-z0-9+/\s]+=*\s*$/.test(start) ? decodeTransfer(entity.body, 'base64') : body;
}

/** The content type inside decides, `smime-type` is often missing or wrong. */
function openCms(state: Unwrapped, options: As2ParseOptions): void {
  const bytes = cmsBytes(state.entity);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_DECOMPRESSED;
  switch (kindOf(bytes)) {
    case 'enveloped':
      state.encrypted = true;
      try {
        const { content, cipher } = decrypt(bytes, options.identities ?? []);
        state.cipher ??= cipher;
        state.entity = parseEntity(asBuffer(content));
      } catch (e) {
        throw new LayerError({ code: 'decryption-failed', detail: explainDecryption(e, bytes), disposition: processedError('decryption-failed') });
      }
      return;
    case 'compressed':
      state.compressed = true;
      try {
        state.entity = parseEntity(asBuffer(decompress(bytes, maxBytes)));
      } catch (e) {
        const code = e instanceof CmsError && e.code === 'size-limit' ? 'size-limit' : 'decompression-failed';
        throw new LayerError({ code, detail: (e as Error).message, disposition: processedError('decompression-failed') });
      }
      return;
    case 'signed': {
      const result = verify(bytes, { trusted: options.trusted ?? [] });
      const content = asBuffer(result.content ?? new Uint8Array(0));
      noteSignature(state, result, content);
      state.entity = parseEntity(content);
      return;
    }
    default:
      throw new As2Error('message-malformed', 'The body is not a CMS object');
  }
}

/** For the own log only. The MDN says `decryption-failed` and nothing else. */
function explainDecryption(e: unknown, bytes: Uint8Array): string {
  const base = e instanceof Error ? e.message : String(e);
  try {
    const ids = recipientsOf(bytes).map((r) => (r.serial ? `serial number ${r.serial}` : `key identifier ${r.keyId}`));
    return ids.length ? `${base}. It was encrypted for: ${ids.join(', ')}` : base;
  } catch {
    return base;
  }
}

export const asBuffer = (bytes: Uint8Array): Buffer => (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
