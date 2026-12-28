<img src="docs/images/en/banner.webp" alt="WebEDI Suite: EDI for automotive suppliers, on your own computer. Powered by Ubden®" width="100%">

# WebEDI Suite: Top #1 local EDI for automotive suppliers

[![Live demo](https://img.shields.io/badge/live_demo-open-e07a00)](https://ubden.github.io/ediwebsuite/?lang=en)
[![Version](https://img.shields.io/github/v/release/ubden/ediwebsuite?label=version&color=1f4b87)](https://github.com/ubden/ediwebsuite/releases/latest)
[![Check](https://github.com/ubden/ediwebsuite/actions/workflows/check.yml/badge.svg)](https://github.com/ubden/ediwebsuite/actions/workflows/check.yml)
[![Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-1f4b87)](LICENSE)
[![Powered by Ubden®](https://img.shields.io/badge/powered%20by-Ubden%C2%AE-17325c)](https://www.ubden.com)

[Türkçe](README.tr.md) · User interface in Turkish, English and German

WebEDI Suite reads the call-offs of your customers (VDA, EDIFACT and ANSI X12), compares them with the last version, prepares shipments, prints
transport labels, and sends despatch advices and invoices over OFTP2, AS2, SFTP, FTPS, e-mail, webhook or a plain folder.
There is no cloud account and no database server. Your data stays on your computer.

**[Try it in your browser](https://ubden.github.io/ediwebsuite/?lang=en)**, without an installation. The demo runs the program inside the tab, with
invented companies: nothing you enter leaves the tab, and reloading starts over. Connections are simulated. Backups, updates and
certificates only work in the installed program.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/today-dark.webp">
  <img src="docs/images/en/today.webp" alt="The page Today: due loadings, coming days and new call-offs" width="100%">
</picture>

## Install

| | Windows | Linux and macOS |
|---|---|---|
| **1. Download** | `webedi-suite-….zip` from the [latest version](https://github.com/ubden/ediwebsuite/releases/latest) | `webedi-suite-….tar.gz` from the [latest version](https://github.com/ubden/ediwebsuite/releases/latest) |
| **2. Unpack** | Right-click the file > *Properties* > *Unblock*, then *Extract All*, for example to `C:\WebEDI` | `tar -xzf webedi-suite-*.tar.gz` |
| **3. Start** | Double-click `start.bat` | `./start.sh` in the new folder |

The browser opens `http://localhost:4170`. Create your administrator, enter your company, done.

- **Node.js** 24.15 or newer is needed. If it is missing, the start script offers to download it into this folder. Nothing is
  installed on the system.
- **The first start** fetches the packages from registry.npmjs.org and takes about a minute. After that no internet connection is needed.
- **To look around first**, choose the sample company in the setup. It sends nothing to the outside. The folder `samples` has invented
  files of every kind to drop on the page.

With git: `git clone https://github.com/ubden/ediwebsuite.git`, then start it the same way.

## Update

The program asks GitHub once a day whether there is a new version and shows it in the menu. An administrator installs it under
**About > Update**:

1. The database is copied to `data/backups`.
2. The new version is downloaded and its SHA-256 checksum compared with the one GitHub names.
3. The program restarts with the new version. **If that does not start, the old one comes back by itself**, with its database.

The daily check can be switched off under *Settings > General*. A folder made with git is updated with `git pull`.
More in [Operation](docs/operation.md#update).

## On the phone

Put WebEDI on the home screen of a phone or tablet: read labels with the camera, look at call-offs and messages, share a file from an e-mail (Android).
Switch the office network on, then user menu > *Install as an app* shows a QR code and every step. More in [Phone and tablet](docs/phone.md).

<table>
<tr>
<td width="33%"><img src="docs/images/en/phone-today.webp" alt="The page Today on a phone"></td>
<td width="33%"><img src="docs/images/en/phone-messages.webp" alt="Messages as cards on a phone"></td>
<td width="33%"><img src="docs/images/en/phone-scan.webp" alt="Reading labels with the camera of a phone"></td>
</tr>
</table>

## On a server, if you like

Nobody needs this for the installation above. If you have a server, the same program also runs there with **Docker and PostgreSQL**, with HTTPS for a name of
your own. A backup moves your data from one to the other. All steps are in [Docker and PostgreSQL](docs/docker.md).

```sh
cd docker && cp .env.example .env    # write a password into it
docker compose up -d
```

## What it does

### Explains every file

Drop any file on the page, nothing has to be set up. Every record and field is explained, errors come with position and reason.

<img src="docs/images/en/lines.webp" alt="A VDA 4905 file, line by line, with one record opened" width="100%">

### Turns call-offs into shipments

<table>
<tr>
<td width="50%"><img src="docs/images/en/call-off.webp" alt="Cumulative demand against shipped quantity"></td>
<td width="50%"><img src="docs/images/en/shipment.webp" alt="A shipment with pallets, boxes, despatch advice and documents"></td>
</tr>
<tr>
<td>Dates, commitment zones, cumulative quantities, goods in transit and the difference to the last call-off.</td>
<td>Packing proposal from the part master, a check before sending, delivery note and transport document as PDF.</td>
</tr>
</table>

### Prints and reads labels

GTL (VDA 4994), VDA 4902, Odette OTL and OTL3. As PDF, as ZPL file or straight to a printer on port 9100. Reads them back by camera,
picture or USB scanner. The label, the despatch advice and the delivery note come from the same packing data, so they always agree.

<img src="docs/images/en/labels.webp" alt="Labels of a shipment with a preview of a VDA 4902 label" width="100%">

### Shows what partners report back

Reports find their shipment, invoice, part or order by its number, whichever arrives first. They are shown there and change nothing by themselves.
How it works is in [Stock, transport, payment and order changes](docs/reports.md).

<table>
<tr>
<td width="50%"><img src="docs/images/en/transport.webp" alt="A shipment with the reports of the carrier: collected, delayed because of a broken down vehicle, en route"></td>
<td width="50%"><img src="docs/images/en/payment.webp" alt="An invoice with its payment: discount, deduction, paid and open amount"></td>
</tr>
<tr>
<td><b>Transport status (IFTSTA):</b> where the truck is, why it is late and when it is expected.</td>
<td><b>Payment advice (REMADV):</b> discount, deductions with their reason, paid and open amount at the invoice.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/en/order-change.webp" alt="An order change with the old values struck through next to the new ones"></td>
<td width="50%"><img src="docs/images/en/stock.webp" alt="The stock of a part as reported by the customer, below its call-off"></td>
</tr>
<tr>
<td><b>Order change (ORDCHG):</b> the old and the new value of every line, also what was added or deleted.</td>
<td><b>Stock report (INVRPT):</b> what the customer or the warehouse still has, next to the call-off of the part.</td>
</tr>
</table>

### Speaks ANSI X12 as well

Call-offs 830 and 862 are read like all others, with release limits and cumulative quantities. Ship notice 856 and invoice 810 come from the same shipment,
and the receipt 997 is sent automatically if you want. More in [ANSI X12](docs/x12.md).

<img src="docs/images/en/x12.webp" alt="An X12 830 planning schedule with firm quantities, production and material release" width="100%">

### And the rest

| Topic | Scope |
|---|---|
| **Partners** | Wizard with presets, or start from the first file of the partner: a call-off, an order, or the status report of a carrier. Identifiers, plants, parts and boxes are taken from it as far as it has them. A checklist shows what is missing before go-live |
| **Connections** | OFTP2, AS2, SFTP, FTPS, e-mail, webhook, folder. The test shows each step (name, port, TLS, sign-in, file) in plain words |
| **Invoices** | INVOIC or X12 810 from the shipment, comparison with self-billing (VDA 4908) |
| **Integration** | REST API, signed webhooks, import from CSV and Excel with remembered columns |
| **Operation** | Users with three roles, audit log, encrypted backup, office network with HTTPS |

```mermaid
flowchart TB
  C([Customer]) -- "VDA 4905, DELFOR, X12 830" --> R[Read and check]
  R <-- "REST, webhook, CSV" --> E[(Your ERP)]
  R --> A[Call-offs] --> S[Shipment]
  S --> L[Labels, delivery note]
  S --> D["Despatch advice: VDA 4913, DESADV, X12 856"]
  S --> I["Invoice: INVOIC, X12 810"]
  D & I --> Q([Customer])
```

### Formats

| Format | Read | Write |
|---|---|---|
| VDA 4913 delivery note | yes | yes |
| VDA 4905 call-off, 4915 short-term call-off | yes | engine only |
| VDA 4916 sequenced call-off, 4906 invoice, 4908 self-billing | yes | no |
| DELFOR D.96A, D.97A, D.04A (VDA 4984) | yes | engine only |
| DELJIT D.96A, D.97A, D.04A, D.18A (VDA 4985, 4986) | yes | no |
| DESADV D.96A, D.97A, D.07A, D.20B (VDA 4987) | yes | D.96A, D.07A, D.20B |
| INVOIC D.96A, D.97A, D.01B, D.07A (VDA 4938) | yes | D.96A, D.07A |
| INVRPT D.96A, D.97A, D.01B, D.07A, D.13A (VDA 4990) | yes | no |
| IFTSTA D.96A, D.97A, D.01B, D.07A, D.16A (VDA 4945) | yes | no |
| REMADV D.96A, D.97A, D.01B, D.04A (VDA 4988) | yes | no |
| ORDERS, ORDCHG, ORDRSP, RECADV, APERAK D.96A, CONTRL | yes | CONTRL |
| ANSI X12 004010: 830 and 862 call-off, 824 | yes | no |
| ANSI X12 004010: 856 ship notice, 810 invoice, 997 | yes | yes |

"Engine only": `packages/core` can write it, the user interface has no screen for it. More about [stock, transport, payment and order changes](docs/reports.md) and [ANSI X12](docs/x12.md).

## Please note before you go live

- **Nothing here is certified.** Presets and labels follow public documents. Your customer decides whether a label or a
  message is right, so send samples and get an approval.
- **Not tested with a real customer connection, a real label printer or a hand scanner.** Barcodes were read back from pictures.
  AS2 and OFTP2 were tested on one computer against the free mendelson programs, see [connections](docs/connections.md).
- **ANSI X12 was not tested with a file of a real customer.** Compare your first 856 with the guide of the customer, see [ANSI X12](docs/x12.md).
- **INVRPT, IFTSTA, REMADV and ORDCHG were not tested with files of real partners** either. The documents VDA 4945 and 4990 were not available, see [the limits](docs/reports.md#limits).
- **Tried by hand on Windows only.** Linux and macOS use the same code. Please open an issue if something is wrong there.
- **The phone app was tested automatically with Chrome,** not yet on real iPhones and Android phones. The Docker image is tested on GitHub with every change.
- **Label grids** come from the Odette documents LL08 v2.3 and OTL v1.4, not from VDA 4994 v2.0. No official small box
  grid of VDA 4902 was found. The layout of the transport document (VDA 4939) is our own.
- **No public connection data** was found for BMW logistics, Mercedes-Benz, the former PSA, TOFAŞ, Oyak Renault and Ford
  Otosan. Use a general preset and the data your customer gives you.
- **An EDI invoice does not replace an e-invoice** required by law, and a delivery note does not replace an e-despatch note.
- Not included: AS4, X.400, sequenced deliveries (JIS), SAP IDoc, a visual mapping editor.

More limits are listed in the [label](packages/label/README.md) and [protocol](packages/protocols/README.md) packages.

## Documentation

- [Connections](docs/connections.md): OFTP2, AS2 and the others, ports, certificates
- [Stock, transport, payment and order changes](docs/reports.md): how reports of partners are matched
- [ANSI X12](docs/x12.md): setting up a partner, how call-offs are read, limits
- [Operation](docs/operation.md): office network, automatic start, backup, update, moving to another computer
- [Phone and tablet](docs/phone.md): app on the home screen, certificate
- [Docker and PostgreSQL](docs/docker.md): on a server, optional
- [REST API and webhooks](docs/api.md)
- [Changes](CHANGELOG.md), [contributing](CONTRIBUTING.md), [research notes with sources](docs/research/)

## Licence and terms

WebEDI Suite is free software under the [Apache License 2.0](LICENSE): use it, change it and pass it on, also in business. It comes without
warranty. Please read the [terms of use](docs/terms.md). They explain what is up to you and which data leaves your computer.

Packages of others and their licences: [THIRD-PARTY.md](THIRD-PARTY.md). VDA, Odette and UN/CEFACT documents are the property of their
publishers and are not part of this project. Names of companies are used only to say which public guideline a preset follows.

The program before this one, LogiTech VDA Suite, is still available as [version 1](https://github.com/ubden/ediwebsuite/tree/v1).

## Powered by Ubden®

Software, IT consulting and cyber security since 2012.

**[www.ubden.com](https://www.ubden.com)** · [support@ubden.com](mailto:support@ubden.com) · [Report a problem](https://github.com/ubden/ediwebsuite/issues)
