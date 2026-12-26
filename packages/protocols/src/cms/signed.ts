/** SignedData (RFC 5652 section 5). */
import { constants, createHash, sign as rsaSign, timingSafeEqual, verify as rsaVerify, X509Certificate, type KeyObject } from 'node:crypto';
import {
  context, encode, int, integer, isContext, isSequence, isTag, kids, nul, objectId, octetString, octets, oid, parse, raw,
  seq, set, setOf, time, timeValue, tlv, type Node,
} from './asn1.ts';
import { DIGEST_OID, digestOf, ECDSA_OID, OID, pssOrOaep, SIGNATURE } from './algorithms.ts';
import { certificateFields, identifies, type CertificateFields } from './certificate.ts';
import { CmsError, type DigestName, type Identity, type SignOptions, type VerifyOptions, type VerifyResult } from './types.ts';

const attribute = (type: string, value: Parameters<typeof set>[0]) => seq(objectId(type), set(value));

export function sign(content: Uint8Array, signer: Identity, options: SignOptions): Uint8Array {
  const keyType = signer.key.asymmetricKeyType;
  if (keyType !== 'rsa' && keyType !== 'ec') throw new CmsError('unsupported-key', `Keys of type ${keyType} cannot sign`);
  const cert = certificateFields(signer.cert);
  const digestAlgorithm = seq(objectId(DIGEST_OID[options.digest]), nul());
  const signatureAlgorithm = keyType === 'ec' ? seq(objectId(ECDSA_OID[options.digest])) : seq(objectId(OID.rsa), nul());

  const attributes = [
    attribute(OID.contentType, objectId(OID.data)),
    attribute(OID.signingTime, timeValue(new Date())),
    attribute(OID.messageDigest, octetString(createHash(options.digest).update(content).digest())),
  ];
  if (options.algorithmProtection) {
    attributes.push(attribute(OID.algorithmProtection, seq(
      digestAlgorithm,
      // [1] IMPLICIT SignatureAlgorithmIdentifier
      context(1, ...(keyType === 'ec' ? [objectId(ECDSA_OID[options.digest])] : [objectId(OID.rsa), nul()])),
    )));
  }
  const signedAttributes = encode(setOf(...attributes));
  const signature = rsaSign(options.digest, signedAttributes, signer.key);

  const signerInfo = seq(
    integer(1),
    seq(cert.issuer, integerRaw(cert.serial)),
    digestAlgorithm,
    context(0, signedAttributes.subarray(signedAttributes.length - contentLength(signedAttributes))),
    signatureAlgorithm,
    octetString(signature),
  );
  const certificates = uniqueCertificates([signer.cert, ...(options.chain ?? [])]);
  return encode(seq(objectId(OID.signedData), context(0, seq(
    integer(1),
    set(digestAlgorithm),
    options.encapsulate ? seq(objectId(OID.data), context(0, octetString(content))) : seq(objectId(OID.data)),
    context(0, ...certificates.sort(Buffer.compare)),
    set(signerInfo),
  ))));
}

/** An INTEGER whose content bytes are taken over unchanged: some certificates carry odd serial numbers. */
const integerRaw = (content: Uint8Array) => tlv(0x02, content);

function contentLength(der: Uint8Array): number {
  const first = der[1]!;
  return der.length - (first < 0x80 ? 2 : 2 + (first & 0x7f));
}

function uniqueCertificates(list: Uint8Array[]): Uint8Array[] {
  const seen = new Map(list.map((c) => [Buffer.from(c).toString('latin1'), c]));
  return [...seen.values()];
}

// ---- reading ------------------------------------------------------------------------------------------------------

interface SignedDataParts {
  contentType: string;
  /** undefined when the signature is detached. */
  content: Uint8Array | undefined;
  certificates: Uint8Array[];
  signerInfos: Node[];
}

function parseSignedData(cms: Uint8Array): SignedDataParts {
  const [type, wrapped] = kids(parse(cms, 'CMS message'));
  if (oid(type) !== OID.signedData) throw new CmsError('malformed', 'The CMS object is not SignedData');
  const fields = kids(kids(wrapped)[0], 'SignedData expected');
  const [contentType, econtent] = kids(fields[2], 'content info expected');
  const certificates: Uint8Array[] = [];
  let signerInfos: Node[] = [];
  for (const field of fields.slice(3)) {
    // Other certificate formats carry context tags of their own and are of no use here.
    if (isContext(field, 0)) certificates.push(...kids(field).filter(isSequence).map(raw));
    else if (isTag(field, 17)) signerInfos = kids(field);
  }
  return {
    contentType: oid(contentType),
    content: econtent && octets(kids(econtent)[0]),
    certificates,
    signerInfos,
  };
}

/** All certificates embedded in a SignedData object, for instance in a P7B file. */
export const embeddedCertificates = (cms: Uint8Array): Uint8Array[] => parseSignedData(cms).certificates.map((c) => Buffer.from(c));

type Failure = NonNullable<VerifyResult['error']>;
class VerifyFailure extends Error {
  readonly error: Failure;
  constructor(error: Failure, detail: string) {
    super(detail);
    this.error = error;
  }
}

export function verify(cms: Uint8Array, options: VerifyOptions): VerifyResult {
  let content: Uint8Array | undefined;
  try {
    const signed = parseSignedData(cms);
    // What the caller holds is what has to be proven, so it wins over a content inside the object.
    content = options.content ?? signed.content;
    if (!content) throw new VerifyFailure('malformed', 'The signature is detached and no content was given');
    if (signed.signerInfos.length === 0) throw new VerifyFailure('signer-missing', 'The message carries no signature');
    const digests = new Map<DigestName, Buffer>();
    let first: VerifyFailure | undefined;
    // Several signatures: one good signature of a trusted signer is enough. More than a handful is an attack on the CPU.
    for (const info of signed.signerInfos.slice(0, 10)) {
      try {
        return { ok: true, content, ...verifySigner(info, signed, content, options.trusted, digests) };
      } catch (e) {
        first ??= toFailure(e);
      }
    }
    throw first ?? new VerifyFailure('signer-missing', 'The message carries no signature');
  } catch (e) {
    const failure = toFailure(e);
    const result: VerifyResult = { ok: false, error: failure.error, detail: failure.message };
    if (content) result.content = content;
    if (failure instanceof UntrustedSigner) result.signer = failure.signer;
    return result;
  }
}

class UntrustedSigner extends VerifyFailure {
  readonly signer: Uint8Array;
  constructor(signer: Uint8Array) {
    super('signer-untrusted', 'The signature is intact, but its certificate is not among the trusted ones');
    this.signer = Buffer.from(signer);
  }
}

function toFailure(e: unknown): VerifyFailure {
  if (e instanceof VerifyFailure) return e;
  if (e instanceof CmsError && e.code === 'unsupported-algorithm') return new VerifyFailure('unsupported-algorithm', e.message);
  return new VerifyFailure('malformed', e instanceof Error ? e.message : String(e));
}

function verifySigner(
  info: Node, signed: SignedDataParts, content: Uint8Array, trusted: Uint8Array[], digests: Map<DigestName, Buffer>,
): Pick<VerifyResult, 'signer' | 'digest' | 'signingTime'> {
  const fields = kids(info, 'signer info expected');
  int(fields[0]);
  const digest = digestOf(fields[2]);
  const attributesNode = isContext(fields[3], 0) ? fields[3] : undefined;
  const rest = fields.slice(attributesNode ? 4 : 3);
  const signature = octets(rest[1]);

  // Renewed self-signed certificates often keep name and serial number, so more than one certificate may fit.
  const candidates = uniqueCertificates([...trusted, ...signed.certificates])
    .flatMap((der) => { const c = readable(der); return c && identifies(fields[1], c) ? [c] : []; });
  if (candidates.length === 0) {
    throw new VerifyFailure('signer-missing', 'The certificate of the signer is neither in the message nor among the trusted ones');
  }

  let toBeSigned: Uint8Array[];
  let signingTime: Date | undefined;
  if (attributesNode) {
    const attributes = readAttributes(attributesNode);
    const type = attributes.get(OID.contentType);
    if (!type || oid(type) !== signed.contentType) throw new VerifyFailure('malformed', 'The signed content type does not fit the content');
    const expected = attributes.get(OID.messageDigest);
    if (!expected) throw new VerifyFailure('malformed', 'The signed attributes lack the message digest');
    let actual = digests.get(digest);
    if (!actual) digests.set(digest, actual = createHash(digest).update(content).digest());
    const given = octets(expected);
    if (given.length !== actual.length || !timingSafeEqual(given, actual)) {
      throw new VerifyFailure('digest-mismatch', 'The content was changed after it was signed');
    }
    checkAlgorithmProtection(attributes.get(OID.algorithmProtection), fields[2]!, rest[0]!);
    signingTime = time(attributes.get(OID.signingTime));
    toBeSigned = signedAttributeForms(attributesNode);
  } else {
    if (signed.contentType !== OID.data) throw new VerifyFailure('malformed', 'Signed attributes are missing');
    if (looksLikeAttributes(content)) throw new VerifyFailure('malformed', 'The content is a set of signed attributes');
    toBeSigned = [content];
  }

  const check = signatureCheck(rest[0]!, digest);
  const signer = candidates.find((c) => {
    const key = new X509Certificate(c.der).publicKey;
    return toBeSigned.some((data) => check(data, key, signature));
  });
  if (!signer) throw new VerifyFailure('signature-invalid', 'The signature does not fit the certificate of the signer');
  if (!isTrusted(signer.der, trusted)) throw new UntrustedSigner(signer.der);
  // A copy, because the original is a window into the message and would keep all of it in memory.
  return { signer: Buffer.from(signer.der), digest, ...(signingTime && { signingTime }) };
}

function readable(der: Uint8Array): CertificateFields | undefined {
  try { return certificateFields(der); } catch { return undefined; }
}

function readAttributes(node: Node): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const attr of kids(node)) {
    const [type, values] = kids(attr);
    const id = oid(type);
    const value = kids(values)[0];
    // RFC 5652: each of these attributes occurs once with one value. Two of them would leave open which one counts.
    if (map.has(id)) throw new VerifyFailure('malformed', 'A signed attribute occurs twice');
    if (value) map.set(id, value);
  }
  return map;
}

/** The signature covers the attributes as SET. Senders that do not sort them sign either their own order or the DER order. */
function signedAttributeForms(node: Node): Uint8Array[] {
  const sorted = encode(setOf(...kids(node).map(raw)));
  if (node.lenBlock.isIndefiniteForm) return [sorted];
  const received = Buffer.from(raw(node));
  received[0] = 0x31;
  return received.equals(sorted) ? [sorted] : [received, sorted];
}

/**
 * Without signed attributes the signature covers the content itself. The encoded attributes of another message would then
 * pass as a signed content, so such contents are refused.
 */
function looksLikeAttributes(content: Uint8Array): boolean {
  if (content[0] !== 0x31 || content.length > 65_536) return false;
  try {
    const node = parse(content);
    return raw(node).length === content.length && kids(node).some((a) => oid(kids(a)[0]) === OID.messageDigest);
  } catch {
    return false;
  }
}

/** RFC 6211: the algorithms are repeated under the signature. Nothing to check when the attribute is absent. */
function checkAlgorithmProtection(node: Node | undefined, digestAlgorithm: Node, signatureAlgorithm: Node): void {
  if (!node) return;
  const [digest, signature] = kids(node);
  const first = (n: Node | undefined): string => oid(kids(n)[0]);
  if (first(digest) !== first(digestAlgorithm) || (isContext(signature, 1) && first(signature) !== first(signatureAlgorithm))) {
    throw new VerifyFailure('signature-invalid', 'The algorithms were changed after signing');
  }
}

type Check = (data: Uint8Array, key: KeyObject, signature: Uint8Array) => boolean;

function signatureCheck(algorithm: Node, digest: DigestName): Check {
  const id = oid(kids(algorithm)[0]);
  const guarded = (check: Check): Check => (data, key, signature) => {
    try { return check(data, key, signature); } catch { return false; }
  };
  if (id === OID.rsaPss) {
    const pss = pssOrOaep(algorithm);
    const saltLength = pss.third ? int(pss.third) : 20;
    return guarded((data, key, signature) =>
      rsaVerify(pss.digest, data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength }, signature));
  }
  const known = SIGNATURE[id];
  if (!known) throw new CmsError('unsupported-algorithm', `Signature algorithm ${id} is not supported`);
  return guarded((data, key, signature) =>
    key.asymmetricKeyType === known.type && rsaVerify(known.digest ?? digest, data, key, signature));
}

/** Exact match, or issued directly by one of the trusted certificates when that one is a CA. */
function isTrusted(signer: Uint8Array, trusted: Uint8Array[]): boolean {
  if (trusted.some((t) => Buffer.compare(t, signer) === 0)) return true;
  const certificate = new X509Certificate(signer);
  return trusted.some((der) => {
    try {
      const issuer = new X509Certificate(der);
      return issuer.ca && certificate.checkIssued(issuer) && certificate.verify(issuer.publicKey);
    } catch {
      return false;
    }
  });
}
