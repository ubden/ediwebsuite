-- Business data that grows by settings is stored as JSON. Columns that are searched or must be unique are generated from it.

CREATE TABLE settings (
  name TEXT PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  lang TEXT NOT NULL DEFAULT 'tr',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  agent TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('operator', 'viewer')),
  created_at TEXT NOT NULL,
  last_used_at TEXT
) STRICT;

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT,
  object_id TEXT,
  detail TEXT
) STRICT;
CREATE INDEX audit_at ON audit (at);

-- ------------------------------------------------------------ master data

CREATE TABLE partners (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  name TEXT GENERATED ALWAYS AS (data ->> 'name') VIRTUAL,
  role TEXT GENERATED ALWAYS AS (data ->> 'role') VIRTUAL
) STRICT;
CREATE UNIQUE INDEX partners_name ON partners (name COLLATE NOCASE);

CREATE TABLE plants (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  partner_id INTEGER GENERATED ALWAYS AS (CAST(data ->> 'partnerId' AS INTEGER)) STORED REFERENCES partners ON DELETE CASCADE,
  code TEXT GENERATED ALWAYS AS (data ->> 'code') VIRTUAL
) STRICT;
CREATE UNIQUE INDEX plants_code ON plants (partner_id, code);

CREATE TABLE packagings (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  partner_id INTEGER GENERATED ALWAYS AS (CAST(data ->> 'partnerId' AS INTEGER)) STORED REFERENCES partners ON DELETE CASCADE,
  code TEXT GENERATED ALWAYS AS (data ->> 'customerCode') VIRTUAL
) STRICT;
CREATE INDEX packagings_code ON packagings (code);

-- One row per customer part: how we name, price and pack it.
CREATE TABLE parts (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  partner_id INTEGER GENERATED ALWAYS AS (CAST(data ->> 'partnerId' AS INTEGER)) STORED REFERENCES partners ON DELETE CASCADE,
  customer_part TEXT GENERATED ALWAYS AS (data ->> 'customerPart') VIRTUAL,
  supplier_part TEXT GENERATED ALWAYS AS (data ->> 'supplierPart') VIRTUAL,
  plant TEXT GENERATED ALWAYS AS (coalesce(data ->> 'plant', '')) VIRTUAL
) STRICT;
CREATE UNIQUE INDEX parts_key ON parts (partner_id, customer_part, plant);

CREATE TABLE ranges (
  name TEXT PRIMARY KEY,
  prefix TEXT NOT NULL DEFAULT '',
  next INTEGER NOT NULL,
  first INTEGER NOT NULL,
  last INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  -- never, yearly (starts again with the first number)
  reset TEXT NOT NULL DEFAULT 'never',
  used_year INTEGER
) STRICT;

-- ------------------------------------------------------------ messages

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  created_at TEXT NOT NULL,
  -- upload, api, form, or the kind of connection
  source TEXT NOT NULL,
  connection_id INTEGER,
  partner_id INTEGER REFERENCES partners ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  -- path below the data folder, the name is made by this program
  file_path TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  format TEXT NOT NULL,
  charset TEXT,
  -- in: processed, attention, failed   out: draft, queued, sending, sent, delivered, accepted, rejected, failed, held
  status TEXT NOT NULL,
  test INTEGER NOT NULL DEFAULT 0,
  -- 4905, DELFOR and so on, comma separated when there are several
  types TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  ref TEXT,
  interchange_ref TEXT,
  sender TEXT,
  recipient TEXT,
  issues TEXT NOT NULL DEFAULT '[]',
  -- what the receipts said: transport receipt, CONTRL, APERAK
  receipts TEXT NOT NULL DEFAULT '[]',
  read_at TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  related_id INTEGER
) STRICT;
CREATE INDEX messages_created ON messages (created_at);
CREATE INDEX messages_partner ON messages (partner_id, created_at);
CREATE INDEX messages_hash ON messages (sha256);
CREATE INDEX messages_ref ON messages (interchange_ref);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  ref TEXT,
  -- schedule, shipment, invoice, acknowledgement
  kind TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))
) STRICT;
CREATE INDEX documents_message ON documents (message_id);

-- ------------------------------------------------------------ call-offs

CREATE TABLE call_offs (
  id INTEGER PRIMARY KEY,
  document_id INTEGER REFERENCES documents ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages ON DELETE CASCADE,
  partner_id INTEGER NOT NULL REFERENCES partners ON DELETE CASCADE,
  source TEXT NOT NULL,
  scope TEXT NOT NULL,
  replaces TEXT NOT NULL,
  document_no TEXT,
  transmission_no TEXT,
  doc_date TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX call_offs_partner ON call_offs (partner_id, scope, id);
CREATE INDEX call_offs_message ON call_offs (message_id);

CREATE TABLE call_off_items (
  id INTEGER PRIMARY KEY,
  call_off_id INTEGER NOT NULL REFERENCES call_offs ON DELETE CASCADE,
  partner_id INTEGER NOT NULL,
  scope TEXT NOT NULL,
  -- plant|unloading point|customer part
  item_key TEXT NOT NULL,
  plant TEXT NOT NULL,
  unloading_point TEXT NOT NULL,
  customer_part TEXT NOT NULL,
  call_off_no TEXT,
  call_off_date TEXT,
  -- the call-off that counts for this part
  current INTEGER NOT NULL,
  previous_id INTEGER,
  data TEXT NOT NULL CHECK (json_valid(data))
) STRICT;
CREATE INDEX call_off_items_current ON call_off_items (partner_id, scope, item_key, id);
CREATE INDEX call_off_items_open ON call_off_items (current, partner_id);
CREATE INDEX call_off_items_parent ON call_off_items (call_off_id);

-- Shipped cumulative quantity. The sum since the start is our counter.
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY,
  partner_id INTEGER NOT NULL REFERENCES partners ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  at TEXT NOT NULL,
  -- opening, shipment, cancellation, correction, reset
  kind TEXT NOT NULL,
  quantity REAL NOT NULL,
  shipment_id INTEGER,
  delivery_note_no TEXT,
  note TEXT,
  user_name TEXT
) STRICT;
CREATE INDEX ledger_key ON ledger (partner_id, item_key, id);

-- ------------------------------------------------------------ shipments, labels, invoices

CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  partner_id INTEGER NOT NULL REFERENCES partners,
  shipment_no TEXT NOT NULL,
  -- draft, sent, cancelled
  status TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  message_id INTEGER REFERENCES messages ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  user_name TEXT,
  despatch_date TEXT GENERATED ALWAYS AS (data ->> 'despatchDate') VIRTUAL
) STRICT;
CREATE UNIQUE INDEX shipments_no ON shipments (partner_id, shipment_no);
CREATE INDEX shipments_status ON shipments (status, despatch_date);

-- Every label number that was ever given out. A number is never used again.
CREATE TABLE serials (
  serial TEXT PRIMARY KEY,
  shipment_id INTEGER,
  created_at TEXT NOT NULL,
  printed INTEGER NOT NULL DEFAULT 0
) STRICT, WITHOUT ROWID;
CREATE INDEX serials_shipment ON serials (shipment_id);

CREATE TABLE label_jobs (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_name TEXT NOT NULL,
  template TEXT NOT NULL,
  -- pdf, zpl, printer
  target TEXT NOT NULL,
  labels INTEGER NOT NULL,
  shipment_id INTEGER,
  -- numbers printed before
  reprint INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL CHECK (json_valid(data))
) STRICT;

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  partner_id INTEGER REFERENCES partners,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  invoice_no TEXT NOT NULL,
  -- draft, sent (out)   open, checked (in)
  status TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  message_id INTEGER REFERENCES messages ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  user_name TEXT
) STRICT;
CREATE UNIQUE INDEX invoices_no ON invoices (direction, partner_id, invoice_no);
CREATE TABLE invoice_shipments (
  invoice_id INTEGER NOT NULL REFERENCES invoices ON DELETE CASCADE,
  shipment_id INTEGER NOT NULL REFERENCES shipments ON DELETE CASCADE,
  PRIMARY KEY (invoice_id, shipment_id)
) STRICT, WITHOUT ROWID;

-- ------------------------------------------------------------ connections

CREATE TABLE connections (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- unknown, ok, error
  state TEXT NOT NULL DEFAULT 'unknown',
  last_ok_at TEXT,
  last_error_at TEXT,
  last_error TEXT,
  next_poll_at TEXT,
  name TEXT GENERATED ALWAYS AS (data ->> 'name') VIRTUAL,
  kind TEXT GENERATED ALWAYS AS (data ->> 'kind') VIRTUAL
) STRICT;
CREATE UNIQUE INDEX connections_name ON connections (name COLLATE NOCASE);

CREATE TABLE connection_log (
  id INTEGER PRIMARY KEY,
  connection_id INTEGER NOT NULL REFERENCES connections ON DELETE CASCADE,
  at TEXT NOT NULL,
  session TEXT,
  level TEXT NOT NULL,
  step TEXT NOT NULL,
  code TEXT NOT NULL,
  detail TEXT
) STRICT;
CREATE INDEX connection_log_connection ON connection_log (connection_id, id);

CREATE TABLE certificates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  -- own (with private key), partner, ca
  kind TEXT NOT NULL CHECK (kind IN ('own', 'partner', 'ca')),
  partner_id INTEGER REFERENCES partners ON DELETE SET NULL,
  der BLOB NOT NULL,
  private_key TEXT,
  chain TEXT NOT NULL DEFAULT '[]',
  sha256 TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX certificates_hash ON certificates (kind, sha256);

-- One row per thing to do later: send a message, call a webhook, return a receipt.
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  connection_id INTEGER REFERENCES connections ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages ON DELETE CASCADE,
  -- waiting, running, done, failed, held
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  run_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  done_at TEXT,
  last_error TEXT,
  -- what must be the same when it is sent again: message id, virtual file name, restart position
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
) STRICT;
CREATE INDEX jobs_due ON jobs (status, run_at);
CREATE INDEX jobs_message ON jobs (message_id);

-- Files a protocol has already accepted, so that a repeated transfer is recognised.
CREATE TABLE seen (
  connection_id INTEGER NOT NULL REFERENCES connections ON DELETE CASCADE,
  key TEXT NOT NULL,
  at TEXT NOT NULL,
  message_id INTEGER,
  data TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (connection_id, key)
) STRICT, WITHOUT ROWID;

CREATE TABLE import_maps (
  id INTEGER PRIMARY KEY,
  target TEXT NOT NULL,
  name TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  UNIQUE (target, name)
) STRICT;
