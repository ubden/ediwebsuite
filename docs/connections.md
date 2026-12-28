# Connections

*Connections > New connection*, or as the last step of the partner wizard. The form asks only for what is needed, the rest is
under "More settings". **Test** shows every step: name, port, TLS, sign-in, folder or session.

| Kind | Typical use | You need from the partner |
|---|---|---|
| OFTP2 | Car makers in Europe | SSID, SFID, password, host and port, certificates |
| AS2 | Car makers in North America, retail, SupplyOn | AS2 ID, URL, certificate, settings for signature, encryption and receipt |
| SFTP, FTPS | Portals, logistics partners | Host, user, password or key, folders |
| E-mail | Small partners | Addresses. IMAP with user and password, no OAuth |
| Webhook | Your own ERP | see [api.md](api.md) |
| Folder | Your ERP, or another EDI program that does the transfer | Two folders |

**Parameters for your partner:** the connection page has a sheet with everything the other side has to know, ready to copy or
print, and it names what is still missing.

## Certificates

*Connections > Certificates*. Create your own (RSA, self-signed), make a request for a CA, or import PFX, P12, PEM, DER and P7B.
Partner certificates can be imported from the file they sent you. For a change of certificates select the old and the new
one together.

- To trust a server you can choose its own certificate or that of the authority (CA) that issued it. A partner who calls you by
  OFTP2 with a client certificate must have exactly the chosen one.
- A certificate that is unknown is never accepted silently. The test shows it with its fingerprint, compare it by phone, then accept it.
- Many car makers want an OFTP2 certificate of a CA on the Odette list. A self-signed one is enough for a first test at most.
- There is no check of revocation lists.
- PFX files with the old RC2 encryption are refused, the message says how to convert them.

## Receiving from outside

SFTP, FTPS, e-mail and folder fetch files themselves. AS2, and OFTP2 when the partner calls you, need an open port:

1. *Settings > Network*: switch on "Receive AS2" or "Receive OFTP2", enter the name or IP that is seen from outside, restart.
2. Forward the port in your router and allow it in the firewall. Allow only the addresses of the partner if you know them.
3. *Connections > Incoming ports* shows whether the port is open and lists callers that were turned away, with the reason.

| Port | Purpose | Default |
|---|---|---|
| 4170 | User interface, this computer only | always |
| 4171 | User interface for the office network, HTTPS | off |
| 4180 | AS2, path `/as2` | off |
| 6619 | OFTP2 over TLS | off |

These ports have nothing in common with the user interface, nobody can sign in there.

## How files are handled

- A file is stored on disk before the partner gets an EFPA, EERP or MDN.
- A repeated transfer uses the same bytes and the same identifiers, so the partner can recognise a duplicate.
- Sending is repeated with growing pauses. When it finally fails, the message appears under *Today > Needs attention*.
- "Sent, waiting for confirmation" becomes "delivered" with the EERP or MDN, and "accepted" with a CONTRL, APERAK, 997 or 824.

## Tested with another product

On 2026-12-26 files went in both directions between this program and mendelson opensource AS2 1.1b69 and OFTP2 1.1b53, on one
computer: signed, encrypted, compressed, with receipts, over TLS, up to 1.5 MB. No car maker was involved. If your partner uses
mendelson:

- AS2: always sign when you encrypt. An encrypted message without a signature is stored there with extra lines in front.
- OFTP2: use file format U. V together with file security leaves the record lengths in the file, F must be free of line ends.
- OFTP2: it does not continue an interrupted file. The program notices this and sends the file again as a new one.

## Limits

- OFTP2 cipher suites 01 to 06. The newer 07 to 10 are missing.
- OFTP level 4 without TLS follows RFC 2204 and was tested only against this program itself. The same is true for client
  certificates.
- One OFTP2 connection stands for one SSID. Several SFIDs behind it are not passed on to different connections.
- AS2: RSA and ECDSA signatures, SHA-1 to SHA-512, 3DES and AES. AES-GCM is read, not written. No AS2 restart, no multiple attachments.
