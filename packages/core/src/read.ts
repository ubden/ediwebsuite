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
import { scheduleFromEdifact, scheduleFromVda } from './model/schedule.ts';
import type { EdiReadOptions } from './model/schedule.ts';
import { shipmentFromEdifact, shipmentFromVda } from './model/shipment.ts';
import type { BusinessDocument } from './model/types.ts';
import { parseVda, vdaMessages } from './vda/index.ts';

export interface ReadOptions extends EdiReadOptions { charset?: string }

export interface ReadDocument {
  /** 4905, DELFOR, ... */
  type: string;
  title: L10n;
  /** D.04A, empty for VDA. */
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
}

const MAX_PLAIN_LINES = 2000;

export function readMessage(input: Uint8Array | string, options: ReadOptions = {}): ReadResult {
  const decoded = typeof input === 'string' ? { text: input, charset: 'text' } : decodeBytes(input, options.charset);
  const { text } = decoded;
  const format = detectFormat(text);
  const result: ReadResult = { format, charset: decoded.charset, text, issues: [], lines: [], documents: [], interchanges: [] };
  if ('declared' in decoded && decoded.declared) result.issues.push({ severity: 'info', code: 'file.charset', params: { declared: decoded.declared, charset: decoded.charset } });

  if (format === 'vda') {
    const r = parseVda(text, options.weekRule ? { weekRule: options.weekRule } : {});
    result.issues.push(...r.issues);
    result.lines = r.lines;
    result.documents = r.transmissions.map((t): ReadDocument => {
      // The customer writes 4905, 4908, 4915 and 4916, the supplier writes 4906 and 4913.
      const fromSupplier = t.message === '4913' || t.message === '4906';
      const customer = t.header?.values.customerNo?.trim(); const supplier = t.header?.values.supplierNo?.trim();
      const [sender, recipient] = fromSupplier ? [supplier, customer] : [customer, supplier];
      const schedule = scheduleFromVda(t, options.weekRule);
      return {
        type: t.message, title: vdaMessages[t.message].title, test: false, business: schedule ? [schedule] : [...shipmentFromVda(t), ...invoicesFromVda(t)],
        ...(t.header?.values.transmissionNew ? { ref: t.header.values.transmissionNew } : {}), ...(sender ? { sender } : {}), ...(recipient ? { recipient } : {}),
      };
    });
  } else if (format === 'edifact') {
    const r = readEdifact(text, options.weekRule ? { weekRule: options.weekRule } : {});
    result.issues.push(...r.issues);
    result.lines = r.lines;
    result.interchanges = r.interchanges;
    result.documents = r.messages.map((m): ReadDocument => {
      const business = [scheduleFromEdifact(m, options), shipmentFromEdifact(m, options), invoiceFromEdifact(m)].filter((x) => x !== undefined);
      const subset = vdaSubsets[m.message.association.slice(0, 4)];
      const acknowledgement = readAcknowledgement(m);
      const bgm = m.message.segments.find((s) => s.tag === 'BGM');
      return {
        type: m.message.type, title: messageTitles[m.message.type] ?? l(m.message.type), release: `${m.message.version}.${m.message.release}`, ref: bgm?.elements[1]?.[0] ?? m.message.ref,
        sender: m.interchange.sender.id, recipient: m.interchange.recipient.id, test: m.interchange.test, interchangeRef: m.interchange.ref, business,
        ...(subset ? { subset } : {}), ...(acknowledgement ? { acknowledgement } : {}),
      };
    });
    if (r.interchanges.some((i) => i.test)) result.issues.push({ severity: 'info', code: 'doc.test' });
  } else {
    result.issues.push(format === 'unknown' ? { severity: 'error', code: text.trim() === '' ? 'file.empty' : 'file.unknown' } : { severity: 'info', code: 'file.recognised-only', params: { format: format.toUpperCase() } });
    const separator = format === 'x12' ? text.trimStart()[105] ?? '~' : /\r\n|\n|\r/;
    result.lines = text.split(separator).filter((x) => x.trim() !== '').slice(0, MAX_PLAIN_LINES)
      .map((raw, i) => ({ line: i + 1, tag: format === 'x12' ? raw.trim().split(/[^A-Z0-9]/)[0] ?? '' : '', title: l(format === 'x12' ? 'Segment' : 'Satır|Line|Zeile'), depth: 0, raw: raw.trimEnd(), fields: [] }));
  }
  return result;
}
