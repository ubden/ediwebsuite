# EDI app for automotive suppliers: market, workflow and scope research

**Source marks**
- **[R]**: I read the page or document text. Web pages came through a summarising fetch tool.
- **[S]**: only a search extract was seen, not the full document.
- **UNVERIFIED**: not confirmed.

## 0. What matters most for scope

1. **The gap is real.** GitHub searches for "vda 4905", "vda 4913", "vda4902" and "odette label" return 3, 2, 1 and 0 repos. None is a maintained open source tool covering parse, cumulatives, ASN and label together. [R, GitHub API, 2026-12-26]
2. **The closest commercial blueprint is HÜNGSBERG logDAX.** It is a standalone Windows client for suppliers without an ERP: call-off monitor, drag-and-drop packaging, delivery note in a few clicks, labels, invoice. [R] [brochure](https://www.hannovermesse.de/apollo/hannover_messe_2021/obs/Binary/A1089455/logDAX_Prospekt_H%C3%9CNGSBERG.pdf)
3. **Fixed-length VDA alone is not credible.**
   - VDA's August 2024 list no longer recommends 4905, 4913, 4906, 4908 or 4902. The successors are 4984, 4987, 4938 and 4994. The old formats remain widely used. [R] [ecom-specialist](https://www.ecom-specialist.com/resources/vda/)
   - Brose requires 4984/4987/4938 for onboardings since 2024-01-01. [R] [Brose](https://www.brose.com/de-en/purchasing/edi/)
   - VW has accepted only VDA 4939 v3.1+ with GTL since 2022-07-01. [R] [VW](https://www.vwgroupsupply.com/one-kbp-pub/en/kbp_public/information/communication_1/elelctronic_data_interchange__edi__neu/basicpage_for_general_pages__html_30.html)
4. **One dataset must feed the label, the ASN and the transport document.** Most documented rejections and charges come from mismatches between them.
5. **Correction to the brief: "send the ASN before the truck leaves" is not universally right.**
   - Valmet: within 1 h after departure, never before loading. [S] [Scribd](https://www.scribd.com/document/882943413/Logistics-Manual-v18)
   - Adient (archived manual): within 1 h of leaving. [S]
   - Bosch: directly after dispatch or pick-up. [R]
   - VW: rejects a despatch date in the future. [R]
   - Design: build the ASN when loading closes, send at gate-out, with a timing rule per partner.

## 1. Commercial products

| Product | Useful for scope | Price |
|---|---|---|
| **HÜNGSBERG** logDAX / webDAX / ediDAX | Call-off monitor flags backlog, immediate demand, forecast and differences. Packaging structures built visually. Default printer per form. Consignment stock. [R] | Not public |
| **Lobster_data** | Profile phases: input, parse, map, optional DB write, output. Regression test manager records a baseline, simulates the DB write, ignores volatile values like `now()`, and mails a diff. [R] [docs](https://docs.lobstersoftware.com/docs/en/mod-tc) | Not public [S, OMR] |
| **SEEBURGER BIS** | VDA/EDIFACT/X12, OFTP2/AS2, partner community onboarding with validation. Enterprise class. [S] | None found |
| **SupplyOn WebEDI** | The browser portal your users already know. ASN by form or XLS upload, labels printed from ASN data. [S] | Max €45 per customer per month [R] [SupplyOn](https://www.supplyon.com/en/supplyon_for_suppliers/services_for_suppliers/webedi/). A partner page shows €90/month for full EDI [S]. Bosch makes the supplier pay [R]. |
| **HELLA WebEDI** (OEM portal) | Best public description of a supplier screen set, see section 3. [R] [manual](https://www.hella.com/WebEDIhelp/handbuch/en/HandbuchWebEDI.html) | n/a |
| **mendelson OFTP2** | Unlimited partners in every edition. REST, PostgreSQL and OAuth2 only from Professional. [R] [shop](https://shop.mendelson.de/oftp2) | €1,949 / €5,249 / €8,899 perpetual; from €109/month |
| **mendelson AS2** | Same tiering. [S] | About €1,899–1,949 entry, €5,199–5,249 professional |
| **Cleo** | Onboarding: upload sample files, detect message types, set direction and IDs, connect, publish. [R] [demo](https://www.cleo.com/resources/video/no-code-trading-partner-onboarding-demo) | WebEDI from $99/month [S] |
| **Orderful** | Validation on every transaction, API first, retail focus. [S] | About $189/month per partner [S, own blog] |
| **Stedi** | Now sells healthcare clearing. Its EDI Inspector (paste, readable view, inline errors) is the UX benchmark. [R] | Healthcare usage pricing |
| **Altova MapForce** | Visual mapper. EDI and IDoc in the Enterprise edition. [S] | Enterprise from $1,099 |
| **EDI2XML** | Converter service, not automotive. [S] | About CA$350–450/month, listings conflict |
| **rvsEVO (T-Systems)** | OFTP2 platform with restart after connection loss. [S] | Not found |
| **Numlog, OS4X** | OFTP2 tools with automotive positioning. OS4X bundles an OFTP2 certificate with support. [S] | Not public |
| **Label tools** | BarTender about $199/$299/$575 per year [S, third party]. Gismo QicLABEL VDA from €399 per workstation [S]. TEC-IT TFORMer has VDA templates [S]. NiceLabel quote only [S]. | as listed |

- **Not usefully covered:** EDICOM, Retarus and Comarch prices were not found. For "Huf" and "DATA2TYPE" I found nothing relevant.
- **Turkish market**
  - **MAP OtoEDI** is the most concrete local rival: forecast and firm schedules, ASN, label module, package management, 8D, OFTP2/AS2/X.400. No price shown. [R] [MAP](https://www.map.com.tr/tr/urunler/otoedi)
  - **Detaysoft D'Auto** is SAP based. [S]
  - **Price hint:** EMIXHAS lists EDI integration at 30,000–80,000 TL. [R] [EMIXHAS](https://emixhas.com/sektorler/otomotiv/)
  - **Ford Otosan** (2019 appendix): EDI mandatory, 14-day programme as 862, 6-month forecast as 830, FOSN portal as interim. X12-style support therefore matters in Turkey. [S] [Scribd](https://www.scribd.com/document/773255125/Appendix-Other-FO-Suppliers-MPL-Requirements-30-10-2019)
  - TOFAŞ and Oyak Renault specifications: UNVERIFIED.

## 2. Open source

| Project | Licence | Activity | Stack | What it lacks |
|---|---|---|---|---|
| [Bots, GitHub](https://github.com/bots-edi/bots) | GPL-3.0 | Archived 2026-01-01 | Python | Superseded by NG |
| [Bots NG, GitLab](https://bots-edi.org/) | GPL-3.0 | Active 2026-12-24 | Python 3.10+, Django | No VDA grammar offered in its [forum thread](https://groups.google.com/g/botsmail/c/Pyc1yzI51VA). No logistics screens or labels. External AS2 needed. |
| [mendelson OFTP2](https://sourceforge.net/projects/mendelson-oftp2/files/) | GPLv2 | 1.1b53, 2026-04-08 | Java GUI | Transport only, no support, no graphical certificate manager [S] |
| [mendelson AS2](https://sourceforge.net/projects/mec-as2/) | GPLv2 | 1.1b69, 2026-12-02 | Java | Transport only |
| [OpenAS2](https://github.com/OpenAS2/OpenAs2App) | GPL-3.0 | 2026-12-24, 245 stars | Java | AS2 only |
| [phase2](https://github.com/phax/phase2) | None detected by GitHub, UNVERIFIED | 2026-12-19 | Java library | AS2 only |
| [django-pyas2](https://github.com/abhishek-ram/django-pyas2) | GPL-3.0 | 2026-04-29 | Python | AS2 only |
| [Accord](https://github.com/rmarins/accord) | Apache-2.0 on GitHub, AGPL on SourceForge (conflict) | No releases | Java library | No UI |
| [twdes/odette](https://github.com/twdes/odette) | None stated | 2025-12-04 | C# | No file encryption, signing or compression |
| [thomsmits/oftp2-client](https://codeberg.org/thomsmits/oftp2-client) | BSD-3 | Last commit 2021 | Go | Send only, no server |
| [Smooks EDI](https://github.com/smooks/smooks-edi-cartridge) | "Other" on GitHub | 2025-11-24 | Java | Framework, not an app |
| [pydifact](https://github.com/nerdocs/pydifact) | MIT | 2026-12-21, 192 stars | Python | EDIFACT library only |
| [ediflow](https://github.com/ediflow-lib/core) | MIT | v0.3.0, 8 stars | TypeScript | VDA only on 2027 roadmap |
| [underware.VDA](https://github.com/jskrobak/underware.VDA) | Apache-2.0 | 2026-04-08 | C# | Read only, 0 stars |
| [VDA 4913 generator](https://github.com/ck-cankurt/VDA-4913-Online-ASN-Generator-with-Web-UI) | MIT | 2025-09-18 | HTML | Single page |
| [EDI Support for VS Code](https://github.com/hellooops/vscode-edi-support) | MIT code, **restricted schema data** | 32 stars | TypeScript | Viewer only. Do not reuse its schemas. |
| [EdiFabric VDA](https://github.com/EdiFabric/edifabric-examples-vda) | Commercial, serial key | 2026-11-17 | C# | Not open source. $179–799/year [S]. |
| [edimind-mcp](https://github.com/myildiz87/edimind-mcp-public) | Proprietary, free | Dec 2026 | Node | Source closed. Explains errors in TR/DE/EN. |
| [4902Gen](https://sourceforge.net/projects/vda4902gen/) | GPLv3 | 2013, beta | C# CLI | Only open 4902 generator found |
| [Odette GTL Generator](https://odette.org/resources/odette-global-transport-label-v3-generator) | Free [S], licence not stated | n/a | Windows | Label only |

- **BizTalk-like alternatives:** BizTalk 2020 is the final version; sales end 2027-03-31. [S] Odoo's OCA EDI framework has only an alpha EDIFACT sales-order example. [S] Neither fits this audience.
- **Barcodes:** bwip-js is MIT. [S]
- **Licence note:** run GPL transports as separate processes, or write your own. Choose a licence on day one; your earlier repo shows none on GitHub.

## 3. Daily workflow

### 3.1 Receive the call-off (4905 / 4984 / DELFOR)
- **Data in 4905** [R] [ZKW guide](https://zkw-group.com/wp-content/uploads/supplier-portal/VDA_4905_EN.pdf)
  - 511: old and new transmission number, zero-reset date.
  - 513: last receipt (date, delivery note, quantity) and cumulative received.
  - 515: production and material release periods with cumulative quantities, planning horizon, and cumulative before reset.
- **Special date codes:** 333333 backlog, 444444 immediate demand, 555555 switch to weekly/monthly, 222222 no demand, 999999 remainder, 000000 end.
- **Automatic checks**
  - Gap in transmission numbers, meaning a missed release.
  - Unknown part, plant or unloading point.
  - Duplicate file.
- **Response clock:** Rhenus treats silence for 2 working days as confirmation. [R] [spec](https://www.rhenus.group/fileadmin/2_Supply_Chain_Solutions/5_Automotive/1_Overview/Logistics_Specifications.pdf) SEBN does the same. [S]

### 3.2 Compare with the previous release
- **Delta per date**, adjusted for goods received since the last release. This is how HELLA defines "difference"; a naive diff shows false changes. [R]
- **Core figures**
  - In transit = own cumulative shipped − customer cumulative received. [R] [WSW](https://www.wsw.de/en/lexicon/cumulative-quantities/)
  - Open quantity at date D = customer cumulative + call-offs up to D − own cumulative shipped. (My derivation.)
- **Cumulative key:** customer, plant, part, unloading point. [R] [b2bnetwork](https://b2bnetwork.ai/en/knowledge/automotive-edi-vda-supplier-requirements)
- **Year reset:** the customer zeroes its counter and open demand becomes wrong until you post a correction including goods in transit. [R, WSW] Fields 511_08 and 515_13 allow detection; offer a guided reset.
- **Causes of drift:** missed ASN, duplicate ASN, out-of-sequence dispatch, late goods-receipt posting. [R] [terra-insight](https://www.terra-insight.com/insights/sap-scheduling-agreement-reconciliation-auto-india/)
- **Zones are per customer** [S]

| Customer | Frozen | Further commitment |
|---|---|---|
| SEBN | 2 weeks | 4 weeks production, 4 more weeks raw material |
| Knipping | 4 weeks | 15% flexibility, 6 further weeks raw material |
| Continental (2018) | None for JIT | n/a |

### 3.3 Short-term call-off (4915 / 4985 / DELJIT)
- DELJIT gives the exact near-term quantities and times. It should override the forecast inside its horizon and show conflicts.
- Some customers put firm demand only in DELJIT (Forvia with LISA). [S]

### 3.4 Plan the shipment
- Pick due lines and group them by ship-to and unloading point.
- VW needs at least one shipment per loading plant and destination plant pair. [R]
- Capture carrier, truck plate, trailer plate, Incoterm and pick-up reference.

### 3.5 Pack and label
- The packaging instruction per part and customer drives box count, inner/outer structure and customer packaging codes.
- **GTL rules from Bosch** [R] [guideline](https://assets.bosch.com/media/global/bosch_group/purchasing_and_logistics/information_for_business_partners/downloads/logistics_docs/gtl-guideline.pdf)
  - Package ID = 1J (single), 5J (mixed) or 6J (master) + "UN" + DUNS + 9-character serial. SSCC18 is also accepted.
  - ID unique for at least 6 years. Eberspächer says 1 year and Schaeffler 2 [S], so never reuse serials.
  - Code 128 plus Data Matrix ECC 200, grade B or better.
  - Master and mixed labels only in A5. SLC1 is 210×74 mm.
  - The receiving plant must approve a sample before go-live.

### 3.6 Send the ASN (4913 / 4987 / DESADV)
- Generate it from the scanned packages when loading closes.
- Pre-check against partner rules, send, and track until acknowledged.

### 3.7 Print documents
- VDA 4939 replaces 4912 and 4922. [R, ecom-specialist] VW expects one 4987 and one 4939 per shipment. [S]
- Bosch: delivery note per DIN 4994/4991 with the number as Code 39. [R]
- Turkey: ASN quantities, parts and dates must match the e-İrsaliye. [R] [Digital Bridge](https://digitalbridge.com.tr/en/blog/automotive-edi-integration.html)

### 3.8 Invoice or self-billing
- Send INVOIC / 4906 / 4938, or import 4908 / 4938 credit notes.
- Match per line: delivery note, accepted quantity, price, deductions. Typical gaps are short receipts, retro prices and missing delivery note numbers. [R] [guide](https://invoicedataextraction.com/blog/vda-4938-self-billing-automotive-suppliers)
- Porsche does not use self-billing under 4908 or 4938. [S]

### 3.9 Monitor acknowledgements

| Level | Signal | Meaning |
|---|---|---|
| Transport | EERP / NERP (OFTP2), MDN (AS2) | File delivered or refused, not business acceptance |
| Syntax | CONTRL | Structure accepted or rejected |
| Application | APERAK, VDA 4937, or an emailed error report (VW) | Content accepted or rejected |

- Show one status chain per ASN, with a timer and an owner.
- VW's report has four colours. Red means rejected. Yellow means processed but **do not resend**. Green is fine. Blue is a test. [R, S]

### 3.10 Errors that cause rejection or cost
From VW's own [ASN rejection FAQ](https://www.vwgroupsupply.com/one-kbp-pub/media/shared_media/documents_1/electronic_data_interchange/edi_guidelines/explanation_error_report_vda4987/FAQ_ERROR_E_RESULT_ASN_Rejected_EN.pdf) [R]. Each one can be a pre-send rule:

- Supplier number in the wrong format. The length differs by brand: VW/Audi 10, Bentley 9, Škoda 6, SEAT 5.
- LOC+7 and LOC+11 swapped, or unloading point missing.
- Truck plate missing, or trailer plate missing in EQD.
- Forwarder number or its DUNS missing.
- Package count in MEA differs from the PAC segments.
- Net weight above gross weight, zero weight, or unit not KGM.
- Packaging code missing or not on the customer's list.
- Leading blank dropped from the part number. Always copy it from the call-off, and never trim.
- Shipment number longer than 8 digits or reused within a year.
- Order number not taken from the call-off.
- License plate missing or malformed.
- Test flag left on: the message is checked but not forwarded.

**Published charges**

| Company | Missing or wrong ASN | Label | Other |
|---|---|---|---|
| Rhenus [R] | €200 per material | €50 per label | €200/h for issuing the charge |
| Kohl [S] | n/a | €130 per part and delivery | €50 missing papers |
| Wacker Neuson [S] | n/a | n/a | €70 per missing or defective document |
| Piston [S] | $200 per report | $200 per report | n/a |
| Brose [S] | 2 "LE" per delivery | 1 "LE" per delivery | "LE" value UNVERIFIED |
| Bosch [R] | Minutes × plant hourly rate | same | May refuse the shipment |

### 3.11 Screens
1. **Today:** due shipments, new releases, unacknowledged ASNs, failed transfers.
2. **Inbox/outbox:** raw, explained and business views of each message.
3. **Call-off detail:** schedule, delta, cumulative panel, zones.
4. **Demand overview** across customers, with backlog first.
5. **Shipment builder:** lines, packing tree, transport data.
6. **Label print queue** and reprint log.
7. **ASN status** and error resolution.
8. **Cumulative reconciliation** and year reset.
9. **Self-billing matching.**
10. **Partners, connections, certificates.**
11. **Master data and number ranges.**
12. **Mapping/profile editor** with tests.

HELLA confirms useful details: "new" status until viewed, saved filters, shipment templates, open versus transmitted ASNs, CSV/XML/EDI download. [R]

### 3.12 Master data
- **Own company:** plants, DUNS, Odette ID (SSID/SFID), tax data.
- **Partner:** format and version per message, supplier number as the partner writes it, test/live flag, ASN timing rule, label type, contacts.
- **Ship-to:** plant code, unloading points, points of use, calendar, transit days, zones.
- **Part relation:** own and customer part number (exact string), order number, revision, unit, weights, price, origin.
- **Packaging instruction:** quantity per box, boxes per pallet, customer and own codes, returnable or disposable, tare.
- **Carrier:** customer-assigned number, DUNS.
- **Number ranges:** delivery note, shipment, package serial, interchange, transmission. Each needs length, reset rule and no-reuse period.

## 4. Onboarding UX

**What good tools do**
- Detect message types from uploaded samples (Cleo). [R]
- Offer paste-and-explain with inline errors (Stedi). [R]
- Record a baseline and alert on output changes (Lobster). [R]
- OEMs offer free validators: [GEFEG portal for VW](https://portal.gefeg.com/Volkswagen.htm), and Brose's ASN validation by email. [R] Link to these from the partner profile.

**Partner wizard**
1. Choose an OEM template or drop a sample file.
2. Confirm the detected sender, plants, parts and formats, then create master data from the file.
3. Set the connection, exchange certificates, run a connection test. An Odette certificate costs €180 per year. [S] [Odette](https://www.odette.org/certificates)
4. Validate a test ASN locally, then send it with the test flag.
5. Print a sample label for the customer's scan approval.
6. Checklist and a visible Test → Live switch. Start with one plant and one part. [R] [checklist](https://www.edivalidator.com/blog/edi-onboarding-checklist/)

**First run**
- Working demo company: two releases with a visible delta, one shipment ready to pack, one rejected ASN to fix.
- Drop zone on the first screen: any file is explained field by field in TR, DE or EN, without setup.
- Nothing leaves the machine until a connection goes live. State this on screen.
- Label OEM templates "based on public guide version X, not certified".

## 5. ERP integration

| System | Finding |
|---|---|
| **SAP** | DELINS → DELFOR02, DELFOR → DELFOR01, DESADV → **DELVRY03** (not "DESADV01"), INVOIC → INVOIC02. [R] [CData](https://arc.cdata.com/edi/standards/sap/) |
| **Logo Tiger** | REST service or COM-based Logo Objects. REST only on 3 and Wings series, and needs a licence and client keys from a Logo partner. [S] `salesOrders`, `salesDispatches`, `Items`, `Arps` endpoints. [R] [community guide](https://logo.canberkdoger.com/rest-api) |
| **Netsis** | NetOpenX REST under `api/v2`. Order endpoints UNVERIFIED. [S] |
| **Mikro** | Only third-party connectors found. Official API UNVERIFIED. |
| **Canias** | Names EDI messaging as a feature, no message detail. [S] |
| **IFS** | UNVERIFIED |

**Simplest generic order**
1. CSV/Excel import and export with saved column mappings.
2. Watched folders in and out.
3. Local REST API plus signed webhooks.
4. Read-only SQL views, with staging tables for write-back.
5. IDoc flat files through the same folder mechanism.
6. Named ERP connectors last, built on item 3.

## 6. Prioritised features

### Must have for v1

| Feature | Why |
|---|---|
| Parse and explain 4905, 4913, 4915, DELFOR, DELJIT, DESADV, INVOIC | Instant value with no setup, and no open tool does it for VDA |
| 4984 and 4987 profiles beside the old formats | New onboardings already demand them |
| Release comparison with receipt-adjusted delta | The daily task users now do in Excel |
| Cumulative ledger with in-transit and year reset | A wrong cumulative corrupts every later call-off |
| Shipment builder with packaging instructions | Source of truth for label, ASN and document |
| Labels: GTL (A5, SLC1), VDA 4902/OTL, as PDF and ZPL | GTL is the current standard; 4902 is still used |
| Create 4913 and DESADV/4987 from packed units | Removes the label/ASN mismatch |
| Pre-send rule engine, seeded with section 3.10 | Directly avoids published charges |
| Number ranges with no-reuse guard | Reused IDs are rejected as duplicates |
| VDA 4939 and delivery note PDF | Goods cannot ship without paper |
| SFTP and watched folder, plus OFTP2 via a bundled or external engine | OFTP2 is the automotive default, and a native build is the largest schedule risk |
| Status chain with alerts | Unread rejections are a recurring failure |
| Partner wizard, test/live mode, demo data | Decides whether small firms get past day one |
| CSV/Excel, folder and REST interfaces | Covers every ERP without custom work |
| Backup/restore, audit log, user roles, TR/EN/DE | One local database holds legally relevant data |

### Valuable for v1.x

| Feature | Why |
|---|---|
| Native OFTP2 with certificate management | Removes the external engine and simplifies setup |
| AS2 | Bosch accepts it as an alternative to OFTP2 |
| INVOIC/4938 creation and 4908/4938 matching | High value, but OEM rules differ widely |
| CONTRL, APERAK and 4937 handling | Closes the acknowledgement loop |
| Visual mapping editor with recorded regression tests | Needed once users adapt profiles themselves |
| X12 830/862/856 | Likely needed for Ford Otosan suppliers |
| IDoc files, Logo and Netsis connectors | Most likely ERP requests in your market |
| Scan-to-pack from a phone or scanner | Best guarantee that ASN equals load |
| OEM template library with versions | OEM guides change every year |

### Later

| Feature | Why |
|---|---|
| JIS (4916/4986) | Needs sequencing and tight uptime |
| 4933 transport orders, 4945 status | Useful only to some OEM suppliers |
| Returnable packaging accounts (4927 and successors) | Separate process with its own reconciliation |
| Sub-supplier portal | Changes the product from local tool to hosted service |
| e-İrsaliye/e-Fatura submission | Regulated; export matching data first |
| Catena-X, X.400, high availability | Not a need of small firms |

## 7. Open points
- **Before building templates:** get current guides from TOFAŞ, Oyak Renault and Ford Otosan. None were readable publicly.
- **No legacy cut-off dates found** for VDA formats at BMW, Mercedes or VW.
- **Copyright of VDA/Odette tables:** I did not check reuse terms. Write field descriptions in your own words until that is clear.
- **Not opened:** VW's guide linking 4987, 4939 and 4994.
