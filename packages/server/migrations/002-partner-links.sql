-- A file on its way over AS2 or OFTP2. A repetition must be identical, and the partner answers with the key, sometimes days later.
CREATE TABLE transfers (
  id INTEGER PRIMARY KEY,
  connection_id INTEGER NOT NULL REFERENCES connections ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE,
  -- AS2: Message-ID. OFTP2: name, date, time, originator and destination, one per line.
  key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- exactly what goes over the line, below the data folder; null as soon as it will not be sent again
  body_path TEXT,
  -- the partner has the file and its receipt is awaited
  sent_at TEXT,
  -- nothing more is expected from the partner
  closed_at TEXT,
  -- the missing receipt was written to the log
  late_at TEXT,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  UNIQUE (connection_id, key)
) STRICT;
CREATE INDEX transfers_message ON transfers (message_id);
CREATE INDEX transfers_awaited ON transfers (sent_at) WHERE closed_at IS NULL;
