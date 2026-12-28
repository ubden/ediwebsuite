# EDIFACT engine: implementation facts (automotive)

**Status tags**
- No tag: read in the cited source.
- **[P]**: my engineering recommendation, not a standard.
- **UNVERIFIED**: not confirmed.

## 0. Findings that change the design

1. **Accept syntax `UNOC:X` and an 8-digit UNB date.** VDA 4900 v3.0 (Apr 2022) recommends the syntax-3-compatible profile of syntax 4 (ISO 9735-11). DE 0002 is then `X`, DE 0017 is CCYYMMDD, and UNA5 stays blank. Older traffic is `UNOx:3` with YYMMDD. [VDA 4900](https://www.vda.de/dam/jcr:7341afa9-9059-4c62-b8d8-c8eab64e5e23/VDA%204900%20DE%20EDIFACT%20Nutzdatenrahmen%20V3%202022-04.pdf)
2. **VDA 4987 is no longer only D.07A.** VW's current guide uses `DESADV:D:20B:UN:GAVF30`. D.20B adds EFI groups, so LIN is SG15 in D96A/D97A, SG17 in D07A and SG19 in D20B. Never hard-code group numbers; key on path and trigger segment. [VW 4987 T2](https://www.vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/despatch/VDA4987T2_Despatch_Advice_Material.pdf)
3. **SCC and QTY swap order.** In D96A, SCC follows QTY. From D97A on, SCC is the trigger and QTY sits inside it.
4. **No permissively licensed npm package found covers D97A, D04A or D07A as a set.** Write our own engine and encode our own trees (section 4).

**Current VDA versions** ([VDA list, Aug 2024](https://vda.de/dam/jcr:0f97444c-dc98-4216-8b5d-51ff7a3e9258/ListeDer%20EmpfehlungenEDIundWarenbegleitendePapiere-2024-08.pdf))

| VDA | Content | Version | Replaces |
|---|---|---|---|
| 4984 | DELFOR | 3.0 (2022) | 4905 |
| 4985 | DELJIT JIT | 3.1 (2023) | 4915 |
| 4986 | DELJIT JIS | 3.0 (2022) | 4916 |
| 4987 | DESADV | 3.0 (2022); [VDA site lists 3.1, 2023-06](https://www.vda.de/en/news/publications/publication/vda-4987---despatch-advice-with-edi-v3.1-2023-06--replaces-vda-4913-) | 4913 |
| 4938 T2 | INVOIC | 3.0 (2022) | 4906, 4908, 4932 |
| 4937 | Automated feedback (RECADV) | 3.0 | – |
| 4988 | REMADV | 2.0 | 4907 |
| 4990 | INVRPT | 2.0 | – |
| 4945 | IFTSTA | 3.0 | 4921 |

- 4984 v3.0 still uses D.04A, according to a search snippet of a Brose guide.
- The base directory of 4938 T2 v3.0 is UNVERIFIED (v2.4 is D.07A).

---

## 1. Syntax

Sources: [ISO 9735 v1–3 text](https://service.unece.org/trade/untdid/texts/d422_d.htm), [v4 PDFs (JWG1)](https://service.gefeg.com/jwg1/Current/d41.htm), [Odette OS11](https://www.odette.org/uploads/resources/document/OS11_Structure_of_an_EDIFACT_Interchange_v1.0_2021-05-07-125201.pdf), VDA 4900.

### UNA (exactly 9 characters)

| Position | Meaning | Default |
|---|---|---|
| 4 | component separator | `:` |
| 5 | element separator | `+` |
| 6 | decimal mark | `.` or `,` |
| 7 | release character (space = unused) | `?` |
| 8 | v3 and profile X: blank; v4: repetition separator | space / `*` |
| 9 | segment terminator | `'` |

- UNA is optional, sits directly before UNB and takes precedence. VDA strongly recommends sending it.
- By the letter of v1–3, UNOB and higher without UNA default to IS4/IS3/IS1 (0x1C/0x1D/0x1F). Real files use printable separators.
- UNA and everything up to and including S001 is ASCII, so the charset can be sniffed first.

**Release character:** the next character is literal, and `??` means `?`. It is not counted in length. Example: `10?+10=20` → `10+10=20`.

### Charsets (DE 0001, [list](https://service.gefeg.com/jwg1/Current/cl/cl1.htm))

| Code | Charset | Code | Charset |
|---|---|---|---|
| UNOA | ASCII, no lower case | UNOH | 8859-4 |
| UNOB | ASCII | UNOI | 8859-6 |
| UNOC | 8859-1 | UNOJ | 8859-8 |
| UNOD | 8859-2 | UNOK | 8859-9 (Turkish) |
| UNOE | 8859-5 | UNOL | 8859-15 |
| UNOF | 8859-7 | UNOW | UTF-8 |
| UNOG | 8859-3 | UNOX / UNOY | ISO 2022 / ISO 10646 octet |

- VDA supports only UNOA–UNOD, plus UNOW by bilateral agreement.
- Sources conflict on UNOG: JWG1 marks it not valid in v3, while OS11 lists it.

### Service segments (v3)

| Segment | Elements |
|---|---|
| UNB | S001(0001 a4, 0002 n1) + S002(0004 an..35, 0007 an..4, 0008 an..14) + S003(0010 an..35, 0007, 0014 an..14) + S004(0017 n6, 0019 n4) + 0020 an..14 + S005(0022, 0025) + 0026 an..14 + 0029 a1 + 0031 n1 + 0032 an..35 + 0035 n1 |
| UNG | 0038 + S006(0040, 0007) + S007(0044, 0007) + S004 + 0048 an..14 + 0051 + S008(0052, 0054, 0057) + 0058 |
| UNH | 0062 an..14 + S009(0065 an..6, 0052, 0054, 0051, 0057 an..6) + 0068 an..35 + S010(0070 n..2, 0073 C/F) |
| UNS | 0081 = D or S |
| UNT | 0074 segment count **including UNH and UNT** + 0062 |
| UNE | 0060 message count + 0048 |
| UNZ | 0036 message count, **or group count if UNG is used** + 0020 |

**Control checks:** UNT 0062 = UNH 0062; UNE 0048 = UNG 0048; UNZ 0020 = UNB 0020; all three counters.

**Automotive rules**
- One message type per interchange (VDA 4900).
- UNG not recommended; UNO/UNP not supported.
- No CR/LF in output.
- 0035 = 1 only for tests.
- 0007 = `59` marks an Odette ID.
- UNH 0057 carries the VDA subset code.
- Above 999,999 segments, split the message using S010.

### v3 vs v4

| Topic | v3 | v4 | Profile X |
|---|---|---|---|
| DE 0002 | 3 | 4 | X |
| UNB date | YYMMDD | CCYYMMDD | CCYYMMDD |
| Repetition separator | none | `*` (UNA5) | none, blank |
| Extra S001 fields | – | 0080, 0133, 0076 | not used |
| UNO/UNP, UGH/UGT | no | yes | UNO/UNP not supported |
| `.5` without leading digit | invalid | allowed | – |
| Exponent `E` | no | allowed | – |

### Value rules
- Minus sign and decimal mark are not counted in length. No thousands separator, no `+` sign.
- Drop leading zeros in variable-length numerics and trailing spaces in text.
- Trailing separators must be truncated (error 45).
- An interchange holds either only groups or only messages (error 30 if mixed).

### CONTRL (ISO 9735-4)
- v4 identifier: `CONTRL:4:1:UN`. For v3 interchanges the identifier is UNVERIFIED (`D:3:UN` is common).
- Tree: `UNH, UCI, SG1 C999999[UCM, SG2 C999[UCS, UCD C99]], SG3 C999999[UCF, SG4 C999999[UCM, SG5 C999[UCS, UCD C99]]], UNT`
- SG1 is used when the subject has no groups, SG3 when it has.
- [0083](https://service.gefeg.com/jwg1/Current/cl/cl14.htm) action codes: **4** rejected; **7** acknowledged; **8** interchange received.
- One CONTRL per subject interchange, plus an optional receipt with action 8. Never answer a CONTRL-only interchange. It covers syntax only, not business acceptance.

**[0085](https://service.gefeg.com/jwg1/Current/cl/cl15.htm) codes, good as our canonical validator codes**

| Code | Meaning | Code | Meaning |
|---|---|---|---|
| 2 | syntax version unsupported | 28 | references do not match |
| 7 | wrong recipient | 29 | control count mismatch |
| 12 | invalid value | 30 | groups and messages mixed |
| 13 | missing | 32 | lower level empty |
| 14 / 15 | value / item not supported here | 35 / 36 | too many segment / group repetitions |
| 16 | too many constituents | 37 | invalid character type |
| 21 / 22 | invalid characters / service characters | 39 / 40 | too long / too short |
| 23 | unknown sender | 45 | trailing separator |
| 25 | test indicator unsupported | 46 | charset not supported |
| 26 | duplicate | 48 | dependency condition violated |

### Edge cases and handling

| Case | Handling |
|---|---|
| Missing UNA | Legal. Use printable defaults even for UNOB+ [P]. If byte 4 after `UNB` is 0x1D, use the IS set [P] |
| CR/LF after segments | Not in the charsets. Strip after terminators on read, never emit by default |
| CR/LF inside a value (80-column wrap) | Strip and warn [P] |
| Newline as the real terminator | Occurs if UNA9 is LF; follow UNA [P] |
| BOM, leading blanks, mail headers | Scan for `UNA` or `UNB` + separator, skip and warn [P] |
| Several interchanges in one file | Loop after UNZ; a new UNA resets separators [P] |
| Trailing junk, NUL, 0x1A | Ignore whitespace and control characters; report anything else as a warning [P] |
| UNA5 blank | Repetition separator disabled |
| `*` in a v3 file | Plain data, not a separator |
| Lower case under UNOA, or UTF-8 bytes under UNOC | Decode anyway, issue 21 as warning; if bytes are valid multi-byte UTF-8, offer re-decoding [P] |
| UNT/UNZ count wrong | Issue 29, keep parsing [P] |
| UNZ missing (truncated file) | Error, but show the parsed messages [P] |
| `DTM+2'` or trailing `+` | Tolerate, issue 13 or 45 (Norma's own public sample contains `DTM+2'`) |
| Comma decimals | Without UNA both marks are legal; normalise internally |
| `TAG:1:2+` explicit nesting | v1–3 only, rare; do not crash |

**Auto-detection order [P]**
1. Strip BOM and whitespace.
2. `UNA`/`UNB` → EDIFACT.
3. `ISA` → X12.
4. Otherwise try the VDA fixed-length detector.
5. Read S001, choose the decoder, then dispatch on UNH S009 (type, release, association code).

---

## 2. Message structures

**Notation:** `SGn C10[trigger, …]`. A bare tag is M1. `C5` means conditional, max 5.

**How the trees were checked**
- D96A segment tables: `https://service.unece.org/trade/untdid/d96a/trmd/<msg>_s.htm` (same pattern for d97a).
- Later releases: `…/dNNx/trmd/<msg>_c.htm`.
- DELFOR, DELJIT and DESADV for D97A, DELFOR and DELJIT for D04A, DESADV D07A, and RECADV and APERAK D96A also match an independent mapping ([php-edifact](https://github.com/php-edifact/edifact-mapping)).
- Update, December 2026: all trees in `packages/core/src/edifact/trees.ts`, also ORDERS, ORDRSP and INVOIC D97A, were compared with that mapping by a script. No differences are left.

### DELFOR

**D96A** (two alternative layouts: location-driven SG4→SG8, or product-driven SG18→SG24)
```
UNH, BGM, DTM M10, SG1 C10[RFF, DTM C1], SG2 C20[NAD, LOC C10, SG3 C5[CTA, COM C5]], UNS,
SG4 C500[NAD, LOC C10, FTX C5, SG5 C10[DOC, DTM C10], SG6 C5[CTA, COM C5], SG7 C10[TDT, DTM C5],
  SG8 C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C100, GIR C100, LOC C100, DTM C5, FTX C5,
    SG9 C5[CTA, COM C5], SG10 C10[RFF, DTM C1], SG11 C10[TDT, DTM C5],
    SG12 C200[QTY, SCC C1, DTM C2, SG13 C10[RFF, DTM C1]],
    SG14 C50[PAC, MEA C10, QTY C5, DTM C5, SG15 C10[PCI, GIN C10],
      SG16 C10[QVR, DTM C5, SG17 C10[RFF, DTM C1]]]]],
SG18 C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C100, GIR C100, DTM C5, FTX C5,
  SG19 C10[RFF, DTM C1], SG20 C50[QTY, SCC C1, DTM C2, SG21 C10[RFF, DTM C1]],
  SG22 C10[PAC, MEA C10, QTY C5, DTM C5, SG23 C10[PCI, GIN C10]],
  SG24 C500[NAD, LOC C10, FTX C5, SG25 C10[DOC, DTM C1], SG26 C5[CTA, COM C5],
    SG27 C50[QTY, SCC C1, DTM C2, SG28 C10[RFF, DTM C1]],
    SG29 C10[QVR, DTM C5, SG30 C10[RFF, DTM C1]], SG31 C10[TDT, DTM C5]]],
UNS, CNT C5, FTX C5, UNT
```

**D97A** (no UNS/CNT; GIS triggers the ship-to block)
```
UNH, BGM, DTM M10, FTX C5, SG1 C10[RFF, DTM C1],
SG2 C99[NAD, SG3 C10[RFF, DTM C1], SG4 C5[CTA, COM C5]], SG5 C10[TDT, DTM C5],
SG6 C9999[GIS, SG7 C1[NAD, LOC C10, FTX C5, SG8 C10[RFF, DTM C1], SG9 C10[DOC, DTM C10],
    SG10 C5[CTA, COM C5], SG11 C10[TDT, DTM C5]],
  SG12 C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C999, GIR C999, LOC C999, DTM C5, FTX C5,
    SG13 C10[RFF, DTM C1], SG14 C10[TDT, DTM C5],
    SG15 C10[QTY, DTM C2, SG16 C10[RFF, DTM C1]],
    SG17 C999[SCC, SG18 C999[QTY, DTM C2, SG19 C10[RFF, DTM C1]]],
    SG20 C99[PAC, MEA C10, QTY C5, DTM C5, SG21 C10[PCI, GIN C10]],
    SG22 C999[NAD, LOC C10, FTX C5, SG23 C10[DOC, DTM C1], SG24 C5[CTA, COM C5],
      SG25 C10[QTY, DTM C2, SG26 C10[RFF, DTM C1]],
      SG27 M999[SCC, SG28 M999[QTY, DTM C2, SG29 C10[RFF, DTM C1]]], SG30 C10[TDT, DTM C5]]]], UNT
```

**D04A (VDA 4984)**
```
UNH, BGM, DTM M10, FTX C5, SG1 C99[RFF, DTM C9],
SG2 C99[NAD, SG3 C99[RFF, DTM C5], SG4 C5[CTA, COM C5]], SG5 C10[TDT, DTM C5],
SG6 C9999[GEI, SG7 C1[NAD, LOC C10, FTX C5, SG8 C99[RFF, DTM C9], SG9 C10[DOC, DTM C10],
    SG10 C5[CTA, COM C5], SG11 C10[TDT, DTM C5]],
  SG12 C9999[LIN, PIA C10, IMD C10, MEA C5, ALI C5, GIN C999, GIR C999, LOC C999, DTM C9, FTX C5,
    SG13 C99[RFF, DTM C9], SG14 C9[CTA, COM C9], SG15 C10[TDT, TMD C1, DTM C5],
    SG16 C99[QTY, DTM C2, SG17 C99[RFF, DTM C9]],                 <- cumulatives, receipts
    SG18 C999[SCC, SG19 C999[QTY, DTM C9, SG20 C99[RFF, DTM C9]]], <- schedule
    SG21 C99[PAC, MEA C10, QTY C5, DTM C5, SG22 C10[PCI, GIN C10]],
    SG23 C999[NAD, LOC C10, FTX C5, SG24 C10[DOC, DTM C1], SG25 C5[CTA, COM C5],
      SG26 C10[QTY, DTM C2, SG27 C99[RFF, DTM C9]],
      SG28 M999[SCC, SG29 M999[QTY, DTM C2, SG30 C99[RFF, DTM C9]]], SG31 C10[TDT, DTM C5]],
    SG32 C9[PRI, CUX C1, DTM C9]]], UNT
```

### DELJIT

**D97A**
```
UNH, BGM, DTM M10, FTX C5, SG1 C10[RFF, DTM C1], SG2 C20[NAD, LOC C10, FTX C5, SG3 C5[CTA, COM C5]],
SG4 M9999[SEQ, DTM C5, GIR C99, LOC C5, SG5 C5[PAC, SG6 C999[PCI, GIN C10]],
  SG7 C9999[LIN, PIA C10, IMD C10, ALI C5, GIR C5, TDT C5, FTX C5, PAC C5, DTM C5,
    SG8 C5[RFF, DTM C1], SG9 C5[LOC, SG10 C5[CTA, COM C5]],
    SG11 C100[QTY, SCC C1, DTM C2, SG12 C5[RFF, DTM C1]]]], UNT
```

**D04A** (header to SG6 as D97A)
```
SG7 C9999[LIN, PIA C10, IMD C99, ALI C5, GIR C5, FTX C5, PAC C99, DTM C9, SG8 C9[RFF, DTM C1],
  SG9 C9[TDT, TMD C1], SG10 C99[LOC, SG11 C5[CTA, COM C5]],
  SG12 C999[QTY, SCC C1, DTM C9, SG13 C99[RFF, DTM C1]], SG14 C9[PRI, CUX C1, DTM C9]]
```

### DESADV

**D96A**
```
UNH, BGM, DTM C10, ALI C5, MEA C5, MOA C5, SG1 C10[RFF, DTM C1],
SG2 C10[NAD, LOC C10, SG3 C10[RFF, DTM C1], SG4 C10[CTA, COM C5]], SG5 C10[TOD, LOC C5, FTX C5],
SG6 C10[TDT, PCD C6, SG7 C10[LOC, DTM C10]],
SG8 C10[EQD, MEA C5, SEL C25, EQA C5, SG9 C10[HAN, FTX C10]],
SG10 C9999[CPS, FTX C5,
  SG11 C9999[PAC, MEA C10, QTY C10, SG12 C10[HAN, FTX C10],
    SG13 C1000[PCI, RFF C1, DTM C5, GIR C99, SG14 C99[GIN, DLM C10]]],
  SG15 C9999[LIN, PIA C10, IMD C25, MEA C10, QTY C10, ALI C10, GIN C100, GIR C100, DLM C100, DTM C5,
    FTX C5, MOA C5, SG16 C10[RFF, DTM C1], SG17 C10[DGS, QTY C1, FTX C5],
    SG18 C100[LOC, NAD C1, DTM C1, QTY C10], SG19 C1000[SGP, QTY C10],
    SG20 C9999[PCI, DTM C5, MEA C10, QTY C1, SG21 C10[GIN, DLM C100], SG22 C10[HAN, FTX C5, GIN C1000]],
    SG23 C10[QVR, DTM C5]]], CNT C5, UNT
```

**Differences in later releases**

| Release | Change |
|---|---|
| D97A | Same numbers. LIN group adds `NAD C5, TDT C1, HAN C20` after DTM; FTX C99; SG16 = C99[RFF, NAD C1, CTA C1, DTM C1] |
| D07A header | Adds CUX C9; SG1 C99[RFF, DTM C9]; SG2 C99; SG3 C99[RFF, DTM C99]; SG6 adds TMD C1 |
| D07A CPS | Adds QVR C9 |
| D07A PCI (SG13) | `[PCI, RFF C1, DTM C5, SG14 C99[GIR, DTM C5], SG15 C99[GIN, DLM C10], SG16 C99[COD, MEA C9, QTY C9, PCD C9]]` |
| D07A LIN = **SG17** | `… DTM C5, NAD C99, TDT C1, TMD C1, HAN C20, FTX C99, MOA C5, PAC C9`; children RFF SG18, DGS SG19, LOC SG20, SGP SG21, PCI SG22 [GIN SG23, HAN SG24], QVR SG25 |
| D20B | New `SG10 C99[EFI, CED C99, COM C9, RFF C9, DTM C9, QTY C9]`. Then CPS SG11, PAC SG12, HAN SG13, PCI SG14, GIR SG15, GIN SG16, COD SG17, EFI SG18, **LIN SG19**, RFF SG20, DGS SG21, LOC SG22, SGP SG23, PCI SG24, GIN SG25, HAN SG26, QVR SG27, EFI SG28 |

### INVOIC

**D96A**
```
UNH, BGM, DTM M35, PAI C1, ALI C5, IMD C1, FTX C10, SG1 C99[RFF, DTM C5],
SG2 C99[NAD, LOC C25, FII C5, SG3 C9999[RFF, DTM C5], SG4 C5[DOC, DTM C5], SG5 C5[CTA, COM C5]],
SG6 C5[TAX, MOA C1, LOC C5], SG7 C5[CUX, DTM C5], SG8 C10[PAT, DTM C5, PCD C1, MOA C1, PAI C1, FII C1],
SG9 C10[TDT, SG10 C10[LOC, DTM C5], SG11 C9999[RFF, DTM C5]], SG12 C5[TOD, LOC C2],
SG13 C1000[PAC, MEA C5, SG14 C5[PCI, RFF C1, DTM C5, GIN C5]],
SG15 C9999[ALC, ALI C5, SG16 C5[RFF, DTM C5], SG17 C1[QTY, RNG C1], SG18 C1[PCD, RNG C1],
  SG19 C2[MOA, RNG C1], SG20 C1[RTE, RNG C1], SG21 C5[TAX, MOA C1]],
SG22 C100[RCS, RFF C5, DTM C5, FTX C5], SG23 C1[AJT, FTX C5], SG24 C1[INP, FTX C5],
SG25 C9999999[LIN, PIA C25, IMD C10, MEA C5, QTY C5, PCD C1, ALI C5, DTM C35, GIN C1000, GIR C1000,
    QVR C1, EQD C1, FTX C5, SG26 C5[MOA, CUX C1], SG27 C10[PAT, DTM C5, PCD C1, MOA C1],
    SG28 C25[PRI, APR C1, RNG C1, DTM C5], SG29 C10[RFF, DTM C5],
    SG30 C10[PAC, MEA C10, SG31 C10[PCI, RFF C1, DTM C5, GIN C10]],
    SG32 C9999[LOC, QTY C100, DTM C5], SG33 C99[TAX, MOA C1, LOC C5],
    SG34 C20[NAD, LOC C5, SG35 C5[RFF, DTM C5], SG36 C5[DOC, DTM C5], SG37 C5[CTA, COM C5]],
    SG38 C15[ALC, ALI C5, DTM C5, SG39 C1[QTY, RNG C1], SG40 C1[PCD, RNG C1], SG41 C2[MOA, RNG C1],
      SG42 C1[RTE, RNG C1], SG43 C5[TAX, MOA C1]],
    SG44 C10[TDT, SG45 C10[LOC, DTM C5]], SG46 C5[TOD, LOC C2], SG47 C100[RCS, RFF C5, DTM C5, FTX C5]],
UNS, CNT C10, SG48 M100[MOA, SG49 C1[RFF, DTM C5]], SG50 C10[TAX, MOA C2], SG51 C15[ALC, ALI C1, MOA C2], UNT
```

**Group numbers by release**

| Item | D96A | D97A | D01B | D07A |
|---|---|---|---|---|
| Header | – | + LOC C10, GIS C10, DGS C1 | + GIR C10; EQD group SG13 | GIS → **GEI** |
| Payment terms | PAT SG8 | PAT SG8 | PAT SG8 | **PYT** SG8 |
| Header ALC | SG15 | SG15 | SG16 | SG16 |
| LIN | SG25 | SG25 | **SG26** | SG26 |
| Line MOA / PRI / RFF | 26 / 28 / 29 | 26 / 28 / 29 | 27 / 29 / 30 | 27 / 29 / 30 |
| Line LOC / TAX / NAD / ALC | 32 / 33 / 34 / 38 | same | 33 / 34 / 35 / 39 | same as D01B |
| Line GIS/GEI group | – | SG48 | SG49 | SG49 (C999) |
| Summary MOA / RFF / TAX / ALC | 48 / 49 / 50 / 51 | 49 / 50 / 51 / 52 | 50 / 51 / 52 / 53 | same as D01B |

In D01B and D07A the line starts `LIN, PIA C25, PGI C99, IMD C99, MEA C5, QTY C5, PCD C1, ALI C5, DTM C35, …`.

### Supporting messages (D96A)

**ORDERS**
```
UNH, BGM, DTM M35, PAI C1, ALI C5, IMD C1, FTX C99, SG1 C10[RFF, DTM C5],
SG2 C99[NAD, LOC C25, FII C5, SG3 C10[RFF], SG4 C5[DOC], SG5 C5[CTA, COM C5]],
SG6 C5[TAX, MOA C1, LOC C5], SG7 C5[CUX, PCD C5, DTM C5], SG8 C10[PAT, DTM C5, PCD C1, MOA C1],
SG9 C10[TDT, SG10 C10[LOC, DTM C5]], SG11 C5[TOD, LOC C2], SG12 C10[PAC, SG13 PCI], SG14 C10[EQD],
SG15 C10[SCC, FTX C5, RFF C5, SG16 C10[QTY, DTM C5]], SG17 C25[APR], SG18 C15[ALC, SG19-23], SG24 C100[RCS],
SG25 C200000[LIN, PIA C25, IMD C99, MEA C5, QTY C10, PCD C5, ALI C5, DTM C35, MOA C10, GIN C1000,
  GIR C1000, QVR C1, DOC C5, PAI C1, FTX C99, SG26 C999[CCI, CAV C10, MEA C10], SG27 C10[PAT],
  SG28 C25[PRI, CUX C1, APR C1, RNG C1, DTM C5], SG29 C10[RFF, DTM C5], SG30 C10[PAC, SG31 RFF, SG32 PCI],
  SG33 C9999[LOC, QTY C1, DTM C5], SG34 C10[TAX], SG35 C99[NAD, SG36-38], SG39 C99[ALC, SG40-44],
  SG45 C10[TDT, SG46 LOC], SG47 C5[TOD], SG48 C10[EQD], SG49 C100[SCC, SG50 C10[QTY, DTM C5]],
  SG51 C100[RCS], SG52 C10[STG, SG53 C3[QTY, MOA C1]]],
UNS, MOA C12, CNT C10, SG54 C10[ALC, ALI C1, MOA M2], UNT
```

**ORDRSP:** as ORDERS, plus header `SG2 C1[AJT, FTX C5]`, so NAD is SG3 and later numbers shift. LIN is **SG26**, with line `SG29 C1[AJT]`, PRI SG30 and RFF SG31 C999. Line status is in LIN DE 1229 (list in section 3).

**RECADV**
```
UNH, BGM, DTM M10, ALI C5, SG1 C10[RFF, DTM C1], SG2 C10[DOC, SG3 CDI*],
SG4 M10[NAD, LOC C10, SG5 C10[RFF, DTM C1], SG6 C10[CTA, COM C5]], SG7 C10[TOD, SG8 CDI*, SG9 C10[LOC, CDI C10]],
SG10 C10[TDT, DTM C10, CDI C10], SG11 C9999[EQD, SG12 CDI*, SG13 C25[SEL, CDI M10], SG14 C10[EQA, SG15 CDI*]],
SG16 C9999[CPS, SG17 C9999[PAC, QVR C1, SG18 C999[PCI, RFF C1, SG19 CDI*, SG20 C999[GIN, SG21 CDI*]]],
  SG22 C9999[LIN, PIA C10, IMD C25, QTY C10, QVR C10, DTM C5, SG23 CDI*, SG24 C10[DOC, SG25 CDI*],
    SG26 C99[GIN, SG27 CDI*], SG28 C10[RFF, DTM C1],
    SG29 C9999[PCI, QTY C1, QVR C1, SG30 CDI*, SG31 C10[GIN, SG32 CDI*]]]], CNT C1, UNT
CDI* = C10[CDI, INP C5]
```

**APERAK:** `UNH, BGM, DTM C9, FTX C9, CNT C9, SG1 C9[RFF, DTM C9], SG2 C9[NAD, CTA C9, COM C9], SG3 C999[ERC, FTX C1, SG4 C1[RFF, FTX C9]], UNT`

---

## 3. Qualifiers

D96A meanings were read from the [@ediflow D96A code JSON](https://unpkg.com/@ediflow/edifact-d96a@0.3.0/data/codes/), not checked against the UNECE code pages. Rows marked † come from D.07A/D.20B or VDA/OEM guides.

### BGM
- **1001:**
  - Call-offs: 236 delivery forecast†, 241 delivery schedule, 242 delivery just-in-time.
  - Orders: 105 purchase order, 220 order, 221 blanket order, 230 change request, 231 response.
  - Logistics: 270 delivery note, 351 despatch advice, 632 goods receipt.
  - Invoices: 325 proforma, 380 commercial invoice, 381 credit note, 383 debit note, 384 corrected invoice, 389 self-billed invoice.
  - VDA 4938 adds† 295 price variation, 386 prepayment, 395 consignment, and with agency 272: 402/403 self-billed credit/debit note, 407 self-billed freight, 413 price variation info.
- **VW call-off meaning†** ([VW 4984](https://vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/call_off/_vda_4984___global_delfor/VDA4984_Delivery_Call_off.pdf)): 236 = forecast only; 241 = firm plus forecast; 242 = daily call-off, always preceded by a 241.
- **1225:** 1 cancellation, 2 addition, 3 deletion, 4 change, 5 replace, 7 duplicate, 9 original, 11 response, 24 short-term, 25 long-term forecast, 27 not accepted, 29 accepted, 31 copy, 53 test.

### DTM
- **2005:**
  - Document and order: 137 document date, 4 order date, 171 reference date.
  - Delivery: 2 delivery requested, 10 shipment requested, 17 delivery estimated, 35 delivery actual, 63/64 latest/earliest delivery, 69 promised.
  - Transport: 11 despatch, 132 arrival estimated, 133 departure estimated, 200 pick-up.
  - Schedule: 50 goods receipt, 51/52 cumulative period start/end, 157 validity start, 158/159 horizon start/end, 194/206 start/end, 257 calculation date.
  - Product and invoice: 36 expiry, 94 production date, 361 best before, 131 tax point, 134 exchange rate date, 140 payment due.
- **2379:**

| Code | Format | Code | Format |
|---|---|---|---|
| 101 | YYMMDD | 610 | CCYYMM |
| 102 | CCYYMMDD | 616 | CCYYWW |
| 201 | YYMMDDHHMM | 711 | CCYYMMDD-CCYYMMDD |
| 203 | CCYYMMDDHHMM | 716 | CCYYWW-CCYYWW |
| 204 | CCYYMMDDHHMMSS | 717 | YYMMDD-YYMMDD |
| 303 | 203 + ZZZ | 718 | CCYYMMDD-CCYYMMDD (sent as 16 digits, no hyphen) |
| 401 | HHMM | 801–804 | years, months, weeks, days |

D96A says week 01 is the first week of January, which is not the ISO week rule. Make week interpretation a partner setting [P].

### NAD 3035
- BY buyer, SE seller, SU supplier, ST ship-to, SF ship-from, CN consignee, CZ consignor.
- CA carrier, FW forwarder, DP delivery party, UC ultimate consignee.
- IV invoicee, II invoice issuer, PE payee, PR payer.
- MI material release issuer, SI shipping schedule issuer, MR / MS message recipient / sender.
- Treat SE and SU as the same role: Norma switched from SE to SU between guide versions.
- **3055 agency:** 91 seller-assigned, 92 buyer-assigned, 10 Odette, 5 ISO, 272 JAIF.

### LOC 3227
- **11** place of discharge (dock, gate, unloading point), **159** additional internal destination (point of use, line), **7** place of delivery.
- 1 terms-of-delivery place, 5 departure, 8 destination, 9 loading, 18 warehouse, 19 plant, 27 country of origin.

### RFF 1153
- **Order and contract:** ON purchase order, CT contract, VN vendor order.
- **Schedule:** AAN delivery schedule, AIF previous delivery instruction, RE release.
- **Despatch:** AAU despatch note (VDA delivery note), AAK despatch advice, DQ delivery note, CRN conveyance, SRN shipment, AAS transport document, MA manifest†, AKI transport ID†.
- **Labels:** AAT master label† (Faurecia).
- **Parties:** ANK DUNS of the party† (VW usage), ADE account, VA VAT number, FC fiscal number.
- **Invoice:** IV invoice.

### QTY 6063
- **Schedule:** 113 to be delivered, 1 discrete, 84 urgent, 83 backorder, 73 outstanding, 40 normal delivery, 78 cumulative scheduled.
- **Cumulative:** 3 cumulative, 70 cumulative received, 71 cumulative ordered, 72 cumulative received at end of prior year, 74 latest cumulative, 79 previous cumulative.
- **Receipts:** 48 received, 194 received and accepted.
- **Despatch:** 12 despatched, 11 split, 52 per pack, 189 packages in handling unit†.
- **Invoice:** 47 invoiced.
- **Stock:** 17 on hand, 145 actual, 124 damaged, 185 rejected.

### SCC
- **4017:** 1 firm, 2 manufacturing and material commitment, 3 material commitment, 4 planning/forecast, 5 short on previous delivery, 10 immediate, 12 planning, 24 reference to commercial agreement.
  - VW mostly sends 24, not 1. It advises that ERPs needing a binding flag treat daily quantities as firm and period quantities as forecast.
  - Code 10 pairs with QTY+84, and those quantities are additional.
- **2013:** D discrete, W weekly, M monthly, F flexible interval, J just-in-time, Y daily, T four-week, Q quarterly.
- **2015:** 10 Mon–Fri, 13–19 single weekdays, 22 each week, 23 daily Mon–Fri.

**Schedule replacement rules (VDA 4984 principles quoted in the VW guide)**
- A 236/240/241 replaces the whole previous instruction.
- A 242 replaces only its effective period.
- New GEI block when ship-to or discharge place changes; new LIN when order or part changes.
- GEI+3+37 = complete information, +36 = changed information.
- No demand is sent as QTY+113 with 0.

### PIA / IMD
- **7143:** IN buyer's item, SA supplier's article, BP buyer's part, VP vendor's part, EN EAN, EC engineering change, DR drawing revision, DW drawing†, HS harmonised system, NB batch, SN serial.
- **4347:** 1 additional, 3 substituted by, 4 substituted for, 5 product identification.
- **7077:** F free-form, C code, B both, S structured, X semi-structured.

### Packaging and labels in DESADV

CPS 7075: **1** inner, **2** intermediate, **3** outer, **4** no hierarchy (simplified loading unit).

| Topic | Older pattern ([Faurecia D96A](https://forvia.com/sites/default/files/2024-07/Faurecia%20EDI%20Guideline%20DESADV%20D96A%20V3R5%20New.pdf)) | VDA 4987 pattern (VW D20B, [Norma D07A](https://normagroup.com/content/dam/normagroup-com/de/global/about-us/purchasing/NORMA-DESADV07A-v1.1.pdf)) |
|---|---|---|
| Order | Inner CPS first, then outer (optional) | **Outer first**, then inner |
| Main packaging | `PAC+4++TYPE::92`; outer uses 7233 = 41 | 7233 = **35**: `PAC+2+:35:AAC+0001PAL::92` |
| Auxiliary packaging | 7233 = 37 | 7233 = 37, as additional PAC groups |
| Contents of outer | – | `QTY+189` = packages inside |
| Fill per pack | `QTY+52` | `QTY+52` |
| Label type | `PCI+17` | `PCI+17+++6J::5` (see below) |
| Own label no. | inner `GIR+3+no:ML`; outer `GIN+ML+a+b` | `GIN+ML+serial:licenceplate` |
| Child → parent link | inner `RFF+AAT:master` | outer `GIN+AW+child1+child2…` lists its children |
| Batch | – | `GIR+1+batch:BX`; a new batch needs a new CPS |

- **Label type (PCI, DE 7511):** `1J` single (formerly S), `5J` mixed load (formerly G), `6J` master (formerly M), `3J`/`4J` JIS units.
- **Licence plate (VW rule):** data identifier + `UN` + ship-from DUNS (9) + serial (9). The serial equals the first part of the GIN pair. This is the link to GTL label printing.
- **GIN** holds up to 5 numbers (5 × C208), then repeats.
- **PAC 7073:** AAA/AAB one-way (supplier/customer pays), AAC customer's returnable, AAD supplier's returnable.
- **Split deliveries:** each LIN carries QTY+11 (this unit) and repeats QTY+12 (total). Do not sum QTY+12 across such lines.
- **7405:** ML marking/label, AW serial shipping container, BX batch, BN serial, BU buyer-assigned package, VV vehicle ID, EE engine. **7297:** 1 product, 3 package, 4 vehicle set.
- **MEA:** 6311 AAX consignment, AAY package, AAZ handling unit; 6313 AAD total gross, AAC total net, AAL net, AAB unit gross, T tare, G gross.
- **CNT 6069:** 1 sum of line quantities, 2 number of lines, 7 gross weight, 11 packages.

### Money, tax, charges

**MOA 5025 totals logic in VDA 4938 T2 v2.4†** ([Daimler Truck copy](https://docmaster.supplier.daimlertruck.com/DMPublic/en/doc/ALD12000174.2023-04.EN.4.pdf)), usable as invoice cross-checks

| Code | Meaning | Rule |
|---|---|---|
| 203 | line net amount | – |
| 79 | total line items | Σ 203 |
| 136 | total additional amount | delivery costs only |
| 125 | taxable amount | – |
| 342 / 403 | non-taxable / exempt | the guide labels these two inconsistently |
| 389 | total excluding VAT | 125 + 342 + 403 |
| 124 | tax per rate | – |
| 176 | total tax | Σ 124; sent even when 0 |
| **77** | invoice total | 389 + 176 |
| 113 / 139 | prepaid / to pay | 139 = 77 − 113 |

- **D96A also has:** 8 allowance/charge amount, 9 amount due, 38 invoice item amount, 39 invoice total, 66 goods item total, 86 message total, 128 total, 146 unit price, 150 VAT, 204 allowance, 259 total charges, 260 total allowances.
- **TAX:** 5283 = 7 tax, 5 customs duty; 5153 = VAT, GST, EXC, FRE; 5305 = S standard, Z zero, E exempt, G free export, O outside scope, B transferred, H higher. Example: `TAX+7+VAT+++:::19+S`.
- **ALC 5463:** A allowance, C charge, N none.
- **ALC 7161:** DI discount, TD trade discount, FC freight, PC packing, IN insurance, HD handling, SC surcharge, ABK miscellaneous, ABL packaging surcharge, MC material surcharge.
- **PRI 5125:** AAA net, AAB gross, INV invoice price. With basis: `PRI+AAA:90::CON:1:C62`.
- **LIN 1229:** 1 added, 2 deleted, 3 changed, 5 accepted, 6 accepted with amendment, 7 not accepted.

---

## 4. Machine-readable sources and licences

### Official
- [Download index](https://unece.org/trade/uncefact/unedifact/download), D.93A to D.24A. Patterns:
  - `service.unece.org/trade/untdid/dYYx/dYYx.zip` (D.20B on)
  - `unece.org/fileadmin/DAM/trade/untdid/…` (D.11A–D.20A)
  - `unece.org/DAM/trade/untdid/…` (D.94A–D.10B)
- I did not download any zip, so the internal layout is UNVERIFIED.
- UNECE returned 403 to scripted access from here, so **do not fetch at runtime**. Offer import of a user-supplied zip.
- **Licence: unresolved.**
  - UNECE message pages carry an all-rights-reserved UN copyright.
  - A [2016 UN/CEFACT notice](https://open.windriver.com/info/uni-license-list/licenses/un-cefact-2016.html) allows copying and implementation aids if the notice is kept, but does not name the EDIFACT directories.
  - The current IPR policy text was not reachable (403).
  - Get a legal view before bundling full descriptions. Short codes plus our own wording is the lower-risk route [P].
- VDA guides are VDA copyright. Link to them; do not bundle.

### npm (registry data)

| Package | Version / date | Licence | Contents | Verdict |
|---|---|---|---|---|
| edifact | 1.2.12 / 2020-11 | Apache-2.0 | streaming parser, no writer | dated |
| ts-edifact | 0.0.14 / 2021-09 | Apache-2.0 file, no field in package.json | parser + some structures | stale |
| @makakwastaken/ts-edifact | 0.3.0 / 2026-05 | registry says MIT; the bundled LICENSE is the same size as the Apache text (not read) | INVOIC, DESADV, ORDERS… **no DELFOR/DELJIT**; 19 MB | no |
| @ediflow/core | 0.3.2 / 2026-11 | MIT | parser, validator, builder; first release 2026-01 | reference |
| @ediflow/edifact-d96a | 0.3.0 / 2026-05 | MIT | JSON: 126 messages + codes, 3.2 MB, no deps | **optional D96A data** |
| @ediflow/edifact-d01b, -d12a, -d20b | 2026-05 | MIT | same format; no D97A/D04A/D07A found | optional |
| neat-edifact | 0.6.0 / 2026-05 | ISC | syntax layer only | reference |
| edi-parser, edifact-parser, edi | 2015–2019 | none / MIT / ISC | – | no |
| node-x12 / x12-parser | 1.7.1 (2022) / 1.3.0 (2024) | MIT | X12 | candidates if X12 is added |

`node-edifact`, `edifact-json` and `un-edifact` do not exist on npm under those names.

### Other ecosystems

| Project | Licence | Latest | Note |
|---|---|---|---|
| php-edifact/edifact-mapping | **LGPL-3.0-or-later** | 0.5.2 / 2025-11 | XML structures, segments **and** code lists. I confirmed D96A, D97A, D01B, D04A, D07A, D20B and D24A |
| pydifact | MIT | 0.2.3 / 2026-04 | syntax only |
| xlate/staedi (Java) | Apache-2.0 | 1.25.3 / 2025-03 | validation design worth copying |
| smooks-edi-cartridge | Apache-2.0 OR LGPL-3.0+ | 2.1.0 / 2025-01 | per-directory DFDL artifacts |
| EDI.Net (C#) | MIT | active 2025-12 | – |
| edireader | GPL-3.0 | – | avoid copying |
| bots | GPL | 3.3.0 / 2016; fork 3.3.1 / 2019 | grammar repository licence UNVERIFIED |
| nepalez/untdid (Rust) | MIT | 2026-10 | D.24A code lists |

### Recommendation [P]
1. Write our own tokenizer, parser, validator and writer with no runtime dependency. The syntax is small and tolerance for dirty files is the main value.
2. Encode the section 2 trees as our own JSON: `{type, release, nodes:[{seg|group, status, max, children}]}`.
3. Keep a curated qualifier dictionary with our own TR/EN/DE wording. Add an importer for the full UN zip.
4. Use the LGPL mapping only as a CI cross-check, never bundled in a permissive project.
5. Layer the profiles: base directory → VDA subset (0057) → partner overrides.

**Validation severity [P]:** envelope and mandatory failures = error; cardinality, length and unknown code = warning by default, strict per partner.

**Generation rules**
- Escape `? + : '` (and `*` in v4).
- Truncate trailing separators.
- Compute UNT/UNZ on write.
- Always emit UNA; no CR/LF by default.
- Reject characters outside the target charset, or transliterate by partner setting [P].
- Keep control-reference sequences per partner in the DB [P].

---

## 5. Sample messages

**All samples are synthetic**, with invented parties and numbers. I checked the first three plus two D96A variants in memory: segment counts are right and every segment matched its directory structure in order. Field lengths, code values and OEM rules were **not** validated. The CONTRL sample is unchecked. Line breaks are for reading only.

**DELFOR D04A, VDA 4984 style** (`GAVB21` = VDA DELFOR 2.1)
```
UNA:+.? '
UNB+UNOC:3+BUYERID:ZZ+SUPPLIERID:ZZ+261226:0815+10001'
UNH+1+DELFOR:D:04A:UN:GAVB21'
BGM+241+100011+9'
DTM+137:20261226:102'
DTM+158:20261226:102'
DTM+159:20270331:102'
NAD+BY+1000::92++EXAMPLE OEM AG+Werkstrasse 1+Musterstadt++12345+DE'
NAD+SE+0000123456::92++EXAMPLE PARTS GMBH+Industrieweg 5+Beispielstadt++54321+DE'
GEI+3+37'
NAD+ST+11::92'
LOC+11+GATE7::92'
LIN+1++1K0123456A:IN'
IMD+F++:::Bracket left'
LOC+159+LINE4::92'
RFF+ON:5500001234'
RFF+AAN:215'
DTM+171:20261226:102'
RFF+AIF:214'
DTM+171:20261219:102'
QTY+70:12000:PCE'
DTM+51:20260101:102'
QTY+194:500:PCE'
DTM+50:20261218:102'
RFF+AAU:80001234'
SCC+10'
QTY+84:200:PCE'
DTM+2:20261229:102'
SCC+1'
QTY+113:1000:PCE'
DTM+2:20270104:102'
SCC+4'
QTY+113:4000:PCE'
DTM+64:20270118:102'
DTM+63:20270124:102'
UNT+34+1'
UNZ+1+10001'
```

**D96A schedule fragment, for the reversed order test**
```
QTY+113:1000:PCE'
SCC+1++D'
DTM+2:20270104:102'
QTY+113:4000:PCE'
SCC+4++W'
DTM+2:202703:616'
```

**DESADV D07A, VDA 4987 style** (1 pallet, 4 boxes; `GAVF24` with D07A is inferred from VW's change log)
```
UNA:+.? '
UNB+UNOC:3+SUPPLIERID:ZZ+BUYERID:ZZ+261228:1430+20001'
UNH+1+DESADV:D:07A:UN:GAVF24'
BGM+351+80001300+9'
DTM+137:202612281425:203'
DTM+11:202612281430:203'
DTM+132:202612290800:203'
MEA+AAX+AAD+KGM:412'
MEA+AAX+AAL+KGM:340'
RFF+CRN:SHP4711'
NAD+SE+0000123456::92++EXAMPLE PARTS GMBH+Industrieweg 5+Beispielstadt++54321+DE'
NAD+SF+0000123456::92'
RFF+ANK:123456789'
NAD+ST+11::92++EXAMPLE OEM AG+Werkstrasse 1+Musterstadt++12345+DE'
LOC+11+GATE7::92'
TOD+6++FCA'
TDT+12++30++CARR1::92:EXAMPLE SPEDITION'
EQD+TE+B-AB 1234'
CPS+1++3'
PAC+1+:35:AAC+0001PAL::92'
QTY+189:4:PCE'
PCI+17+++6J::5'
GIN+ML+000000101:6JUN123456789000000101'
GIN+AW+000000201:1JUN123456789000000201+000000202:1JUN123456789000000202+000000203:1JUN123456789000000203+000000204:1JUN123456789000000204'
CPS+2++1'
PAC+4+:35:AAC+KLT6428::92'
QTY+52:50:PCE'
PCI+17+++1J::5'
GIN+ML+000000201:1JUN123456789000000201+000000202:1JUN123456789000000202+000000203:1JUN123456789000000203+000000204:1JUN123456789000000204'
LIN+++1K0123456A:IN'
QTY+12:200:PCE'
ALI+DE'
RFF+AAU:80001300:1'
RFF+ON:5500001234'
LOC+159+LINE4::92'
UNT+34+1'
UNZ+1+20001'
```

**INVOIC D07A, VDA 4938 style** (`GAVA24` = VDA INVOIC 2.4; totals: 389 500 + 176 95 = 77 595)
```
UNA:+.? '
UNB+UNOC:3+SUPPLIERID:ZZ+BUYERID:ZZ+261229:0900+30001'
UNH+1+INVOIC:D:07A:UN:GAVA24'
BGM+380::272:Invoice+90001300+9'
DTM+137:20261229:102'
GEI+PM+::272'
NAD+BY+1000::92++EXAMPLE OEM AG+Werkstrasse 1+Musterstadt++12345+DE'
RFF+VA:DE111111111'
NAD+ST+11::92++EXAMPLE OEM AG+Werkstrasse 1+Musterstadt++12345+DE'
NAD+SE+0000123456::92++EXAMPLE PARTS GMBH+Industrieweg 5+Beispielstadt++54321+DE'
RFF+VA:DE222222222'
CUX+2:EUR:4'
PYT+1++5+3+D+30'
DTM+140:20270128:102'
LIN+1++1K0123456A:IN'
PIA+1+EP-4711:SA+87082990:HS'
IMD+F++:::Bracket left'
QTY+47:200:PCE'
ALI+DE'
MOA+203:500:EUR'
PRI+AAA:2.50::CON:1:PCE'
RFF+AAU:80001300:1'
DTM+171:20261228:102'
RFF+ON:5500001234:10'
TAX+7+VAT+++:::19+S'
UNS+S'
CNT+2:1'
MOA+77:595:EUR'
MOA+389:500:EUR'
MOA+125:500:EUR'
MOA+176:95:EUR'
MOA+79:500:EUR'
MOA+139:595:EUR'
TAX+7+VAT+++:::19+S'
MOA+124:95:EUR'
MOA+125:500:EUR'
UNT+35+1'
UNZ+1+30001'
```

**CONTRL v4, accepting the DELFOR above (unchecked)**
```
UNB+UNOC:4+SUPPLIERID:ZZ+BUYERID:ZZ+20261226:0816+40001'
UNH+1+CONTRL:4:1:UN'
UCI+10001+BUYERID:ZZ+SUPPLIERID:ZZ+7'
UNT+3+1'
UNZ+1+40001'
```

**Public real-world samples (link, do not copy into the repo)**
- [Norma DELFOR D04A](https://www.normagroup.com/content/dam/normagroup-com/en/global/about-us/purchasing/Norma_DELFOR04A_V1.4.pdf): full message; uses QTY+113 per period with QTY+78 running cumulative.
- Norma DESADV D07A: several packing cases.
- Faurecia DESADV D96A: three full messages.
- [Hella DELFOR D04A](https://www.hella.com/forvia-com/assets/documents/Hella_GLOBAL_DELFOR_JAI11.pdf): segment examples.

---

## 6. X12 mapping

Pairs from [edifactory.de](https://edifactory.de/x12/map-x12-edifact). These are practical equivalents, not an official crosswalk. Segment names from [Stedi](https://www.stedi.com/edi/x12/transaction-set/830) (same URL pattern for 856, 862, 810, 997).

| X12 | EDIFACT | Main correspondences (my mapping [P]) |
|---|---|---|
| 830 Planning Schedule | DELFOR | BFR ↔ BGM+DTM; N1 ↔ NAD; LIN ↔ LIN/PIA; FST ↔ SCC+QTY+DTM; SHP ↔ QTY 48/70; ATH ↔ SCC 2/3 with cumulative QTY |
| 862 Shipping Schedule | DELJIT | BSS ↔ BGM; FST/JIT ↔ QTY+DTM; supplements an 830 but cannot authorise resources |
| 856 Ship Notice | DESADV | BSN ↔ BGM; HL ↔ CPS; TD1/TD5/TD3 ↔ MEA/TDT/EQD; SN1 ↔ QTY 12; PRF ↔ RFF ON; MAN ↔ PCI/GIN |
| 810 Invoice | INVOIC | BIG ↔ BGM+DTM; IT1 ↔ LIN+QTY+PRI; TDS ↔ MOA 77; TXI ↔ TAX; SAC ↔ ALC; ITD ↔ PAT/PYT |
| 997 Functional Ack | CONTRL | AK1/AK9 ↔ UCF/UCI; AK2/AK5 ↔ UCM; AK3 ↔ UCS; AK4 ↔ UCD |
| 850 / 855 / 860 / 861 / 824 / 820 | ORDERS / ORDRSP / ORDCHG / RECADV / APERAK / REMADV | – |

What WebEDI reads and writes: [ANSI X12](../x12.md).

**Detection:** ISA is fixed length, 106 characters including the terminator. 1-based positions: 4 = element separator, 83 = repetition separator (version 4020 and later), 105 = component separator, 106 = segment terminator. Source: search summaries of the [Oracle](https://docs.oracle.com/cd/E19398-01/820-1275/agdgf/index.html) and [BizTalk](https://learn.microsoft.com/en-us/biztalk/core/configuring-charset-and-separators-x12) docs; I did not open those pages.

---

## 7. Stock, transport status, payment advice, order change

Read in December 2026 in public guides. What WebEDI makes of it: [stock, transport, payment and order changes](../reports.md).

| Message | Finding | Source |
|---|---|---|
| INVRPT | D.13A guide: stock and movements are separate INV groups under the part, quantity 145 is the stock now, 18 the stock of the report before, movements have a reason (4499) and a direction (4501) | [Volvo](https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/inventory-report/VOLVO-GLOBAL-INVRPT-D13A-1-1.pdf) |
| INVRPT | D.96A guide: no INV segment, the QTY groups carry the stock with their own place and time | [Forvia](https://forvia.com/sites/default/files/2024-07/Faurecia%20EDI%20Guideline%20INVRPT%20D96A%20V1R2%20New.pdf) |
| REMADV | VDA 4988 is D.04A with the association code `GAVG10`. Deductions and credit notes are negative amounts, the invoice number of the supplier is in RFF IV, the number in DOC is the one of the customer | [Cooper Standard](https://www.cooperstandard.com/sites/default/files/2021-02/Implementation_Guidelines_VDA_4988.pdf), [Stedi](https://stedi.com/edi/edifact/D96A/messages/REMADV) |
| IFTSTA | Carriers and platforms fill STS with letter codes of their own. Only the numbers of the UN list 9011 have a public meaning, and the numbers were given a new list later | [DAKOSY](https://www.dakosy.de/fileadmin/Redakteur/Support/Dokumentation/Entwicklerdokumentation/EDI/Carrier-Services/20150303_IFTSTA_Status_Message_en_1.3.pdf), [9011 in D.96A](https://www.stylusstudio.com/edifact/D96A/9011.htm), [4405 in D.98A](https://www.stylusstudio.com/edifact/D98A/4405.htm), [Recommendation 24](https://www.digitalizetrade.org/implementation-instrument/un-recommendation-transport-code-recommendation-24-trade-and-transport) |
| ORDCHG | The action of a line (1229) is written as `1` or `01`: added, deleted, changed. One customer adds the number of the change to the order number | [Titgemeyer](https://www.titgemeyer.com/fileadmin/titgemeyer/downloads/rechtliches/edi/de/Guideline_Titgemeyer_ORDCHG96A_v1.6.pdf), [Volvo](https://www.edi.volvogroup.com/content/dam/volvo-group/markets/edi/specifications-and-guidelines/orders/ordchg.pdf) |

## 8. Open points

- Licence for bundling UN directory content: needs a legal view.
- Base directory of VDA 4938 T2 v3.0, and the CONTRL identifier for syntax 3.
- The packaging examples in VDA 4987 Appendix 3 were not available. Get them from VDA before finalising the DESADV generator.
- The status list of VDA 4945 was not found in a public source. VDA 4990 is only known from the guides of companies.

**Method notes**
- On one Windows computer Node's own `fetch` to raw.githubusercontent.com failed with `UNABLE_TO_GET_ISSUER_CERT`, while curl worked. This may matter for the app's HTTPS connectors.
