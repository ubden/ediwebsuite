# REST API and webhooks

The user interface uses the same API, so everything it does can be automated. An administrator creates a token under
*Settings > REST API*. It has a role (administrator, operator, viewer), is shown once and can be deleted at any time.

```
Authorization: Bearer <token>
```

All bodies and answers are JSON unless noted. An error looks like this, with the text in three languages:

```json
{ "code": "invalid", "text": { "tr": "…", "en": "Some fields need a correction.", "de": "…" }, "fields": { "name": { "en": "…" } } }
```

## Common tasks

**Hand over a file** (call-off, invoice, anything readable). The sender is recognised, call-offs are taken over at once:

```bash
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/octet-stream" \
     --data-binary @calloff.edi "http://localhost:4170/api/messages?name=calloff.edi"
```

**Read the demand.** One entry per part, plant and unloading point, with cumulative quantities and goods in transit:

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:4170/api/call-offs
```

**Prepare and send a shipment:**

| Step | Call |
|---|---|
| Create from call-offs | `POST /api/shipments` with `{ "lines": [{ "itemId": 1, "quantity": 240 }] }`, answer `{ "ids": [7] }` |
| Look, with packages and `issues` | `GET /api/shipments/7` |
| Change | `PUT /api/shipments/7` with the complete `data` object |
| Labels | `POST /api/labels/print` with `{ "target": "pdf", "shipmentId": 7 }`, or `"target": "zpl"` |
| Send | `POST /api/shipments/7/send`. Refused with `has-errors` while `issues` contains an error |

**What partners report** ([more](reports.md)) is part of the answers for the record it belongs to: `stock` in `GET /api/call-offs/:id`, `events` in `GET /api/shipments/:id` and `lastEvent` in the list,
`payment` with `state`, `paid`, `discount`, `deducted` and `rest` in both routes of invoices, `links` and `orders` (the lines before a change) in `GET /api/messages/:id`.

**Master data:** `GET`, `POST /api/master/<table>` and `PUT`, `DELETE /api/master/<table>/<id>` with the tables `partners`, `plants`,
`parts`, `packagings` and `connections`. `GET /api/forms` describes every field, its type, limits and options.

**Many records at once:** `POST /api/import/parts` with `{ "rows": [{ "customerPart": "…", "partnerId": "Name of the partner" }], "dryRun": true }`. Here partners are
given by name and packaging by its code. The answer counts new, changed and faulty rows. Send it again with `"dryRun": false` to save.

## All routes

| Area | Routes |
|---|---|
| Messages | `GET /api/messages`, `/api/messages/:id`, `/api/messages/:id/content` (original bytes), `POST …/reprocess`, `…/send`, `…/hold`, `/api/messages/archive` |
| Call-offs | `GET /api/call-offs`, `/api/call-offs/:id`, `POST …/shipped` (correct the cumulative), `…/reset` (new year), `DELETE` |
| Shipments | `GET /api/shipments`, `…/:id`, `…/:id/asn` (preview), `…/:id/labels`, `…/:id/pdf/delivery-note`, `…/:id/pdf/transport`, `POST …/pack`, `…/send`, `…/cancel`, `DELETE` (drafts) |
| Labels | `POST /api/labels/print`, `/api/labels/serials` (take numbers), `GET /api/labels/serials/:serial`, `/api/labels/jobs`, `/api/labels/printers` |
| Invoices | `GET /api/invoices`, `…/:id`, `…/:id/edi`, `POST /api/invoices` with `{ "shipmentIds": [7] }`, `PUT`, `…/send`, `…/checked`, `DELETE` |
| Connections | `GET /api/connections`, `…/:id/log`, `…/:id/sheet`, `POST …/test`, `…/poll`, `…/accept`, `GET /api/jobs`, `POST /api/jobs/:id/retry`, `GET /api/listeners` |
| Partners | `GET /api/presets`, `/api/messages/:id/partner-draft`, `POST /api/partners/setup`, `GET /api/partners/:id/progress` |
| Certificates | `GET /api/certificates`, `…/:id/file`, `POST /api/certificates/generate`, `/api/certificates/import` |
| Administration | `/api/settings/:name`, `/api/ranges`, `/api/users`, `/api/tokens`, `/api/audit`, `POST /api/backup`, `/api/restore`, `/api/restart` |

`GET /api/events` is a stream (server-sent events) that says what changed. The routes may still change before version 1.0.

## Webhooks

Create a connection of the kind "REST / Webhook" and choose the events:

| Event | When | Body |
|---|---|---|
| `message.received` | A file was read | `message` and `documents` with the common model: `kind` is `schedule` (call-off), `shipment`, `invoice`, `stock`, `status` (transport), `remittance` (payment advice) or `order` |
| `message.status` | A sent message was delivered, accepted or refused | `message` with `receipts` |
| `shipment.sent` | A shipment left | `shipment` |
| `file` | The connection is the way to a partner | The EDI file itself, name in `X-WebEDI-File-Name` |
| `ping` | Test button | `{ "event": "ping" }` |

Answer with 2xx within 30 seconds. After 408, 425, 429, 5xx or no answer it is tried again, `X-WebEDI-Delivery` stays the same.

With a signing secret every request carries `X-WebEDI-Timestamp` and `X-WebEDI-Signature`. Check both before you trust the body:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

/** body: the raw bytes, before JSON.parse */
export function genuine(headers, body, secret) {
  const at = headers['x-webedi-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(at)) > 300) return false;
  const wanted = Buffer.from('sha256=' + createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex'));
  const got = Buffer.from(String(headers['x-webedi-signature']));
  return got.length === wanted.length && timingSafeEqual(got, wanted);
}
```
