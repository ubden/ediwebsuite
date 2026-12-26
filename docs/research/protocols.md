# OFTP2, AS2 and other EDI connections: implementation facts (checked 2026-12-26)

**Confidence:** H = read in the primary source or tested here. M = secondary source or page summary. L = weak. **UNVERIFIED** = not confirmed. Source keys such as [R1] are listed in section 8.

**Checks run**
- Small in-memory crypto and DPAPI checks were run on Windows.

## 0. Decisions I recommend

| Topic | Recommendation |
|---|---|
| OFTP | Write it in TypeScript. No open source Node implementation exists on npm or GitHub (H). |
| OFTP phase 1 | Levels 4 and 5, client and listener, TCP 3305 and TLS 6619 with optional mutual TLS, formats U/T/F/V, unsigned EERP/NERP, restart. On paper this covers VW and Volvo. |
| OFTP phase 2 | CMS sign/compress/encrypt, signed EERP, SECD/AUCH/AURP. Needed for Bosch via SupplyOn and probably Porsche (section 5). |
| CMS | Write a thin module: `asn1js` for structure, `node:crypto` for primitives. Neither `node-forge` nor `pkijs` is enough alone (section 2.4). |
| AS2 | Build on the same CMS module. The npm AS2 libraries are stale or not standalone. |
| Database | `node:sqlite` behind a small adapter, Node ≥ 24.15. Fallback is `better-sqlite3` 13. |
| X.400 | Do not implement. Use Telekom's SFTP or AS2 gateway. |

## 1. OFTP2 (RFC 5024)

### 1.1 Framing (H, [R1])

Fields are 7-bit ISO 646.

| Item | Rule |
|---|---|
| Ports | 3305 plain, 6619 TLS |
| STH, before every exchange buffer | Byte 0 = `0x10`. Bytes 1–3 = 24-bit big-endian length **including** these 4 bytes. Range 5..100003 |
| X(n) | Left-justified, space-padded. `A-Z 0-9 / - . & ( )` and space |
| 9(n) | Right-justified, zero-padded digits |
| U(n), T(n) | Unsigned big-endian binary, UTF-8 |
| CR fields | Accept `0x0D` or `0x8D` |
| Buffer | One command per buffer. The negotiated size includes the command byte but not the STH |

### 1.2 Short commands (position:field format)

| Cmd | Byte | Length | Layout |
|---|---|---|---|
| SSRM | `I` | 19 | 1:MSG X(17) = `ODETTE FTP READY ` · 18:CR |
| SECD | `J` | 1 | – |
| AUCH | `A` | 3+n | 1:CHLL U(2) · 3:CHAL (CMS EnvelopedData of 20 random bytes) |
| AURP | `S` | 21 | 1:RSP U(20), the decrypted challenge |
| SFPA | `2` | 18 | 1:ACNT 9(17), must be ≤ the requested restart |
| SFNA | `3` | 7+n | 1:REAS 9(2) · 3:RRTR Y/N · 4:REASL 9(3) · 7:REAST T(n) |
| DATA | `D` | 1+n | 1:subrecords |
| CDT | `C` | 3 | 1:RSV X(2) |
| EFID | `T` | 35 | 1:RCNT 9(17) (zero for U/T) · 18:UCNT 9(17) (always total octets) |
| EFPA | `4` | 2 | 1:CD Y/N |
| EFNA | `5` | 6+n | 1:REAS 9(2) · 3:REASL 9(3) · 6:REAST |
| ESID | `F` | 7+n | 1:REAS 9(2) · 3:REASL 9(3) · 6:REAST · then CR |
| CD, RTR | `R`, `P` | 1 | – |

### 1.3 SSID (`X`, 61 bytes)

| Pos | Field | Format | Notes |
|---|---|---|---|
| 0 | CMD | `X` | |
| 1 | LEV | 9(1) | 1 = 1.2/1.3, 2 = 1.3, 4 = 1.4, 5 = 2.0 |
| 2 | CODE | X(25) | Odette ID |
| 27 | PSWD | X(8) | |
| 35 | SDEB | 9(5) | 128..99999, lower value wins |
| 40 | SR | S/R/B | S against S, or R against R, fails |
| 41 | CMPR | Y/N | Active only if both say Y |
| 42 | REST | Y/N | Active only if both say Y |
| 43 | SPEC | Y/N | N on TCP |
| 44 | CRED | 9(3) | Lower value wins |
| 47 | AUTH | Y/N | Must match, otherwise ESID 12 |
| 48 | RSV1 | X(4) | |
| 52 | USER | X(8) | |
| 60 | CR | | |

### 1.4 SFID (`H`, 165+n bytes)

| Pos | Field | Format | Notes |
|---|---|---|---|
| 1 | DSN | X(26) | Virtual file name |
| 27 | RSV1 | X(3) | |
| 30 | DATE | 9(8) | CCYYMMDD |
| 38 | TIME | 9(10) | HHMMSScccc, counter 0001–9999 |
| 48 | USER | X(8) | |
| 56 | DEST | X(25) | |
| 81 | ORIG | X(25) | |
| 106 | FMT | F/V/U/T | |
| 107 | LRECL | 9(5) | 00000 for U/T |
| 112 | FSIZ | 9(13) | Transmitted size, 1K blocks |
| 125 | OSIZ | 9(13) | Original size, 1K blocks |
| 138 | REST | 9(17) | Restart position |
| 155 | SEC | 9(2) | 00 none, 01 encrypted, 02 signed, 03 both |
| 157 | CIPH | 9(2) | Section 1.9 |
| 159 | COMP | 9(1) | 1 = zlib |
| 160 | ENV | 9(1) | 1 = CMS |
| 161 | SIGN | Y/N | Signed EERP requested |
| 162 | DESCL | 9(3) | |
| 165 | DESC | T(n) | |

### 1.5 EERP (`E`) and NERP (`N`)

| EERP pos | Field | NERP pos | Field |
|---|---|---|---|
| 1 | DSN X(26) | 1 | DSN X(26) |
| 27 | RSV1 X(3) | 27 | RSV1 **X(6)** |
| 30 | DATE 9(8) | 33 | DATE 9(8) |
| 38 | TIME 9(10) | 41 | TIME 9(10) |
| 48 | USER X(8) | – | no USER field |
| 56 | DEST X(25) = file **originator** | 51 | DEST X(25) |
| 81 | ORIG X(25) = file recipient | 76 | ORIG X(25) |
| – | – | 101 | CREA X(25) |
| 106 | HSHL U(2) | 126 | REAS 9(2) |
| 108 | HSH, then SIGL U(2), SIG | 128 | REASL 9(3) · 131:REAST, then HSHL, HSH, SIGL, SIG |

- DEST and ORIG are swapped compared with the SFID.
- An unsigned EERP is 110 bytes with both lengths zero.
- HSH is the hash of the **transmitted** virtual file, not the original ([R3] tests check this).
- The EERP signature covers DSN, DATE, TIME, DEST, ORIG and HSH with padding. NERP adds CREA before HSH.
- The signature is encapsulated CMS SignedData.

### 1.6 DATA subrecord header

| Bit | Meaning |
|---|---|
| `0x80` | End of record. For U/T this marks end of file |
| `0x40` | Compressed: the next single byte repeats `count` times |
| `0x3F` | Count 0–63 |

A subrecord never spans buffers. RFC 5024 Appendix A has a worked hex example. Use it as the first unit test.

### 1.7 Odette ID (25 bytes)

| Pos | Field | Format |
|---|---|---|
| 0 | `O` | constant |
| 1 | ICD | 9(4), e.g. 0013 (VDA) or 0177 (Odette) (M) |
| 5 | Organisation | X(14) |
| 19 | Subaddress | X(6) |

**Trap:** VW's SSID is `O0013000001VW`, six spaces, then `KOI` (H, [O1]). Trim trailing spaces only, never collapse inner ones, and show the ID as three separate inputs.

### 1.8 Flow rules (H, [R1])

1. The responder sends SSRM, the initiator sends SSID, the responder answers SSID.
2. Optional authentication: I:SECD, R:AUCH, I:AURP, R:SECD, I:AUCH, R:AURP.
3. The initiator speaks first: SFID → SFPA/SFNA → DATA → EFID → EFPA/EFNA.
4. After `CRED` DATA buffers, stop and wait for CDT. EFID may not be sent while waiting. Exceeding credit is ESID 02.
5. `EFPA CD=Y` obliges the speaker to send CD.
6. After EERP or NERP, wait for RTR.
7. Do not answer an unsolicited CD with an immediate CD. This prevents loops.
8. Normal end: send CD, and the peer answers ESID 00 (erratum 3453, [R2]).
9. EERP may arrive in a later session.

| Topic | Rule |
|---|---|
| Restart | F/V: record number. U/T: 1024-byte block offset. After CMS wrapping always treat as U |
| Unique file key | DSN + DATE + TIME + ORIG + DEST |
| File services order | V length prefixes (2-byte BE) → sign → compress → encrypt |
| Timers | Inactivity timers are required, but the RFC gives no value. Make them configurable |

### 1.9 Cipher suites

| CIPH | Encryption | Key transport | Hash | Source |
|---|---|---|---|---|
| 01 | 3DES-CBC | RSA PKCS#1 v1.5 | SHA-1 | [R1] H |
| 02 | AES-256-CBC | PKCS#1 v1.5 | SHA-1 | [R1] H |
| 03 / 04 | 3DES / AES-256 | PKCS#1 v1.5 | SHA-256 | [R4] H |
| 05 / 06 | 3DES / AES-256 | PKCS#1 v1.5 | SHA-512 | [R4] H |
| 07 | AES-256-CBC | probably PKCS#1 v1.5 | SHA3-512 | vendor, M |
| 08 / 09 / 10 | AES-256-CBC | RSAES-OAEP | SHA-256 / SHA-512 / SHA3-512 | vendor [T2], M |

The signature padding for 07–10 is UNVERIFIED. The current guideline is OP08 v3.2 (March 2026), which I could not read.

### 1.10 Reason codes (H)

| Command | Codes |
|---|---|
| SFNA, EFNA | 01 file name, 02 destination, 03 origin, 04 format, 05 record length, 06 too big, 10 record count, 11 byte count, 12 access failure, 13 duplicate, 14 direction refused, 15 cipher suite, 16 encrypted not allowed, 17 unencrypted not allowed, 18 compression not allowed, 19 signed not allowed, 20 unsigned not allowed, 99 other. EFNA also 21 bad signature, 22 decryption, 23 decompression |
| ESID | 00 normal, 01 unknown command, 02 protocol violation, 03 unknown ID, 04 bad password, 05 emergency close, 06 invalid data, 07 buffer size, 08 no resources, 09 timeout, 10 incompatible mode, 11 bad challenge response, 12 authentication mismatch, 99 other |
| NERP | 03, 04, 09 session failures; 11–16 and 20–30 = SFNA/EFNA 01–06 and 10–20; 31 signature, 32 decompression, 33 decryption, 34 processing, 35 not delivered, 36 not acknowledged, 50 stopped by operator, 90 size incompatible, 99 other |

SFNA with RRTR=Y means retry in a later session.

### 1.11 Certificates and trust

- **Trust list:** `https://www.odette.org/TSL/TSL_OFTP2.XML` is live (H). It is ETSI TS 102 231 v2 XML with an rsa-sha256 enveloped signature. I read sequence 324, issued 2026-12-16, next update 2027-02-23, 18 providers, 47 services.
- **VW** accepts only certificates from CAs on that list (H, [O1]).
- **EKU problem:** public CAs are dropping the TLS client authentication EKU, which breaks mutual TLS (M, [R5]). The wizard should check for both `serverAuth` and `clientAuth`.
- **Automatic exchange:** the DSN is `ODETTE_CERTIFICATE_REQUEST`, `ODETTE_CERTIFICATE_DELIVER` or `ODETTE_CERTIFICATE_REPLACE`. The payload is a DER certificate, format U, no security (H, [R4]).
- **Rollover:** keep old and new certificates valid together. REPLACE means the old one is dead.
- **CRLs:** refresh at least every 15 days ([R4]).
- **Cost:** an Odette CA certificate is €180 per year. An OFTP code is €175 (M).

### 1.12 Security rules for the implementation

- **Path traversal:** mendelson had a flaw where SFIDDATE and SFIDTIME were not checked as digits but were used in a file path ([S1], M). Validate every field, and store files under a generated ID.
- **AUCH/AURP:** erratum 9305 (reported 2026-11-12, not yet verified by the RFC editor) says they can be abused as a cross-session decryption oracle. Bind the TLS client certificate to the SSID code, and reject an AUCH that matches your own open challenge.

### 1.13 Size of a minimal implementation (my estimate, not measured)

| Module | TypeScript lines |
|---|---|
| Table-driven command codec | 500–700 |
| STH framing, subrecords, compression | 250–350 |
| Session state machine, both roles | 700–1,000 |
| Virtual files F/V/U/T, restart | 300–400 |
| TCP/TLS client, listener, timers | 250–350 |
| **Phase 1 total** | **2,000–2,800** |
| Phase 2: CMS, signed EERP, authentication | +900–1,400 |
| Phase 3: certificate exchange, TSL, CRL | +600–900 |

For scale, the Go client below is about 145 KB of heavily commented source, send-only and without CMS.

### 1.14 Interop peers

| Project | Licence | Language | Status | Use |
|---|---|---|---|---|
| mendelson OFTP2 [T1] | GPL-2.0 | Java | 1.1b53 (2026-04-08), page updated 2026-12-02 | **Main peer.** Its wiki says it does not talk to OFTP 1.x |
| thomsmits/oftp2-client (moved to Codeberg) | BSD-3 | Go | 2026-03-29 | Readable reference, send only |
| Accord (SourceForge) | AGPL | Java | 1.2.0.Beta1 | OFTP 1.3/1.4/2.0, could test level 4 |
| rmarins/accord (GitHub) | README says Apache-2.0, none detected | Java | 2020-10 | Licence conflict, check first |
| elgohr/go-oftp2 | MIT | Go | 2023-08 | Reference |
| mvslovers/oftpd | MIT | C | 2026-12 | 1.3/1.4/2.0 without security, runs only on MVS 3.8j |
| twdes/odette, carthago/odette4j | none declared | C#, Java | 2025-12, 2021-04 | Do not copy code |

- Run GPL and AGPL tools as separate programs. Do not copy their code into a permissive project.
- I found no public OFTP2 test server. Use two local peers, then VW's loop test (section 5).
- The Odette test cases v2.4 (2020) are public ([R3], H). They require formats U, T, F128 and V44. The base session is LEV 5, SDEB 2048, SR B, CMPR N, REST Y, CRED 99, AUTH N. Those are good defaults.

## 2. AS2 (RFC 4130)

### 2.1 Message construction (H, [A1], [A2])

| Step | Content |
|---|---|
| 1 | EDI MIME part, `Content-Type: application/EDIFACT` (or EDI-X12, EDI-Consent, xml) |
| 2 | Optional zlib CompressedData, before **or** after signing, never both. Receivers must accept both |
| 3 | Sign: `multipart/signed`, `micalg`, second part `application/pkcs7-signature` (detached) |
| 4 | Encrypt: `application/pkcs7-mime; smime-type=enveloped-data` |
| 5 | HTTP POST |

| Header | Rule |
|---|---|
| `AS2-From`, `AS2-To` | 1–128 printable ASCII, case-sensitive, quoted if they contain spaces, swapped in the MDN |
| `AS2-Version` | 1.0; 1.1 or higher if you compress |
| `Message-ID` | In `<...>`, at most 998 characters, ideally ≤ 255. Echo it unchanged |
| `Disposition-Notification-To` | Must be present to request an MDN. The value is ignored |
| `Disposition-Notification-Options` | `signed-receipt-protocol=optional,pkcs7-signature; signed-receipt-micalg=optional,sha-256` |
| `Receipt-Delivery-Option` | URL. Present only for an asynchronous MDN |

### 2.2 MIC and MDN

| Message | MIC is calculated over |
|---|---|
| Signed | Exactly what was signed: canonicalised MIME headers plus content |
| Encrypted, unsigned | Decrypted, uncompressed MIME headers plus content |
| Plain | Content only, **without** headers |
| Compressed, unsigned, unencrypted | Uncompressed content **with** MIME headers (RFC 5402 §4.3) |

- The MIC algorithm must match the message signature algorithm.
- An MDN is `multipart/report; report-type=disposition-notification`, wrapped in `multipart/signed` when signed.
- Success is `automatic-action/MDN-sent-automatically; processed`.
- Error modifiers: `authentication-failed`, `decryption-failed`, `decompression-failed`, `integrity-check-failed`, `insufficient-message-security`, `unexpected-processing-error`.
- For an asynchronous MDN, answer the HTTP request first. The RFC 4130bis draft prefers 204 ([A3]; draft -06 passed its expiry date on 2026-11-02, so treat it as guidance).

### 2.3 Common interop problems (H for OpenAS2 items, [A4])

| Problem | Partner setting to offer |
|---|---|
| MIC mismatch with old systems | "Do not canonicalise for MIC" |
| Signature fails with non-binary encoding | Force `binary` transfer encoding |
| Peer rejects chunked HTTP | Send `Content-Length` |
| Peer (e.g. IBM Sterling) rejects the RFC 6211 attribute | "Omit CMS algorithm protection" |
| `sha1` vs `sha-1`, `sha256` vs `sha-256` | Accept both, send per partner |
| Peer needs `Content-Transfer-Encoding` as an HTTP header | Toggle |
| Lost MDN, then resend | Return the **original** MDN. A duplicate error causes endless resends |

### 2.4 Libraries

| Package | Finding |
|---|---|
| `libas2` 0.8.2 | MIT, last release 2020-09. Its successor's README calls it unmaintained |
| `@mistweaverco/libas2` 0.3.0 | MIT, 2025-06, pins old pkijs 2 and node-forge 1.3.0 |
| `@ontemper/as2` 0.7.1 | Not usable: the crypto runs on the vendor's platform |
| `node-forge` 1.4.5 | `SignedData.verify` throws "not yet implemented". No CompressedData |
| `pkijs` 4.0.1 | CMS structures but no CompressedData. It relies on WebCrypto, which rejects RSAES-PKCS1-v1_5 and 3DES in Node 24.23 (tested) |
| `node:crypto` | No CMS API. It does support PKCS#1 v1.5, OAEP, 3DES, AES-256-CBC and SHA-1 through SHA3-512 (tested) |

- **References:** OpenAS2 4.17.0 (GPL-3.0, Java 11+, active), mendelson AS2 1.1b69 (GPL-2.0), pyas2-lib (GPL-3.0).
- **Test oracle:** use `openssl cms` in development. Do not assume it exists on users' Windows machines.
- **mendelson AS2 test site:** its web page answered HTTP 200, but its current IDs and certificates are UNVERIFIED.

## 3. Other channels (npm registry, H)

| Channel | Package | Version, date | Licence | Pure JS on Windows? |
|---|---|---|---|---|
| SFTP | `ssh2-sftp-client` | 13.0.1, 2026-12-01 | Apache-2.0 | Yes. Node ≥ 22.12, uses ssh2 1.17 |
| SFTP | `ssh2` | 2.0.0, 2026-12-18 | MIT | Yes. The install script tries a native build but exits 0 on failure |
| FTP/FTPS | `basic-ftp` | 6.2.8, 2026-12-24 | MIT | Yes, zero dependencies |
| SMTP | `nodemailer` | 11.2.1, 2026-12-25 | MIT-0 | Yes |
| IMAP | `imapflow` | 2.15.2, 2026-12-23 | MIT | Yes |
| Mail parsing | `mailparser` | 3.15.12, 2026-12-25 | MIT | Yes |
| Folder watch | `chokidar` | 6.0.1, 2026-12-10 | MIT | Yes. Use `awaitWriteFinish`, and polling on network shares |
| HTTP/REST | Node `http` and `fetch` | built in | – | Yes |
| AS4 | `@n42/edelivery` | 0.2.85, 2026-04-25 | AGPL-3.0 or commercial | Yes, but Peppol-specific |
| Test servers | `smtp-server` 3.23.2, `ftp-srv` 4.6.3 | 2026-12, 2023-10 | MIT-0, MIT | Yes |

- **AS4:** leave it out of version 1. No OEM source I read asks for it. The reference implementation is phase4 (Java, Apache-2.0).
- **X.400:** Telekom says it does not plan to withdraw the service. Its MessageGate offers SFTP and HTTPS/WebDAV, and there is an AS2 gateway (M, [X1]). Offer it as an SFTP or AS2 preset.

## 4. Operational patterns

| Pattern | Design |
|---|---|
| Outbound states | queued → sending → sent (EFPA or HTTP 2xx) → delivered (EERP or MDN) → accepted (CONTRL), or rejected / dead letter |
| Retry | Exponential: 5, 10, 20, 40 minutes, with a maximum. Do not retry most 4xx or a signed `failed` MDN ([A3]) |
| Resend | AS2: same Message-ID and identical bytes. OFTP: same DSN, date and time |
| Dedup | OFTP: file key. AS2: AS2-From + Message-ID. EDIFACT: UNB sender + recipient + control reference. Plus SHA-256 of content |
| Folder and SFTP pickup | Write to a temp name, then rename. `posixRename` exists in `ssh2-sftp-client`. Ignore `*.tmp` and `*.part` |
| Acknowledge | Store the file durably **before** sending EFPA, EERP or MDN |
| Missing acknowledgement | Alert after a per-partner timeout |
| Archive | Keep raw bytes sent and received, plus EERP/MDN as evidence |
| Certificates | Warn at 60, 30, 14 and 7 days (my suggestion). Support primary + fallback, as OpenAS2 does |

**Secrets at rest:** encrypt each secret with AES-256-GCM under a random 32-byte master key. Protect that key in one of these ways:

| Option | Notes |
|---|---|
| Windows DPAPI through PowerShell | No native module. Round trip worked here but took 3.5 s cold, so unwrap once at startup. `CurrentUser` scope breaks if a service runs under another account |
| `@napi-rs/keyring` 2.1.3 | MIT, 2026-12-14, prebuilt for Windows, macOS and Linux |
| `@primno/dpapi` 2.0.1 | MIT, 2025-01, prebuilt |
| Passphrase | scrypt-derived key. Works everywhere, needs entry at start |

Avoid `keytar`: the last release was in 2022.

## 5. OEM and Tier-1 facts

| Partner | Public facts | Confidence |
|---|---|---|
| **VW / Audi** [O1] | OFTP2 over the internet; no new VAN, ENX or ISDN. SSID `O0013000001VW      KOI`; SFID ends in `R11`, `KEY` or `RF3`. Host `oftpv2.volkswagen.de:6619`; outbound IPs 194.114.41.53 and .54. TLS 1.2/1.3 with AEAD suites. VW assigns the station ID (SID) and both passwords. The SID is always part of the virtual file name. VDA fixed-length files are normally **EBCDIC**. Send a file named `LOOPTEST` (≤ 10 KB) to R11 and it comes back | H |
| **Porsche** [O2] | Separate from VW. SFID differs from SSID. No file encryption, file signing or EERP signing. Format U. TLS on, TLS client authentication **no**, but "OFTP2 client authentication" **yes**, which probably means SSIDAUTH=Y. Odette CA. Two weeks' notice for IP changes | H for the values, M for that reading |
| **Bosch** via SupplyOn [O3] | OFTP2: encrypted transfer only, AES-256, SHA-1 signature, compression, signed receipt. That implies suite 02 (my inference). AS2: HTTPS with HTTP Basic authentication. IP whitelisting. An agreed "message subject" (AS2 Subject or virtual file name) drives the mapping | H |
| **Ford** [O4] | Get a GSDB code, then a Covisint ID, then request a connection at gtpcm.ford.com. SFTP (password + key preferred), AS2 or OFTP2 with mutual TLS 1.2. Certificates renewed every 1–2 years. File names must be unique. CONTRL available. Ford's SSID/SFID not public | H |
| **ZF** | One Parameter Data Sheet per plant. Only ZF Global Messaging Standards for new connections. Online DESADV and INVOIC validators. Sheet fields not seen | H |
| **BMW** [O5] | E-invoicing accepts AS2, OFTP2 or SMTP. A six-step survey asks for separate Production and Test details. The field names are in screenshots I could not render. BMW's logistics EDI sheet was not found | H / **UNVERIFIED** |
| **Stellantis** [O6] | Ex-FCA plants in Enlarged Europe: ODETTE-format EDI through the provider INTESA, or the F4S portal. Ex-PSA not found | H / **UNVERIFIED** |
| **Mercedes** | Known guide links are dead or unopened | **UNVERIFIED** |
| **Volvo Group** | OFTP2, AS2 or VAN. SSID = SFID, TLS only, certificate CN = FQDN, forward and reverse DNS. AS2 uses synchronous MDN | H |

Ship these as editable presets with a source link and date, never as fixed values.

## 6. Wizard checklist

Based on the Odette parameter form (OP08 v2.4 Appendix 3.3) plus the VW, Porsche, Volvo and SupplyOn sheets.

| Step | Fields |
|---|---|
| 1. Partner | Preset, company, plant, supplier number per plant, DUNS, partner's customer number |
| 2. Contacts | Technical and content contacts (name, phone, group mailbox) for both sides, EDI software and version |
| 3. Protocol | OFTP2, AS2, SFTP, FTPS, mail, folder, HTTP |
| 4a. OFTP2 identity | Own and partner SSID; SFID if different; UNB ID; send and receive passwords (up to 8 uppercase alphanumerics) |
| 4b. OFTP2 transport | Host, port, TLS yes/no, client certificate required, partner's outbound IPs, own public host and IPs, who initiates |
| 4c. OFTP2 session | Level (4/5), buffer 2048, credit 99, compression, restart, session authentication |
| 4d. OFTP2 file security | Sign, encrypt, compress (no / yes / required), cipher suite, signed EERP |
| 4e. AS2 | AS2 IDs, URL, MDN mode and URL, sign/encrypt algorithms, compression, Basic auth, TLS client certificate, Subject rule, section 2.3 toggles |
| 4f. SFTP/FTPS | Host, port, user, password or key, host key fingerprint, in/out/archive folders, temp suffix, polling interval |
| 5. Certificates | Generate key + CSR or import PFX. Check chain against the TSL, EKU, expiry and key size ≥ 2048. Accepted types (self-signed, CA). Exchange by mail or automatic. Old/new overlap |
| 6. Messages | Per direction: type and version, virtual file name pattern, format F/V/U/T, record length, charset (ASCII, UTF-8, EBCDIC), acknowledgement expected |
| 7. Test | DNS → TCP → TLS handshake → SSID exchange → test file → EERP/MDN received → partner's inbound connection. Explain each failure in plain language |
| 8. Go live | Export own parameter sheet (PDF/DOCX), firewall notes, switch from test to production, monitoring thresholds |

Odette also defines a partner details XML (PDX). Its schema fields are UNVERIFIED, so add import/export later.

## 7. Local storage

| | `node:sqlite` | `better-sqlite3` 13.2.0 |
|---|---|---|
| Status | Release candidate (1.2) since v24.15 / v25.7. **Not yet Stable**, even in v26 | Stable, MIT, 2026-11-14 |
| Flag | None since v22.13 / v23.4 | – |
| Install | Built in | Eight prebuilt binaries inside the npm package: Windows, macOS, Linux glibc and musl, each x64 and arm64. No install script |
| Node versions | ≥ 22.13, recommend ≥ 24.15 | ≥ 22 |
| Watch out | v26 renames `DatabaseSync` to `Database`: use `sqlite.Database ?? sqlite.DatabaseSync`. In v26, JS numbers bind as REAL, so use STRICT tables and test integer columns | About 2 MB per platform |

- All table facts are H, from the Node docs, npm and GitHub.
- Node 24 is maintained until 2028-04-30, Node 26 until 2029-04-30.
- Node 24.23.0 exports `DatabaseSync` and `backup`.

## 8. Sources

| Key | URL |
|---|---|
| R1 | https://www.rfc-editor.org/rfc/rfc5024.txt |
| R2 | https://errata.rfc-editor.org/search/?rfc_number=5024 |
| R3 | https://www.odette.org/repository/Testcases_Interoperability.pdf |
| R4 | https://dataexchange.smp-automotive.com/documents/OP08_OFTP2-Implementation-Guideline-V2.4.pdf (2015, superseded) |
| R5 | https://www.odette.org/news/story/oftp2-and-digital-certificate-policy · https://www.odette.org/oftp2 · https://www.odette.org/certificates |
| T1 | https://sourceforge.net/projects/mendelson-oftp2/ and its `/files/` and wiki pages |
| T2 | https://new.mendelson.de/blog/mendelson-oftp2-2026-b463-released · https://mendelson.de/oftp2 |
| Go client, Accord | https://codeberg.org/thomsmits/oftp2-client · https://sourceforge.net/projects/accordodette/ · https://github.com/rmarins/accord |
| S1 | https://insinuator.net/2022/03/a-tale-of-an-oftp2-vulnerability/ |
| A1, A2 | https://www.rfc-editor.org/rfc/rfc4130.txt · https://www.rfc-editor.org/rfc/rfc5402.txt |
| A3 | https://www.ietf.org/archive/id/draft-petta-rfc4130bis-06.txt |
| A4 | https://openas2.sourceforge.net/ (section 17) · https://github.com/OpenAS2/OpenAs2App · https://sourceforge.net/projects/mec-as2/ |
| O1 | https://www.vwgroupsupply.com/one-kbp-pub/en/kbp_public/information/communication_1/elelctronic_data_interchange__edi__neu/basicpage_for_general_pages__html_32.html (links the application form v1.9, OFTP2 Parameter v2.0 of 2026-09-14, and the communication guideline of March 2023) |
| O2 | https://newsroom.porsche.com/dam/jcr:46f5e521-51a5-4a85-a518-be0571907d51/EDI |
| O3 | https://supportcenter.supplyon.com/system/files/content-public/document/supplyon_edi_info_bosch_suppliernet.pdf (June 2016) · https://supportcenter.application.prd.supplyon.com/system/files/content-public/document/edi_minimum_requirements_and_connection_process_for_the_edi_connection_to_supplyon_2.1_3.pdf (Aug 2023) |
| O4 | https://www.gtpcm.ford.com/assets/documents/DataExchangeIntroduction.pdf (April 2025) |
| O5 | https://www.einvoicing.bmwgroup.com/en/document-transfer.html |
| O6 | https://www.esupplierconnect.com/irj/go/km/docs/SC_Suppliers/Anonymous%20Site/GLOBAL_Reference_docs/Stellantis%20Onboarding%20Supplier%20Checklist%20for%20ENLARGED%20EUROPE.pdf |
| ZF, Volvo | https://www.zf.com/site/supplierboard/en/ebusiness/edi/edi.html · https://www.edi.volvogroup.com/en-en/edi-implementation/communication.html |
| X1 | https://geschaeftskunden.telekom.de/business/en/loesungen/digitalisierung/mobile-loesungen/mobile-kommunikation/businessmail-x400/service/produktinformationen |
| Storage | https://nodejs.org/api/sqlite.html · https://github.com/WiseLibs/better-sqlite3 |

## 9. Still open

1. The OP08 v3.2 text: exact definitions of suites 07–10 and the PDX XML schema.
2. Connection parameters for BMW logistics, Mercedes and Stellantis ex-PSA.
3. Whether Porsche's "OFTP2 client authentication" really means SSIDAUTH=Y. If so, Porsche needs phase 2.
4. Whether VW requires a TLS client certificate. Its sheet does not say.
5. Nothing has been tested against a real OFTP2 or AS2 peer.
