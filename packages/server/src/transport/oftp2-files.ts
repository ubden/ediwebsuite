/** OFTP2: from our files to virtual files and back: names, record formats, signature and encryption. */
import { cms, describeFile, fileKey, fileStamp, hashTransmittedFile, openFile, sealFile } from '@webedi/protocols';
import type { FileFormat, OpenFileResult, VirtualFileInfo } from '@webedi/protocols';
import { certificatesOf, ownIdentity } from '../certificates.ts';
import { localNow } from '../context.ts';
import type { Ctx } from '../context.ts';
import { fillName, messageBytes } from '../messages.ts';
import type { MessageRow } from '../messages.ts';
import { encryptionCertificate, maxBytes, nameValues, newTransfer, openTransfer, otherIdentities, ownCertificate, protocolError } from './as2-oftp2-common.ts';
import type { Transfer } from './as2-oftp2-common.ts';
import { TransportError } from './driver.ts';
import type { Open } from './driver.ts';

export interface OftpSettings {
  localSsid: string; localPassword: string; remoteSsid: string; remotePassword: string; localSfid?: string; remoteSfid?: string; host?: string; port: number; tls: boolean; pollMinutes: number;
  serverCertificateIds?: number[]; clientCertificateId?: number; minTls: '1.2' | '1.3'; vfn: string; fileFormat: FileFormat; recordLength: number; security: 'none' | 'sign' | 'encrypt' | 'both'; compress: boolean; cipherSuite: string;
  signedReceipt: boolean; ownCertificateId?: number; partnerCertificateIds?: number[]; requireSecured: boolean; authentication: boolean; level: '5' | '4'; bufferSize: number; credit: number; bufferCompression: boolean; restart: boolean; userData?: string;
}
export const ourSfid = (s: OftpSettings): string => (s.localSfid ?? s.localSsid).trimEnd();
export const theirSfid = (s: OftpSettings): string => (s.remoteSfid ?? s.remoteSsid).trimEnd();
export const signs = (s: OftpSettings): boolean => s.security === 'sign' || s.security === 'both';
export const encrypts = (s: OftpSettings): boolean => s.security === 'encrypt' || s.security === 'both';

export interface SentOftp {
  settings: string; file: VirtualFileInfo;
  /** Base64. Only when a signed receipt was asked for, which repeats it. */
  hash?: string;
  /** Where the partner may go on after an interruption. */
  restartAt?: number;
  /** A try has begun and its end is not known yet. After a crash it stays like this. */
  running?: boolean;
  /** Everything was sent once, only the answer is missing: "duplicate" then means that the file has arrived. */
  uncertain?: boolean;
}

/** At most 26 characters out of the small set of RFC 5024. The time stamp makes a file unique, not its name. */
export function virtualName(ctx: Ctx, pattern: string, m: MessageRow): string {
  const { date, time } = localNow(ctx);
  const name = fillName(pattern, { ...nameValues(m), date: date.replaceAll('-', ''), time: time.replace(':', '') });
  return name.replace(/[ıİ]/g, 'I').replaceAll('ß', 'SS').normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^0-9A-Z/\-.&()]/g, '').slice(0, 26) || `FILE${m.id}`;
}

const lineEnds = /\r\n|\n|\r/;
function lines(bytes: Buffer): Buffer[] {
  const list = bytes.toString('latin1').split(lineEnds);
  if (list.at(-1) === '') list.pop();
  return list.map((x) => Buffer.from(x, 'latin1'));
}
const wrongLength = (detail: string): TransportError => new TransportError('oftp.record-length', detail, false);
/** Brings a file into the form of its record format. F: one record after the other. V: each with its length in front. */
export function toRecords(bytes: Buffer, format: FileFormat, length: number): Buffer {
  if (format === 'U' || format === 'T') return bytes;
  const hasLines = lineEnds.test(bytes.toString('latin1'));
  if (format === 'F') {
    if (!hasLines) { if (bytes.length % length !== 0) throw wrongLength(`${bytes.length} % ${length} = ${bytes.length % length}`); return bytes; }
    const all = lines(bytes); const bad = all.findIndex((x) => x.length !== length);
    if (bad >= 0) throw wrongLength(`line ${bad + 1}: ${all[bad]!.length}, expected ${length}`);
    return Buffer.concat(all);
  }
  const max = Math.min(length, 0xffff); const all = lines(bytes); const bad = all.findIndex((x) => x.length > max);
  if (bad >= 0) throw wrongLength(`line ${bad + 1}: ${all[bad]!.length}, at most ${max}`);
  return Buffer.concat(all.flatMap((x) => { const n = Buffer.alloc(2); n.writeUInt16BE(x.length); return [n, x]; }));
}
/** The way back. Records of variable length become lines, everything else stays as it came. */
export function fromRecords(bytes: Uint8Array, format: FileFormat): Buffer {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (format !== 'V') return b;
  const out: Buffer[] = []; const end = Buffer.from('\r\n');
  for (let at = 0; at + 2 <= b.length;) {
    const next = at + 2 + b.readUInt16BE(at); const record = b.subarray(at + 2, next);
    out.push(record); if (record.at(-1) !== 0x0a) out.push(end);
    at = next;
  }
  return Buffer.concat(out);
}

/** The virtual file as it was made for the first try, or a new one. */
export async function prepareFile(ctx: Ctx, c: Open, s: OftpSettings, m: MessageRow): Promise<Transfer<SentOftp>> {
  const settings = JSON.stringify([ourSfid(s), theirSfid(s), s.vfn, s.fileFormat, s.recordLength, s.security, s.compress, s.cipherSuite, s.signedReceipt, s.ownCertificateId, s.partnerCertificateIds]);
  const kept = openTransfer<SentOftp>(ctx, c.id, m.id, settings);
  if (kept) return kept;
  try {
    const suite = Number(s.cipherSuite); const secured = signs(s) || encrypts(s); let content: Uint8Array = toRecords(messageBytes(ctx, m), s.fileFormat, s.recordLength);
    const about = { name: virtualName(ctx, s.vfn, m), originator: ourSfid(s), destination: theirSfid(s) };
    // The counter of the stamp starts again with the program, so a look into the table is needed.
    let stamp = fileStamp(ctx.now()); while (ctx.db.get('SELECT 1 FROM transfers WHERE key = ?', fileKey({ ...about, ...stamp }))) stamp = fileStamp(ctx.now());
    let file = describeFile({ ...about, ...stamp, bytes: content.length, format: s.fileFormat, recordLength: s.recordLength, description: m.file_name, signedReceipt: s.signedReceipt, cipherSuite: secured || s.signedReceipt ? suite : 0 });
    if (secured || s.compress) {
      const sealed = sealFile(cms, content, {
        cipherSuite: file.cipherSuite, compress: s.compress, ...(signs(s) ? { sign: ownCertificate(ctx, s.ownCertificateId) } : {}), ...(encrypts(s) ? { encryptFor: [encryptionCertificate(ctx, s.partnerCertificateIds)] } : {}),
      });
      content = sealed.content; file = { ...file, ...sealed.attributes };
    }
    const hash = s.signedReceipt ? { hash: Buffer.from(await hashTransmittedFile(file, content)).toString('base64') } : {};
    return await newTransfer<SentOftp>(ctx, c.id, m.id, fileKey(file), content, { settings, file, ...hash });
  } catch (e) { throw protocolError('oftp', e); }
}

/** Decrypts, unpacks and checks a received file. `old`: only an earlier certificate of ours could decrypt it. */
export function openReceived(ctx: Ctx, s: OftpSettings, file: VirtualFileInfo, content: Uint8Array): { result: OpenFileResult; old: boolean } {
  const own = ownIdentity(ctx, s.ownCertificateId); const keys = { trusted: certificatesOf(ctx, s.partnerCertificateIds), maxBytes: maxBytes(ctx) };
  const result = openFile(cms, content, file, { ...keys, own: own ? [own] : [] });
  if (result.ok || result.step !== 'decrypt') return { result, old: false };
  const again = openFile(cms, content, file, { ...keys, own: otherIdentities(ctx, s.ownCertificateId) });
  return again.ok || again.step !== 'decrypt' ? { result: again, old: true } : { result, old: false };
}
