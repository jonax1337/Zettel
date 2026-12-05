import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDbDriver } from "./client";
import {
  bindValue,
  BUSY_TIMEOUT_MS,
  createCallQueue,
  nodeDriver,
  openNodeDatabase,
  type NodeDatabase,
} from "./driver-node";
import { createInvoice, issueInvoice, type InvoiceFormInput } from "./invoices";
import { verifyInvoiceChain } from "./seals";
import { migratedDatabase } from "./sqlite-test-db";

/** Node 24.12 brought the `defensive` option; older versions ignore it. */
const HAS_DEFENSIVE = typeof (openNodeDatabase(":memory:") as { enableDefensive?: unknown }).enableDefensive === "function";

const ISSUE_DATE = 1_750_000_000;
const FORM: InvoiceFormInput = {
  customerId: 1,
  issueDate: ISSUE_DATE,
  deliveryDate: null,
  dueDate: ISSUE_DATE,
  notes: null,
  paymentTerms: null,
  reverseChargeType: "none",
  supplyKind: "services",
  items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
};

let dir: string;
let file: string;
const open: NodeDatabase[] = [];

function connect(options?: Parameters<typeof openNodeDatabase>[1]): NodeDatabase {
  const db = openNodeDatabase(file, options);
  open.push(db);
  return db;
}

const one = <T>(db: NodeDatabase, query: string) => db.prepare(query).all()[0] as T;

beforeEach(() => {
  dir = mkdtempSync(`${tmpdir()}/zettel-driver-node-`);
  file = `${dir}/zettel.db`;
  // Migrations run outside the driver (zettel-host in the server); here a migrated copy stands in.
  const migrated = migratedDatabase();
  migrated.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  migrated.exec(`VACUUM INTO '${file}'`);
});

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("openNodeDatabase", () => {
  it("waits 5 s for a lock like sqlx and enforces foreign keys", () => {
    const db = connect();

    expect(BUSY_TIMEOUT_MS).toBe(5000);
    expect(one(db, "PRAGMA busy_timeout")).toEqual({ timeout: 5000 });
    expect(one(db, "PRAGMA foreign_keys")).toEqual({ foreign_keys: 1 });
  });

  it.skipIf(!HAS_DEFENSIVE)("turns the defensive flag on unless told otherwise", () => {
    const corrupt = (db: NodeDatabase) => () =>
      db.exec("PRAGMA writable_schema = ON; UPDATE sqlite_master SET sql = sql WHERE name = 'customers';");

    expect(corrupt(connect())).toThrow();
    expect(corrupt(connect({ defensive: false }))).not.toThrow();
  });
});

describe("nodeDriver", () => {
  it("binds booleans and undefined the way tauri-plugin-sql does", async () => {
    const driver = nodeDriver(connect());

    expect([true, false, undefined, null, 3, "x"].map(bindValue)).toEqual([1, 0, null, null, 3, "x"]);
    expect(await driver.select("SELECT ? AS yes, ? AS missing", [true, undefined])).toEqual([{ yes: 1, missing: null }]);
  });

  it("reports changed rows and the new row id", async () => {
    const driver = nodeDriver(connect());

    const result = await driver.execute("INSERT INTO customers (customer_number, name) VALUES (?, ?)", ["K-0002", "Beta"]);

    expect(result).toEqual({ rowsAffected: 1, lastInsertId: 2 });
  });
});

describe("createCallQueue", () => {
  it("runs the real db layer, one transaction per call", async () => {
    const db = connect();
    const run = createCallQueue(db).write;
    setDbDriver(nodeDriver(db));

    const id = await run(() => createInvoice(FORM));
    await run(() => issueInvoice(id));

    expect(one(db, "SELECT number, status FROM invoices")).toEqual({ number: "RE-2025-0001", status: "sent" });
    expect((await run(() => verifyInvoiceChain())).problems).toEqual([]);
  });

  it("leaves nothing behind when a call fails halfway", async () => {
    const db = connect();
    const run = createCallQueue(db).write;
    const driver = nodeDriver(db);

    const failing = run(async () => {
      await driver.execute("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta')", []);
      throw new Error("Abbruch");
    });

    await expect(failing).rejects.toThrow("Abbruch");
    expect(one(db, "SELECT COUNT(*) AS n FROM customers")).toEqual({ n: 1 });
  });

  it("rolls back a call whose COMMIT fails", async () => {
    const db = connect();
    const run = createCallQueue(db).write;

    const failing = run(async () => {
      db.exec("PRAGMA defer_foreign_keys = ON");
      db.exec("INSERT INTO invoice_items (invoice_id, position, description, quantity, unit_price, vat_rate, line_total) VALUES (999, 1, 'x', 1, 1, 19, 1)");
    });

    await expect(failing).rejects.toThrow(/FOREIGN KEY/);
    expect(one(db, "SELECT COUNT(*) AS n FROM invoice_items")).toEqual({ n: 0 });
    expect(await run(async () => "next call runs")).toBe("next call runs");
  });

  it("runs calls one after another, even when they are started together", async () => {
    const db = connect();
    const run = createCallQueue(db).write;
    const order: string[] = [];
    const call = (name: string) => async () => {
      order.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`${name} end`);
    };

    await Promise.all([run(call("a")), run(call("b"))]);

    expect(order).toEqual(["a start", "a end", "b start", "b end"]);
  });

  it("waits for a second writer and gives up after the busy timeout", async () => {
    const app = connect();
    const run = createCallQueue(connect({ timeoutMs: 200 })).write;
    app.exec("BEGIN IMMEDIATE");

    const started = Date.now();
    await expect(run(async () => "never")).rejects.toThrow(/locked/);
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);

    app.exec("COMMIT");
    expect(await run(async () => "after the app")).toBe("after the app");
  });

  it("reads without the write lock: in WAL mode another writer gets through, and the read keeps its snapshot", async () => {
    const app = connect({ timeoutMs: 200 });
    app.exec("PRAGMA journal_mode = WAL");
    const db = connect();
    const { read } = createCallQueue(db);
    const count = () => nodeDriver(db).select<{ n: number }>("SELECT COUNT(*) AS n FROM customers", []);

    const seen = await read(async () => {
      const before = await count();
      // Under BEGIN IMMEDIATE this would wait for the write lock and fail after 200 ms.
      app.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta')");
      return [before, await count()];
    });

    expect(seen).toEqual([[{ n: 1 }], [{ n: 1 }]]);
    expect(one(app, "SELECT COUNT(*) AS n FROM customers")).toEqual({ n: 2 });
  });

  it("refuses a write inside a read and leaves the connection writable afterwards", async () => {
    const db = connect();
    const { read, write } = createCallQueue(db);
    const driver = nodeDriver(db);

    const writing = read(() => driver.execute("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta')", []));

    await expect(writing).rejects.toThrow(/readonly|read-only/i);
    await write(() => driver.execute("INSERT INTO customers (customer_number, name) VALUES ('K-0003', 'Gamma')", []));
    expect(one(db, "SELECT COUNT(*) AS n FROM customers")).toEqual({ n: 2 });
  });

  it("runs a read only after the write before it, never in the middle", async () => {
    const db = connect();
    const { read, write } = createCallQueue(db);
    const driver = nodeDriver(db);
    const count = () => driver.select<{ n: number }>("SELECT COUNT(*) AS n FROM customers", []);

    let inserted!: () => void;
    const insertedSignal = new Promise<void>((resolve) => (inserted = resolve));

    const writing = write(async () => {
      await driver.execute("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta')", []);
      inserted();
      await new Promise((resolve) => setTimeout(resolve, 5));
      throw new Error("Abbruch");
    });
    await insertedSignal;
    const seen = await read(count);

    await expect(writing).rejects.toThrow("Abbruch");
    expect(seen).toEqual([{ n: 1 }]);
  });
});
