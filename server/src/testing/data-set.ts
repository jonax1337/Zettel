/** The data set the real-host tests of the move and of the setup import work with, written as the app writes it. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect } from "vitest";
import { setDbDriver } from "$lib/db/client";
import { nodeDriver, openNodeDatabase } from "$lib/db/driver-node";
import { issueInvoice } from "$lib/db/invoices";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { HostProcess, migrateDatabase, type HostLauncher } from "../zettel-host";

/** 2026-12-01, the issue date of the invoices. */
const ISSUED = 1_796_083_200;

/** The files of a data set that no row names: they come along all the same. */
export const UNNAMED_FILES = [
  ["Eingang", "foto.jpg"],
  ["Steuer", "UStVA", "2026", "protokoll.pdf"],
  ["Rechnungen", "2026", "Versionen", "RE-2026-0001__20261201-120000.pdf"],
];

/** One side of a move: a data directory as \`zettel-host serve --data\` keeps it. */
export type Side = { data: string; database: string; documents: string };

export const sideAt = (data: string): Side => ({ data, database: join(data, "zettel.db"), documents: join(data, "documents") });

/** Runs \`work\` with the db layer on the database at \`path\`; no server may run meanwhile, it binds the same driver. */
export async function onDatabase<T>(path: string, work: () => Promise<T>): Promise<T> {
  const db = openNodeDatabase(path);
  setDbDriver(nodeDriver(db));
  try {
    return await work();
  } finally {
    setDbDriver(null);
    db.close();
  }
}

function writeFile(path: string, content: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}

export const documentOf = (side: Side, ...parts: string[]) => join(side.documents, ...parts);

/**
 * The data set to move, written as the app writes it: two invoices issued by \`issueInvoice\` (which numbers and
 * seals them) with their PDFs, an expense with its receipt, the logo (\`documents/Logo\`, where the server keeps
 * one; the app's logo elsewhere is covered in Rust) and the files no row names.
 */
export async function seedDataSet(launcher: HostLauncher, side: Side): Promise<void> {
  mkdirSync(side.data, { recursive: true });
  await migrateDatabase(launcher, side.database);
  await onDatabase(side.database, async () => {
    const db = new DatabaseSync(side.database);
    try {
      db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
      for (const draft of ["DRAFT-a1", "DRAFT-b2"]) {
        const { lastInsertRowid } = db
          .prepare("INSERT INTO invoices (number, customer_id, issue_date, due_date, status, subtotal, vat_amount, total) VALUES (?, 1, ?, ?, 'draft', 10000, 1900, 11900)")
          .run(draft, ISSUED, ISSUED + 14 * 86_400);
        db.prepare("INSERT INTO invoice_items (invoice_id, position, description, quantity, unit_price, vat_rate, line_total) VALUES (?, 1, 'Beratung', 1, 10000, 19, 10000)").run(lastInsertRowid);
      }
    } finally {
      db.close();
    }
    for (const id of [1, 2]) await issueInvoice(id, ISSUED);
  });
  const db = new DatabaseSync(side.database);
  try {
    for (const { id, number } of db.prepare("SELECT id, number FROM invoices").all() as { id: number; number: string }[]) {
      const pdf = writeFile(documentOf(side, "Rechnungen", "2026", `${number}.pdf`), `PDF ${number}`);
      db.prepare("UPDATE invoices SET pdf_path = ? WHERE id = ?").run(pdf, id);
    }
    const receipt = writeFile(documentOf(side, "Eingangsrechnungen", "l-0001-buero", "beleg.pdf"), "Beleg Büro");
    db.exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Büro GmbH')");
    db.prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, pdf_path) VALUES ('EX-2026-0001', 1, ?, ?)").run(ISSUED, receipt);
    db.prepare("UPDATE settings SET logo_path = ?").run(writeFile(documentOf(side, "Logo", "firmenlogo.png"), "PNG Firmenlogo"));
  } finally {
    db.close();
  }
  for (const parts of UNNAMED_FILES) writeFile(documentOf(side, ...parts), parts.join("/"));
}

/** Every document path the data set stores, as (what, path). */
function storedPaths(side: Side): string[] {
  const db = new DatabaseSync(side.database, { readOnly: true });
  try {
    return [
      ...(db.prepare("SELECT pdf_path AS path FROM invoices UNION ALL SELECT pdf_path FROM expenses UNION ALL SELECT logo_path FROM settings").all() as { path: string }[]).map((r) => r.path),
    ];
  } finally {
    db.close();
  }
}

/** After a move: four stored paths, each leading to a file below this side's documents folder, and the unnamed files here too. */
export function expectEverythingAt(side: Side): void {
  const paths = storedPaths(side);
  expect(paths).toHaveLength(4);
  for (const path of paths) expect([path.startsWith(side.documents), existsSync(path)]).toEqual([true, true]);
  for (const parts of UNNAMED_FILES) expect(readFileSync(documentOf(side, ...parts), "utf8")).toBe(parts.join("/"));
}

/** The app's backup of its data set, as `bundle_backup` writes it after `VACUUM INTO`; encrypted with `password` when one is given. */
export async function appBackup(launcher: HostLauncher, app: Side, name: string, password: string | null = null): Promise<string> {
  const host = HostProcess.start(launcher, app.data);
  try {
    const snapshot = String(await host.call("snapshot_db_path", {}));
    const db = new DatabaseSync(app.database);
    db.prepare("VACUUM INTO ?").run(snapshot);
    db.close();
    const target = String(await host.call("auto_backup_target", { filename: name }));
    await host.call("bundle_backup", { snapshotPath: snapshot, targetZip: target, invoiceCount: null, dbSchemaVersion: CURRENT_DB_SCHEMA_VERSION, password });
    return target;
  } finally {
    await host.stop();
  }
}
