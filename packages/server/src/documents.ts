/** Delivery note and transport document as PDF, from the same data as labels and despatch advice. */
import { allUnits, l } from '@webedi/core';
import type { HandlingUnit, L10n, Lang, Party, Shipment } from '@webedi/core';
import { fontFiles } from '@webedi/label/node';
import PDFDocument from 'pdfkit';
import { company, getSetting } from './context.ts';
import type { Ctx } from './context.ts';
import { rowsOf } from './master.ts';

const w: Record<string, L10n> = Object.fromEntries(`
note=İrsaliye / Sevk belgesi|Delivery note|Lieferschein
transport=Taşıma belgesi|Transport document|Transportbeleg
transportHint=İçerik VDA 4939 alanlarına göredir. Yerleşim VDA tarafından onaylanmış değildir.|The content follows the fields of VDA 4939. The layout is not approved by VDA.|Der Inhalt folgt den Feldern der VDA 4939. Das Layout ist nicht vom VDA freigegeben.
draft=TASLAK|DRAFT|ENTWURF
from=Gönderen|Sender|Absender
to=Teslim yeri|Ship to|Warenempfänger
customer=Müşteri|Customer|Kunde
supplierNo=Tedarikçi no|Supplier no.|Lieferantennr.
shipmentNo=Sevkiyat no|Shipment no.|Sendungsnr.
noteNo=İrsaliye no|Delivery note no.|Lieferscheinnr.
date=Tarih|Date|Datum
despatch=Çıkış|Despatch|Versand
arrival=Planlanan varış|Planned arrival|Geplante Ankunft
plant=Tesis|Plant|Werk
gate=Boşaltma noktası|Unloading point|Abladestelle
carrier=Nakliyeci|Carrier|Spediteur
truck=Araç / dorse|Truck / trailer|Lkw / Anhänger
order=Taşıma siparişi|Transport order|Transportauftrag
terms=Teslim şekli|Delivery terms|Lieferbedingung
gross=Brüt|Gross|Brutto
net=Net|Net|Netto
part=Müşteri parça no|Customer part no.|Sachnummer Kunde
ownPart=Parça no|Our part no.|Unsere Sachnr.
description=Tanım|Description|Bezeichnung
quantity=Miktar|Quantity|Menge
orderNo=Sipariş|Order|Bestellung
batch=Parti|Batch|Charge
origin=Menşe|Origin|Ursprung
packages=Ambalaj|Packaging|Packmittel
code=Kod|Code|Code
count=Adet|Count|Anzahl
size=Ölçü (mm)|Size (mm)|Maße (mm)
units=Yükleme birimleri|Loading units|Ladeeinheiten
serial=Etiket no|Label no.|Etikettnr.
content=İçerik|Content|Inhalt
sender=Gönderen (tarih, imza)|Sender (date, signature)|Absender (Datum, Unterschrift)
driver=Sürücü (tarih, imza)|Driver (date, signature)|Fahrer (Datum, Unterschrift)
receiver=Teslim alan (tarih, imza)|Received (date, signature)|Empfänger (Datum, Unterschrift)
page=Sayfa|Page|Seite`.trim().split('\n').map((r) => { const at = r.indexOf('='); return [r.slice(0, at), l(r.slice(at + 1))]; }));

type Pdf = InstanceType<typeof PDFDocument>;
interface Column { title: string; width: number; right?: boolean; bold?: boolean }

const left = 42; const right = 553; const bottom = 780; const gray = '#5b6472'; const lineColor = '#b9c0cb';
const localeOf = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE' } as const;

export function shipmentPdf(ctx: Ctx, s: Shipment, kind: 'delivery-note' | 'transport', lang: Lang, draft: boolean): Promise<Buffer> {
  const t = (key: string): string => w[key]![lang];
  const own = company(ctx);
  const n = (v: number | undefined, digits = 0): string => (v === undefined ? '' : v.toLocaleString(localeOf[lang], { maximumFractionDigits: 3, minimumFractionDigits: digits }));
  const day = (iso: string | undefined, time?: string): string => (iso ? [lang === 'en' ? iso : iso.split('-').reverse().join('.'), time].filter(Boolean).join(' ') : '');
  const pdf: Pdf = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, font: fontFiles.regular, info: { Title: `${t(kind === 'transport' ? 'transport' : 'note')} ${s.shipmentNo}` } });
  pdf.registerFont('regular', fontFiles.regular).registerFont('bold', fontFiles.bold);
  const text = (v: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: string; width?: number; right?: boolean; lines?: number } = {}): number => {
    pdf.font(o.bold ? 'bold' : 'regular').fontSize(o.size ?? 9).fillColor(o.color ?? '#101828');
    const width = o.width ?? right - x; const height = (o.lines ?? 1) * pdf.currentLineHeight(true);
    pdf.text(v, x, y, { width, align: o.right ? 'right' : 'left', height, ellipsis: true, lineBreak: (o.lines ?? 1) > 1 });
    return pdf.heightOfString(v || ' ', { width });
  };
  const label = (v: string, x: number, y: number): void => { text(v, x, y, { size: 7, color: gray, width: 160 }); };
  const rule = (y: number, color = lineColor, width = 0.6): void => { pdf.moveTo(left, y).lineTo(right, y).lineWidth(width).strokeColor(color).stroke(); };
  const address = (p: Party): string => [p.name, p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country].filter(Boolean).join('\n');

  let y = 40;
  const head = (): void => {
    text(own.name ?? '', left, 36, { size: 13, bold: true, width: 300 });
    text([own.street, [own.zip, own.city].filter(Boolean).join(' '), own.country].filter(Boolean).join(', '), left, 53, { size: 8, color: gray, width: 320 });
    text(t(kind === 'transport' ? 'transport' : 'note'), 340, 34, { size: 16, bold: true, right: true, width: right - 340 });
    text(kind === 'transport' ? s.shipmentNo : [...new Set(s.items.map((i) => i.deliveryNoteNo))].join(', '), 340, 54, { size: 10, right: true, width: right - 340 });
    if (draft) text(t('draft'), 250, 34, { size: 16, bold: true, color: '#c2410c', width: 100 });
    rule(74, '#101828', 1); y = 84;
  };
  const room = (height: number): void => { if (y + height > bottom) { pdf.addPage(); head(); } };
  const facts = (list: [string, string][], columns: number): void => {
    const width = (right - left) / columns;
    for (let i = 0; i < list.length; i += columns) {
      room(28);
      list.slice(i, i + columns).forEach(([k, v], c) => { label(t(k), left + c * width, y); text(v || '–', left + c * width, y + 9, { size: 9.5, width: width - 8 }); });
      y += 27;
    }
  };
  const table = (columns: Column[], rows: string[][]): void => {
    const header = (): void => { let x = left; for (const c of columns) { text(c.title, x, y, { size: 7.5, color: gray, width: c.width - 6, right: c.right ?? false }); x += c.width; } y += 12; rule(y); y += 4; };
    room(40); header();
    for (const r of rows) {
      if (y + 15 > bottom) { pdf.addPage(); head(); header(); }
      let x = left; columns.forEach((c, i) => { text(r[i] ?? '', x, y, { size: 9, width: c.width - 6, right: c.right ?? false, bold: c.bold ?? false }); x += c.width; });
      y += 15;
    }
    rule(y); y += 12;
  };
  const title = (v: string): void => { room(50); text(v, left, y, { size: 10.5, bold: true }); y += 17; };

  head();
  label(t('from'), left, y); label(t('to'), 300, y);
  const h1 = text(address(kind === 'transport' ? { ...s.shipFrom, ...(s.shipFrom.name ? {} : own) } : { ...s.customer }), left, y + 10, { size: 9.5, width: 240, lines: 5 });
  if (kind !== 'transport') { pdf.rect(left, y - 1, 200, 9).fill('#ffffff'); label(t('customer'), left, y); }
  const h2 = text(address(s.shipTo), 300, y + 10, { size: 9.5, width: 250, lines: 5 });
  y += Math.max(h1, h2, 36) + 20;
  facts([
    ['shipmentNo', s.shipmentNo], ['supplierNo', s.supplier.id ?? ''], ['plant', s.plant ?? ''], ['gate', s.unloadingPoint ?? ''],
    ['despatch', day(s.despatchDate, s.despatchTime)], ['arrival', day(s.arrivalDate, s.arrivalTime)], ['carrier', [s.carrier.name, s.carrier.id].filter(Boolean).join(' / ')], ['truck', [s.truckPlate, s.trailerPlate].filter(Boolean).join(' / ')],
    ['order', s.transportOrderNo ?? ''], ['terms', s.incoterm ?? ''], ['gross', s.grossKg === undefined ? '' : `${n(s.grossKg)} kg`], ['net', s.netKg === undefined ? '' : `${n(s.netKg)} kg`],
  ], 4);
  y += 4;

  if (kind === 'delivery-note') {
    const notes = [...new Set(s.items.map((i) => i.deliveryNoteNo))];
    for (const no of notes) {
      if (notes.length > 1) title(`${t('noteNo')} ${no}`);
      table([{ title: '#', width: 22 }, { title: t('part'), width: 110, bold: true }, { title: t('description'), width: 132 }, { title: t('ownPart'), width: 78 }, { title: t('orderNo'), width: 74 }, { title: t('batch'), width: 45 }, { title: t('quantity'), width: 50, right: true }],
        s.items.filter((i) => i.deliveryNoteNo === no).map((i) => [String(i.itemNo), i.customerPart, i.description ?? '', i.supplierPart ?? '', i.orderNo ?? '', i.batch ?? '', `${n(i.quantity)} ${i.unit}`]));
    }
  }
  // Every packaging code with its count: the driver and the empties account need it.
  const names = new Map(rowsOf(ctx, 'packagings').map((p) => [p.data.customerCode, p.data.name]));
  const counts = new Map<string, number>(); const add = (c: string | undefined, k: number): void => { if (c) counts.set(c, (counts.get(c) ?? 0) + k); };
  for (const u of allUnits(s.packages)) { add(u.packagingCustomer ?? u.packagingSupplier, 1); for (const a of u.auxiliary) add(a.customer ?? a.supplier, a.count); }
  if (counts.size > 0) {
    title(t('packages'));
    table([{ title: t('code'), width: 120, bold: true }, { title: t('description'), width: 300 }, { title: t('count'), width: 91, right: true }], [...counts].map(([c, k]) => [c, names.get(c) ?? '', n(k)]));
  }
  if (kind === 'transport' && s.packages.length > 0) {
    title(`${t('units')}: ${s.packages.length}`);
    const content = (u: HandlingUnit): string => { const sums = new Map<string, number>(); for (const x of allUnits([u])) if (x.item !== undefined) { const p = s.items[x.item]?.customerPart ?? ''; sums.set(p, (sums.get(p) ?? 0) + (x.quantity ?? 0)); } return [...sums].map(([p, q]) => `${p}: ${n(q)}`).join(', '); };
    table([{ title: t('serial'), width: 75, bold: true }, { title: t('code'), width: 80 }, { title: t('content'), width: 200 }, { title: t('size'), width: 96 }, { title: `${t('gross')} (kg)`, width: 60, right: true }],
      s.packages.map((u) => [u.serial, u.packagingCustomer ?? '', content(u), u.lengthMm ? `${u.lengthMm} × ${u.widthMm ?? ''} × ${u.heightMm ?? ''}` : '', n(u.grossKg)]));
  }
  const footer = getSetting<{ deliveryNoteText?: string }>(ctx, 'general').deliveryNoteText;
  if (kind === 'delivery-note' && footer) { room(40); y += text(footer, left, y, { size: 8.5, color: gray, lines: 6 }) + 8; }
  if (kind === 'transport') { room(24); text(t('transportHint'), left, y, { size: 7, color: gray }); y += 14; }
  room(64); y = Math.max(y + 34, bottom - 26);
  (['sender', 'driver', 'receiver'] as const).forEach((k, i) => { const x = left + i * 175; pdf.moveTo(x, y).lineTo(x + 155, y).lineWidth(0.6).strokeColor('#101828').stroke(); label(t(k), x, y + 4); });

  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i++) { pdf.switchToPage(i); text(`${t('page')} ${i + 1} / ${count}`, 400, 812, { size: 7.5, color: gray, right: true, width: right - 400 }); }
  return new Promise((ok, no) => { const parts: Buffer[] = []; pdf.on('data', (d: Buffer) => parts.push(d)).on('end', () => ok(Buffer.concat(parts))).on('error', no); pdf.end(); });
}
