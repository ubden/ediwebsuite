/** CompressedData (RFC 3274), zlib only because the standard knows nothing else. */
import { deflateSync, inflateSync } from 'node:zlib';
import { context, encode, integer, kids, objectId, octetString, octets, oid, parse, seq } from './asn1.ts';
import { OID } from './algorithms.ts';
import { CmsError } from './types.ts';

/** Default upper limit of a decompressed content. */
export const DEFAULT_MAX_DECOMPRESSED = 512 * 1024 * 1024;

export function compress(content: Uint8Array): Uint8Array {
  return encode(seq(objectId(OID.compressedData), context(0, seq(
    integer(0),
    seq(objectId(OID.zlib)),
    seq(objectId(OID.data), context(0, octetString(deflateSync(content)))),
  ))));
}

export function decompress(cms: Uint8Array, maxBytes: number = DEFAULT_MAX_DECOMPRESSED): Uint8Array {
  const [type, wrapped] = kids(parse(cms, 'CMS message'));
  if (oid(type) !== OID.compressedData) throw new CmsError('malformed', 'The CMS object is not CompressedData');
  const [, algorithm, contentInfo] = kids(kids(wrapped)[0], 'CompressedData expected');
  const id = oid(kids(algorithm)[0]);
  if (id !== OID.zlib) throw new CmsError('unsupported-algorithm', `Compression algorithm ${id} is not supported`);
  const data = octets(kids(kids(contentInfo)[1], 'compressed content expected')[0]);
  try {
    return inflateSync(data, { maxOutputLength: Math.max(1, maxBytes) });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new CmsError('size-limit', `The decompressed content is larger than ${maxBytes} bytes`);
    }
    throw new CmsError('decompression-failed', 'The compressed content is damaged');
  }
}
