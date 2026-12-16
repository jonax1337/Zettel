import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DataDir } from "../data-dir";

export const writeFileIn = (path: string, text: string) => (mkdirSync(join(path, ".."), { recursive: true }), writeFileSync(path, text));

/** A data directory as a running server leaves it: the database with its WAL, the leftover of a restore, documents and state/. */
export function fillDataDir(data: DataDir): void {
  writeFileIn(join(data.root, "zettel.db"), "datenbank");
  writeFileIn(join(data.root, "zettel.db-wal"), "wal");
  writeFileIn(join(data.root, "zettel.db.bak"), "vor einer Wiederherstellung");
  writeFileIn(join(data.documents, "Rechnungen", "RE-1.pdf"), "pdf");
  writeFileIn(join(data.state, "devices.json"), "geräte");
  writeFileIn(join(data.state, "admin.json"), "schlüssel des laufenden Prozesses");
  writeFileIn(join(data.state, "devices.json.abc123.tmp"), "halb geschrieben");
  writeFileIn(join(data.state, "tls", "key.pem"), "schlüssel");
}
