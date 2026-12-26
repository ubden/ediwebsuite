# VDA EDI message standards: implementation facts

**Scope notes**
- Some Magna guides were not read.
- Record types that are often confused:
  - VDA 4906 uses **811–819**, not 611 ff.
  - VDA 4916 uses 661–669.
  - VDA 4908 uses 821–829.
- UNH 0057 codes have one letter per message: **GAVA = INVOIC, GAVB = DELFOR, GAVE = DELJIT JIS, GAVF = DESADV**.

**Confidence:** HIGH = at least 2 independent sources agree on positions. MED = one full source, or partly confirmed. UNVERIFIED = not confirmed.

**Table legend:** L = length, T = type, M = mandatory, K = optional (Kann). "(10,3)" means 10 integer and 3 implied decimal digits.

---

## 1. Rules common to 4905 / 4906 / 4908 / 4913 / 4915 / 4916

| Topic | Rule | Conf. |
|---|---|---|
| Record | Exactly 128 characters. Pos 1-3 record type (Satzart), pos 4-5 version of that record type | HIGH |
| N fields | Right-aligned, leading zeros. Unused = all zeros. No decimal separator | HIGH |
| A fields | Left-aligned, blank padded. Unused = blanks | HIGH |
| Dates / times | YYMMDD, HHMM | HIGH |
| Signs | Usually none. A "floating minus" may appear inside numeric fields (513 receipt and cum quantities, 553 cum, 552 pos 101-110). 4908 uses separate sign fields | MED |
| Header / trailer | Once per logical transmission. The trailer counts every record type, including itself | HIGH |
| Transmission numbers | Header carries old + new. "Old" must equal the last received "new". New may not be 00000. Gaps are allowed. First: 00000/00001. Overflow: 99999/00001 | HIGH |
| Receiver checks | Agreed record versions, customer/supplier pair, number continuity, trailer counters. Any failure rejects the whole transmission | HIGH |
| Line terminators | No VDA document I read defines any | UNVERIFIED |
| Character set | A search snippet of a Kostal guide says EBCDIC, or ASCII by agreement. No other source states one | UNVERIFIED |

**Parser advice (my inference):**
- Accept CRLF, LF, or no terminator (split into 128-character blocks).
- Right-pad short lines. Public samples have trailing blanks trimmed.
- Make encoding a partner setting (ISO-8859-1, CP1252, CP850, EBCDIC).
- **Warn on unknown record versions, don't reject.** Real guides disagree on versions while positions stay the same. The exception is 551/559 (section 4).

---

## 2. VDA 4905: Lieferabruf (ed. 4, Apr 1996). Confidence HIGH

Sources: [Kromberg copy of the VDA text](https://www.iconnect-corp.com/specifications/vendors/Kromberg/LieferAbrufe_CALL-OFFS%20VDA4905.pdf), [Magna](https://supplyweb.magna.com/guidelines/files/04_vda/V%201.0%20MGIT%20-%20VDA4905%20Guideline.pdf), [Eberspächer](https://www.eberspaecher.com/fileadmin/data/corporatesite/pdf/de/8_lieferanten/VDA4905_EBE_DE.pdf), [Miele](https://media.miele.com/media/miele_com/media/files/downloads/3VDA_4905Lieferabrufe.pdf), [STIHL](https://www.stihl-clearingcenter.com/media/Lieferabruf_VDA_4905_fuer_Lieferanten.pdf)

**Order:** `511 { 512 513 514* 515? 517* 518{0,5} }+ 519`
- 513 must directly follow 512.
- The key is customer plant + customer part + contract no. + unloading point.
- A new call-off fully replaces the previous one.

**Versions seen**

| Source | 511 | 512 | 513 | 514 | 515 | 517 | 518 | 519 |
|---|---|---|---|---|---|---|---|---|
| VDA ed. 4 | 02 | 01 | 01 | 01 | 02 | 01 | 01 | 03 |
| Magna | 01 | 01 | 01 | 01 | 01 | 01 | 01 | 02 |
| STIHL | 02 | 01 | 01 | 01 | – | – | 01 | 01 |
| Eberspächer sample | 01 | 01 | 01 | 01 | – | – | – | 02 |

**511 header**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-14 | 9 | A | M | Customer number (data sender) |
| 15-23 | 9 | A | M | Supplier number (data receiver) |
| 24-28 | 5 | N | M | Transmission no. old |
| 29-33 | 5 | N | M | Transmission no. new |
| 34-39 | 6 | N | M | Transmission date |
| 40-45 | 6 | N | K | Date the cumulative quantity was reset to zero |
| 46-128 | 83 | A | M | Blank |

**512 call-off header data**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-8 | 3 | A | M | Customer plant |
| 9-17 | 9 | N | M | Call-off no. new |
| 18-23 | 6 | N | M | Call-off date new |
| 24-32 | 9 | N | M | Call-off no. old (first call-off: 0) |
| 33-38 | 6 | N | M | Call-off date old (first: 000000) |
| 39-60 | 22 | A | M | Customer part no. |
| 61-82 | 22 | A | K | Supplier part no. |
| 83-94 | 12 | A* | K | Order/contract no. |
| 95-99 | 5 | A | M | Unloading point |
| 100-103 | 4 | A | M | Customer reference (planner) |
| 104-105 | 2 | A | M | Unit |
| 106 | 1 | A | M | Delivery interval |
| 107 | 1 | N | K | Production release, months |
| 108 | 1 | N | K | Material release, months |
| 109 | 1 | A | M | Usage code |
| 110-116 | 7 | A | K | Accounting key / additional data |
| 117-123 | 7 | A | K | Storage location |
| 124-128 | 5 | A | M | Blank |

*83-94 is N in Magna, Eberspächer and Miele, and A in the VDA text. Treat it as AN. Sources also disagree on whether the release months include the current month.

**513 receipts and first demands (5 date/quantity pairs)**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-11 | 6 | N | M | Date last receipt was recorded |
| 12-19 | 8 | N | M | Last delivery note no. |
| 20-25 | 6 | N | M | Last delivery note date |
| 26-37 | 12 | N (9,3) | M | Last received quantity |
| 38-47 | 10 | N (0 dec) | M | Cumulative received quantity |
| 48-53 / 54-62 | 6 / 9 | N | M | Pair 1: date / quantity (0 dec) |
| 63-68/69-77, 78-83/84-92, 93-98/99-107, 108-113/114-122 | 6 / 9 | N | K | Pairs 2-5 |
| 123-128 | 6 | A | M | Blank |

**514 further demands (8 pairs).** Pair *i* (0-7): date at 6+15i (6), quantity at 12+15i (9). The first pair is M, the rest K. 126-128 blank.

**515 release data (new in ed. 4)**
| Pos | L | T | Field |
|---|---|---|---|
| 6-11 / 12-17 | 6 | N | Production release start / end |
| 18-27 | 10 | N | Production release cumulative requirement |
| 28-33 / 34-39 | 6 | N | Material release start / end |
| 40-49 | 10 | N | Material release cumulative requirement |
| 50-71 | 22 | A | Supplementary part no. |
| 72-80 | 9 | A | Intermediate supplier |
| 81-86 | 6 | N | Planning horizon end |
| 87-100 | 14 | A | Point of consumption |
| 101-110 | 10 | N | Cumulative quantity reached at zero reset |
| 111-128 | 18 | A | Blank |

**517 packaging:** 6-27 A22 customer packaging no. (M); 28-49 A22 supplier packaging no. (K); 50-56 N7 capacity (M); 57-128 blank.

**518 text:** 6-45, 46-85, 86-125, each A40 (first M); 126-128 blank. At most 5 per call-off.

**519 trailer:** N7 counters. Note that 515 comes last.

| 511 | 512 | 513 | 514 | 517 | 518 | 519 | 515 | blank |
|---|---|---|---|---|---|---|---|---|
| 6-12 | 13-19 | 20-26 | 27-33 | 34-40 | 41-47 | 48-54 | 55-61 | 62-128 |

**Special values in the date fields**
| Date value | Meaning | Quantity |
|---|---|---|
| YYMMDD | Arrival date at customer | Quantity |
| 000000 | End of schedule. The rest of the record is unused. STIHL always sends it, even if that needs an extra 514 | – |
| 222222 | No demand; the rest is unused | – |
| 333333 | Backlog | Backlog quantity |
| 444444 | Immediate requirement | Quantity |
| 555555 | Switch: following pairs are periods, not days. May be the very first entry | Zero (VDA, Eberspächer, Miele) or blank (Magna, STIHL) |
| 999999 | Remaining preview quantity | Quantity |

After 555555:
- `YYMM00` = month
- `YY00WW` = single week
- `YYWWWW` = week from–to

**Trap:** `260508` after 555555 means weeks 05–08, not 8 May. The parser must keep state across 513 and 514.

**Codes**
- Unit: ST, M, M2, M3, L, T, KG, KM.
- Interval: L per call-off date, T day, W week, M month.
- Usage: S series, E spare, U both, V test, P pilot, Z additional, M initial sample, Y sample, X other.

---

## 3. VDA 4913: Lieferschein- und Transportdaten (publication v04, 1996; annexes 2011). Confidence HIGH

Sources: [VDA original, ZKW-hosted](https://zkw-group.com/documents/vda_4913_de.pdf/), [Magna](https://supplyweb.magna.com/guidelines/files/04_vda/V%201.0%20MGIT%20-%20VDA4913%20Guideline.pdf), [Brose](https://www.brose.com/de/media/refactoring-2024/refactoring-2024-downloads/vda-4913.pdf), [Daimler Truck](https://docmaster.supplier.daimlertruck.com/DMPublic/en/doc/ALD12000164.2026-07.DE.pdf), [Benteler](https://www.benteler.com/fileadmin/user_upload/07-Meta-Navigation/Global-Procurement/EDI-Electronic_Data_Interchange/BENTELER_Group_EDI_Guidelines/Delivery_notes_and_transport_data/BENTELER_VDA_4913.pdf), [Miele](https://www.miele.dk/media/misc_dk/media/files/downloads/suppliers/Lieferavis.pdf), [Eberspächer](https://www.eberspaecher.com/fileadmin/data/corporatesite/pdf/de/8_lieferanten/VDA4913_EBE_DE.pdf)

**Order:** `711 { 712 { 713 { 714 718* 716? 715* 717* }+ }+ }+ 719`
- Magna shows 716 before 715, as VDA does. Accept any order below a 714.
- Versions: 711–715 = 03; 716, 718, 719 = 02; 717 = 01.

**711 header**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-14 | 9 | A | M | Data receiver (customer) no. |
| 15-23 | 9 | A | M | Data sender (supplier) no. |
| 24-28 / 29-33 | 5 | N | M | Transmission no. old / new |
| 34-39 | 6 | N | M | Transmission date |
| 40-48 | 9 | A | K | Sub-supplier no. |
| 49-57 | 9 | A | K | Carrier no. |
| 58 | 1 | A | K | Warehouse keeper key (blank supplier, 1 external provider, S forwarder) |
| 59 | 1 | A | K | Delivery key (blank standard, E express, J JIT) |
| 60-128 | 69 | A | M | Blank |

**712 transport**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-13 | 8 | N | M | Shipment-load reference (SLB), unique per year |
| 14-16 | 3 | A | K | Supplier plant |
| 17-30 | 14 | A | M | Carrier name |
| 31-36 / 37-40 | 6 / 4 | N | M | Handover date / time |
| 41-47 / 48-54 | 7 | N | M / K | Gross / net weight, kg |
| 55-56 | 2 | N | K | Freight terms |
| 57 | 1 | A | K | Forwarder EDI key |
| 58-61 | 4 | N | K | Number of packages |
| 62-75 | 14 | A | K | Transport partner no. |
| 76-77 | 2 | N | M | Means-of-transport key |
| 78-102 | 25 | A | M | Means-of-transport no. |
| 103 | 1 | A | K | Key for the next field (1 postcode, 2 plate) |
| 104-111 | 8 | A | K | Content for key 103 |
| 112-117 / 118-121 | 6 / 4 | N | K | Target arrival date / time |
| 122-124 | 3 | N (2,1) | K | Loading metres |
| 125 | 1 | N | K | Truck type |
| 126-128 | 3 | A | M | Blank |

**713 delivery note header**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-13 | 8 | N | M | Delivery note no. |
| 14-19 | 6 | N | M | Despatch date |
| 20-24 | 5 | A | M | Unloading point |
| 25-26 | 2 | N | M | Despatch type |
| 27-30 | 4 | A | K | Customer reference |
| 31-42 | 12 | A | K | Order/contract no. |
| 43-44 | 2 | N | K | Process key (blank = direct delivery) |
| 45-48 | 4 | A | M | Blank |
| 49-51 | 3 | A | M | Customer plant |
| 52-59 | 8 | N | K | Consignment no. |
| 60-68 | 9 | A | K | Consignee no. |
| 69 | 1 | A | M | Blank |
| 70-76 | 7 | A | K | Storage location |
| 77-85 | 9 | A | K | Supplier no. (logistics provider processes) |
| 86-99 | 14 | A | K | Point of consumption |
| 100-103 | 4 | A | K | Call-off no. |
| 104-109 | 6 | A | K | Customer reference (single order) |
| 110-123 | 14 | A | K | Customer document no. |
| 124-128 | 5 | A | M | Blank |

**714 item**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-27 | 22 | A | M | Customer part no. |
| 28-49 | 22 | A | M (K at Miele) | Supplier part no. |
| 50-52 | 3 | N | M | Country of origin, numeric |
| 53-65 / 66-67 | 13 / 2 | N (10,3) / A | M | Quantity 1 / unit 1 |
| 68-80 / 81-82 | 13 / 2 | N (10,3) / A | K | Quantity 2 / unit 2 |
| 83-85 | 3 | N (2,1) | K | VAT rate |
| 86 | 1 | A | M | Blank |
| 87-89 | 3 | N | M | Delivery note item no. |
| 90 | 1 | A | K | Call-off key (blank, F = 4915, P = 4916, which needs 718) |
| 91-105 | 15 | A | K | Batch no. |
| 106 | 1 | A | K | Usage key |
| 107-114 | 8 | A | K | Hazardous goods (class 4, digit 2, letter 2) |
| 115 | 1 | A | M | Trade preference |
| 116 | 1 | A | K | Dutiable goods (blank / 1) |
| 117 | 1 | A | M | Blank |
| 118 | 1 | A | K | Stock status (1 = blocked) |
| 119-120 | 2 | A | K | Change key: 1st "G" = first delivery after change, 2nd "T" = change level is in 716 text 1 |
| 121-128 | 8 | A | K | Original delivery note no. |

**715 packaging**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-27 / 28-49 | 22 | A | M | Customer / supplier packaging no. |
| 50-62 | 13 | N (0 dec) | M | Number of packages |
| 63-65 | 3 | N | M | Delivery note item no. (000 = all items) |
| 66-78 | 13 | N (10,3) | K | Fill quantity per package |
| 79-87 / 88-96 | 9 | A | K | Package no. from / to |
| 97-108 | 12 | N | K | Dimensions in mm, L4 W4 H4 |
| 109 | 1 | N | K | Stacking factor |
| 110-124 | 15 | A | K | Warehouse call-off no. |
| 125 | 1 | A | K | Label key: S single, M master, G mixed |
| 126 | 1 | A | K | Packaging code: blank or M returnable, E one-way |
| 127 | 1 | A | K | Owner: K customer, L supplier, D third party |
| 128 | 1 | A | M | Blank |

**716 text (v02):** as 518. 6-45 (M), 46-85, 86-125; 126-128 blank.

**717 single packages (v01):** 6-20 A15 package no. (M); 21-33 N13 (10,3) quantity 1 (M); 34-35 A2 unit 1 (M); 36-48 N13 (10,3) quantity 2; 49-50 A2 unit 2; 51-65 A15 batch; 66-128 blank. Sources: VDA + Brose.

**718 production numbers (v02):** 6-13 N8 delivery note no. (M); then 11 × A10 at 14+10i (first M); 124-128 blank.

**719 trailer (v02)**

| 711 | 712 | 713 | 714 | 715 | 716 | 718 | 719 | 717 | blank |
|---|---|---|---|---|---|---|---|---|---|
| 6-12 | 13-19 | 20-26 | 27-33 | 34-40 | 41-47 | 48-54 | 55-61 | 62-68 | 69-128 |

**Disagreement:** Magna prints 717, 718, 719 in the last three slots. The other six sources agree with the table.

**Business rules to validate**
- Sum of (packages × fill) over label-S lines = 714 quantity.
- From–to ranges only with label S.
- Label S requires a fill quantity; labels M and G require fill = 0.
- The load unit (M) line comes before its contents.
- Mixed packs: a container line with G, plus a line with packaging no. `BEIPACK`, label S and the fill quantity. Later items repeat the container with package count 0.
- Lids and covers are sent without package no. or label key.
- Start a new 715 when packaging or fill changes, or numbers are not consecutive.
- 717 quantities must sum to the 714 quantity.

**Codes**
| Field | Values |
|---|---|
| Freight terms | 01 carriage forward, 02 free destination, 03 free house, 04 free German border, 05 free receiving forwarder, 99 special |
| Means key | 01 plate, 02 bordero, 06 general cargo, 07 express, 08 wagon, 09 parcel, 10 flight/AWB, 11 ship |
| Despatch type | 01 truck subcontractor, 02 customer truck, 03 forwarder truck, 04 truck/rail, 05 own truck, 06 rail freight, 07 rail express, 08 wagon, 09 post, 10 air, 11 sea, 20 parcel |
| Truck type | 1 standard, 2 semi, 3 jumbo, 4 jumbo semi |
| Process key | blank direct, 30 receipt, 32 difference/damage, 33 return, 35 stock, 36 issue, 40 arrival advice |
| Extra units | G, MM, SA set, PA pair, TG day, SD hour |
| Preference | G, W, F, C, O, S, N, I, X (none/not checked) |
| Country (2011 table) | 001 FR, 003 NL, 004 DE, 005 IT, 006 UK, 011 ES, 017 BE, 030 SE, 038 AT, 039 CH, 052 TR, 060 PL, 061 CZ, 063 SK, 064 HU, 066 RO, 091 SI, 400 US, 412 MX, 000 unknown |

- Older country tables conflict (002 BE, 036 CH). Make the table partner-configurable.
- Generic one-way packaging codes such as `0001PAL` have partner-specific meanings.

---

## 4. VDA 4915: Feinabruf (v2, Apr 1996). Confidence HIGH, except 555 (MED)

Sources: [Valeo copy of the VDA text](https://valeo.globaleditrust.com/valeo/upload/edi/VDA_4915.pdf), [OPmobility](https://www.opmobility.com/sites/default/files/2026-10/opmobility-edi-vda-4915-20221010.pdf)

**Order:** `551 { 552 553{0,3} 554+ 555? 556{0,3} 557{0,3} }+ 559`
- Typically sent daily, with a horizon of about 15 days.
- Versions: 551, 552, 554, 559 = 02; 553, 555, 556, 557 = 01. OPmobility uses 01 everywhere.

**551:** same as 511, including 40-45 = zero-reset date. In v01, 40-128 is blank.

**552**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-8 | 3 | A | M | Customer plant |
| 9-17 | 9 | A | M | Call-off no. new |
| 18-23 | 6 | N | M | Call-off date |
| 24-45 | 22 | A | M | Customer part no. |
| 46-67 | 22 | A | M | Supplier part no. (optional at OPmobility) |
| 68-72 | 5 | A | M | Unloading point |
| 73-79 | 7 | A | K | Storage location |
| 80 | 1 | A | K | Critical stock flag (K) |
| 81 | 1 | A | M | Usage key |
| 82-87 | 6 | N | K | Horizon date |
| 88 | 1 | A | M | Date key |
| 89-100 | 12 | A | K | Order no. |
| 101-110 | 10 | N | K | Cumulative difference; "-" in the first position if negative |
| 111-124 | 14 | A | K | Point of consumption |
| 125-128 | 4 | A | M | Blank |

Date key: blank arrival at customer, V despatch at supplier, S arrival at consolidation point; for JIT/PAB parts P preview, T day planning, K short-term.

**553 receipts**
| Pos | L | T | Field |
|---|---|---|---|
| 6-15 | 10 | N | Cumulative received (first 553 only) |
| 16-21 / 22-29 / 30-35 / 36-47 / 48 | 6/8/6/12/1 | N,N,N,N (9,3),A | Group 1: arrival date / DN no. / DN date / quantity / status |
| 49-81, 82-114 | 33 each | – | Groups 2 and 3, same layout |
| 115-128 | 14 | A | Blank |

Status: I received, P in transit.

**554 demands:** 6 groups of 20 at 6+20i: date N6, time N4 (K), quantity N9 (0 dec), status A1 (K; "B" = unchanged up to this date). 126-128 blank.

**555 (new in v2):** 6-14 A9 intermediate supplier; 15-36 A22 supplementary part no.; 37-46 N10 cumulative at zero reset; 47-128 blank.

**556:** same as 517. **557:** same as 518.

**559 trailer: the layout depends on version**
| Ver | 551 | 552 | 553 | 554 | 555 | 556 | 557 | 559 | blank |
|---|---|---|---|---|---|---|---|---|---|
| 02 | 6-12 | 13-19 | 20-26 | 27-33 | 34-40 | 41-47 | 48-54 | 55-61 | 62-128 |
| 01 | 6-12 | 13-19 | 20-26 | 27-33 | – | 34-40 | 41-47 | 48-54 | 55-128 |

---

## 5. VDA 4916: PAB, production-synchronous call-off (May 1991). Confidence HIGH (663: MED, Magna only)

Sources: [Magna](https://supplyweb.magna.com/guidelines/files/04_vda/V%201.0%20MGIT%20-%20VDA4916%20Guideline.pdf), [smart / Mercedes-Benz DLG0001](https://docmaster.supplier.mercedes-benz.com/DMPublic/en/doc/ALD00000431.2015-07.EN.pdf)

**Order:** `661 { 662 663* { 664 663* }* }+ 669`. All versions are 01.

**661:** 6-14 A9 customer; 15-23 A9 supplier; 24-28 / 29-33 N5 transmission no. old / new; 34-39 N6 date; 40-128 blank. At Magna, the first transmission has old = new.

**662 vehicle**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6 | 1 | A | M | Change code: blank none, Z first, A change, L delete, N additional order, T test |
| 7-16 | 10 | A | M | Production no. |
| 17-28 | 12 | A | K | Sequence no. |
| 29-31 | 3 | A | K | Customer plant |
| 32-36 | 5 | A | K | Unloading point |
| 37-50 | 14 | A | K | Point of use / PAB group |
| 51-57 | 7 | A | K | Production area key |
| 58-63 / 64-67 | 6 / 4 | N | K | Production area date / time |
| 68 | 1 | A | K | Date key: P preview, T daily, K sequenced call, N reorder (smart uses "I" = impulse) |
| 69-74 / 75-78 | 6 / 4 | N | K | Call-off date / time |
| 79-90 | 12 | A | K | Bilateral field |
| 91-98 | 8 | A | K | Type / model |
| 99-117 | 19 | A | K | VIN |
| 118-126 | 9 | N | K | Number of vehicles |
| 127-128 | 2 | A | M | Blank |

**663 text:** 6 A1 key (blank; "1" = reorder information after a 664); 7-41, 42-76, 77-111 each A35; 112-128 blank.

**664 part**
| Pos | L | T | M/K | Field |
|---|---|---|---|---|
| 6-27 | 22 | A | M | Customer part no. |
| 28-29 | 2 | A | M | Unit |
| 30-38 | 9 | N | M / K | Quantity |
| 39-43 | 5 | A | K | Unloading point |
| 44-57 | 14 | A | K | Point of use |
| 58 | 1 | A | K | Date key |
| 59-64 / 65-68 | 6 / 4 | N | K | Call-off date / time |
| 69-82 | 14 | A | K | Engineering change level |
| 83-128 | 46 | A | M | Blank |

**669:** N7 counters: 661 6-12, 662 13-19, 663 20-26, 664 27-33, 669 34-40; 41-128 blank.

---

## 6. VDA 4906: invoice (ed. 2, May 1993). Confidence MED (single source)

Source: [Kromberg copy](https://www.iconnect-corp.com/specifications/vendors/Kromberg/Rechnung_Invoices%20VDA4906.pdf). VDA says it no longer meets legal requirements. Support it read-only at most.

**Order:** `811 { 812 { 813 814+ }+ }+ 819`

| Rec (ver) | Fields after pos 5 |
|---|---|
| 811 (02) | 6-14 A9 customer; 15-23 A9 supplier; 24-28 / 29-33 N5 old/new; 34-39 N6 date; 40-59 A20 VAT ID receiver; 60-79 A20 VAT ID sender; 80-128 blank |
| 812 (02) | 6-13 A8 invoice no. (right-aligned); 14-19 N6 date; 20-32 N13 (11,2) VAT; 33-45 N13 (11,2) gross; 46-48 N3 currency numeric; 49-58 A10 reference; 59-61 N3 (2,1) VAT rate; 62-64 A3 plant; 65-77 N13 (11,2) net; 78-128 blank |
| 813 (01) | 6-13 A8 DN no.; 14-19 N6 despatch date; 20-24 A5 unloading point; 25-26 N2 despatch type; 27-30 A4 reference; 31-42 A12 order no.; 43-55 N13 (11,2) freight; 56-68 N13 (11,2) packaging cost; 69-128 blank |
| 814 (03) | 6-27 A22 customer part; 28-49 A22 supplier part; 50-62 N13 (10,3) quantity; 63-64 N2 price unit; 65-77 N13 (11,2) unit price; 78-90 N13 (11,2) line net; 91-93 blank; 94-96 N3 origin; 97 A1 VAT preference; 98-101 N4 (2,2) pre-material %; 102 A1 trade preference; 103-128 blank |
| 819 (03) | N7 counters 811 6-12, 812 13-19, 813 20-26, 814 27-33, 819 34-40; 41-53 gross total; 54-66 net 1; 67-79 VAT 1; 80-82 rate 1 (2,1); 83-95 net 2; 96-108 VAT 2; 109-111 rate 2; 112-128 blank |

Price unit: 01 per 1, 02 per 100, 03 per 1000. The code for "per stated quantity" was illegible here (4908 uses 99).

---

## 7. VDA 4908: self-billing / credit advice (3rd ed., Nov 1995). Confidence HIGH, except where flagged

Sources: [Audi copy of the VDA text](https://emea-dam.audi.com/adobe/assets/urn:aaid:aem:c6ae7957-6b9e-4eee-96e9-9a3ea691c9b1/original/as/reports.Par.0116.File.pdf), [BMW Steyr](https://www.iconnect-corp.com/specifications/vendors/bmw/Supplier%20Implementation%20Guidelines%20-%20VDA4908.pdf)

**Order:** `821 { 822 { 823 { 824 825* 826? }+ 827? }+ 828? }+ 829`. All versions are 03. Money has 2 implied decimals.

| Rec | Fields after pos 5 |
|---|---|
| 821 | 6-14 A9 customer; 15-23 A9 supplier; 24-28 / 29-33 N5 old/new; 34-39 N6 date; 40-59 A20 VAT ID receiver; 60-79 A20 VAT ID sender; 80-104 A25 company register no.; 105-128 blank |
| 822 | 6-13 A8 credit no.; 14-19 N6 date; 20-25 N6 due date; 26-38 N13 surcharges; 39 N1 sign; 40-52 N13 discount; 53-65 N13 VAT; 66-78 N13 total gross; 79 N1 sign; 80-82 A3 ISO currency; 83-96 A14 supply designation; 97 N1 type key; 98-99 A2 country; 100-107 N8 creditor posting no.; 108-128 blank |
| 823 | 6-13 A8 DN no.; 14-16 plant; 17-22 N6 despatch date; 23-35 N13 surcharges; 36 sign; 37-49 discount; 50-62 VAT; 63-75 DN total gross; 76 sign; 77-88 A12 order no.; 89-93 A5 unloading point; 94-101 A8 posting ref.; 102-107 N6 receipt date; 108-122 A15 contact; 123-128 blank |
| 824 | 6-7 N2 posting key; 8-29 A22 customer part; 30-42 N13 (10,3) quantity; 43-45 A3 unit; 46-47 N2 price unit; 48-60 N13 unit price; 61-73 N13 line total; 74 sign; 75-77 N3 discount %, 2 dec; 78-90 N13 discount; 91-94 N4 (2,2) VAT rate; 95-107 N13 VAT; 108-121 A14 inspection report no.; 122-128 blank |
| 825 | 6-7 N2 surcharge key; 8-20 N13 amount; 21 sign; 22-128 blank |
| 826 | 6-7 N2 price unit; 8-20 N13 new price; 21-26 N6 valid from; 27-39 N13 total difference; 40 sign; 41-128 blank |
| 827 | Text, 3 × A40 as 518 |
| 828 | 6-8 A3 currency; 9-25 N17 (6,11) rate; 26-31 N6 rate date; 32-44 gross; 45-57 net; 58-70 VAT; 71-128 blank |
| 829 | N7 counters 821 6-12, 822 13-19, 823 20-26, 824 27-33, 825 34-40, 826 41-47, 827 48-54, 828 55-61, 829 62-68; 69-81 N13 VAT total; 82-94 N13 grand total; 95 sign; 96 N1 payment method; 97-128 blank |

**Disagreements (BMW vs the VDA text)**
- 822: BMW prints country 98-100, posting no. 101-108, blank from 109. Its own lengths don't add up, so prefer the VDA text.
- 825: BMW adds a surcharge type A4 at 22-25.
- 829: BMW swaps the 828 and 829 counters (829 at 55-61, 828 at 62-68). Its example has 1 in both, so it settles nothing. Check both orders before rejecting.

**Codes**
- Sign: 1 plus, 2 minus (debit to supplier).
- Type (822 pos 97): 0 credit advice, 1 adjustment invoice (uses 826), 2 unvalued receipts.
- Posting: 01 receipt, 02 correction, 03 return, 04 consignment, 05 transport damage, 99 other.
- Price unit: 01 / 02 / 03 = per 1 / 100 / 1000, 99 per stated quantity.
- Surcharge: 01 packaging, 02 freight, 03 material, 99 other.
- Payment: 0 open, 1 cheque, 2 transfer, 3 bill, 4 cheque/bill, 5 offset, 6 electronic.
- Units: PCE, KGM, MTR, LTR, NPR.

---

## 8. Other VDA messages and what to support

Status source: [VDA list, Aug 2024](https://vda.de/dam/jcr:0f97444c-dc98-4216-8b5d-51ff7a3e9258/ListeDer%20EmpfehlungenEDIundWarenbegleitendePapiere-2024-08.pdf). The "Support?" column is my judgement.

| VDA | What | Status / successor | Support? |
|---|---|---|---|
| 4902 | Goods tag v4 (label) | Obsolete but widespread → 4994 GTL | Yes (label) |
| 4905 | Delivery forecast | Red → 4984 | **Core** |
| 4906 | Invoice | Red → 4938 | Read-only |
| 4907 | Payment advice, flat file | Red, still in use → 4988 REMADV | Later. Layout not found |
| 4908 | Self-billing | Red → 4938 | Read (inbound) |
| 4911 | Price data | Red | No |
| 4912 | Accompanying delivery note, **paper form** | Still widespread → 4939 | As a PDF print, not a parser |
| 4913 | ASN | Yellow, widely used → 4987 | **Core** |
| 4915 | JIT call-off | Yellow, widespread → 4984/4985 | **Core** |
| 4916 | PAB / JIS | Yellow, widespread → 4986 | **Core for JIS suppliers** |
| 4919 | Vehicle arrival/departure | Red | No |
| 4920 / 4922 | Forwarding order, data / form | → 4933 / 4939 | 4922 as print |
| 4921 | Forwarder's arrival data to customer | Red → 4945 IFTSTA | No |
| 4927 | Container account statements/movements | → 4941 / 4942 | Later. Layout not found |
| 4930 | External warehouse stock | Red → 4990 INVRPT | No |

---

## 9. EDIFACT-based VDA recommendations

### 9.1 Identification
| VDA | Message | UNH S009 | Replaces | Conf. |
|---|---|---|---|---|
| 4984 v1.1 / v2.1 | DELFOR | `DELFOR:D:04A:UN:GAVB11` / `GAVB21` | 4905, partly 4915 | HIGH |
| 4984 v3.0 (Mar 2022) | DELFOR | Code UNVERIFIED (GAVB30 / D.20B by analogy only) | – | UNVERIFIED |
| 4985 v3.1 (Apr 2023) | DELJIT JIT | Code UNVERIFIED | 4915, pick-up sheets | UNVERIFIED |
| 4986 v1.1 / 1.2.1 | DELJIT JIS | `DELJIT:D:13A:UN:GAVE11` | 4916 | MED (Magna) |
| 4986 v3.0 (Mar 2022) | DELJIT JIS | Code UNVERIFIED | – | UNVERIFIED |
| 4987 v1.3–2.6 | DESADV | `DESADV:D:07A:UN:GAVF13`, `GAVF20`–`GAVF26` | 4913 | HIGH |
| 4987 v3.0 | DESADV | `DESADV:D:20B:UN:GAVF30`, syntax "X" | 4913 | MED (VW) |
| 4938 P2 | INVOIC | `INVOIC:D:07A:UN:GAVA11`, `GAVA21`–`GAVA24` | 4906, 4908 | HIGH |
| 4938 P2 v3.1 (Sep 2025) | INVOIC | Code UNVERIFIED | – | UNVERIFIED |

- **Not VDA, but common:** VW Global DELJIT dispatch call-off `DELJIT:D:04B:UN:GMI061`; Volvo DESADV `GBSG11`; Volvo DELFOR `GBSD11`; Global INVOIC `GA0130` / `GA0131`. NORMA sends no code at all.
- **Match on message type and directory first. Treat 0057 as a hint.**

| VDA | Purpose |
|---|---|
| 4933 | Transport order (DESADV; v2.7 at Mercedes-Benz) |
| 4937 v3.0 | Acknowledgements incl. RECADV |
| 4941 / 4942 / 4943 / 4946 / 4947 | Container management |
| 4945 v3.0 | IFTSTA transport status (Mercedes v2.0 guide: D.16A, from a search snippet) |
| 4983 | Attachments |
| 4988 v2.0 | REMADV |
| 4989 v2.0 | Proof of arrival |
| 4990 v2.0 | INVRPT stock/movements |
| 4991 v2.0 | Forwarder certificates |
| 4994 v2.0 | GTL label |
| 4996 v1.0 | XML truck control |
| 4998 v1.0 | REST track & trace ([secondary source](https://www.ecom-specialist.com/resources/vda/)) |

### 9.2 Envelope: [VDA 4900 v3.0](https://www.vda.de/dam/jcr:7341afa9-9059-4c62-b8d8-c8eab64e5e23/VDA%204900%20DE%20EDIFACT%20Nutzdatenrahmen%20V3%202022-04.pdf). Confidence HIGH
- Separators `: + . ? '` with a blank in UNA position 5. UNA strongly recommended.
- Character sets UNOA–UNOD; UNOW (UTF-8) only by agreement.
- CR/LF should not appear in the file. Tolerate them on input, don't write them.
- One message type per interchange. No UNG/UNE, no UNO/UNP.
- **Syntax version `3` → UNB date YYMMDD. Version `X` → CCYYMMDD.** NORMA breaks this in its example (UNOC:3 with an 8-digit date), so parse by length.
- Test flag: UNB 0035 = 1. Partner qualifiers seen: 59 Odette, ZZ/ZZZ, 1 DUNS, 92.

### 9.3 VDA 4984 DELFOR. Confidence HIGH on structure, MED on max. occurrences
Sources: [VW](https://vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/call_off/_vda_4984___global_delfor/VDA4984_Delivery_Call_off.pdf), [Hella](https://www.hella.com/forvia-com/assets/documents/Hella_GLOBAL_DELFOR_JAI11.pdf), [NORMA with full example](https://www.normagroup.com/content/dam/normagroup-com/en/global/about-us/purchasing/Norma_DELFOR04A_V1.4.pdf)

```
UNA UNB UNH BGM DTM+137 DTM+2|10(no value) FTX+AAI*
SG2 NAD+BY | NAD+SE | NAD+SF   [SG3 RFF+ANK]
SG6 GEI+3+37                                (1 per ship-to)
  SG7 NAD+ST LOC+11 LOC+7 LOC+13 FTX [SG8 RFF]
  SG12 LIN+1++part:IN                       (1 per part)
    PIA+1 (:SA) IMD LOC+159 FTX
    SG13 RFF+ON | RFF+AAN(new)+DTM+171 | RFF+AIF(old)+DTM+171
    SG14 CTA+SC COM
    SG16 QTY+70|71|72|83|194 + DTM+50/51/52  [SG17 RFF+AAU+DTM+171]
    SG18 SCC
      SG19 QTY+113|84|78 + DTM
UNT UNZ
```
- BGM 1001: 236 forecast, 241 delivery schedule, 242 daily call-off.
- SCC: 1 firm, 4 planning, 10 immediate, 24 per agreement.
- QTY: 113 to deliver, 84 urgent, 78 cumulative scheduled, 70 cumulative received, 72 cumulative at previous period end, 83 balance, 194 last receipts (max 3).
- DTM: 2 (delivery) or 10 (pick-up) for fixed dates; 64 earliest + 63 latest for periods; formats 102 / 203.
- **LOC conflict:** VW DELFOR has LOC+7 as unloading place and LOC+11 as internal destination. VW DESADV, NORMA and the usual meaning are the reverse. Make it a partner setting.

[VDA 4901](https://www.vda.de/dam/jcr:1803f0ea-5d37-475a-91a3-04cb9451badc/VDA%204901%20DE%20-%20Datenaustausch%20in%20der%20Automobilindustrie%20-%20V1.0%20-%202019-12.pdf) process rules:
- One DELFOR per supplier number.
- Key = ship-to + unloading point + order no. + customer part + ship-from.
- Call-off numbers ascend without gaps, per key.
- If the key changes, the old key gets a zero call-off.
- "No demand" is one quantity 0 with a valid date. There is no special code like 222222.

### 9.4 VDA 4986 DELJIT JIS. Confidence MED (Magna subset of v1.2.1)
Source: [Magna](https://supplyweb.magna.com/guidelines/files/04_vda/V1.2%20MSF%20-%20VDA4986%20Guideline.pdf)
```
UNB UNH BGM DTM+137 FTX+AAI++AAA|AAB|AAC|AAD
SG2 NAD+BY | NAD+SE | NAD+SF | NAD+ST [LOC+11, LOC+54]
SG4 SEQ (≤9999, one per vehicle/module)
  DTM+194/206 DTM+2 GIR+1 GIR+4 LOC+159
  SG6 PAC  SG7 PCI GIN
  SG8 LIN PIA  SG13 QTY+113
UNT UNZ
```
- BGM 1001: 307 sequenced schedule, 225 repair order (reorder). Magna puts PAV / PAT / PAN in the document name for preview / daily / reorder.
- FTX: AAA order forecast, AAB JIS forecast, AAC JIS call-off, AAD JIS status.
- SEQ: 39 new, 38 replaced, 37 cancelled.
- GIR+4 qualifiers: AN production no., AP product, XA module, XN assembly line.

**4985-style pick-up call-off** (VW Global DELJIT D.04B; [guide](https://www.vwgroupsupply.com/), found as the NLK dispatch call-off): BGM, DTM, SG1 RFF (AAO, AEM, AAN, TIN), SG2 NAD [SG3 CTA/COM], SG4 SEQ, SG5 PAC, SG6 PCI/GIN, SG7 LIN/IMD, SG8 RFF+ON / RFF+CRN, SG10 LOC, SG12 QTY/DTM. The pick-up sheet no. (RFF+CRN) must be returned as the SLB no. in 4913 record 712 or in the DESADV.

### 9.5 VDA 4987 DESADV. Confidence HIGH on hierarchy, MED on group numbers
Sources: [VW v3.0](https://www.vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/despatch/VDA4987T2_Despatch_Advice_Material.pdf), [Volvo D.07A](https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/despatch-advice-and-asn/volvo-global-desadv-d07a.pdf), [NORMA with example](https://normagroup.com/content/dam/normagroup-com/de/global/about-us/purchasing/NORMA-DESADV07A-v1.1.pdf). Group numbers are D.20B, with D.07A in brackets.
```
UNA UNB UNH BGM+351+DNno+9 DTM+137 DTM+11 [DTM+10|2|132]
MEA+AAX+AAD|AAL|T|ABJ  MEA+AAE (loading units)  [MOA+40]
SG1 RFF+CRN (shipment no.) [RFF+AKI RFF+TIN]
SG2 NAD+BY|SE|SF|ST|FW|CA [LOC+11] [SG3 RFF+ANK|VA]
SG5 TOD+6  SG6 TDT+12  SG8 EQD+CN [SEL]
SG11[10] CPS+1++3                    outer pack
  SG12[11] PAC MEA QTY  SG14[13] PCI+17+++5J|6J  SG16[15] GIN+ML
  SG12 PAC+n+:37 (auxiliary packaging)
SG11[10] CPS+2+1+1                   inner pack
  SG12 PAC QTY+52 MEA  SG14 PCI+17+++1J  SG15[14] GIR  SG16 GIN+ML
  SG19[17] LIN+++part:IN PIA IMD QTY+12 [QTY+11] ALI
    SG20[18] RFF+AAU(DN:item)+DTM+171 RFF+ON ...  SG21 DGS  SG22[20] LOC+7 LOC+159
UNT UNZ
```
- CPS level code: 3 outer, 1 inner or no hierarchy; NORMA uses 4.
- Label identifiers: **1J** single, **5J** mixed, **6J** master. These replace S / G / M in 715.
- VDA 4901: one DESADV per shipment, where shipment = ship-from + unloading point + one truck or container. DN and shipment numbers are unique per calendar year. Structure goes outside to inside, main packaging before auxiliary.
- VW rejects for: weight ≤ 0 or net > gross; unit other than KGM; DTM+11 in the future; leading blank in a part number ([FAQ](https://www.vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/explanation_error_report_vda4987/FAQ_ERROR_E_RESULT_ASN_Rejected_EN.pdf)).

### 9.6 VDA 4938 INVOIC. Confidence MED (BMW self-billing profile)
Sources: [BMW](https://www.einvoicing.bmwgroup.com/content/dam/grpw/websites/einvoicing_bmwgroup_com/Documents_eInvoice/vda4938/MIG%20VDA4938%20T2%20Outgoing.pdf), [Miele](https://media.miele.com/media/miele_com/media/files/downloads/suppliers/4938_EN.pdf), [Daimler Truck](https://docmaster.supplier.daimlertruck.com/DMPublic/en/doc/ALD12000174.2023-04.EN.4.pdf)
```
UNA UNB UNH BGM (389 self-billed) DTM+137 [DTM+1] FTX+REG|AAB|TXD|AAI
SG1 RFF  SG2 NAD+BY|SE|ST|SF|IV|II|PE|LC [SG3 RFF+VA|XA|FC|ANK] [SG5 CTA COM]
SG7 CUX+2 DTM+134  SG8 PYT DTM+140 FII  SG9 TDT
SG26 LIN PIA IMD QTY+47 DTM GIN FTX
  SG27 MOA+203  SG29 PRI+AAA  SG30 RFF+ON|AAU+DTM+171
  SG34 TAX+7+VAT  SG35 NAD+ST LOC+11  SG39 ALC [PCD MOA RTE]
UNS+S  SG50 MOA+77|79|125|176  SG52 TAX MOA+124 MOA+125  SG53 ALC MOA+8
UNT UNZ
```

### 9.7 Classic → EDIFACT mapping (my inference from both layouts)
| 4905 | 4984 |
|---|---|
| 511 customer / supplier | NAD+BY / NAD+SE |
| 512 plant, unloading point | NAD+ST, LOC (partner setting) |
| 512 new / old call-off no. + date | RFF+AAN / RFF+AIF + DTM+171 |
| 512 parts, order no. | LIN, PIA :SA, RFF+ON |
| 513 cumulative received | QTY+70 |
| 513 last receipt | QTY+194 + RFF+AAU |
| 333333 / 444444 | QTY+83 / SCC+10 with QTY+84 |
| Day / period demand | QTY+113 + DTM+2 / DTM+64 and 63 |

| 4913 | 4987 |
|---|---|
| 712 SLB no. | RFF+CRN |
| 712 weights, handover | MEA+AAX, DTM+11 |
| 713 DN no. + 714 item | RFF+AAU:DN:item |
| 714 quantity, origin, batch | QTY+12, ALI, GIR+1 :BX |
| 715 M / G / S | CPS + PCI 6J / 5J / 1J + GIN+ML |
| 716 / 718 | IMD or PIA :DR / GIR+4 |

---

## 10. Synthetic samples

**All data is invented.** I generated the lines from the tables above and checked them: contiguous fields, every line 128 characters, trailer counters correct, and 4913 packing total = item quantity (480.000). After that check I hand-edited one 4913 line (713 pos 43-44, zeros to blanks, same length). **Right-pad every line to 128** in case trailing blanks were lost in transit.

**4905** (week and month periods, backlog, rest, end marker)
```
511021002003007008009000004100042260105260101                                                                                   
512010100000002152601050000002142512224711000815A           SUP-0815              550001234501T12  PL07STT12S       LG01        
51301251219800123452512180000004800000000015360333333000000120260107000000480260109000000480260112000000480260114000000960      
51401555555000000000260404000002400260508000002400260900000004800261000000004800999999000009600000000000000000                  
5150226010526013000000180002601312602280000022800                               261231LINE-3        0000000000                  
51701KLT6429               SUPKLT6429            0000120                                                                        
51801CHANGE INDEX A VALID FROM 05.01.2026                                                                                       
5190300000010000001000000100000010000001000000100000010000001                                                                   
```

**4913** (pallet with master label, 4 KLT × 120, lid)
```
711031002003007008009000011700118260107                                                                                         
712030026010701 CARRIER GMBH  26010714300000385000030005 0005              01LB-XY 1234                        26010806000042   
7130380012346260107T12  03PL07550001234501      01000000000          LG01            LINE-3                                     
714034711000815A           SUP-0815              0040000000480000ST0000000000000  000 001 BATCH2601      S        X   G         
71602FIRST DELIVERY CHANGE INDEX A                                                                                              
71503PAL1208                                     00000000000010010000000000000500000005         0000000000000               M K 
71503KLT6429               SUPKLT6429            000000000000400100000001200005000000015000000040000000000000               S K 
71503LID1208                                     00000000000010010000000000000                  0000000000000                 K 
71902000000100000010000001000000100000030000001000000000000010000000                                                            
```

**4915**
```
551021002003007008009000008800089260106260101                                                                                   
55202010F000003892601064711000815A           SUP-0815              T12  LG01    S260116 5500012345010000000000LINE-3            
55301000001536025121980012345251218000000480000I                                                                                
554022601080600000000240 2601081400000000240 2601090600000000240 2601120600000000480 2601130600000000480 2601140600000000480    
55601KLT6429               SUPKLT6429            0000120                                                                        
55701DELIVER VIA GATE 4                                                                                                         
5590200000010000001000000100000010000000000000100000010000001                                                                   
```

**4916**
```
661011002003007008009000000700008260107                                                                                         
66201Z7421460   00000231    010T12  PABGRP01             0000000000K2601070915            MODEL1                     000000001  
664014711000815A           ST000000001T12                 0000000000                                                            
664014711000901B           ST000000001T12                 0000000000                                                            
66201Z7421461   00000232    010T12  PABGRP01             0000000000K2601070917            MODEL1                     000000001  
664014711000815A           ST000000001T12                 0000000000                                                            
6690100000010000002000000000000030000001                                                                                        
```

**Real-world test files (linked, not reproduced)**
- The Eberspächer 4913 PDF (section 3) has a complete 9-line sample.
  - Expected decode: 1560.000 ST = 52 packs × 30.000; packages 101699601–101699652; master label 101699653.
  - Counters: 1, 1, 1, 1, 3, 0, 0, 1, 0.
- The Eberspächer 4905 PDF (section 2) has a complete sample.
- NORMA's DELFOR and DESADV PDFs contain full EDIFACT examples.
- Magna lists VDA test files at `http://supplyweb.magna.com/downloads/testfilesVDA.html` (not read).

---

## 11. Open items

1. **Official v3.x packages are public ZIPs on vda.de.** I did not download them (read-only task), so I don't know their contents. They are the best way to settle every UNVERIFIED code in 9.1. Someone needs to approve the download. Paths are relative to `https://www.vda.de`:
   - 4984 v3.0: `/dam/jcr:82f13ac0-1c71-42ca-a95a-164fd48d0a7f/VDA-4984-Delivery-Instructions-with-EDI-V3p0-2022-03.zip`
   - 4985 v3.1: `/dam/jcr:64e95bf6-33b8-4db3-9c06-ca30383b1609/VDA-4985-P2-Global-DELJIT-JIT-V-3p1-2023-04.zip`
   - 4986 v3.0: `/dam/jcr:0470357d-256f-40ff-a535-da81abe11239/VDA-4986-JIS-Delivery-Call-Offs-V3p0-2022-03.zip`
   - 4938 P2 v3.1: `/dam/jcr:6b623bc9-b694-4103-a86d-a881e6163731/VDA-4938-P2-Global-INVOIC-V3p1-2025-09.zip`
2. **Not found:** field layouts for 4907, 4911, 4919, 4921 and 4927; any VDA statement on line terminators or character set for the flat files.
3. **Build these as partner settings:** record versions, line terminator and encoding, 555555 quantity (zero or blank), LOC 7/11 meaning, country table, packaging code table, 719/829 counter order tolerance.
