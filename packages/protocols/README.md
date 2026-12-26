# @webedi/protocols

AS2, OFTP2 and the cryptography below them, in TypeScript on Node. No database, no disk access and no user interface: whoever
uses the package passes in bytes, keys and callbacks. Apache-2.0, written from the RFCs.

Errors are objects with a stable `code` and an English `detail` (`message` for `CmsError`). The user interface translates the codes.

## CMS

`src/cms`: signed, encrypted and compressed data (RFC 5652, RFC 3274). `asn1js` reads the structure, `node:crypto` does the cryptography.
The contract is in `types.ts`. `cms` is an object that satisfies it, the functions are exported one by one too.

```ts
import { cms } from '@webedi/protocols';

const signed = cms.sign(content, { cert, key }, { digest: 'sha256', encapsulate: true });
const result = cms.verify(signed, { trusted: [partnerCert] });   // { ok, error?, detail?, content, signer, digest, signingTime }
const sealed = cms.encrypt(content, [partnerCert], 'aes256-cbc');
const { content: plain } = cms.decrypt(sealed, [{ cert, key }]);
```

| Topic | Behaviour |
|---|---|
| Input | BER and DER: indefinite lengths, octet strings in pieces, unsorted signed attributes. Output is always DER |
| Signatures | Written: RSA PKCS#1 v1.5 and ECDSA with SHA-1, 256, 384, 512. Read: these and RSA-PSS |
| Encryption | Written: RSA PKCS#1 v1.5 with 3DES-CBC, AES-128, 192, 256-CBC. Read: these and RSA-OAEP |
| Trust | The certificate itself, or its direct issuer if that is a CA. No longer chains, no revocation, no look at the validity |
| Unknown signer | `signer-untrusted` comes with the certificate in `signer`, so that the user can be asked |
| Decryption | One error, `decryption-failed`, for every cause. `recipientsOf()` tells for whom a message was encrypted: for the own log, not for the partner |
| Size | `decompress` stops at 512 MB or at `maxBytes` |

All functions are synchronous. Signing and encrypting 50 MB takes about 0.3 s, compressing it up to 1.5 s. A server that expects such
files should compress in a worker thread.

With trust by issuer, every certificate of that CA is accepted as the partner. With a public CA compare the subject as well.

## Certificates

`src/cert`

| Function | Purpose |
|---|---|
| `generateIdentity({ subject, keyBits, validDays, dnsNames, ... })` | New RSA key (2048, 3072, 4096; default 3072) with a self-signed certificate for signing, encryption, TLS server and TLS client |
| `generateRsaKey`, `createSelfSigned`, `createCsr` | The single steps. `createCsr` makes a PKCS#10 request for a CA |
| `parseCertificates(file)` | PEM, DER, P7B and bare base64 to a list of DER |
| `parsePrivateKey(file, password?)` | PKCS#8, PKCS#1, SEC1 as PEM or DER |
| `parsePfx(file, password)` | PFX and P12: PBES2 with AES or 3DES, the old 3DES scheme, MAC with SHA-1 to SHA-512, PBMAC1 |
| `readCertificate(der)` | Summary for the user interface |
| `checkCertificate(der, { now, warnDays, minKeyBits })` | List of `{ code, severity, detail }` |
| `keyMatchesCertificate(key, der)`, `toPem(der)`, `certificateId(der)` | Helpers |

PFX files with RC2 encryption (the default of old Windows and Java versions and of `openssl pkcs12 -legacy`) are refused with
`pfx-unsupported-encryption`, the detail says how to convert them.

Codes of `checkCertificate`: `expired`, `not-yet-valid`, `expires-soon`, `key-too-short`, `weak-signature`, `eku-missing-client-auth`,
`eku-missing-server-auth`, `key-usage-missing-signature`, `key-usage-missing-encipherment`.

Codes of `CertError`: `certificate-unreadable`, `file-is-pfx`, `file-is-private-key`, `file-is-csr`, `key-password-required`,
`key-password-wrong`, `key-unreadable`, `key-unsupported`, `key-bits-invalid`, `pfx-password-wrong`, `pfx-unreadable`,
`pfx-unsupported-encryption`, `pfx-no-certificate`, `subject-invalid`, `host-name-invalid`, `ip-address-invalid`, `validity-invalid`.

## AS2

`src/as2`: RFC 4130 with compression (RFC 5402) and several documents per message (RFC 6362).

### Sending

```ts
const message = buildAs2Message({
  from: 'SUPPLIER', to: 'CUSTOMER', payload, filename: 'desadv.edi', contentType: 'application/EDIFACT',
  sign: { identity: own, digest: 'sha256' }, encrypt: { recipients: [partnerCert], cipher: 'aes256-cbc' },
  mdn: { signed: true },                       // asyncUrl: 'https://...' for an asynchronous one
});
// Store message.headers, message.body and message.mics first: a resend repeats them byte by byte.
const reply = await sendAs2(message, { url, trusted: [partnerCert], tls: { ca: [privateCa] }, auth: { user, password } });
if (reply.mdn?.ok) { /* the partner has it, unchanged */ }
```

`sendAs2` throws `As2Error` when the message did not get through; `retryable` says whether trying again makes sense. An MDN that refuses
the message, or does not fit it, is a result: `reply.mdn.error`.

TLS verification cannot be switched off, not even with `NODE_TLS_REJECT_UNAUTHORIZED`. For a private CA or a self-signed server put the
certificate into `tls.ca`. Redirects are not followed. `pingAs2(url, settings)` tries name, connection and TLS without sending a message.

### Receiving

```ts
const body = await readRequestBody(req, maxBytes);                       // As2Error 'request-too-large': answer 413
if (kindOfAs2(req.headers, body) === 'mdn') { /* asynchronous MDN: parseMdn(...) */ }
const { from, to, dedupKey } = readAs2Envelope(req.headers);            // find the partner, look for a duplicate
const received = parseAs2Message(req.headers, body, { identities: [own], trusted: [partnerCert], requireSigned: true });
// Store received.payload durably, then acknowledge.
const mdn = buildMdn({ request: received, identity: own });
if (!mdn.asyncUrl) res.writeHead(200, mdn.headers).end(mdn.body);
else { res.writeHead(204).end(); await sendAsyncMdn(mdn, { allowUrl: (url) => url.hostname === partnerHost }); }
```

- `parseAs2Message` does not throw because of a message. `received.error` holds the problem and the disposition for the MDN, and `payload` is
  only there when everything was in order.
- The sender chooses the address of an asynchronous MDN. `allowUrl` checks the text, `lookup` the IP address while the connection is made.
- Duplicates are the business of the caller: `dedupKey` is AS2-From plus Message-ID. Answer a duplicate with the **original** MDN.
- With `header-missing` there is nobody to address an MDN to. Answer with HTTP status 400.
- For errors found later, for instance an unknown partner, pass a `disposition` to `buildMdn`.
- The address of an asynchronous MDN comes from the other side. Only http and https are accepted; use `allowUrl` to keep it away from
  the own network.
- The validity of the signer's certificate is not checked. Use `checkCertificate(received.signer)`.

### MIC

| Message | Calculated over |
|---|---|
| Signed | The bytes that were signed (for "compressed, then signed" that is the compressed part) |
| Encrypted or compressed, not signed | MIME headers and content, decrypted and decompressed |
| Plain | Content without headers |

The digest is that of the signature, else the first one offered in `signed-receipt-micalg`, else SHA-1 as RFC 4130 says. `message.mics` holds
the check with several digests, because receivers of unsigned messages choose differently.

RFC 4130 wants line ends canonicalised for encrypted, unsigned messages. This is done only when the part declares a text encoding
(`7bit`, `8bit`, `quoted-printable`): over HTTP a part without a declaration counts as binary. That is our reading, not confirmed by a source.

### Settings per partner (`compat`)

| Setting | Default | For partners that |
|---|---|---|
| `digestStyle: 'sha256'` | `sha-256` | know only the old spelling. Both are always read |
| `payloadEncoding: 'base64'` | `binary` | damage binary parts |
| `signatureEncoding: 'binary'` | `base64` | want it |
| `transferEncodingHeader: true` | off | need `Content-Transfer-Encoding` as an HTTP header |
| `algorithmProtection: true` | off | demand the RFC 6211 attribute. IBM Sterling rejects it |
| `canonicalizeMic: false` | on | calculate the MIC without fixing line ends |

### Codes

| Where | Codes |
|---|---|
| Building | `as2-id-invalid`, `message-id-invalid`, `content-type-invalid`, `async-url-refused`, `mdn-identity-missing`; from CMS `unsupported-key`, `no-recipient` |
| `received.error` | `decryption-failed`, `decompression-failed`, `size-limit`, `digest-mismatch`, `signature-invalid`, `signature-malformed`, `signer-untrusted`, `signer-missing`, `unsupported-algorithm`, `signature-required`, `encryption-required`, `header-missing`, `message-malformed`, `mdn-protocol-unsupported`, `mdn-digest-unsupported` |
| `mdn.error` | `mdn-missing`, `mdn-malformed`, `mdn-negative`, `mdn-not-signed`, `mdn-message-id-mismatch`, `mdn-mic-mismatch`, `mdn-mic-missing`, `mdn-mic-digest`, and the signature codes above with `mdn-` in front |
| Sending | `url-invalid`, `auth-invalid`, `dns-failed`, `connection-refused`, `connection-failed`, `connection-lost`, `connect-timeout`, `answer-timeout`, `total-timeout`, `aborted`, `http-status`, `http-redirect`, `response-too-large`, `tls-untrusted`, `tls-expired`, `tls-host-mismatch`, `tls-client-refused`, `tls-failed` |
| Receiving a request | `request-too-large`, `connection-lost` |

### Tests

`npx vitest run packages/protocols/test/{cms,cert,as2}`. Where OpenSSL 3 is on the path it serves as the second opinion in both directions,
otherwise those tests are skipped. Tested on 2026-12-26 with
mendelson opensource AS2 1.1b69 in both directions: plain, signed, encrypted, compressed and combined, synchronous and asynchronous MDN, HTTP and
HTTPS, files up to 1.5 MB. What it does differently:

- Encrypted without a signature: it stores our file with the MIME headers in front, and sends its own without any. Always sign when you encrypt.
- Compressed without a signature: its MIC covers the content only, RFC 5402 wants the MIME headers as well. It logs a difference and still finishes.
- Only compressed: the HTTP content type is that of the file, the compressed part has its own headers in the body. `parseAs2Message` opens it.
- It loses the signature of a signed and compressed message when nothing stands before the first boundary, so `buildAs2Message` writes a blank line there.
- It compares the MIC together with the spelling of the digest, so the MDN repeats the name from `signed-receipt-micalg`.
- AES-GCM comes in plain EnvelopedData with the tag behind the content. `decrypt` reads this and AuthEnvelopedData (RFC 5084). We do not write GCM.

## OFTP2

`src/oftp2`: ODETTE-FTP 2.0 (RFC 5024) over TCP and TLS, client and listener. OFTP 1.4 peers are served at level 4.

### One session with a partner

```ts
import { describeFile, formatTrace, MemoryOftpStore, runOftpClient, type OftpPartnerConfig } from '@webedi/protocols';

const partner: OftpPartnerConfig = {
  id: 'customer-1',
  localSsid: 'O0177SUPPLIER', localPassword: 'OURPW',
  remoteSsid: 'O0013000001VW', remotePassword: 'THEIRPW',
};
const store = new MemoryOftpStore();                                     // the application brings its own OftpStore
store.sendFile(partner.id, describeFile({ name: 'DESADV', originator: partner.localSsid, destination: partner.remoteSsid, bytes: content.length }), content);

const result = await runOftpClient({
  host: 'oftp.customer.example', tls: { pinned: [customerTlsCert], identity: { key, chain: [cert] } },
  partner, store, onTrace: (event) => console.log(formatTrace(event)),
});
// { ok, code, origin, step, reason, detail, filesSent, filesReceived, receiptsSent, receiptsReceived, agreed, peerCertificate, ... }
```

One session exchanges everything that waits in both directions. `runOftpClient` never throws: `code` says what happened, `step` where.

### Listener

```ts
const listener = new OftpListener({
  store, tls: { identity: { key, chain: [cert] }, clientCertificate: 'optional' },
  limits: { maxSessions: 50, maxSessionsPerAddress: 10 }, onTrace, onSessionEnd: (result, remote) => {},
});
const { port } = await listener.listen();        // 6619 with TLS, 3305 without
await listener.close({ graceMs: 10_000 });       // finishes files in progress, then ESID 05
```

### Connection test

```ts
const { ok, steps } = await probeOftp({ host, tls: { ca: [partnerCa] }, partner, testFile: { file, content } });
// steps: config, dns, tcp, tls, ssid, auth, file, receipt, each with status ok | warning | failed | skipped, code, detail, reason
```

It is a real session, so the partner may want to use it. Without `store` the test takes nothing away: files are refused with "try again" and
receipts stay unconfirmed, the partner sends both again. `checkPartner(partner)` finds mistakes in the settings without a connection.

### Storage

`OftpStore` in `types.ts` is all the protocol needs: `findPartner`, `openIncoming`, `nextOutgoing`, `outgoingResult`, `receipt`.
`MemoryOftpStore` implements it in one short file and serves as a model.
`findPartner` also gets the session ID and the TLS certificate of the caller, and all other calls get the partner object it has returned.

- `sink.commit()` must have stored the file durably when it returns. EFPA follows, and then the sender may delete its copy. The same goes for
  `receipt()` and RTR.
- After `sink.abort(keep)` with a position, cut the stored part to `keep.bytes`. Next time return `restart` from `openIncoming`, never more than
  offered; `restartPosition()` calculates it.
- Name, date, time, originator and destination identify a file for ever. Refuse a second one with reason 13. When we send, a 13 after an
  `interrupted` result with `uncertain: true` means that the first attempt had arrived.
- Never use the virtual file name as a path: `/` and `..` are allowed in it.
- `nextOutgoing` hands an item to one session at a time and leaves out what is in `context.attempted`.

| Format | Content on our side |
|---|---|
| U, T | The bytes of the file |
| F | Records of `recordLength` octets, one after another |
| V | Every record with a two octet big-endian length in front, at most 65535 octets |
| Signed, compressed or encrypted | The CMS object, whatever the format |

### Signature, encryption, receipts

```ts
const sealed = sealFile(cms, content, { cipherSuite: 4, sign: own, compress: true, encryptFor: [partnerCert] });
const file = { ...describeFile({ name, originator, destination, bytes: content.length, signedReceipt: true }), ...sealed.attributes };
store.sendFile(partner.id, file, sealed.content);
const sentHash = await hashTransmittedFile(file, sealed.content);        // keep it for the receipt

const opened = openFile(cms, received.content, received.file, { own: [own], trusted: [partnerCert] });
// { ok: true, content, signer } or { ok: false, step, code, fileReason, nerpReason, detail }
const eerp = createReceipt({ file: received.file, signer: { cms, identity: own, hash: await hashTransmittedFile(received.file, received.content) } });
const nerp = createReceipt({ file: received.file, failure: { reason: 33, text: 'Decryption failed' } });
const check = verifyReceipt(cms, receipt, { file, hash: sentHash, trusted: [partnerCert] });
```

| Suite | Encryption | Hash and signature |
|---|---|---|
| 01, 02 | 3DES, AES-256 | SHA-1, RSA |
| 03, 04 | 3DES, AES-256 | SHA-256, RSA |
| 05, 06 | 3DES, AES-256 | SHA-512, RSA |

01 and 02 come from RFC 5024, 03 to 06 from the Odette guideline OP08.

- `partner.policy` decides what incoming files must look like (`encryption: 'require'`, ...), before the store sees them.
- A receipt is signed only when the sender asks for it. `verifyReceipt` reports a missing signature as `unsigned`: whether that is acceptable
  is up to the application.
- A receipt that came in was confirmed but not verified. Verify it before a file counts as delivered.
- The validity of the signer's certificate is not checked. Use `checkCertificate(opened.signer)`.

### TLS and session authentication

- TLS 1.2 or later. The certificate is checked before the first octet is sent, and `peerCertificate` in the result shows also a refused one.
  `pinned` is the usual choice for self-signed certificates; give the old and the new one during a change.
- `checkHostName: false` and `insecureAcceptAnyCertificate: true` write a warning into every session log.
- `partner.tlsCertificates` ties a partner to its TLS certificate. Use it on listeners with `clientCertificate: 'optional'`: whoever knows ID
  and password then still needs the key.
- `partner.authentication` switches on SECD, AUCH, AURP. It must be on or off on both sides.
- Session authentication alone can be relayed by a third party (RFC 5024 erratum 9305). Only a TLS certificate prevents that:
  `requireTlsBinding: true` insists on one, otherwise the log has the warning `auth-not-bound-to-tls`. Independent of that, a challenge that
  this process has sent on another connection is never answered. Use a key pair of its own for every station.

### Session log

`onTrace` delivers events with `step`, `level`, `code`, direction, command and the fields under their RFC names. `formatTrace(event)` makes a line:

```
2026-01-31T10:15:00.123Z 1a2b3c4d initiator ssid    > SSID SSIDLEV=5 SSIDCODE=O0177SUPPLIER SSIDPSWD=*** SSIDSDEB=4096 ...
```

For the comparison with another product, `raw: true` adds the octets of every command and `data: true` every DATA and CDT. Passwords and
challenge responses are masked in both forms.

### Settings per partner (`session`)

| Setting | Default | Remark |
|---|---|---|
| `level`, `minLevel` | 5, 4 | `minLevel: 5` refuses OFTP 1.4 |
| `bufferSize`, `credit` | 4096, 99 | The smaller value of both sides counts |
| `compression` | false | Buffer compression, not the CMS compression of files |
| `restart` | true | After a lost connection, go on where the receiver stopped |
| `capability` | `B` | `S` or `R` for one direction only. Receipts always go both ways |
| `relaxedText` | false | Any printable ASCII in names and passwords, for partners outside the RFC |

### Codes

| Where | Codes |
|---|---|
| Before OFTP | `config-invalid`, `dns-failed`, `tcp-refused`, `tcp-timeout`, `tcp-failed`, `tls-timeout`, `tls-untrusted`, `tls-expired`, `tls-host-name`, `tls-client-certificate`, `tls-failed` |
| Our side ended the session | `unknown-partner`, `wrong-password`, `incompatible`, `authentication-mismatch`, `authentication-failed`, `authentication-replay`, `tls-binding`, `protocol-violation`, `unknown-command`, `invalid-field`, `buffer-size`, `timeout`, `busy`, `shutdown`, `cancelled`, `storage-failed`, `internal` |
| The other side | `peer-ended` with the ESID reason, `connection-lost` |
| Reasons of ESID, SFNA and EFNA, NERP | `sessionReasonKey`, `fileReasonKey`, `nerpReasonKey` turn the numbers into stable keys |

### Odette ID

`buildOdetteId({ icd: '0013', organisation: '000001VW', subaddress: 'KOI' })` gives `O0013000001VW      KOI`. Only trailing spaces are
removed, those in the middle belong to the ID. An SSID need not be an Odette ID, some products use names like `LOCAL`.

### Not supported

- Cipher suites 07 to 10 (SHA-3, OAEP): refused with SFNA 15. Their definition is not confirmed by a public source.
- Trust lists (TSL of Odette) and automatic certificate exchange (files `ODETTE_CERTIFICATE_*`). Such a file is received like any other.
- Protocol levels 1 and 2, ISDN and X.25, special logic, CRL and OCSP.
- V records of more than 65535 octets.

### Not confirmed

- Tested on 2026-12-26 with mendelson opensource OFTP2 1.1b53 in both directions: TCP and TLS, SSIDAUTH, plain, signed, encrypted, compressed, signed
  EERP, suites 01 to 06, U and F files up to 1.5 MB. **Not tested with another product:** OFTP 1.4, T files, V files from the partner, routing, mutual TLS.
  mendelson does not continue a broken transfer (`SSIDREST=N`) and refuses the same file with 13, "duplicate", although it has only a piece. With file
  security it leaves the record lengths in a V file. An F file is sent as it lies in its folder, line ends included, and we refuse that. The example of RFC
  5024 appendix A is reproduced octet by octet, and sealed files and signed receipts of all six suites were checked once by hand with OpenSSL.
- Level 4 follows RFC 2204 and the list of changes in RFC 5024. The official OFTP 1.4 document is not public.
- The hash for signed receipts of plain V files leaves out the record lengths. The RFC does not say so explicitly.
- mendelson OFTP2 1.1 is said to count records of F files in its own way (documented by the project oftpd). Both counts are accepted.

### Tests

`npx vitest run packages/protocols/test/oftp2`, about 10 s, over real sockets on 127.0.0.1. The fuzz test prints its seed.
`OFTP_FUZZ_SEED=<n>` starts from the same random numbers; its sessions run side by side, so the timing still differs.
