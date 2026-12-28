# Changes

The program looks for the newest version on GitHub and can install it from the page *About*. The numbers follow [semantic versioning](https://semver.org).

## 2.1.0 - 2026-12-28

- **New: WebEDI as an app** on phones, tablets and computers. *Install as an app* in the user menu shows a QR code and the steps. On phones the lists are cards, the main pages are in a bar at the bottom, and labels are read with the camera first. On Android other apps can share a file with WebEDI. Without a connection the app says so and continues by itself. [Phone and tablet](https://github.com/ubden/ediwebsuite/blob/main/docs/phone.md)
- **New, for those who want it: Docker and PostgreSQL.** An image, a file for Docker Compose with PostgreSQL and HTTPS, and PostgreSQL also without Docker. Nothing changes for the installation with the start file, it keeps its SQLite file. A backup fits both. [Docker and PostgreSQL](https://github.com/ubden/ediwebsuite/blob/main/docs/docker.md)
- **Changed:** the certificate for the office network is made once more, so that phones can trust it. Every browser in the office asks one more time.
- **Fixed:** after reloading a page several times in a row it could wait for some seconds before it showed its data.

## 2.0.2 - 2026-12-27

- **New:** a [demo](https://ubden.github.io/ediwebsuite/) that runs the program inside the browser.
- **Fixed:** the pages of a shipment and an invoice kept showing "Sending" after the message had gone out, until they were opened again.
- **Fixed:** a problem while making a PDF document is shown as a sentence and not as raw data.

## 2.0.1 - 2026-12-26

- **Fixed:** on some Windows computers the program refused servers whose certificate is in order, with `UNABLE_TO_GET_ISSUER_CERT`. This stopped updates from the page *About* and could stop connections (AS2, OFTP2, FTPS, e-mail, webhook). Where 2.0.0 reports this, stop the program, unpack the archive of 2.0.1 over its folder and start it again. The folder `data` stays as it is.

## 2.0.0 - 2026-12-26

A new program, written from scratch. It shares no code and no data format with version 1 (LogiTech VDA Suite), and does not take over its data.

- **Messages:** VDA 4905, 4906, 4908, 4913, 4915, 4916 and EDIFACT (DELFOR, DELJIT, DESADV, INVOIC, ORDERS, ORDRSP, RECADV, APERAK, CONTRL) are recognised, explained field by field and checked. ASN, invoices and call-offs are also written.
- **Work:** call-offs with changes and cumulative quantities, shipments with packing, delivery note, invoice and a check before sending.
- **Labels:** GTL, VDA 4902 and OTL as PDF and ZPL, printing on network printers, reading by camera, picture or scanner.
- **Connections:** OFTP2, AS2, SFTP, FTPS, e-mail, folder, webhook and a REST API, with retries and acknowledgements.
- **Setup:** starts with one file, everything stays on the computer. Users and roles, an optional office network with HTTPS, encrypted backups, sample data.
- **Languages:** Turkish, English and German.
- **Updates:** the page *About* shows the version, the licence and the terms of use, and installs new versions from GitHub.
