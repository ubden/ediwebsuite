/**
 * Structures of the supported transaction sets, version 004010. A tag alone is optional and occurs once, '!' makes it
 * mandatory, '*12' gives the maximum, '*' alone means any number. Brackets are a loop, the tag before them starts it.
 */
import type { GroupNode, SegNode, TreeNode } from '../edifact/trees.ts';

export interface SetTree { type: string; children: TreeNode[] }

const name = 'N2*2 N3*2 N4 REF*12 PER*3 FOB';
const nameTax = 'N2*2 N3*2 N4 REF*12 PER*3 DMG';
const codes = 'LQ!*100';

const sources: Record<string, string> = {
  830: `ST! BFR! XPO* CUR REF*12 PER*3 TAX*3 FOB CTP*25 SAC*25 CSH ITD*2 DTM*10 PID*200 MEA*40 PWK*25 PKG*25 TD1*2 TD5*12 TD3*12 TD4*5 MAN*10
    N1*200[${name}] LM*[${codes}]
    LIN!*[UIT DTM*10 CUR PO3*25 CTP*25 PID*1000 MEA*40 PWK*25 PKG*25 PO4 PRS REF*12 PER*3 SAC*25 ITD*2 TAX*3 FOB LDT*12 QTY* ATH*20 TD1 TD5*12 TD3*12 TD4*5 MAN*10 DD*10
      SLN*100[PID*1000 NM1*10] N1*200[${name}] LM*[${codes}] FST*[QTY* SDQ*50 LM*[${codes}]] SDP*260[FST*260] SHP*25[REF*5]]
    CTT SE!`,
  862: `ST! BSS! DTM*10 N1*200[${name}]
    LIN!*10000[UIT! PKG* PO4* PRS QTY REF*12 PER SDP FST*100[DTM* SDQ* JIT*96[REF*500]] SHP*10[REF*12] TD1 TD3 TD5]
    CTT SE!`,
  856: `ST! BSN! DTM*10
    HL!*200000[LIN SN1 SLN*1000 PRF PO4 PID*200 MEA*40 PWK*25 PKG*25 TD1*20 TD5*12 TD3*12 TD4*5 TSD REF* PER*3
      LH1*100[LH2*4 LH3*12 LFH*20 LEP* LH4 LHT*3 LHR*10 PER*5 LHE] CLD*200[REF*200 DTP] MAN* DTM*10 FOB PAL N1*200[${name}] SDQ*50 ETD CUR SAC*[CUR] GF YNQ*10
      LM*10[${codes}] V1*[R4* DTM*]]
    CTT SE!`,
  810: `ST! BIG! NTE*100 CUR REF*12 YNQ*10 PER*3 N1*200[${nameTax}] ITD* DTM*10 FOB PID*200 MEA*40 PWK*25 PKG*25 L7 BAL* INC PAM* LM*10[${codes}] N9[MSG*10] V1*[R4* DTM*] FA1*[FA2!*]
    IT1*200000[CRC QTY*5 CUR IT3*5 TXI*10 CTP*25 PAM*10 MEA*40 PID*1000[MEA*10] PWK*25 PKG*25 PO4 ITD*2 REF* YNQ*10 PER*5 SDQ*500 DTM*10 CAD* L7* SR SAC*25[TXI*10]
      SLN*1000[DTM REF* PID*1000 SAC*25 TC2*2 TXI*10] N1*200[${nameTax}] LM*10[${codes}] V1*[R4* DTM*] FA1*[FA2!*]]
    TDS! TXI*10 CAD AMT* SAC*25[TXI*10] ISS*[PID] CTT SE!`,
  997: 'ST! AK1! AK2*999999[AK3*999999[AK4*99] AK5!] AK9! SE!',
  824: `ST! BGN! N1*[N2*2 N3*2 N4 REF*12 PER*3] OTI!*[REF*12 DTM*2 PER*3 AMT* QTY* NM1*9 TED*[NTE*100 RED*100] LM*[LQ*100[RED*100]]] SE!`,
};
/** Written anywhere or replaced in other versions than 004010. */
export const olderSegments: ReadonlySet<string> = new Set(['NTE', 'UNT', 'ITA']);

function parseTree(type: string, text: string): SetTree {
  const tokens = text.match(/[A-Z][A-Z0-9]{1,2}|!|\*\d*|[[\]]/g)!;
  let at = 0; let no = 0;
  const list = (): TreeNode[] => {
    const out: TreeNode[] = [];
    while (at < tokens.length && tokens[at] !== ']') {
      const tag = tokens[at++]!;
      const min = tokens[at] === '!' ? (at++, 1) : 0;
      const max = tokens[at]?.startsWith('*') ? Number(tokens[at++]!.slice(1)) || Number.MAX_SAFE_INTEGER : 1;
      if (tokens[at] !== '[') { out.push({ kind: 'seg', tag, min, max } satisfies SegNode); continue; }
      at++;
      const group: GroupNode = { kind: 'group', tag, no: ++no, min, max, children: [{ kind: 'seg', tag, min: 1, max: 1 }, ...list()] };
      at++;
      out.push(group);
    }
    return out;
  };
  return { type, children: list() };
}
export const x12Trees: Record<string, SetTree> = Object.fromEntries(Object.entries(sources).map(([type, text]) => [type, parseTree(type, text)]));
