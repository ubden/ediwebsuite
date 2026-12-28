# Stock, transport, payment and order changes

[Türkçe](tr/bildirimler.md)

Partners do not only send call-offs. A warehouse reports stock, a carrier reports where the truck is, a customer reports what it pays or changes an order. WebEDI reads these messages, explains them field by field and shows them where you need them.

| Message | From | VDA | Where you see it |
|---|---|---|---|
| INVRPT stock report | Customer, warehouse | 4990 | On the call-off of the part: *Reported stock* |
| IFTSTA transport status | Carrier | 4945 | On the shipment and in the list of shipments: *Transport status* |
| REMADV payment advice | Customer | 4988 | On the invoice and in the list of invoices: *Payment* |
| ORDCHG order change | Customer | – | On the message, with the old and the new value of every line |
| ORDERS order, ORDRSP answer | Customer, sub-supplier | – | On the message. An order is the basis for the changes that follow |

There is nothing to set up. A file arrives over any connection or is dropped on the page. When the sender is not known yet, choose *Create a partner from this message*. A carrier is recognised by its status report, plants and parts are taken from an order.

**These messages change nothing by themselves.** Reported stock does not change the plan, a payment advice does not post anything, and an order change does not touch call-offs or parts. You see it and decide.

## How they are matched

- **Transport status:** by shipment number or delivery note number. Zeros in front do not matter. When the carrier does not name the customer and two of your customers have the same number, WebEDI does not guess: the message stays without a shipment.
- **Payment:** by your invoice number, for self-billing by the document number of the customer. The invoice shows what was paid, the discount, the deductions with their reasons, and what is still open. A payment advice that is sent again replaces the earlier one.
- **Stock:** by part number of the customer. The newest report of every warehouse counts.
- **Orders:** by order number. Several changes in a row are added up. When the order itself never arrived, only the new values are shown.

It does not matter which file comes first. A status that arrives before the shipment is sent appears on it later.

## What needs your attention

A message is marked *Needs a look* when the carrier reports a problem and no better report followed in the same file, when the customer deducted something, when the sums of a payment do not agree, and when an order was changed or cancelled. An unreadable quantity or amount is an error: it is never taken as 0, and CONTRL rejects the message.

## Status codes of the carrier

The codes of the UN list (9011) are shown in your language, with the reason when there is one. Many carriers use a list of their own. Such a code is shown as it is, together with the text of the carrier. WebEDI does not interpret it, so it can neither become a problem nor a delivery.

## Limits

- **Not tested with files of real partners.** The samples in [`samples/edifact`](../samples/edifact) are made up, after public guides of several companies.
- **The recommendations VDA 4945 and 4990 were not available to us.** The structure follows the UN directories. The status list of VDA 4945 could not be verified.
- **Written by WebEDI: none of them.** It answers with CONTRL when the partner wants it.
- A payment advice says what the customer announces. It does not show that the money has arrived.
- Files that arrived before this version are matched after *Process again* in the menu of the message.
- When old messages are deleted automatically (*Settings*), what they reported goes with them.
