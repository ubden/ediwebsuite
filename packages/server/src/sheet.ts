/** What the EDI department of the partner needs to know about our side. Passwords are never in it: they go another way. */
import { l } from '@webedi/core';
import type { L10n } from '@webedi/core';
import { listCertificates } from './certificates.ts';
import { company, getSetting, ownAs2Url } from './context.ts';
import type { Ctx } from './context.ts';
import { needRow, rowOf } from './master.ts';
import { ownX12Id } from './outgoing.ts';

export interface SheetRow { label: L10n; value: string | L10n; /** Something is not set yet. */ missing?: boolean }
export interface Sheet { rows: SheetRow[]; certificateIds: number[] }
interface Network { publicHost?: string; as2Listen?: boolean; as2Port: number; as2Tls?: boolean; oftpListen?: boolean; oftpTlsPort: number; oftpPlainPort?: number; certificateId?: number }

export function parameterSheet(ctx: Ctx, connectionId: number): Sheet {
  const c = needRow(ctx, 'connections', connectionId).data; const own = company(ctx); const net = getSetting<Network>(ctx, 'network'); const partner = rowOf(ctx, 'partners', c.partnerId)?.data;
  const rows: SheetRow[] = []; const certificateIds = new Set<number>();
  const add = (label: string, value: string | L10n | undefined, need = false): void => { if (value) rows.push({ label: l(label), value }); else if (need) rows.push({ label: l(label), value: l('eksik|missing|fehlt'), missing: true }); };
  const text = (k: string): string | undefined => (typeof c[k] === 'string' && c[k] !== '' ? c[k] : undefined);
  const yes = l('Evet|Yes|Ja'); const no = l('Hayır|No|Nein');
  add('Firma|Company|Firma', [own.name, own.city, own.country].filter(Boolean).join(', '), true); add('DUNS', own.duns); add('Odette ID', own.odetteId);
  add('Tedarikçi numaramız|Our supplier number|Unsere Lieferantennummer', partner?.supplierNo); if (partner?.asnFormat?.startsWith('x12') || partner?.invoiceFormat?.startsWith('x12')) { const x = ownX12Id(own, partner); add('ISA kimliğimiz|Our ISA ID|Unsere ISA-Kennung', x.id && `${x.qualifier}:${x.id}`); }
  else add('UNB kimliğimiz|Our UNB ID|Unsere UNB-Kennung', [partner?.ownEdiId ?? own.ediId, partner?.ownEdiId ? partner.ownEdiQualifier : own.ediQualifier].filter(Boolean).join(':'));
  add('Protokol|Protocol|Protokoll', { oftp2: c.level === '4' ? 'OFTP 1.4' : 'OFTP 2.0', as2: 'AS2 (RFC 4130)', sftp: 'SFTP', ftp: 'FTPS', email: 'SMTP', folder: '', webhook: 'HTTPS' }[c.kind]);
  const certificates = [c.ownCertificateId, c.clientCertificateId]; const all = listCertificates(ctx);
  if (c.kind === 'oftp2') {
    add('Bizim SSID|Our SSID|Unsere SSID', text('localSsid'), true); add('Bizim SFID|Our SFID|Unsere SFID', text('localSfid') ?? text('localSsid'));
    add('Parola|Password|Passwort', l('Ayrı bir yoldan iletilir (telefon).|Is given another way (phone).|Wird separat mitgeteilt (Telefon).'));
    add('Kim arar?|Who calls?|Wer ruft an?', c.host ? net.oftpListen ? l('İki taraf|Both sides|Beide Seiten') : l('Biz ararız|We call|Wir rufen an') : l('Ortak bizi arar|The partner calls us|Der Partner ruft uns an'));
    if (net.oftpListen) { add('Adresimiz|Our address|Unsere Adresse', net.publicHost, true); add('Kapı (TLS)|Port (TLS)|Port (TLS)', String(net.oftpTlsPort)); certificates.push(net.certificateId); }
    add('Oturum doğrulama|Session authentication|Sitzungsauthentifizierung', c.authentication ? yes : no);
    add('Dosya güvenliği|File security|Dateisicherheit', { none: no, sign: l('İmza|Signature|Signatur'), encrypt: l('Şifreleme|Encryption|Verschlüsselung'), both: l('İmza ve şifreleme|Signature and encryption|Signatur und Verschlüsselung') }[String(c.security)] ?? no);
    if (c.security !== 'none') add('Şifre takımı|Cipher suite|Cipher Suite', text('cipherSuite')); add('Sıkıştırma|Compression|Komprimierung', c.compress ? yes : no); add('İmzalı EERP|Signed EERP|Signierte EERP', c.signedReceipt ? yes : no);
  }
  if (c.kind === 'as2') {
    add('Bizim AS2 kimliğimiz|Our AS2 ID|Unsere AS2-Kennung', text('localId'), true);
    if (net.as2Listen) { add('Adresimiz|Our address|Unsere Adresse', ownAs2Url(ctx), true); if (net.as2Tls) certificates.push(net.certificateId); }
    else add('Adresimiz|Our address|Unsere Adresse', undefined, true);
    add('İmza|Signature|Signatur', text('sign')); add('Şifreleme|Encryption|Verschlüsselung', text('encrypt')); add('Sıkıştırma|Compression|Komprimierung', c.compress ? yes : no);
    add('Alındı (MDN)|Receipt (MDN)|Quittung (MDN)', { none: no, sync: l('Senkron|Synchronous|Synchron'), async: l('Asenkron|Asynchronous|Asynchron') }[String(c.mdn)]);
  }
  if (c.kind === 'sftp' || c.kind === 'ftp') { add('Kullanıcı|User|Benutzer', text('user'), true); add('Alma klasörü|Folder we read|Ordner zum Abholen', text('inDir')); add('Gönderme klasörü|Folder we write|Ordner zum Ablegen', text('outDir')); }
  if (c.kind === 'email') { add('Gönderen adresimiz|Our sender address|Unsere Absenderadresse', text('from')); add('Alış adresimiz|Our address for receiving|Unsere Empfangsadresse', text('imapUser')); }
  for (const id of certificates) if (typeof id === 'number') certificateIds.add(id);
  if ((c.kind === 'as2' || c.kind === 'oftp2') && c.ownCertificateId === undefined && (c.kind === 'as2' || c.security !== 'none' || c.authentication)) add('Sertifikamız|Our certificate|Unser Zertifikat', undefined, true);
  for (const id of certificateIds) { const x = all.find((a) => a.id === id); if (x) { add('Sertifika|Certificate|Zertifikat', `${x.subject}, ${x.validFrom.slice(0, 10)} – ${x.validTo.slice(0, 10)}`); add('SHA-256', x.sha256.toUpperCase().replace(/(..)(?=.)/g, '$1:')); } }
  return { rows: rows.filter((r) => typeof r.value !== 'string' || r.value !== ''), certificateIds: [...certificateIds] };
}
