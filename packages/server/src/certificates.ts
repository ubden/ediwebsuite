/** Certificates: own ones with a private key, and those of partners. */
import { createPrivateKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { isIP } from 'node:net';
import type { L10n } from '@webedi/core';
import { CertError, certificateId, checkCertificate, createCsr, generateIdentity, keyMatchesCertificate, parseCertificates, parsePfx, parsePrivateKey, readCertificate, toPem } from '@webedi/protocols';
import type { Identity } from '@webedi/protocols';
import { audit, company, stamp } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { netText } from './netTexts.ts';
import { rowsOf } from './master.ts';
import { UserError, textError } from './texts.ts';

interface Row { id: number; name: string; kind: 'own' | 'partner' | 'ca'; partner_id: number | null; der: Uint8Array; private_key: string | null; chain: string; sha256: string; valid_from: string; valid_to: string; created_at: string }
export interface CertificateInfo {
  id: number; name: string; kind: 'own' | 'partner' | 'ca'; partnerId: number | null; subject: string; issuer: string; serial: string; validFrom: string; validTo: string; sha1: string; sha256: string; keyType: string; keyBits: number | null; selfSigned: boolean;
  checks: { code: string; severity: string; text: L10n }[]; usedBy: string[];
}

const info = (r: Row, usedBy: string[], now: Date): CertificateInfo => {
  const c = readCertificate(new Uint8Array(r.der));
  return {
    id: r.id, name: r.name, kind: r.kind, partnerId: r.partner_id, subject: c.subject, issuer: c.issuer, serial: c.serial, validFrom: r.valid_from, validTo: r.valid_to, sha1: c.sha1, sha256: c.sha256, keyType: c.keyType, keyBits: c.keyBits ?? null, selfSigned: c.selfSigned,
    checks: checkCertificate(c, { now, warnDays: 60 }).map((x) => ({ code: x.code, severity: x.severity, text: netText(`check.${x.code}`, { days: Math.max(0, Math.floor((c.validTo.getTime() - now.getTime()) / 86_400_000)) }) })), usedBy,
  };
};
function usage(ctx: Ctx): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const c of rowsOf(ctx, 'connections')) for (const [k, v] of Object.entries(c.data)) if (/CertificateIds?$/.test(k)) for (const id of [v].flat()) if (typeof id === 'number') out.set(id, [...new Set([...(out.get(id) ?? []), c.data.name])]);
  const network = ctx.db.get<{ id: number | null }>("SELECT data ->> 'certificateId' AS id FROM settings WHERE name = 'network'")?.id;
  if (network) out.set(Number(network), [...(out.get(Number(network)) ?? []), 'HTTPS / OFTP2']);
  return out;
}
export function listCertificates(ctx: Ctx): CertificateInfo[] {
  const used = usage(ctx); const now = ctx.now();
  return ctx.db.all<Row>('SELECT * FROM certificates ORDER BY kind, name').map((r) => info(r, used.get(r.id) ?? [], now));
}
const one = (ctx: Ctx, id: number): Row => { const r = ctx.db.get<Row>('SELECT * FROM certificates WHERE id = ?', id); if (!r) throw new UserError('not-found', {}, 404); return r; };
/** Certificate with its private key, for signing, decrypting and TLS. */
export function ownIdentity(ctx: Ctx, id: number | undefined): (Identity & { chain: Uint8Array[] }) | undefined {
  const r = id === undefined ? undefined : ctx.db.get<Row>("SELECT * FROM certificates WHERE id = ? AND kind = 'own'", id);
  if (!r?.private_key) return undefined;
  return { cert: new Uint8Array(r.der), key: createPrivateKey(ctx.secrets.decrypt(r.private_key)), chain: (JSON.parse(r.chain) as string[]).map((x) => new Uint8Array(Buffer.from(x, 'base64'))) };
}
/** Certificates of a partner, the one that is valid longest first. */
export function certificatesOf(ctx: Ctx, ids: unknown): Uint8Array[] {
  const list = [ids].flat().filter((x): x is number => typeof x === 'number');
  return list.map((id) => ctx.db.get<Row>('SELECT * FROM certificates WHERE id = ?', id)).filter((r) => r !== undefined).sort((a, b) => b.valid_to.localeCompare(a.valid_to)).map((r) => new Uint8Array(r.der));
}
/** For the encryption: valid today and valid longest. */
export const isValidNow = (ctx: Ctx, der: Uint8Array): boolean => { const c = readCertificate(der); const now = ctx.now(); return c.validFrom <= now && c.validTo >= now; };

function insert(ctx: Ctx, actor: Actor, v: { name: string; kind: Row['kind']; partnerId?: number; der: Uint8Array; key?: KeyObject; chain?: Uint8Array[] }): CertificateInfo {
  const c = readCertificate(v.der); const hash = certificateId(v.der);
  if (ctx.db.get('SELECT 1 FROM certificates WHERE kind = ? AND sha256 = ?', v.kind, hash)) throw new UserError('exists', {}, 409);
  const id = ctx.db.insert('certificates', {
    name: v.name, kind: v.kind, partner_id: v.partnerId, der: v.der, sha256: hash, valid_from: c.validFrom.toISOString(), valid_to: c.validTo.toISOString(), created_at: stamp(ctx), chain: JSON.stringify((v.chain ?? []).map((x) => Buffer.from(x).toString('base64'))),
    ...(v.key ? { private_key: ctx.secrets.encrypt(v.key.export({ type: 'pkcs8', format: 'pem' }).toString()) } : {}),
  });
  audit(ctx, actor, 'create', 'certificate', id, `${v.name}, ${c.subject}`);
  ctx.bus.emit('live', { type: 'master' });
  return info(one(ctx, id), [], ctx.now());
}
export async function generateOwnCertificate(ctx: Ctx, actor: Actor, v: { name: string; commonName: string; years: number; dnsNames: string[]; keyBits: 2048 | 3072 | 4096 }): Promise<CertificateInfo> {
  await ctx.secrets.ready;
  const own = company(ctx);
  try {
    const id = await generateIdentity({ subject: { cn: v.commonName, ...(own.name ? { o: own.name } : {}), ...(own.country ? { c: own.country } : {}) }, keyBits: v.keyBits, validDays: v.years * 365, dnsNames: v.dnsNames.filter((n) => isIP(n) === 0), ipAddresses: v.dnsNames.filter((n) => isIP(n) !== 0) });
    return insert(ctx, actor, { name: v.name, kind: 'own', der: id.cert, key: id.key });
  } catch (e) { throw friendly(e); }
}
export async function importCertificate(ctx: Ctx, actor: Actor, v: { name: string; kind: Row['kind']; partnerId?: number | undefined; file: string; key?: string | undefined; password?: string | undefined }): Promise<CertificateInfo> {
  await ctx.secrets.ready;
  const bytes = new Uint8Array(Buffer.from(v.file, 'base64')); const partner = v.partnerId ? { partnerId: v.partnerId } : {};
  try {
    if (v.kind !== 'own') return insert(ctx, actor, { name: v.name, kind: v.kind, der: parseCertificates(bytes)[0]!, ...partner });
    if (v.key) {
      const [der, ...chain] = parseCertificates(bytes); const key = parsePrivateKey(new Uint8Array(Buffer.from(v.key, 'base64')), v.password);
      if (!keyMatchesCertificate(key, der!)) throw new CertError('key-mismatch', 'key and certificate differ');
      return insert(ctx, actor, { name: v.name, kind: 'own', der: der!, key, chain });
    }
    const pfx = parsePfx(bytes, v.password ?? ''); const id = pfx.identities[0];
    if (!id) throw new CertError('pfx-no-certificate', 'no private key inside');
    return insert(ctx, actor, { name: v.name, kind: 'own', der: id.cert, key: id.key, chain: id.chain });
  } catch (e) { throw friendly(e); }
}
function friendly(e: unknown): unknown {
  if (!(e instanceof CertError)) return e;
  return textError(`cert.${e.code}`, netText(`cert.${e.code}`, { detail: e.detail }));
}
export function renameCertificate(ctx: Ctx, actor: Actor, id: number, v: { name: string; partnerId: number | null }): void {
  one(ctx, id); ctx.db.update('certificates', id, { name: v.name, partner_id: v.partnerId }); audit(ctx, actor, 'change', 'certificate', id, v.name); ctx.bus.emit('live', { type: 'master' });
}
export function deleteCertificate(ctx: Ctx, actor: Actor, id: number): void {
  const r = one(ctx, id);
  if ((usage(ctx).get(id) ?? []).length > 0) throw new UserError('in-use', {}, 409);
  ctx.db.run('DELETE FROM certificates WHERE id = ?', id); audit(ctx, actor, 'delete', 'certificate', id, r.name); ctx.bus.emit('live', { type: 'master' });
}
export function exportCertificate(ctx: Ctx, id: number, form: 'pem' | 'der' | 'csr'): { name: string; body: Buffer } {
  const r = one(ctx, id); const base = r.name.replace(/[^\p{L}\p{N}._-]+/gu, '_');
  if (form === 'der') return { name: `${base}.cer`, body: Buffer.from(r.der) };
  if (form === 'csr') {
    const own = ownIdentity(ctx, id);
    if (!own) throw new UserError('not-found', {}, 404);
    const c = company(ctx); const cn = /CN=([^,+]+)/.exec(readCertificate(own.cert).subject)?.[1]?.trim() ?? r.name;
    return { name: `${base}.csr`, body: Buffer.from(toPem(createCsr(own.key, { subject: { cn, ...(c.name ? { o: c.name } : {}), ...(c.country ? { c: c.country } : {}) } }), 'CERTIFICATE REQUEST')) };
  }
  return { name: `${base}.pem`, body: Buffer.from(toPem(new Uint8Array(r.der))) };
}
