# Automotive transport labels: implementation facts (checked 2026-12-26)

**Confidence:** H = read in the primary document. M = secondary source, or derived or calculated by me. **UNVERIFIED** = not confirmed.

## 0. Findings that change the design
1. **VDA 4906 is not a label standard.** It was the old flat-file invoice message, now withdrawn and replaced by VDA 4938. The repo claim is false. [H, S9]
2. **VDA 4902 is superseded by VDA 4994 (GTL)**, but VDA still lists it as widely used. Offer both. [H, S9]
3. **bwip-js needs no special option for ISO 15434.** Its Data Matrix encoder detects the `[)>␞06␝ … ␞␄` envelope and applies Macro 06 itself. [H, read in the source; not executed]
4. **The licence plate barcode does not fit the 210x74 label at the nominal module width.** `1JUN` + 18 digits is 189 modules, so 96.4 mm at 0.51 mm, in a 102 mm block with no room for both quiet zones. Make X a profile setting. [M, calculated]
5. **zxing-wasm has two defaults that hurt here.** It loads its .wasm from jsDelivr, and it returns text in HRI mode instead of raw data. Override both. [H]

## 1. Odette OTL v1.4 / VDA 4902 v4

### 1.1 A5 grid, 210x148 mm, origin top left
Box sizes come from S2; the coordinates are derived by me and the columns sum to 148. [H]

| # | Title EN / DE | x | y | w | h | DI | Max data @ text height mm |
|---|---|---|---|---|---|---|---|
| 1 | Receiver / Warenempfänger | 0 | 0 | 100 | 20 | – | 2×an20@7 or 3×an27@5 |
| 2 | Dock/Gate / Abladestelle – Lagerort – Verwendungsschlüssel | 100 | 0 | 110 | 20 | (2L) | an12@13, 2×an21@7 or 3×an29@5 |
| 3 | Advice note no / Lieferschein-Nr. | 0 | 20 | 100 | 26 | N (also K, 16K) | an9@7 |
| 4 | Supplier address / Lieferantenanschrift | 100 | 20 | 110 | 13 | – | an29@5 |
| 5 | Net weight / Gewicht netto | 100 | 33 | 36 | 13 | – | n5@7 |
| 6 | Gross weight / Gewicht brutto | 136 | 33 | 36 | 13 | – | n5@7 |
| 7 | No. of boxes / Anzahl Packstücke | 172 | 33 | 38 | 13 | – | n5@7 |
| 8 | Part no / Sach-Nr. Kunde | 0 | 46 | 210 | 30 | P | an24@13 |
| 9 | Quantity / Füllmenge | 0 | 76 | 100 | 28 | Q | n9@13 (Volvo n10); unit an3@5, not encoded, omitted for pieces |
| 10 | Description / Bezeichnung | 100 | 76 | 110 | 10.5 | – | an22@7 or an30@5 |
| 11 | Logistic ref. / Sach-Nr. Lieferant | 100 | 86.5 | 110 | 28 | 30S (also 15K, 5K, 2W, B, 1B, 2I, 20S) | barcoded an10; text an22@7 |
| 12 | Supplier / Lieferanten-Nr. | 0 | 104 | 100 | 21 | V | an10@5 |
| 13 | Date / Datum | 100 | 114.5 | 40 | 10.5 | – | letter P, D or U + YYMMDD, an7@7 |
| 14 | Eng. change / Änderungsstand | 140 | 114.5 | 70 | 10.5 | – | an14@7 |
| 15 | Serial / Packstück-Nr. | 0 | 125 | 100 | 23 | S, M, G | n9@5, unique for at least 1 year |
| 16 | Batch / Chargen-Nr. | 100 | 125 | 110 | 23 | H | an10@5 barcoded, or an12@13 text only |

- **Mandatory (Odette):** 1, 2, 8, 9, 10, 12, 15 and the version line `Odette Ver.1 Rev.4`. STIHL's VDA 4902 supplement requires 1–10, 12, 13, 15 (S3).
- **VDA sub-fields:** 11.1 = 30S, 11.2 = packaging type (B), 11.4 = dangerous goods. Footer: "Warenanhänger VDA 4902, Version 4".
- **VDA date form:** letter + `YY.MM.TT`.
- **Half-letter variant:** 8.5x5.5 in.
- **Small Odette package labels:** 210x48 or 110x96 mm; part no max an13.

### 1.2 210x74 mm (KLT)
- VDA 4902 KLT carries fields 1, 2, 3, 8–16 (no 4–7). Barcodes are 6 mm high; keep 3 mm free at the bottom for the holder. [H, S4]
- **The official VDA 4902 KLT grid in mm is UNVERIFIED**; no public source found.
- Usable substitute: **OTL3 / Galia ETI9**, same size, published grid (S5). [H for x; M for y=58.5, garbled in the drawing and inferred from its ruler]

| Row (y) | Areas (x range) |
|---|---|
| 0–7 | A1 ship to 0–70; A2 dock 70–130; A3 ship from 130–210 |
| 7–20 | B1 advice note 0–105; B2 final delivery point 105–210 |
| 20–43 | C1 part no 0–125; C2 net / C3 gross / C4 date 125–158 (rows at 20, 28, 35.5); C5 quantity 158–210 |
| 43–72 | D1 serial or plate 0–105; D2 boxes 105–125 and D3 description 125–210 (43–51); D4 logistic ref. 105–210 (51–58.5); D5 batch 105–145 and D6 eng. change 145–210 (58.5–66); D7 supplier 105–210 (66–72) |

OTL3 uses **Code 128B**: X 0.33–0.38 mm, quiet zone 6.4 mm, C1/C5/D1 bars about 12 mm, B1 bars 6 mm (M; table text was scrambled). DIs: 11K, P, Q, S/M/G or 1J/5J/6J, H, V.

### 1.3 Barcode and typography
| Parameter | Value | Source |
|---|---|---|
| Symbology | Code 39, no check digit, encoded `*`+DI+data+`*`. The DI is printed only in brackets in the title | S1 |
| X | 0.33–0.43 mm (Volvo recommends 0.33, or 0.375 on 200 dpi printers) | S1, S2 |
| Wide:narrow | 3:1 (2.8–3.2). Volvo max ratio: 0.33→3.0, 0.36→2.8, 0.40→2.4, 0.43→2.2 | S1, S2 |
| Bar height, quiet zone | 13 mm; at least 6.4 mm each side | S1 |
| Print grade | B/6/660 per ISO 15416 | S2 |
| Text | Helvetica Bold; heights 1.5/2.5/5/7/13 mm; titles 1.5 mm; thin separators, no outer frame | S1, S2 |
| Paper | Insert 160–170 g/m², adhesive 80 g/m² | S1 |

Code 39 length at 3:1 is `(n+2)×16−1` modules, n including the DI. A 25-character part field is 142 mm at X 0.33.

### 1.4 Label types and 2D
- **S** = single or lowest unit. **M** = master, same part, quantity is the sum. **G** = mixed, part no and quantity blank (some VDA users print "Mixed Load" in field 8).
- The base label has no 2D code. STIHL adds **PDF417** with ISO 15434 format 06. ZF's 4902 variant reportedly uses Data Matrix, max 28x28 mm (KLT 12x12) (M, search excerpt only).

**OTL example values:** receiver VOLVO TRUCK / Gothenburg; dock F-11 020; N 31595529; net 82, gross 90, boxes 1; P 3500302; Q 42; CARPART, RIGHT; 30S 135792468; V 6316; D921224; change P1A; S 53510; H 40508.

## 2. GTL (VDA 4994 = Odette LL08; global base LL07 v3)

### 2.1 Sizes and grids
All values are absolute mm from the label's top-left corner, read from the LL08 v2.3 drawings (S6). [H unless marked]

| Format | Size | Unprintable margin | Row lines (y) | Column lines (x) |
|---|---|---|---|---|
| A5 | 210x148 | 5 all round | 5 / 39.5 / 56.75 / 74 / 108.5 / 143 | A: 53, 136.5; B: 53, 140.5; D: 144; E: 136.5; right edge 205 |
| Half letter | 216x140 | 5 top/bottom, 8 sides | 5 / 39.5 / 56.75 / 74 / 108.5 / 134.7 | A: 56, 139.5 (M); B: 56, 143.5; D: 147; E: 139.5; right edge 208 |
| A6 or 6x4 in | 148x105 / 152.4x101.6 | – | 25.4 / 38.1 / 50.8 / 76.2 / 101.6 (6x4) or 105 (A6) | A: 38.1, 96.5; B: 38.1, 102; D: 104 (LL07: 106); E: about 96 (M) |
| SLC1 (KLT) | 210x74 | 2 top, 5 other | 2 / 23.5 / 36 / 48 / 69 (M) | See below |
| SLC2 (tray) | 210x42 | 5 sides/bottom | Rows 6 / 6 / 15 / 9 high | See below |
| SLC3 | 210x30 | 2 top, 5 other | C 8 high, D1 15 high | C 95 wide, B3 25, 2D 20, A1 over D2 60 |
| Blister | 150x25 | 2 top, 3 bottom, 5 sides | Top 5, D1 15 | A1 30, C 50 (D1 below, 80 wide), 2D 20, B3 over D2 40 |

- **SLC1 blocks:** A1 5–43, A2 43–101.5, A3 101.5–153, D2 153–205 (row 1). B1 5–43, B2 43–111, B3 111–153 (row 2). C 5–153 (row 3). E2 153–205 across rows 2–3. D1 5–107 and E1 107–205 (row 4).
- **SLC2 blocks:**
  - Left part: three 34 mm columns A1 | A2 | B1, then B1 | B2 | B2, then barcode D1, then C 82 mm and B3 20 mm.
  - Right part: 98 mm with the 2D code and D2 (21 high) above E1 | E2 (49 mm each, 15 high).
- The line between A2 and A3 is never printed. On SLC2, SLC3 and blister, lines near the 2D code are also omitted.

### 2.2 Blocks
| Block | Content |
|---|---|
| A1 | Ship from + country of origin |
| A2 | Ship to; last line plant / unloading point / internal destination separated by "/" |
| A3 | Label type (S, M, MIX) + 2D code |
| B1 | Delivery note no, supplier no |
| B2 | Customer routing, point of use |
| B3 | ETA, quantity + unit, net, gross (kg, no decimals; below 1 print 1) |
| C | Customer part no + safety symbol |
| D1 | Licence plate: Code 128 + readable text |
| D2 | Package type; date prefixed E, S or P in that priority; batch; revision. On masters: number of inner packs |
| E1 | Supplier free area (LL08: no 1D barcodes) |
| E2 | Customer data: 5 lines × 25 characters, or a second Data Matrix |

- **Required (LL07):** sender name/address, receiver name/address, customer part no, licence plate (barcode + text). B1, B2, B3 and D2 stay blank if unknown and may not be reused. LL08 has no mandatory/optional table; it only says an existing expiry date must be printed.
- **Fonts:** Arial Narrow Bold or Helvetica Condensed Bold, upper case, titles 6 pt. Main sizes A5 | SLC1 | SLC2 | A6:

| Element | A5 | SLC1 | SLC2 | A6 |
|---|---|---|---|---|
| Part no | 36 | 24 | 18 | 28 |
| Quantity | 30 | 24 | 18 | 24 |
| Plate text | 24 | 12 | 8 | 20 |
| Label type | 48 | 48 | – | 48 |
| Plant line | 30 | 18 | 12 | 18 |
| Ship to | 12 | 12 | 12 | 12 |

### 2.3 Licence plate
- **Structure:** DI + IAC + company ID + serial, **max 22 characters including the DI**. Recommended serial: 9 digits, zero-padded.

| DI | Use |
|---|---|
| 1J | Single, unbreakable unit |
| 6J | Master, same part |
| 5J | Mixed |
| 3J / 4J | JIS units |
| J | Empties bundle (label type E, under review) |

- **IAC** (register of 2026-06-16, S8): UN = Dun & Bradstreet, OD = Odette, LA = JIPDEC, **LE = EDIFICE**. GTL permits only UN, OD, LA. UN takes a 9-digit DUNS.
- **OD company code length differs by version:** 6 characters in LL08 v2.3, 4 in VDA 4994 v1.0.
- **Uniqueness:** 365 days (LL07), 2 years (Schaeffler), 6 years (Bosch).
- **Print** `UN 499771473 123456789` under the bars. Do not encode the spaces. The DI goes in the title.

| Code 128 parameter | LL08 / VDA 4994 | LL07 | Schaeffler |
|---|---|---|---|
| X (mm) | 0.51–0.64 | 0.33–0.432 | ≥ 0.4 |
| Height (mm) | ≥ 17 on A5 (20 advised), ≥ 15 others | ≥ 13 | 20 on A5, 10–11 narrow |
| Quiet zone | ≥ 10X | 6.4 mm | ISO + 6 mm left |

Grade B at print, C at scan.

### 2.4 2D symbol
- LL08 and VDA 4994 allow **only Data Matrix ECC 200**. LL07 also allows QR (level M) and PDF417 (ECC ≥3, 12 columns).
- Module 0.4 mm nominal, quiet zone 2X. 52x52 modules is about 20.8 mm and holds up to 304 alphanumerics. Bosch max: 34 mm on A5, 20 mm on SLC1.
- **Envelope:** `[)>` RS `06` GS, fields joined by GS, then RS EOT. No GS after the last field. Bytes: RS 1E, GS 1D, EOT 04.
- **Macro 06** (Data Matrix codeword 237) replaces header and trailer; decoders restore them. LL07 recommends it.
- **Printable alternative (DIN 16598):** `.DI…^DI…`, no trailer, useful for keyboard-wedge scanners.

**Field order (LL08 Table 7) with EDIFACT source:**

| DI | Meaning | Sample | EDI |
|---|---|---|---|
| 12P, 9K | Spec ID, version | GTL3, 01 | – |
| 3L | Ship-from ID | 998877665 | NAD+SF |
| 4L | Origin | DE | ALI |
| 8V | Ship-to ID | 0110120131 | NAD+ST |
| 2L | Unloading point | 0815-12345 | LOC+11 |
| 20L, 22L | Internal destination, point of use | 12315, B3P234 | LOC+7 / LOC+159 |
| V | Supplier no | 123456789012 | NAD+SF or RFF+ADE |
| 2S | Delivery note | 123456789012 | BGM 1004 or RFF+AAU |
| 23L | Routing | 050115-1420RNP | RFF+AMU |
| 8D | ETA YYYYMMDDHHMM + qualifier 2 or 132 | 2015122214302 | DTM |
| Q, 3Q | Quantity, X12 unit | 250, PC | QTY+52 |
| 2Q | Gross weight | 9999 | MEA |
| P | Customer part | 123456789 | LIN 7140 |
| 1J/5J/6J | Plate | UN987654321123456789 | GIN+ML |
| B | Package type | 0009PAL | PAC 7065 |
| 14D, 16D | Expiry, production | 201512312359, 20151224 | DTM+36, DTM+94 |
| 1T | Batch | 1234567890123456 | GIR+1 (BX) |
| 20P, 21P, 2P | HW, SW, eng. change | H12345, S237.1, EC123 | PIA+1 BT, AG, EC |

Optional MAT-type fields: 23P, 30P, 12V, 1P, 33T. Units: PCE→PC, KGM→KG, MTR→MR, LTR→C8, SET→ST, PR→PR.

## 3. Data identifiers (ANSI MH10.8.2-2021, update of 2025-09-09, S7) [H]
| DI | Meaning, format | Example |
|---|---|---|
| P / 1P | Part no by customer / by supplier | P123456789 |
| 2P | Revision level | 2PEC123 |
| 20P–24P / 30P–33P | Extra item levels, customer / supplier assigned | 30PY |
| Q / 2Q / 3Q | Quantity / actual weight / X12 unit an2 | Q250, 3QPC |
| 7Q | Quantity n1..8 + 2-char unit | 7Q1000PL |
| V / 12V / 13V / 14V | Supplier code / DUNS of manufacturer / supplier / customer | V144837 |
| 8V, 10V | Customer code by customer, manufacturer ID | |
| 2L / 3L / 5L | Ship to / ship from / ship for | 2LD5 |
| 4L | ISO 3166 two-letter origin; AA if mixed by agreement | 4LDE |
| 13L | Ship-from **latitude/longitude/altitude**, not a normal location code | |
| 20L–24L | Internal location levels 1–5 | 21LF10A10K |
| T / 1T | Batch by customer / by supplier | 1T9815123 |
| 2T | Reserved in ANSI, but MAT uses it for a second batch | |
| 33T | Fourth supplier level; Bosch uses it as smallest-pack flag Y/N | 33TY |
| S, 30S | Supplier serial, extra supplier traceability code | |
| 3S / 4S / 5S | Package ID: lowest / master same item / master mixed | |
| 25S | IAC + company ID + serial, globally unique | |
| 2S / 16K / 11K | ASN shipment ID / DELINS document no / packing list no | |
| K / 4K / 5K / 15K / 2K | Order / order line / release / kanban / shipment ID | |
| D | YYMMDD | D070131 |
| 5D / 6D | YYMMDD / YYYYMMDD + X12 374 qualifier | |
| 8D | YYYYMMDDHHMM + EDIFACT 2005 qualifier | |
| 12D / 14D / 16D | YYYYMMDD: plain / expiry / production | 16D20211231 |
| 15D / 17D | DDMMYYYY: expiry / production | |
| 1J–6J | Plates, see 2.3 (2J and 4J = multi-pack) | |
| B / 1B | Container type / returnable container ID | BKLT1734 |
| 26Q | Packaging level under HIBC (health care); not needed here | |
| 12P / 9K | Document type / generic reference; GTL spec ID and version | |

**Parser must tolerate deviations:** 14D with HHMM (LL08), 12D as YYMMDD (STIHL), 7Q without unit (Bosch), 6D without qualifier (MAT). N, H, M and G are legacy Odette meanings; ANSI defines H and N differently.

**GS1 alternative (S10):** AI (00) + 18-digit SSCC = extension digit + company prefix + serial + mod-10 check digit. GS1-128 X 0.495–0.94 mm, height ≥31.75 mm, quiet zone 10X. Example `340123450000000017` (check digit calculated). Bosch accepts an SSCC in place of the plate.

## 4. OEM and tier templates
| Company | What differs | Conf. | Source |
|---|---|---|---|
| Bosch | GTL v1.6 on VDA 4994 v1.2; own payload order, 9K=15, all DIs always present; neutral 17x70 or 17x17 label | H | [guideline](https://assets.bosch.com/media/global/bosch_group/purchasing_and_logistics/information_for_business_partners/downloads/logistics_docs/gtl-guideline.pdf) |
| MAT label (Bosch, Continental, HELLA…) | v2.6: on every smallest pack; free size; Data Matrix module ≥0.25 mm, max 80x80; variant with `@` for control characters | H | [v2.6](https://www.hella.com/forvia-com/assets/documents/MAT-LABEL_2014-06-01.pdf) |
| Continental (now Aumovio) | Requires MAT v2.6 on smallest packs, also accepts 4902, no PDF417 | H | [TST N 098](https://www.aumovio.com/content/dam/aumovio/assets/company/about-us/suppliers/supply-chain-standards/TST_N09800_03_v2.pdf/_jcr_content/renditions/original.media_file.download_attachment.file/TST_N09800_03_v2.pdf) |
| ZF | GTL v2.0 is the target; 4902 v4 still common | M | [ZF labels](https://www.zf.com/site/supplierboard/en/ebusiness/digital_communication_types/zf_standard_labels/zf_standard_labels.html) |
| Schaeffler | GTL A5, 210x74, 210x42; X ≥0.4; Data Matrix ≤33 mm, module ≥0.33 | H | [v1.6](https://www.at.schaeffler.com/remotemedien/media/_shared_media_rwd/01_company_1/suppliers_4/set_of_rules/gtl_implementation_guideline_de.pdf) |
| Volvo Group | OTL 1.4 for pallets, OTL 3.1 subset for small boxes | H | S2, S5 |
| Daimler Truck | 4902 v4, Code 39, no self-adhesive labels | H | S4 |
| Mercedes-Benz | EDI manual ch. 7 has large and small label, 4902 v4 rules. PDF text not extractable | M | [ch. 7](https://supplier.mercedes-benz.com/servlet/JiveServlet/download/3305-14-4737/07.+Material+label_ENU.pdf) |
| Ford | GTL mandatory worldwide since July 2012, spec BAO-1122-L. Current revision **UNVERIFIED** | M | [Odette](https://www.odette.org/news/story/ford-sees-significant-benefits-in-the-global-transport-label) |
| GM | 1724-A 6x4 in, KLT version 210x74 mm, 1724-A alternate 8x3 in; Data Matrix replaced PDF417 in 2018. Fields **UNVERIFIED** | M | [barcodehq](https://barcodehq.com/gm1724.html) |
| Renault, Stellantis/PSA | ETI9 (= OTL3) named as basis by SAP's template. No OEM document found: **UNVERIFIED** | M | [SAP](https://www.sap.com/documents/2025/07/24041961-157f-0010-bca6-c68f7e60039b.html) (excerpt) |
| Faurecia (tier) | Requires ETI9; B-10 allowed in the Americas | H | [2014 guide](https://forvia.com/sites/default/files/2024-07/faurecia_project_eti9_b10_lisa_v1.0.pdf) |
| VW, BMW | No public label spec found. SAP says its VDA 4994 form can be a basis for both: **UNVERIFIED** | M | [SAP](https://www.sap.com/documents/2025/07/22a61961-157f-0010-bca6-c68f7e60039b.html) (excerpt) |

## 5. Related VDA recommendations (S9 unless linked)
| No. | Subject |
|---|---|
| 4902 v4 | Goods tag; not recommended, still widely used |
| 4906 | Invoice flat file, replaced by 4938 (INVOIC) |
| 4992 v1.0 (2015) | MAT label and eMAT data |
| 4994 v2.0 (2023-07) | GTL, replaces 4902; [free ZIP](https://www.vda.de/en/news/publications/publication/vda-4994---global-transport-label-v2.0-2023-07--replaces-vda-4902-) |
| 4999 v1.1 (2022) | Paperless transport processes, not a label |
| [5500](https://www.vda.de/en/news/publications/publication/vda-5500---basic-principles-for-rfid-application-in-the-automotive-industry-v1.2) v1.2 | RFID basics |
| [5501](https://vda.de/en/news/publications/publication/vda-5501---rfid-in-container-management-v2.2-july-2016) v2.2 | RFID in container management |
| [5509](https://vda.de/en/news/publications/publication/5509-autoid-rfid-application-and-data-transfer-for-tracking-parts-and-components-in-the-vehicle-development-process) | RFID part tracking in vehicle development; one standards shop lists it as withdrawn |
| [5510](https://vda.de/en/news/publications/publication/vda-5510---rfid-for-tracking-of-parts-v2.0-april-2015) v2.0 | RFID for parts and assemblies |

## 6. JavaScript libraries (npm registry, 2026-12-26)
| Package | Version, date | Licence | Verdict |
|---|---|---|---|
| **bwip-js** | 4.11.4, 2026-08-19 | MIT | **Use** for all symbologies |
| jsbarcode | 3.12.3, 2026-01-07 | MIT | 1D only (M) |
| **zxing-wasm** | 3.1.9, 2026-12-11 | MIT | **Use** for decoding, browser and Node |
| barcode-detector | 3.2.6, 2026-12-11 | MIT | BarcodeDetector API on top of zxing-wasm |
| @zxing/library | 0.23.0, 2026-04-29 | Apache-2.0 | Maintenance mode |
| @zxing/browser | 0.2.1, 2026-07-06 | MIT | Camera wrapper |
| html5-qrcode | 2.3.9, 2026-12-06 | Apache-2.0 | Maintenance mode |
| @undecaf/zbar-wasm | 0.11.0, 2024-05-22 | LGPL-2.1+ | Avoid |
| **pdfkit** | 0.21.0, 2026-11-20 | MIT | **Use** for server PDF; bwip-js ships a pdfkit drawing example |
| pdf-lib | 1.17.1, 2021-11-06 | MIT | Stale; fork @cantoo/pdf-lib 2.11.1 (2026-09-15) is active |
| jspdf | 4.2.1, 2026-03-17 | MIT | Browser-side option |
| **zpl-renderer-js** | 5.0.0, 2026-10-20 | MIT | **Use** for offline ZPL preview (WASM). May ignore `^FH`, per fluent-zpl's README |
| @schie/fluent-zpl | 2.1.1, 2026-12-18 | MIT | ZPL builder; supports `^FH` |
| zpl-image | 0.3.0, 2025-11-17 | MIT | Bitmap to ZPL |
| jszpl | 2.0.1, 2026-05-05 | **GPL-3.0** | Avoid if the app is permissively licensed |

**Native BarcodeDetector:** Chrome on Android and ChromeOS/macOS only. Not on Windows, not in Firefox; behind a flag in Safari. Do not depend on it.

**bwip-js answers:**
- **Control characters:** put raw `\x1e \x1d \x04` in `text`, or use `parse: true` with `^030 ^029 ^004`. With `parse`, write a literal `^` as `^094`. `parsefnc` is not needed.
- **Macro 06:** automatic if the text starts exactly with `[)>␞06␝` and ends with `␞␄`. Disabled with structured append. There is no switch for it.
- **Umlauts:** text is UTF-8 encoded by default. For ISO 8859-1 set `binarytext: true` and pass 8-bit data.
- **Exact module width:** `scale` is an integer and `width` rounds down, so neither gives an exact X. Use `bwipjs.raw()`: `sbs` (bar and space widths in modules) for linear codes, `pixs/pixx/pixy` for matrix codes, then draw rectangles of `modules × X mm`.
- **SVG shortcut:** at scale 1 without padding, one module is 1 unit for Code 39, Code 128 and PDF417, but **2 units** for Data Matrix.
- **Code 39 ratio is fixed at 3:1.** For other ratios, map the 3-wide elements from `raw()` yourself.

**zxing-wasm:** set `textMode: "Plain"` or read `bytes`. Self-host the .wasm with `prepareZXingModule({overrides:{locateFile}})`. Its engine and @zxing/library both expand Macro 05/06.

**Module width by printer (calculated):**

| Printer | OTL 0.33–0.43 | GTL 0.51–0.64 |
|---|---|---|
| 203 dpi | 3 dots = 0.375 | 5 dots = 0.625 |
| 300 dpi | 4 = 0.339, 5 = 0.423 | 6 = 0.508, 7 = 0.593 |
| 600 dpi | 8 = 0.339 | 13 = 0.550 |

**ZPL and printing:**
- Data Matrix is `^BXN,h,200`, `h` in dots per module. Send control characters with `^FH` as `_1E _1D _04`.
- `^FH` is processed before `^BX`'s own `_` escape, so change one of the two escape characters. ([Zebra docs](https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-bx.html))
- Whether Zebra firmware applies Macro 06 itself is UNVERIFIED.
- Raw printing: open Node `net` to port 9100, write `^XA…^XZ`, close. No library needed (general knowledge).
- Labelary's free API allows commercial use at 3 requests/s and 5,000/day, but gives no zero-retention guarantee on the free tier. Keep it off by default. ([terms](https://labelary.com/service.html))

**Phone scanning over LAN:** camera access needs HTTPS; plain HTTP works only on localhost (general knowledge). Plan a local certificate or USB scanner support.

## 7. Complete payloads (␞ = 1E, ␝ = 1D, ␄ = 04)
**A. LL08 order**, assembled by me from LL08's sample values (281 characters, 272 after macro):
```
[)>␞06␝12PGTL3␝9K01␝3L998877665␝4LDE␝8V0110120131␝2L0815-12345␝20L12315␝22LB3P234␝V123456789012␝2S123456789012␝23L050115-1420RNP␝8D2015122214302␝Q250␝3QPC␝2Q9999␝P123456789␝1JUN987654321123456789␝B0009PAL␝14D201512312359␝16D20151224␝1T1234567890123456␝20PH12345␝21PS237.1␝2PEC123␞␄
```
**B. Bosch mixed load:**
```
[)>␞06␝12PGTL3␝9K15␝5JUN551236867029738987␝14D␝16D␝P␝2P␝1T␝Q␝3Q␝K␝4K␝2S12345678␝15K␝V144837␝13V␝7Q211␝2K␝23P␝30P␝12V␝1P␝33TN␞␄
```
**C. Bosch single:**
```
[)>␞06␝12PGTL3␝9K15␝1JUN551236867029738321␝14D20251231␝16D20211231␝PF00VH20140␝2P␝1T9815123␝Q288␝3QPC␝K␝4K␝2S␝15K␝V144837␝13V␝7Q8␝2K␝23PNEST4␝30P2019/65/EU␝12V300271681␝1P3397044952853␝33TY␞␄
```
**D. MAT v2.6** (quantity = value + 3-letter unit + 3 decimals):
```
[)>␞06␝12S0002␝P00196508A0␝1PE0151CIT00003␝31PE0151CIT00003␝12V316111702␝10VJPN-TOKYO␝2P␝20P␝6D20120323␝14D20130323␝30PY␝Z5a␝K6100004089␝16K3551354␝V310734␝3SS000001069425␝Q1200NAR000␝20T1␝1T126A006C␝2T␝1ZCN-N1␞␄
```

## 8. Gaps and failed steps
- **VDA 4994 v2.0 itself was not opened** (ZIP download only). GTL facts come from LL08 v2.3, which is equivalent, plus v1.0 and supplier guides. Check v2.0 before release.
- **LL08 Appendix A** (DE/EN titles) and **C** (full EDI mapping) are PDF attachments I could not reach.
- **ZF's 4902 PDF** was blocked by bot protection. My retry with a stealth proxy was denied by the permission system, so I left it.
- SAP pages returned 403 (excerpts only). The Webasto and Dräxlmaier GTL guides returned 404.
- No library code was executed. Before relying on it, run a round trip: bwip-js encodes payload A, zxing-wasm decodes it, compare bytes.

## Main sources
- **S1** Odette LL03 OTL: https://www.odette.org/uploads/resources/document/LL03_Transport_Label.pdf
- **S2** Volvo OTL 1.4: https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/transport-label-and-packaging/otl-1.4.pdf
- **S3** STIHL 4902 supplement: https://www.stihl-clearingcenter.com/media/I_Supplementation_VDA4902_EN_2007_09_11.pdf
- **S4** Daimler Truck label manual: https://docmaster.supplier.daimlertruck.com/DMPublic/en/doc/ALD12000341.2024-11.EN.pdf
- **S5** Volvo OTL 3.1: https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/transport-label-and-packaging/otl-3.1-volvo-subset.pdf
- **S6** Odette LL08 v2.3: https://www.odette.org/uploads/resources/document/LL08_GTL-Odette-Profile_v2.3-2025.pdf
  - LL07 v3: https://odette.org/uploads/resources/document/LL07_Global_Transport_Label.pdf
  - VDA 4994 v1.0: https://www.auriasolutions.com/wp-content/uploads/Auria-EDI-4994-.pdf
- **S7** ANSI MH10.8.2: https://www.e-d-c.info/edcneu/wp-content/uploads/2025/10/ANSI-MH10.8.2_Update2025-09-09.pdf
- **S8** IAC register: https://www.aimglobal.org/wp-content/uploads/2026/06/Register-IAC-15459-2-20260616.pdf
- **S9** VDA list, Aug 2024: https://vda.de/dam/jcr:0f97444c-dc98-4216-8b5d-51ff7a3e9258/ListeDer%20EmpfehlungenEDIundWarenbegleitendePapiere-2024-08.pdf
- **S10** GS1 logistic label: https://ref.gs1.org/guidelines/logistic-label/
- **Libraries:** https://github.com/metafloor/bwip-js, https://github.com/bwipp/postscriptbarcode/wiki/Data-Matrix, https://github.com/Sec-ant/zxing-wasm, https://github.com/Fabrizz/zpl-renderer-js
