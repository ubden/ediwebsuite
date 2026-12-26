/** Turns shipments and invoices into the file a partner wants. */
import { decodeBytes, encodeText, invoiceToInvoic, shipmentToDesadv, shipmentToVda4913, writeEdifact, writeVda } from '@webedi/core';
import type { DesadvRelease, EnvelopeInput, InvoicRelease, Invoice, Issue, Shipment } from '@webedi/core';
import { company, localNow, takeNumbers } from './context.ts';
import type { Ctx } from './context.ts';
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

export interface Built { bytes: Uint8Array; text: string; type: string; title: string; ref: string; interchangeRef?: string; format: 'vda' | 'edifact'; issues: Issue[] }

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
  const release = p.asnFormat.slice('desadv-'.length) as DesadvRelease;
  const ref = number(ctx, `interchange:${partner.id}`, take);
  const message = shipmentToDesadv(s, { release, ...(p.desadvSubset ? { association: p.desadvSubset } : {}), ...(p.pointOfUseLoc ? { pointOfUseLoc: p.pointOfUseLoc } : {}) });
  const w = writeEdifact(envelopeFor(ctx, p, ref), [message]);
  const e = encode(w.text, charset, false);
  return { bytes: e.bytes, text: decodeBytes(e.bytes, charset).text, type: 'DESADV', title: `DESADV D.${release}`, ref: s.documentNo ?? s.shipmentNo, interchangeRef: ref, format: 'edifact', issues: [...w.issues, ...e.issues] };
}

export function buildInvoice(ctx: Ctx, partner: Stored<Partner>, i: Invoice, take = true): Built {
  const p = partner.data;
  if (!p.invoiceFormat || p.invoiceFormat === 'none') throw new UserError('no-format', {}, 409);
  const release = p.invoiceFormat.slice('invoic-'.length) as InvoicRelease;
  const ref = number(ctx, `interchange:${partner.id}`, take);
  const w = writeEdifact(envelopeFor(ctx, p, ref), [invoiceToInvoic(i, { release, ...(p.invoicSubset ? { association: p.invoicSubset } : {}) })]);
  const e = encode(w.text, p.charset ?? 'iso-8859-1', false);
  return { bytes: e.bytes, text: decodeBytes(e.bytes, p.charset ?? 'iso-8859-1').text, type: 'INVOIC', title: `INVOIC D.${release}`, ref: i.no, interchangeRef: ref, format: 'edifact', issues: [...w.issues, ...e.issues] };
}
