/**
 * Message structures. A tag alone is mandatory and occurs once, 'C5' / 'M35' give status and maximum, brackets are a
 * segment group whose first segment is the trigger. Group numbers are counted while reading, because they differ
 * between directories: always address a group by its trigger, never by its number.
 * D.96A trees were compared with an independent data set, see docs/research/edifact.md for the others.
 */
export interface SegNode { kind: 'seg'; tag: string; min: 0 | 1; max: number }
export interface GroupNode { kind: 'group'; tag: string; no: number; min: 0 | 1; max: number; children: TreeNode[] }
export type TreeNode = SegNode | GroupNode;
export interface MessageTree {
  type: string;
  release: string;
  children: TreeNode[];
  /** true = taken from a subset guide, the full directory may allow more. */
  partial: boolean;
  groupCount: number;
}

const party = 'C5[CTA, COM C5]';
const header = 'UNH, BGM';
const orderLines = (gin: string, ajt: string, rff: string, nad = 'C99'): string => `C200000[LIN, PIA C25, IMD C99, MEA C5, QTY C10, PCD C5,
  ALI C5, DTM C35, MOA C10, GIN C1000, GIR C1000, QVR C1, DOC C5, PAI C1, FTX C99, C999[CCI, CAV C10, MEA C10],
  C10[PAT, DTM C5, PCD C1, MOA C1], ${ajt} C25[PRI, CUX C1, APR C1, RNG C1, DTM C5], ${rff}[RFF, DTM C5],
  C10[PAC, MEA C5, QTY C5, DTM C5, C1[RFF, DTM C5], C5[PCI, RFF C1, DTM C5, ${gin}]], C9999[LOC, QTY C1, DTM C5],
  C10[TAX, MOA C1, LOC C5], ${nad}[NAD, LOC C5, C5[RFF, DTM C5], C5[DOC, DTM C5], ${party}],
  C99[ALC, ALI C5, DTM C5, C1[QTY, RNG C1], C1[PCD, RNG C1], C2[MOA, RNG C1], C1[RTE, RNG C1], C5[TAX, MOA C1]],
  C10[TDT, C10[LOC, DTM C5]], C5[TOD, LOC C2], C10[EQD, HAN C5, MEA C5, FTX C5], C100[SCC, FTX C5, RFF C5, C10[QTY, DTM C5]],
  C100[RCS, RFF C5, DTM C5, FTX C5], C10[STG, C3[QTY, MOA C1]]]`;
/** The answer and the change carry reasons (AJT). The change allows fewer package numbers and parties per line. */
const order = (ajt: boolean, change = false): string => `${header}, DTM M35, PAI C1, ALI C5, IMD C1, FTX C99, C10[RFF, DTM C5], ${ajt ? 'C1[AJT, FTX C5],' : ''}
  C99[NAD, LOC C25, FII C5, C10[RFF, DTM C5], C5[DOC, DTM C5], ${party}], C5[TAX, MOA C1, LOC C5], C5[CUX, PCD C5, DTM C5],
  C10[PAT, DTM C5, PCD C1, MOA C1], C10[TDT, C10[LOC, DTM C5]], C5[TOD, LOC C2],
  C10[PAC, MEA C5, C5[PCI, RFF C1, DTM C5, ${ajt && !change ? 'GIN C99' : 'GIN C10'}]], C10[EQD, HAN C5, MEA C5, FTX C5],
  C10[SCC, FTX C5, RFF C5, C10[QTY, DTM C5]], C25[APR, DTM C5, RNG C1],
  C15[ALC, ALI C5, DTM C5, C1[QTY, RNG C1], C1[PCD, RNG C1], C2[MOA, RNG C1], C1[RTE, RNG C1], C5[TAX, MOA C1]],
  C100[RCS, RFF C5, DTM C5, FTX C5], ${orderLines(ajt && !change ? 'GIN C99' : 'GIN C10', ajt ? 'C1[AJT, FTX C5],' : '', ajt ? 'C999' : 'C10', change ? 'C10' : 'C99')},
  UNS, MOA C12, CNT C10, C10[ALC, ALI C1, MOA M2], UNT`;

const invoiceAlc = 'C1[QTY, RNG C1], C1[PCD, RNG C1], C2[MOA, RNG C1], C1[RTE, RNG C1], C5[TAX, MOA C1]';
/** old = limits of D.96A, which later directories raised. */
const invoice = (o: { old?: boolean; head: string; eqd: string; pay: string; lineHead: string; lineEnd: string; line: string }): string => `${header}, DTM M35, PAI C1, ALI C5,
  IMD C1, FTX ${o.old ? 'C10' : 'C99'}, ${o.head} C99[RFF, DTM C5],
  C99[NAD, LOC C25, FII C5, C9999[RFF, DTM C5], C5[DOC, DTM C5], ${party}], C5[TAX, MOA C1, LOC C5], C5[CUX, DTM C5],
  C10[${o.pay}, DTM C5, PCD C1, MOA C1, PAI C1, FII C1], C10[TDT, C10[LOC, DTM C5], C9999[RFF, DTM C5]], C5[TOD, LOC C2], ${o.eqd}
  C1000[PAC, MEA C5, C5[PCI, RFF C1, DTM C5, GIN C5]], C9999[ALC, ALI C5, C5[RFF, DTM C5], ${invoiceAlc}],
  C100[RCS, RFF C5, DTM C5, FTX C5], C1[AJT, FTX C5], C1[INP, FTX C5],
  C9999999[LIN, PIA C25, ${o.lineHead}, MEA C5, QTY C5, PCD C1, ALI C5, DTM C35, GIN C1000, GIR C1000, QVR C1, EQD C1, FTX ${o.old ? 'C5' : 'C99'},
    ${o.line} ${o.old ? 'C5' : 'C99'}[MOA, CUX C1], C10[${o.pay}, DTM C5, PCD C1, MOA C1], C25[PRI, APR C1, RNG C1, DTM C5], C10[RFF, DTM C5],
    C10[PAC, MEA C10, C10[PCI, RFF C1, DTM C5, GIN C10]], C9999[LOC, QTY C100, DTM C5], C99[TAX, MOA C1, LOC C5],
    ${o.old ? 'C20' : 'C99'}[NAD, LOC C5, C5[RFF, DTM C5], C5[DOC, DTM C5], ${party}], ${o.old ? 'C15' : 'C30'}[ALC, ALI C5, DTM C5, ${invoiceAlc}],
    C10[TDT, C10[LOC, DTM C5]], C5[TOD, LOC C2], C100[RCS, RFF C5, DTM C5, FTX C5]${o.lineEnd}],
  UNS, CNT C10, M100[MOA, C1[RFF, DTM C5]], C10[TAX, MOA ${o.old ? 'C2' : 'C9'}], C15[ALC, ALI C1, MOA C2${o.old ? '' : ', FTX C1'}], UNT`;

const desadvHead = (rff: string, nad: string, nadRff: string, extra: string, tmd: string): string => `${header}, DTM C10, ALI C5, MEA C5, MOA C5, ${extra}
  ${rff}, ${nad}[NAD, LOC C10, ${nadRff}, C10[CTA, COM C5]], C10[TOD, LOC C5, FTX C5], C10[TDT, PCD C6, ${tmd} C10[LOC, DTM C10]],
  C10[EQD, MEA C5, SEL C25, EQA C5, C10[HAN, FTX C10]]`;
const desadvLineNew = (efi: string): string => `C9999[LIN, PIA C10, IMD C25, MEA C10, QTY C10, ALI C10, GIN C100, GIR C100, DLM C100, DTM C5, NAD C99, TDT C1,
    TMD C1, HAN C20, FTX C99, MOA C5, PAC C9, C99[RFF, NAD C1, CTA C1, DTM C1], C10[DGS, QTY C1, FTX C5],
    C100[LOC, NAD C1, DTM C1, QTY C10], C1000[SGP, QTY C10],
    C9999[PCI, DTM C5, MEA C10, QTY C1, C10[GIN, DLM C100], C10[HAN, FTX C5, GIN C1000]], C10[QVR, DTM C5]${efi}]`;
const desadvPacNew = `C9999[PAC, MEA C10, QTY C10, C10[HAN, FTX C10], C1000[PCI, RFF C1, DTM C5, C99[GIR, DTM C5], C99[GIN, DLM C10],
    C99[COD, MEA C9, QTY C9, PCD C9]]]`;
const EFI = 'C99[EFI, CED C99, COM C9, RFF C9, DTM C9, QTY C9]';
const desadvOld = (line: string, rff: string): string => `C9999[CPS, FTX C5,
  C9999[PAC, MEA C10, QTY C10, C10[HAN, FTX C10], C1000[PCI, RFF C1, DTM C5, GIR C99, C99[GIN, DLM C10]]],
  C9999[LIN, PIA C10, IMD C25, MEA C10, QTY C10, ALI C10, GIN C100, GIR C100, DLM C100, DTM C5, ${line} MOA C5, ${rff},
    C10[DGS, QTY C1, FTX C5], C100[LOC, NAD C1, DTM C1, QTY C10], C1000[SGP, QTY C10],
    C9999[PCI, DTM C5, MEA C10, QTY C1, C10[GIN, DLM C100], C10[HAN, FTX C5, GIN C1000]], C10[QVR, DTM C5]]], CNT C5, UNT`;

const CDI = 'C10[CDI, INP C5]';

/** tax = tax below a deduction, since D.01B. */
const remittance = (o: { ftx: string; info: string; nad: string; docs: string; tax?: boolean; end: string }): string => {
  const reasons = (max: string, more: string): string => `${max}[AJT, MOA C1, RFF C1, FTX C5${o.tax ? `${more}, C9[TAX, MOA C9]` : ''}]`;
  return `${header}, DTM M5, RFF C5, FII C5, PAI C1, FTX ${o.ftx}, ${o.info} C99[NAD, ${o.nad} ${party}], C5[CUX, DTM C1],
  ${o.docs}[DOC, MOA M5, DTM C5, RFF C5, NAD C2, C5[CUX, DTM C1], ${reasons('C100', ', QTY C9')}, C5[INP, FTX C5],
    C9999[DLI, MOA C5, PIA C5, DTM C5, C5[CUX, DTM C1], ${reasons('C10', '')}]], UNS, ${o.end}, UNT`;
};
/** In D.96A a quantity opens the group of a stock line, since D.97A the segment INV does. */
const stock = (o: { ftx?: boolean; lin: string; contact?: string; open: string; gir?: string; text?: string }): string => `${header}, ${o.ftx ? 'FTX C99,' : ''} DTM M10, C10[RFF, DTM C1],
  C20[NAD, LOC C5, ${o.ftx ? 'C99' : 'C10'}[RFF, DTM C1], C10[CTA, COM C5]], C5[CUX, DTM C1], C9999[CPS, C999[PAC, PCI C1000, C9999[QTY, GIN C9999, DTM C5]]],
  ${o.lin}[LIN, PIA C10, IMD C10, ${o.ftx ? 'NAD C1,' : ''} MEA C10, ALI C10, LOC C5, DTM C5, ${o.ftx ? 'FTX C99,' : ''} C10[RFF, DTM C1], ${o.contact ?? ''}
    C9999[${o.open}, GIN C9999, LOC C5, DTM C5, STS C9, ${o.text ?? ''} C5[NAD, LOC C1], C5[PRI, CUX C1, DTM C1], C10[RFF, DTM C1],
      C9999[CPS, C9999[PAC, MEA C10, QTY C10, C9999[PCI, RFF C1, DTM C5, GIN C9999${o.gir ?? ''}]]]]], UNT`;
const statusHead = `${header}, DTM C9, TSR C1, C9[NAD, C9[CTA, COM C9]], C9[RFF, DTM C1], LOC C9, FTX C9, CNT C9`;
const goods = 'C99[MEA, EQN C1], C99[DIM, EQN C1]';
const statusOld = (eqd: string, gid: string): string => `${statusHead}, C999[CNI, LOC C9, CNT C9, M99[STS, RFF C9, DTM C9, DOC C1, FTX C9, NAD C9, LOC C1, PCI C99,
  C99[TDT, RFF C9, LOC C9, DTM C9], C99[EQD, MEA C9, DIM C9, SEL C9, ${eqd} C99[EQA, SEL C9]], C99[GID, HAN C9, ${gid} ${goods}, C99[PCI, GIN C9]]]], UNT`;
const statusPlace = 'C9[LOC, DTM C9]';
const statusEqd = (place: string): string => `MEA C9, DIM C9, SEL C9, RFF C9, TPL C9, TMD C1, ${place ? `${place}, ` : ''}C99[EQA, SEL C9${place ? `, ${place}` : ''}]`;
const statusNew = (o: { before?: string; place: string; text: string; gid: string }): string => `${statusHead}, ${o.before ?? ''} C99999[CNI, LOC C9, CNT C9, M99[STS, RFF C999, DTM C9, DOC C1, ${o.text}
  C9[NAD, C9[CTA, COM C9]], LOC C1, PCI C99, C99[TDT, DTM C9, RFF C9, ${statusPlace}], C99[EQD, ${statusEqd(o.place)}], ${o.gid}]], UNT`;

const sources: Record<string, string> = {
  'DELFOR 96A': `${header}, DTM M10, C10[RFF, DTM C1], C20[NAD, LOC C10, ${party}], UNS,
    C500[NAD, LOC C10, FTX C5, C10[DOC, DTM C10], ${party}, C10[TDT, DTM C5],
      C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C100, GIR C100, LOC C100, DTM C5, FTX C5, ${party}, C10[RFF, DTM C1],
        C10[TDT, DTM C5], C200[QTY, SCC C1, DTM C2, C10[RFF, DTM C1]],
        C50[PAC, MEA C10, QTY C5, DTM C5, C10[PCI, GIN C10], C10[QVR, DTM C5, C10[RFF, DTM C1]]]]],
    C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C100, GIR C100, DTM C5, FTX C5, C10[RFF, DTM C1],
      C50[QTY, SCC C1, DTM C2, C10[RFF, DTM C1]], C10[PAC, MEA C10, QTY C5, DTM C5, C10[PCI, GIN C10]],
      C500[NAD, LOC C10, FTX C5, C10[DOC, DTM C1], ${party}, C50[QTY, SCC C1, DTM C2, C10[RFF, DTM C1]],
        C10[QVR, DTM C5, C10[RFF, DTM C1]], C10[TDT, DTM C5]]],
    UNS, CNT C5, FTX C5, UNT`,
  'DELFOR 97A': `${header}, DTM M10, FTX C5, C10[RFF, DTM C1], C99[NAD, C10[RFF, DTM C1], ${party}], C10[TDT, DTM C5],
    C9999[GIS, C1[NAD, LOC C10, FTX C5, C10[RFF, DTM C1], C10[DOC, DTM C10], ${party}, C10[TDT, DTM C5]],
      C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C999, GIR C999, LOC C999, DTM C5, FTX C5, C10[RFF, DTM C1],
        C10[TDT, DTM C5], C10[QTY, DTM C2, C10[RFF, DTM C1]], C999[SCC, C999[QTY, DTM C2, C10[RFF, DTM C1]]],
        C99[PAC, MEA C10, QTY C5, DTM C5, C10[PCI, GIN C10]],
        C999[NAD, LOC C10, FTX C5, C10[DOC, DTM C1], ${party}, C10[QTY, DTM C2, C10[RFF, DTM C1]],
          M999[SCC, M999[QTY, DTM C2, C10[RFF, DTM C1]]], C10[TDT, DTM C5]]]], UNT`,
  'DELFOR 04A': `${header}, DTM M10, FTX C5, C99[RFF, DTM C9], C99[NAD, C99[RFF, DTM C5], ${party}], C10[TDT, DTM C5],
    C9999[GEI, C1[NAD, LOC C10, FTX C5, C99[RFF, DTM C9], C10[DOC, DTM C10], ${party}, C10[TDT, DTM C5]],
      C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C999, GIR C999, LOC C999, DTM C9, FTX C5, C99[RFF, DTM C9],
        C9[CTA, COM C9], C10[TDT, TMD C1, DTM C5], C99[QTY, DTM C2, C99[RFF, DTM C9]],
        C999[SCC, C999[QTY, DTM C9, C99[RFF, DTM C9]]], C99[PAC, MEA C10, QTY C5, DTM C5, C10[PCI, GIN C10]],
        C999[NAD, LOC C10, FTX C5, C10[DOC, DTM C1], ${party}, C10[QTY, DTM C2, C99[RFF, DTM C9]],
          M999[SCC, M999[QTY, DTM C2, C99[RFF, DTM C9]]], C10[TDT, DTM C5]], C9[PRI, CUX C1, DTM C9]]], UNT`,
  'DELJIT 96A': `${header}, DTM M10, C10[RFF, DTM C1], C20[NAD, LOC C10, FTX C5, ${party}],
    M9999[SEQ, DTM C5, GIR C99, LOC C5, C5[PAC, C999[PCI, GIN C10]],
      C9999[LIN, PIA C10, IMD C10, ALI C5, GIR C5, TDT C5, FTX C5, PAC C5, DTM C5, C5[RFF, DTM C1], C5[LOC, ${party}],
        C100[QTY, SCC C1, DTM C2, C5[RFF, DTM C1]]]], FTX C5, UNT`,
  'DELJIT 97A': `${header}, DTM M10, FTX C5, C10[RFF, DTM C1], C20[NAD, LOC C10, FTX C5, ${party}],
    M9999[SEQ, DTM C5, GIR C99, LOC C5, C5[PAC, C999[PCI, GIN C10]],
      C9999[LIN, PIA C10, IMD C10, ALI C5, GIR C5, TDT C5, FTX C5, PAC C5, DTM C5, C5[RFF, DTM C1], C5[LOC, ${party}],
        C100[QTY, SCC C1, DTM C2, C5[RFF, DTM C1]]]], UNT`,
  'DELJIT 04A': `${header}, DTM M10, FTX C5, C10[RFF, DTM C1], C20[NAD, LOC C10, FTX C5, ${party}],
    M9999[SEQ, DTM C5, GIR C99, LOC C5, C5[PAC, C999[PCI, GIN C10]],
      C9999[LIN, PIA C10, IMD C99, ALI C5, GIR C5, FTX C5, PAC C99, DTM C9, C9[RFF, DTM C1], C9[TDT, TMD C1],
        C99[LOC, ${party}], C999[QTY, SCC C1, DTM C9, C99[RFF, DTM C1]], C9[PRI, CUX C1, DTM C9]]], UNT`,
  // Read from the subset in VDA 4985 part 2 v3.1 and VDA 4986 part 2 v3.0
  'DELJIT 18A*': `${header}, DTM M10, FTX C5, C10[RFF, DTM C1], C20[NAD, LOC C10, FTX C5, C10[RFF, DTM C1], ${party}],
    M9999[SEQ, DTM C9, GIR C99, LOC C9, FTX C9, C9[RFF, DTM C1], C9[PAC, C999[PCI, RFF C1, DTM C5, GIN C10]],
      C9999[LIN, PIA C10, IMD C99, ALI C5, GIR C9, FTX C5, PAC C99, DTM C9, C9[RFF, DTM C1], C9[TDT, TMD C1],
        C99[LOC, ${party}], C999[QTY, SCC C1, DTM C9, C99[RFF, DTM C1]], C9[PRI, CUX C1, DTM C9]]], UNT`,
  'DESADV 96A': `${desadvHead('C10[RFF, DTM C1]', 'C10', 'C10[RFF, DTM C1]', '', '')}, ${desadvOld('FTX C5,', 'C10[RFF, DTM C1]')}`,
  'DESADV 97A': `${desadvHead('C10[RFF, DTM C1]', 'C10', 'C10[RFF, DTM C1]', '', '')}, ${desadvOld('NAD C5, TDT C1, HAN C20, FTX C99,', 'C99[RFF, NAD C1, CTA C1, DTM C1]')}`,
  'DESADV 07A': `${desadvHead('C99[RFF, DTM C9]', 'C99', 'C99[RFF, DTM C99]', 'CUX C9,', 'TMD C1,')},
    C9999[CPS, FTX C5, QVR C9, ${desadvPacNew}, ${desadvLineNew('')}], CNT C5, UNT`,
  'DESADV 20B': `${desadvHead('C99[RFF, DTM C9]', 'C99', 'C99[RFF, DTM C99]', 'CUX C9,', 'TMD C1,')}, ${EFI},
    C9999[CPS, FTX C5, QVR C9, ${desadvPacNew}, ${EFI}, ${desadvLineNew(`, ${EFI}`)}], CNT C5, UNT`,
  'INVOIC 96A': invoice({ old: true, head: '', eqd: '', pay: 'PAT', lineHead: 'IMD C10', line: '', lineEnd: '' }),
  'INVOIC 97A': invoice({ head: 'LOC C10, GIS C10, DGS C1,', eqd: '', pay: 'PAT', lineHead: 'IMD C10', line: 'DGS C1,', lineEnd: ', C10[GIS, RFF C1, DTM C5, GIR C5, LOC C2, MEA C5, QTY C2, FTX C5, MOA C2]' }),
  'INVOIC 01B': invoice({ head: 'LOC C10, GIS C10, DGS C1, GIR C10,', eqd: 'C1000[EQD, SEL C9],', pay: 'PAT', lineHead: 'PGI C99, IMD C99', line: 'DGS C1,', lineEnd: ', C10[GIS, RFF C1, DTM C5, GIR C5, LOC C2, MEA C5, QTY C2, FTX C5, MOA C2]' }),
  'INVOIC 07A': invoice({ head: 'LOC C10, GEI C10, DGS C1, GIR C10,', eqd: 'C1000[EQD, SEL C9],', pay: 'PYT', lineHead: 'PGI C99, IMD C99', line: 'DGS C1,', lineEnd: ', C999[GEI, RFF C1, DTM C5, GIR C5, LOC C2, MEA C5, QTY C2, FTX C5, MOA C2]' }),
  'ORDERS 96A': order(false),
  'ORDRSP 96A': order(true),
  'ORDCHG 96A': order(true, true),
  'REMADV 96A': remittance({ ftx: 'C5', info: '', nad: '', docs: 'C9999', end: 'MOA M5' }),
  'REMADV 97A': remittance({ ftx: 'C5', info: 'GIS C5,', nad: '', docs: 'C9999', end: 'MOA M9' }),
  'REMADV 01B': remittance({ ftx: 'C99', info: 'GIS C5,', nad: 'C9[RFF, DTM C9],', docs: 'C99999', tax: true, end: 'MOA M99, C99[ALC, MOA C9]' }),
  'REMADV 03A': remittance({ ftx: 'C99', info: 'GEI C5,', nad: 'C9[RFF, DTM C9],', docs: 'C99999', tax: true, end: 'MOA M99, C99[ALC, MOA C9]' }),
  'INVRPT 96A': stock({ lin: 'C9999', open: 'QTY, INV C1' }),
  'INVRPT 97A': stock({ ftx: true, lin: 'C9999', open: 'INV, QTY' }),
  'INVRPT 01B': stock({ ftx: true, lin: 'C99999', open: 'INV, QTY', gir: ', C99[GIR, DTM C5]' }),
  'INVRPT 07A': stock({ ftx: true, lin: 'C99999', contact: 'C1[CTA, COM C9],', open: 'INV, QTY M9', gir: ', C99[GIR, DTM C5]', text: 'FTX C9,' }),
  'IFTSTA 96A': statusOld('', ''),
  'IFTSTA 97A': statusOld('TPL C9,', 'SGP C99, DGS C9, FTX C9,'),
  'IFTSTA 01B': statusNew({ place: '', text: 'FTX C9,', gid: `C99[GID, HAN C9, SGP C99, DGS C9, FTX C9, ${goods}, C99[PCI, GIN C9]]` }),
  'IFTSTA 07A': statusNew({ place: statusPlace, text: 'FTX C9,', gid: `C99[GID, HAN C9, SGP C99, DGS C9, FTX C9, GDS C9, LOC C9, QTY C9, ${goods}, C99[PCI, GIN C9999], C9[RFF, DTM C9]]` }),
  'IFTSTA 16A': statusNew({
    before: `C99999[EQD, NAD C9, DTM C9, FTX C9, MEA C9, DIM C9, SEL C9, RFF C9, TPL C9, TMD C1, C9[DGS, FTX C9], ${statusPlace}, C99[STS, LOC C1, DTM C1],
      C99[EQA, SEL C9, ${statusPlace}], C99[TDT, DTM C9, RFF C9, ${statusPlace}], C1[TMP, RNG C1], C9[DAM, COD C9]],`,
    place: statusPlace, text: `MOA C9, ${EFI},`,
    gid: `C9999[GID, HAN C9, SGP C99, DGS C9, FTX C9, GDS C9, LOC C9, QTY C9, ${goods}, C9[RFF, DTM C9], C99[PCI, GIN C9999]]`,
  }),
  'RECADV 96A': `${header}, DTM M10, ALI C5, C10[RFF, DTM C1], C10[DOC, ${CDI}], M10[NAD, LOC C10, C10[RFF, DTM C1], C10[CTA, COM C5]],
    C10[TOD, ${CDI}, C10[LOC, CDI C10]], C10[TDT, DTM C10, CDI C10], C9999[EQD, ${CDI}, C25[SEL, CDI M10], C10[EQA, ${CDI}]],
    C9999[CPS, C9999[PAC, QVR C1, C999[PCI, RFF C1, ${CDI}, C999[GIN, ${CDI}]]],
      C9999[LIN, PIA C10, IMD C25, QTY C10, QVR C10, DTM C5, ${CDI}, C10[DOC, ${CDI}], C99[GIN, ${CDI}], C10[RFF, DTM C1],
        C9999[PCI, QTY C1, QVR C1, ${CDI}, C10[GIN, ${CDI}]]]], CNT C1, UNT`,
  'APERAK 96A': `${header}, DTM C9, FTX C9, CNT C9, C9[RFF, DTM C9], C9[NAD, CTA C9, COM C9], C999[ERC, FTX C1, C1[RFF, FTX C9]], UNT`,
  'CONTRL 3': `UNH, UCI, C999999[UCM, C999[UCS, UCD C99]], C999999[UCF, C999999[UCM, C999[UCS, UCD C99]]], UNT`,
};

function parseTree(key: string, text: string): MessageTree {
  const tokens = text.match(/[A-Z]{3}|[CM]\d+|[[\],]/g) ?? [];
  let at = 0; let no = 0;
  const list = (end: string | undefined): TreeNode[] => {
    const out: TreeNode[] = [];
    while (at < tokens.length && tokens[at] !== end) {
      const t = tokens[at++]!;
      if (t === ',') continue;
      const occ = /^([CM])(\d+)$/.exec(t);
      if (occ) {
        if (tokens[at++] !== '[') throw new Error(`Bad tree ${key} near ${t}`);
        const own = ++no;
        const children = list(']');
        at++;
        out.push({ kind: 'group', tag: (children[0] as SegNode).tag, no: own, min: occ[1] === 'M' ? 1 : 0, max: Number(occ[2]), children });
        continue;
      }
      const next = /^([CM])(\d+)$/.exec(tokens[at] ?? '');
      if (next && tokens[at + 1] !== '[') { at++; out.push({ kind: 'seg', tag: t, min: next[1] === 'M' ? 1 : 0, max: Number(next[2]) }); }
      else out.push({ kind: 'seg', tag: t, min: 1, max: 1 });
    }
    return out;
  };
  const children = list(undefined);
  const [type = '', rel = ''] = key.split(' ');
  return { type, release: rel.replace('*', ''), partial: rel.endsWith('*'), children, groupCount: no };
}

export const messageTrees: Record<string, MessageTree> = Object.fromEntries(
  Object.entries(sources).map(([key, text]) => [key.replace('*', ''), parseTree(key, text)]),
);

/** Order of the releases: 96A before 04A. */
export const rank = (release: string): number => {
  const m = /^(\d{2})([A-Z])?$/.exec(release);
  if (!m) return Number(release) || 0;
  const y = Number(m[1]);
  return (y >= 80 ? 1900 + y : 2000 + y) * 10 + (m[2] ? m[2].charCodeAt(0) - 64 : 0);
};

/** These structures did not change up to the later release, as the data set shows. */
const sameUntil: Record<string, string> = { 'REMADV 03A': '20B', 'INVRPT 01B': '03A', 'INVRPT 07A': '20B' };

/** Exact tree, or the nearest older one, or the oldest known. exact tells which case it was. */
export function findTree(type: string, release: string): { tree: MessageTree; exact: boolean } | undefined {
  if (type === 'CONTRL') return { tree: messageTrees['CONTRL 3']!, exact: true };
  const all = Object.values(messageTrees).filter((t) => t.type === type).sort((a, b) => rank(a.release) - rank(b.release));
  if (all.length === 0) return undefined;
  const wanted = rank(release);
  const tree = all.filter((t) => rank(t.release) <= wanted).at(-1) ?? all[0]!;
  const until = sameUntil[`${type} ${tree.release}`];
  return { tree, exact: tree.release === release || (until !== undefined && rank(tree.release) <= wanted && wanted <= rank(until)) };
}
