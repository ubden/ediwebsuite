/** Turns shipments and invoices into the file a partner wants. */
import { decodeBytes, encodeText, invoiceTo810, invoiceToInvoic, itemKey, round3, shipmentTo856, shipmentToDesadv, shipmentToVda4913, writeEdifact, writeVda, writeX12 } from '@webedi/core';
import type { DesadvRelease, EnvelopeInput, InvoicRelease, Invoice, Issue, Shipment, X12EnvelopeInput, X12Party } from '@webedi/core';
import { shippedSoFar } from './callOffs.ts';
import { company, localNow, takeNumbers } from './context.ts';
import type { Company, Ctx } from './context.ts';
import type { Partner, Stored } from './master.ts';
import { UserError } from './texts.ts';

const unoOf: Record<string, string> = { 'us-ascii': 'UNOB', 'utf-8': 'UNOY', 'iso-8859-2': 'UNOD', 'iso-8859-9': 'UNOK' };

export function envelopeFor(ctx: Ctx, p: Partner, ref: string): EnvelopeInput {
  const own = company(ctx); const charset = p.charset ?? 'iso-8859-1';
  const { date, time } = localNow(ctx);
  const qualifier = (v: string | undefined): { qualifier?: string } => (v ? { qualifier: v } : {});
  return {
    charset: unoOf[charset] ?? 'UNOC', syntaxVersion: '3', date, time, ref,
    sender: { id: p.ownEdiId ?? own.ediId ?? own.odetteId ?? own.duns ?? '', ...qualifier(p.ownEdiId ? p.ownEdiQualifier : own.ediQualifier) },
    recipient: { id: p.partnerEdiId ?? p.customerId ?? '', ...qualifier(p.partnerEdiQualifier) },
    ...(p.application ? { application: p.application } : {}), ackRequested: p.ackRequested ?? false, test: p.test ?? false, lineBreaks: p.lineBreaks ?? true, una: p.una ?? true,
  };
}

/** X12 goes by the DUNS number (qualifier 01) unless the partner uses other IDs. */
export const ownX12Id = (own: Company, p: Partner | undefined): X12Party =>
  (p?.ownEdiId ? { id: p.ownEdiId, qualifier: p.ownEdiQualifier ?? 'ZZ' } : own.duns ? { id: own.duns, qualifier: '01' } : { id: own.ediId ?? own.odetteId ?? '', qualifier: 'ZZ' });
export function x12EnvelopeFor(ctx: Ctx, p: Partner, ref: string): X12EnvelopeInput {
  const { date, time } = localNow(ctx); const [element = '*', component = '>', terminator = '~'] = [...(p.x12Separators ?? '')];
  return {
    date, time, ref, sender: ownX12Id(company(ctx), p), version: p.x12Version ?? '004010', separators: { element, component, terminator }, ackRequested: p.ackRequested ?? false, test: p.test ?? false, lineBreaks: p.lineBreaks ?? true,
    recipient: p.partnerEdiId ? { id: p.partnerEdiId, qualifier: p.partnerEdiQualifier ?? 'ZZ' } : p.duns ? { id: p.duns, qualifier: '01' } : { id: p.customerId ?? '', qualifier: 'ZZ' },
    ...(p.x12OwnGroupId ? { groupSender: p.x12OwnGroupId } : {}), ...(p.x12PartnerGroupId ? { groupRecipient: p.x12PartnerGroupId } : {}),
  };
}

export interface Built { bytes: Uint8Array; text: string; type: string; title: string; ref: string; interchangeRef?: string; format: 'vda' | 'edifact' | 'x12'; issues: Issue[] }

function encode(text: string, charset: string, fixedWidth: boolean): { bytes: Uint8Array; issues: Issue[] } {
  const e = encodeText(text, charset, { fixedWidth });
  return { bytes: e.bytes, issues: e.replaced.length > 0 ? [{ severity: 'info', code: 'write.charset', params: { charset, chars: e.replaced.join(' ') } }] : [] };
}
/** `take: false` makes a preview without using up numbers. */
const number = (ctx: Ctx, name: string, take: boolean): string => (take ? takeNumbers(ctx, name)[0]! : ctx.db.get<{ next: number }>('SELECT next FROM ranges WHERE name = ?', name)?.next.toString() ?? '1');

export function buildAsn(ctx: Ctx, partner: Stored<Partner>, s: Shipment, take = true): Built {
  const p = partner.data; const charset = p.charset ?? 'iso-8859-1';
  if (p.asnFormat === '4913') {
    const n = Number(number(ctx, `transmission:4913:${partner.id}`, take));
    const w = writeVda('4913', shipmentToVda4913(s, { transmissionOld: n === 1 ? 0 : n - 1, transmissionNew: n }), { lineEnd: p.lineBreaks === false ? '' : '\r\n' });
    const e = encode(w.text, charset, true);
    return { bytes: e.bytes, text: decodeBytes(e.bytes, charset).text, type: '4913', title: 'VDA 4913', ref: s.shipmentNo, format: 'vda', issues: [...w.issues, ...e.issues] };
  }
  if (!p.asnFormat || p.asnFormat === 'none') throw new UserError('no-format', {}, 409);
  const ref = number(ctx, `interchange:${partner.id}`, take);
  if (p.asnFormat === 'x12-856') {
    // The counter after this shipment. A cancellation does not state one, it would no longer be true.
    const sums = new Map<string, number | undefined>();
    const shipped = s.items.map((i) => {
      const key = itemKey({ customerPart: i.customerPart, ...(s.plant ? { plant: s.plant } : {}), ...(s.unloadingPoint ? { unloadingPoint: s.unloadingPoint } : {}) });
      const before = sums.has(key) ? sums.get(key) : shippedSoFar(ctx, partner.id, key); const after = before === undefined ? undefined : round3(before + i.quantity);
      sums.set(key, after);
      return after;
    });
    const w = writeX12(x12EnvelopeFor(ctx, p, ref), [shipmentTo856(s, { ...(p.x12Hierarchy ? { hierarchy: p.x12Hierarchy } : {}), ...(p.x12Piece ? { piece: p.x12Piece } : {}), ...(p.x12Cumulative === false || s.documentFunction === '1' ? {} : { shipped }) })]);
    const e = encode(w.text, charset, false);
    return { bytes: e.bytes, text: decodeBytes(e.bytes, charset).text, type: '856', title: 'X12 856', ref: s.documentNo ?? s.shipmentNo, interchangeRef: ref, format: 'x12', issues: [...w.issues, ...e.issues] };
  }
  const release = p.asnFormat.slice('desadv-'.length) as DesadvRelease;
  const message = shipmentToDesadv(s, { release, ...(p.desadvSubset ? { association: p.desadvSubset } : {}), ...(p.pointOfUseLoc ? { pointOfUseLoc: p.pointOfUseLoc } : {}) });
  const w = writeEdifact(envelopeFor(ctx, p, ref), [message]);
  const e = encode(w.text, charset, false);
  return { bytes: e.bytes, text: decodeBytes(e.bytes, charset).text, type: 'DESADV', title: `DESADV D.${release}`, ref: s.documentNo ?? s.shipmentNo, interchangeRef: ref, format: 'edifact', issues: [...w.issues, ...e.issues] };
}

export function buildInvoice(ctx: Ctx, partner: Stored<Partner>, i: Invoice, take = true): Built {
  const p = partner.data;
  if (!p.invoiceFormat || p.invoiceFormat === 'none') throw new UserError('no-format', {}, 409);
  const ref = number(ctx, `interchange:${partner.id}`, take);
  if (p.invoiceFormat === 'x12-810') {
    const w = writeX12(x12EnvelopeFor(ctx, p, ref), [invoiceTo810(i, p.x12Piece ? { piece: p.x12Piece } : {})]);
    const e = encode(w.text, p.charset ?? 'iso-8859-1', false);
    return { bytes: e.bytes, text: decodeBytes(e.bytes, p.charset ?? 'iso-8859-1').text, type: '810', title: 'X12 810', ref: i.no, interchangeRef: ref, format: 'x12', issues: [...w.issues, ...e.issues] };
  }
  const release = p.invoiceFormat.slice('invoic-'.length) as InvoicRelease;
  const w = writeEdifact(envelopeFor(ctx, p, ref), [invoiceToInvoic(i, { release, ...(p.invoicSubset ? { association: p.invoicSubset } : {}) })]);
  const e = encode(w.text, p.charset ?? 'iso-8859-1', false);
  return { bytes: e.bytes, text: decodeBytes(e.bytes, p.charset ?? 'iso-8859-1').text, type: 'INVOIC', title: `INVOIC D.${release}`, ref: i.no, interchangeRef: ref, format: 'edifact', issues: [...w.issues, ...e.issues] };
}
