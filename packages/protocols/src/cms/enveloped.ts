/** EnvelopedData (RFC 5652 section 6) with RSA key transport. AuthEnvelopedData (RFC 5083, AES-GCM of RFC 5084) is read only. */
import { constants, createCipheriv, createDecipheriv, createPublicKey, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto';
import { bytes, context, contextPrimitive, encode, int, integer, isContext, isTag, kids, nul, objectId, octetPieces, octetString, octets, oid, parse, raw, seq, set, setOf, tlv, type Node } from './asn1.ts';
import { CIPHER, cipherOf, GCM, OID, pssOrOaep } from './algorithms.ts';
import { certificateFields, identifies } from './certificate.ts';
import { CmsError, type ContentCipher, type Identity, type ReadableCipher } from './types.ts';

/** One text for every cause: a sender must not learn whether key, padding or length was wrong. */
const failed = (): CmsError => new CmsError('decryption-failed', 'The message could not be decrypted with any of the given keys');

export function encrypt(content: Uint8Array, recipients: Uint8Array[], cipher: ContentCipher): Uint8Array {
  if (recipients.length === 0) throw new CmsError('no-recipient', 'No certificate to encrypt for');
  const info = CIPHER[cipher];
  const key = randomBytes(info.keyBytes);
  if (cipher === '3des-cbc') setOddParity(key);
  const iv = randomBytes(info.blockBytes);

  const recipientInfos = recipients.map((der) => {
    const cert = certificateFields(der);
    const publicKey = createPublicKey({ key: Buffer.from(cert.publicKeyInfo), format: 'der', type: 'spki' });
    if (publicKey.asymmetricKeyType !== 'rsa') {
      throw new CmsError('unsupported-key', `Encryption needs an RSA certificate, this one has a key of type ${publicKey.asymmetricKeyType}`);
    }
    return seq(
      integer(0),
      seq(cert.issuer, tlv(0x02, cert.serial)),
      seq(objectId(OID.rsa), nul()),
      octetString(publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, key)),
    );
  });
  const engine = createCipheriv(info.node, key, iv);
  const encrypted = [engine.update(content), engine.final()];
  return encode(seq(objectId(OID.envelopedData), context(0, seq(
    integer(0),
    set(...recipientInfos),
    seq(objectId(OID.data), seq(objectId(info.oid), octetString(iv)), contextPrimitive(0, ...encrypted)),
  ))));
}

function setOddParity(key: Uint8Array): void {
  for (let i = 0; i < key.length; i++) {
    let ones = 0;
    for (let b = key[i]! >> 1; b; b >>= 1) ones += b & 1;
    key[i] = (key[i]! & 0xfe) | (ones % 2 === 0 ? 1 : 0);
  }
}

interface Enveloped { recipients: Node[]; algorithm: Node; pieces: Uint8Array[]; /** AuthEnvelopedData only: the tag, and the attributes it covers beside the content. */ mac?: Uint8Array; attributes?: Uint8Array }

function parseEnveloped(cms: Uint8Array): Enveloped {
  const [type, wrapped] = kids(parse(cms, 'CMS message'));
  const authenticated = oid(type) === OID.authEnvelopedData;
  if (!authenticated && oid(type) !== OID.envelopedData) throw new CmsError('malformed', 'The CMS object is not EnvelopedData');
  const fields = kids(kids(wrapped)[0], 'EnvelopedData expected');
  const at = fields.findIndex((f) => isTag(f, 17));
  const [, algorithm, content] = kids(fields[at + 1], 'encrypted content expected');
  if (at < 0 || !algorithm || !content) throw new CmsError('malformed', 'The encrypted content is missing');
  const found: Enveloped = { recipients: kids(fields[at]), algorithm, pieces: octetPieces(content) };
  if (!authenticated) return found;
  const rest = fields.slice(at + 2); const attributes = rest.find((f) => isContext(f, 1));
  // They are covered as a SET, not with the tag they have here.
  return { ...found, mac: octets(rest.find((f) => isTag(f, 4))), ...(attributes && { attributes: encode(setOf(...kids(attributes).map(raw))) }) };
}

const GCM_TAG = { smallest: 12, usual: 16 };
/**
 * The engine and the content for it. mendelson AS2 puts AES-GCM into plain EnvelopedData, with the tag behind the content. That is not
 * what RFC 5084 says, but it can be read without doubt.
 */
function gcmParts(algorithm: Node, e: Enveloped): { nonce: Uint8Array; tag: Uint8Array; pieces: Uint8Array[] } {
  const [nonce, length] = kids(kids(algorithm)[1]); const all = e.mac ? undefined : Buffer.concat(e.pieces);
  // Without a length the standard means 12 octets.
  const size = length ? int(length) : GCM_TAG.smallest;
  const tag = e.mac ?? all!.subarray(Math.max(0, all!.length - size));
  if (size < GCM_TAG.smallest || size > GCM_TAG.usual || tag.length !== size) throw new CmsError('malformed', 'The authentication tag has the wrong length');
  return { nonce: octets(nonce), tag, pieces: all ? [all.subarray(0, all.length - size)] : e.pieces };
}

type Open = (key: Uint8Array) => Uint8Array;
function opener(e: Enveloped, cipher: ReadableCipher): Open {
  const run = (engine: { update(piece: Uint8Array): Buffer; final(): Buffer }, pieces: Uint8Array[]): Uint8Array => {
    const out = pieces.map((piece) => engine.update(piece));
    out.push(engine.final());
    return Buffer.concat(out);
  };
  if (cipher in GCM) {
    const info = GCM[cipher as keyof typeof GCM]; const { nonce, tag, pieces } = gcmParts(e.algorithm, e);
    if (nonce.length === 0) throw new CmsError('malformed', 'The nonce is missing');
    return (key) => {
      const engine = createDecipheriv(info.node, key, nonce, { authTagLength: tag.length });
      engine.setAuthTag(tag);
      if (e.attributes) engine.setAAD(e.attributes);
      return run(engine, pieces);
    };
  }
  const info = CIPHER[cipher as ContentCipher]; const iv = octets(kids(e.algorithm)[1]);
  if (iv.length !== info.blockBytes) throw new CmsError('malformed', 'The initialisation vector has the wrong length');
  return (key) => run(createDecipheriv(info.node, key, iv), e.pieces);
}

export function decrypt(cms: Uint8Array, identities: Identity[]): { content: Uint8Array; cipher: ReadableCipher } {
  const enveloped = parseEnveloped(cms); const { recipients } = enveloped;
  const cipher = cipherOf(enveloped.algorithm);
  const open = opener(enveloped, cipher); const keyBytes = cipher in GCM ? GCM[cipher as keyof typeof GCM].keyBytes : CIPHER[cipher as ContentCipher].keyBytes;
  const own = identities.map((identity) => ({ identity, cert: certificateFields(identity.cert) }));

  for (const recipient of recipients) {
    // Other kinds of recipients (key agreement, passwords) carry context tags.
    if (!isTag(recipient, 16)) continue;
    const [, id, transport, encryptedKey] = kids(recipient);
    for (const { identity, cert } of own) {
      if (!identifies(id, cert)) continue;
      const key = unwrapKey(transport!, octets(encryptedKey), identity, keyBytes);
      try {
        return { content: open(key), cipher };
      } catch {
        // Next identity: the same certificate may be configured with an old key.
      }
    }
  }
  throw failed();
}

/** A key that cannot be unwrapped is replaced by a random one, so that the failure shows up at the same place as wrong padding. */
function unwrapKey(transport: Node, encryptedKey: Uint8Array, identity: Identity, length: number): Uint8Array {
  const fallback = randomBytes(length);
  const id = oid(kids(transport)[0]);
  let options: { padding: number; oaepHash?: string };
  if (id === OID.rsa) options = { padding: constants.RSA_PKCS1_PADDING };
  else if (id === OID.rsaOaep) options = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: pssOrOaep(transport).digest };
  else throw new CmsError('unsupported-algorithm', `Key transport algorithm ${id} is not supported`);
  try {
    const key = privateDecrypt({ key: identity.key, ...options }, encryptedKey);
    return key.length === length ? key : fallback;
  } catch {
    return fallback;
  }
}

export interface RecipientId {
  /** Serial number, upper case hex as in certificate summaries. */
  serial?: string;
  /** Subject key identifier, hex. */
  keyId?: string;
  /** DER of the issuer name. */
  issuer?: Uint8Array;
}

/** For whom a message was encrypted. For the own log ("encrypted for an old certificate"), never for the remote side. */
export function recipientsOf(cms: Uint8Array): RecipientId[] {
  return parseEnveloped(cms).recipients.filter((r) => isTag(r, 16)).map((r) => {
    const id = kids(r)[1];
    if (!isTag(id, 16)) return { keyId: Buffer.from(octets(id)).toString('hex') };
    const [issuer, serial] = kids(id);
    return { issuer: raw(issuer!), serial: Buffer.from(bytes(serial)).toString('hex').toUpperCase().replace(/^00(?=.)/, '') };
  });
}
