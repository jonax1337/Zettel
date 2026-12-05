-- Zettel Server (docs/server-und-mobile.md, "Genau-einmal"): every operation from the phone's outbox
-- carries a UUID made on the phone. The server writes it here in the same transaction as the
-- operation and answers a repetition with the stored result instead of applying it again.
--
-- op_id: the phone's UUID. device_id: the paired device (its id in state/devices.json on the server,
-- not in this database). kind: the operation (time.create, ...); the server checks it, so a new kind
-- needs no migration. result: the JSON answer given when it was applied. applied_at: Unix seconds.
--
-- Not audited and not part of the GDPdU export: a receipt of delivery, not a Beleg; what an operation
-- changes lands in its own tables. "Daten löschen" empties it (danger.ts).
CREATE TABLE client_ops (
  op_id TEXT PRIMARY KEY CHECK (length(op_id) BETWEEN 1 AND 64),
  device_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  result TEXT NOT NULL CHECK (json_valid(result)),
  applied_at INTEGER NOT NULL
);

PRAGMA user_version = 54;
