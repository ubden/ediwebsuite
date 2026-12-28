/** One call for every file: finds the format, explains the lines, and gives the business documents. */
import { l } from './common.ts';
import type { ExplainedLine, Issue, L10n } from './common.ts';
import { readAcknowledgement } from './ack.ts';
import type { Acknowledgement } from './ack.ts';
import { decodeBytes } from './charset.ts';
import { detectFormat } from './detect.ts';
import type { FileFormat } from './detect.ts';
import { messageTitles, readEdifact, vdaSubsets } from './edifact/index.ts';
import type { Interchange } from './edifact/index.ts';
import { invoiceFromEdifact, invoicesFromVda } from './model/invoice.ts';
import { orderFromEdifact } from './model/order.ts';
import { remittanceFromEdifact } from './model/remittance.ts';
import { scheduleFromEdifact, scheduleFromVda } from './model/schedule.ts';
import type { EdiReadOptions } from './model/schedule.ts';
import { shipmentFromEdifact, shipmentFromVda } from './model/shipment.ts';
import { statusFromEdifact } from './model/status.ts';
import { stockFromEdifact } from './model/stock.ts';
import type { BusinessDocument } from './model/types.ts';
import { invoiceFromX12 } from './model/x12-invoice.ts';
import { scheduleFromX12 } from './model/x12-schedule.ts';
import { shipmentFromX12 } from './model/x12-shipment.ts';
import { parseVda, vdaMessages } from './vda/index.ts';
import { acknowledgementFromTa1, acknowledgementFromX12, readX12, x12SetTitles } from './x12/index.ts';
import type { X12Interchange } from './x12/index.ts';

export interface ReadOptions extends EdiReadOptions { charset?: string }

export interface ReadDocument {
  /** 4905, DELFOR, ... */
  type: string;
  title: L10n;
  /** D.04A or 004010, empty for VDA. */
  release?: string;
  /** VDA recommendation behind a subset code, such as VDA 4984. */
  subset?: string;
  ref?: string;
  /** How the two sides name themselves in the file. */
  sender?: string;
  recipient?: string;
  test: boolean;
  interchangeRef?: string;
  business: BusinessDocument[];
  acknowledgement?: Acknowledgement;
}

export interface ReadResult {
  format: FileFormat;
  charset: string;
  text: string;
  issues: Issue[];
  lines: ExplainedLine[];
  documents: ReadDocument[];
  interchanges: Interchange[];
  x12: X12Interchange[];
}

/** Segment and position of the number that names an X12 document. */
const x12Number: Record<string, [string, number][]> = { 830: [['BFR', 2], ['BFR', 3]], 862: [['BSS', 2]], 856: [['BSN', 2]], 810: [['BIG', 2]], 997: [['AK1', 2]], 824: [['BGN', 2]] };

const MAX_PLAIN_LINES = 2000;

export function readMessage(input: Uint8Array | string, options: ReadOptions = {}): ReadResult {
  const decoded = typeof input === 'string' ? { text: input, charset: 'text' } : decodeBytes(input, options.charset);
  const { text } = decoded;
  const format = detectFormat(text);
  const result: ReadResult = { format, charset: decoded.charset, text, issues: [], lines: [], documents: [], interchanges: [], x12: [] };
  if ('declared' in decoded && decoded.declared) result.issues.push({ severity: 'info', code: 'file.charset', params: { declared: decoded.declared, charset: decoded.charset } });

  if (format === 'vda') {
    const r = parseVda(text, options.weekRule ? { weekRule: options.weekRule } : {}); const own: Issue[] = [];
    result.issues.push(...r.issues);
    result.lines = r.lines;
    result.documents = r.transmissions.map((t): ReadDocument => {
      // The customer writes 4905, 4908, 4915 and 4916, the supplier writes 4906 and 4913.
      const fromSupplier = t.message === '4913' || t.message === '4906';
      const customer = t.header?.values.customerNo?.trim(); const supplier = t.header?.values.supplierNo?.trim();
      const [sender, recipient] = fromSupplier ? [supplier, customer] : [customer, supplier];
      const schedule = scheduleFromVda(t, options.weekRule, own);
      return {
        type: t.message, title: vdaMessages[t.message].title, test: false, business: schedule ? [schedule] : [...shipmentFromVda(t), ...invoicesFromVda(t)],
        ...(t.header?.values.transmissionNew ? { ref: t.header.values.transmissionNew } : {}), ...(sender ? { sender } : {}), ...(recipient ? { recipient } : {}),
      };
    });
    result.issues.push(...own);
  } else if (format === 'edifact') {
    const r = readEdifact(text, options.weekRule ? { weekRule: options.weekRule } : {}); const own: Issue[] = [];
    result.issues.push(...r.issues);
    result.lines = r.lines;
    result.interchanges = r.interchanges;
    result.documents = r.messages.map((m): ReadDocument => {
      const business = [scheduleFromEdifact(m, options, own), shipmentFromEdifact(m, options), invoiceFromEdifact(m), stockFromEdifact(m, own), statusFromEdifact(m, own), remittanceFromEdifact(m, own), orderFromEdifact(m, own)].filter((x) => x !== undefined);
      const subset = vdaSubsets[m.message.association.slice(0, 4)];
      const acknowledgement = readAcknowledgement(m);
      const bgm = m.message.segments.find((s) => s.tag === 'BGM');
      return {
        type: m.message.type, title: messageTitles[m.message.type] ?? l(m.message.type), release: `${m.message.version}.${m.message.release}`, ref: bgm?.elements[1]?.[0] ?? m.message.ref,
        sender: m.interchange.sender.id, recipient: m.interchange.recipient.id, test: m.interchange.test, interchangeRef: m.interchange.ref, business,
        ...(subset ? { subset } : {}), ...(acknowledgement ? { acknowledgement } : {}),
      };
    });
    result.issues.push(...own);
    if (r.interchanges.some((i) => i.test)) result.issues.push({ severity: 'info', code: 'doc.test' });
  } else if (format === 'x12') {
    const r = readX12(text); const own: Issue[] = [];
    result.issues = [...result.issues, ...r.issues];
    result.lines = r.lines;
    result.x12 = r.interchanges;
    const base = (i: X12Interchange): Pick<ReadDocument, 'test' | 'interchangeRef'> => ({ test: i.test, interchangeRef: i.ref });
    result.documents = [
      ...r.interchanges.flatMap((i) => i.answers.map((s): ReadDocument => {
        const acknowledgement = acknowledgementFromTa1(s);
        return { type: 'TA1', title: l('İletim alındısı|Interchange acknowledgement|Quittung des Datenaustauschs'), release: i.version, ref: acknowledgement.ref, sender: i.sender.id, recipient: i.recipient.id, ...base(i), business: [], acknowledgement };
      })),
      ...r.messages.map((m): ReadDocument => {
        const acknowledgement = acknowledgementFromX12(m); const value = (tag: string, at: number): string => m.set.segments.find((s) => s.tag === tag)?.elements[at - 1]?.[0]?.trim() ?? '';
        return {
          type: m.set.type, title: x12SetTitles[m.set.type] ?? l(m.set.type), release: m.set.version, ref: x12Number[m.set.type]?.map(([tag, at]) => value(tag, at)).find(Boolean) ?? m.set.ref, sender: m.interchange.sender.id, recipient: m.interchange.recipient.id,
          ...base(m.interchange), business: [scheduleFromX12(m, own), shipmentFromX12(m), invoiceFromX12(m)].filter((x) => x !== undefined), ...(acknowledgement ? { acknowledgement } : {}),
        };
      }),
    ];
    result.issues.push(...own);
    if (r.interchanges.some((i) => i.test)) result.issues.push({ severity: 'info', code: 'doc.test' });
  } else {
    result.issues.push(format === 'unknown' ? { severity: 'error', code: text.trim() === '' ? 'file.empty' : 'file.unknown' } : { severity: 'info', code: 'file.recognised-only', params: { format: format.toUpperCase() } });
    result.lines = text.split(/\r\n|\n|\r/).filter((x) => x.trim() !== '').slice(0, MAX_PLAIN_LINES)
      .map((raw, i) => ({ line: i + 1, tag: '', title: l('Satır|Line|Zeile'), depth: 0, raw: raw.trimEnd(), fields: [] }));
  }
  return result;
}
