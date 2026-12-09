import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateDatabase } from "../zettel-host";
import { fakeZettelHost } from "./fake-host";

export const ZIP_MAGIC = Buffer.from("PK\x03\x04", "latin1");

/** An empty database at the current schema, made once: migrating takes the stand-in a process of its own. */
let migrated: Promise<Buffer> | undefined;
function migratedDatabase(): Promise<Buffer> {
  migrated ??= (async () => {
    const scratch = mkdtempSync(join(tmpdir(), "zettel-backup-template-"));
    try {
      await migrateDatabase(fakeZettelHost(), join(scratch, "zettel.db"));
      return readFileSync(join(scratch, "zettel.db"));
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  })();
  return migrated;
}

/** A backup in the form the stand-in reads: a database with one customer, behind the signature of a ZIP file. `scratch` is a folder for the file in between. */
export async function backupWith(scratch: string, customer: string, prefix: Buffer = ZIP_MAGIC): Promise<Buffer> {
  const path = join(scratch, `backup-${customer}.db`);
  writeFileSync(path, await migratedDatabase());
  const db = new DatabaseSync(path);
  db.prepare("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', ?)").run(customer);
  db.close();
  return Buffer.concat([prefix, readFileSync(path)]);
}

/** The names of the customers in the database of a data directory. */
export function customerNamesIn(dataDir: string): string[] {
  const db = new DatabaseSync(join(dataDir, "zettel.db"), { readOnly: true });
  try {
    return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
  } finally {
    db.close();
  }
}
