/** The few fields of an X.509 certificate that CMS needs to find signers and recipients. */
import { createHash } from 'node:crypto';
import { bitOctets, bytes, isContext, isTag, kids, octets, oid, parse, raw, text, type Node } from './asn1.ts';
import { OID } from './algorithms.ts';

export interface CertificateFields {
  der: Uint8Array;
  /** Content bytes of the serial number INTEGER. */
  serial: Uint8Array;
  issuer: Uint8Array;
  subject: Uint8Array;
  /** SubjectPublicKeyInfo, encoded. */
  publicKeyInfo: Uint8Array;
  signatureAlgorithm: string;
  /** Contents of the extension values by OID. */
  extensions: Map<string, Uint8Array>;
  subjectKeyId: Uint8Array;
}

export function certificateFields(der: Uint8Array): CertificateFields {
  const [tbs, algorithm] = kids(parse(der, 'certificate'));
  const all = kids(tbs, 'certificate expected');
  const f = isContext(all[0], 0) ? all.slice(1) : all;
  const extensions = new Map<string, Uint8Array>();
  const list = f.slice(6).find((n) => isContext(n, 3));
  if (list) {
    for (const ext of kids(kids(list)[0])) {
      const parts = kids(ext);
      extensions.set(oid(parts[0]), octets(parts.at(-1)));
    }
  }
  const ski = extensions.get(OID.subjectKeyIdentifier);
  const publicKeyInfo = need(f[5]);
  return {
    der,
    serial: bytes(f[0]),
    issuer: raw(need(f[2])),
    subject: raw(need(f[4])),
    publicKeyInfo: raw(publicKeyInfo),
    signatureAlgorithm: oid(kids(algorithm)[0]),
    extensions,
    // Without the extension peers use the common method of RFC 5280: SHA-1 of the public key bits.
    subjectKeyId: ski ? octets(parse(ski)) : createHash('sha1').update(bitOctets(kids(publicKeyInfo)[1])).digest(),
  };
}

const need = (node: Node | undefined): Node => {
  kids(node, 'certificate expected');
  return node as Node;
};

/** Attributes of a name as `oid=value`, lower case, single spaces: names may be encoded with another string type. */
function looseName(name: Uint8Array): string {
  return kids(parse(name, 'name')).map((rdn) => kids(rdn)
    .map((atv) => { const [type, value] = kids(atv); return `${oid(type)}=${text(value).trim().replace(/\s+/g, ' ').toLowerCase()}`; })
    .sort().join('+')).join(',');
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0;

/** Does a SignerIdentifier or RecipientIdentifier (issuerAndSerialNumber or subjectKeyIdentifier) mean this certificate? */
export function identifies(id: Node | undefined, cert: CertificateFields): boolean {
  if (isContext(id, 0)) return same(octets(id), cert.subjectKeyId);
  if (!isTag(id, 16)) return false;
  const [issuer, serial] = kids(id);
  if (!issuer || !same(bytes(serial), cert.serial)) return false;
  return same(raw(issuer), cert.issuer) || looseName(raw(issuer)) === looseName(cert.issuer);
}
