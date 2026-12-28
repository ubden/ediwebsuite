-- What partners report about our goods and invoices: stock, transport status, payments and orders.
-- The rows only make a report findable by its numbers. To which shipment or invoice it belongs is decided when somebody looks at it.
CREATE TABLE reports (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents ON DELETE CASCADE,
  -- the customer it is about; empty when only the carrier is known
  partner_id INTEGER REFERENCES partners ON DELETE CASCADE,
  -- stock, status, remittance, order
  kind TEXT NOT NULL,
  -- day, and time if known, in the time of the sender
  at TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))
) STRICT;
CREATE INDEX reports_document ON reports (document_id);
CREATE TABLE report_numbers (
  report_id INTEGER NOT NULL REFERENCES reports ON DELETE CASCADE,
  -- part, shipment (its own number or that of a delivery note), invoice, document (invoice number of the customer), order
  kind TEXT NOT NULL,
  -- in capital letters, without spaces and leading zeros
  no TEXT NOT NULL,
  PRIMARY KEY (report_id, kind, no)
) STRICT, WITHOUT ROWID;
CREATE INDEX report_numbers_no ON report_numbers (kind, no);
