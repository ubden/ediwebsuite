/** CMS for AS2 and OFTP2. `cms` satisfies the contract in `types.ts`, the functions are exported one by one as well. */
import { compress, decompress } from './compressed.ts';
import { decrypt, encrypt } from './enveloped.ts';
import { sign, verify } from './signed.ts';
import { oid, parse } from './asn1.ts';
import { OID } from './algorithms.ts';
import type { CmsModule } from './types.ts';

export * from './types.ts';
export { compress, decompress, decrypt, encrypt, sign, verify };
export { DEFAULT_MAX_DECOMPRESSED } from './compressed.ts';
export { recipientsOf, type RecipientId } from './enveloped.ts';
export { embeddedCertificates } from './signed.ts';

export const cms: CmsModule = { sign, verify, encrypt, decrypt, compress, decompress };

export type CmsKind = 'signed' | 'enveloped' | 'compressed' | 'data' | 'unknown';

/** What a CMS object is, by its content type. 'unknown' also for anything that is no CMS object at all. */
export function kindOf(input: Uint8Array): CmsKind {
  try {
    // Only the first element inside the outer SEQUENCE is read, the content may be large.
    if (input[0] !== 0x30) return 'unknown';
    const length = input[1]!;
    switch (oid(parse(input.subarray(length > 0x80 ? 2 + (length & 0x7f) : 2)))) {
      case OID.signedData: return 'signed';
      case OID.envelopedData: case OID.authEnvelopedData: return 'enveloped';
      case OID.compressedData: return 'compressed';
      case OID.data: return 'data';
      default: return 'unknown';
    }
  } catch {
    return 'unknown';
  }
}
