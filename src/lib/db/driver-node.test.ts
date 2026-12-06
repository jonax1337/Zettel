import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDbDriver } from "./client";
import {
  bindValue,
  BUSY_TIMEOUT_MS,
  createCallQueue,
  nodeDriver,
  openNodeDatabase,
  YIELD_PAUSE_MS,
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

  it("runs an exclusive call in line with the others, outside any transaction", async () => {
    const db = connect();
    const { exclusive, write } = createCallQueue(db);
    const copy = `${dir}/copy.db`;
    const order: string[] = [];
    const slow = (name: string) => async () => {
      order.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`${name} end`);
    };

    // VACUUM INTO is what a transaction cannot hold, and what the backup of a data set is made of.
    await expect(write(async () => db.exec(`VACUUM INTO '${dir}/in-transaction.db'`))).rejects.toThrow(/within a transaction/);
    await Promise.all([write(slow("a")), exclusive(async () => (slow("b")(), db.exec(`VACUUM INTO '${copy}'`))), write(slow("c"))]);

    expect(order).toEqual(["a start", "a end", "b start", "c start", "b end", "c end"]);
  });

  it("keeps the line moving when an exclusive call fails, and leaves what it did", async () => {
    const db = connect();
    const { exclusive } = createCallQueue(db);

    const failing = exclusive(async () => {
      db.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta')");
      throw new Error("Abbruch");
    });

    await expect(failing).rejects.toThrow("Abbruch");
    expect(one(db, "SELECT COUNT(*) AS n FROM customers")).toEqual({ n: 2 });
    expect(await exclusive(async () => "next call runs")).toBe("next call runs");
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

/**
 * The desktop app in a thread of its own, as a second process would be: a fixed number of rounds of
 * one write transaction with a short break, each waiting for the lock up to `timeoutMs` (SQLite's busy
 * handler, as sqlx uses it). The number of rounds, not a stretch of time, ends it, so how many calls
 * the machine manages in that time does not decide what the test sees.
 */
const DESKTOP_WRITER = `
const { workerData, parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(workerData.file, { timeout: workerData.timeoutMs });
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let rounds = 0, failures = 0, longestWaitMs = 0;
for (let attempt = 0; attempt < workerData.attempts; attempt++) {
  const started = Date.now();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.exec("INSERT INTO load (writer) VALUES ('desktop')");
    db.exec("COMMIT");
    rounds++;
  } catch {
    failures++;
    if (db.isTransaction) db.exec("ROLLBACK");
  }
  longestWaitMs = Math.max(longestWaitMs, Date.now() - started);
  pause(20);
}
db.close();
parentPort.postMessage({ rounds, failures, longestWaitMs });
`;

type DesktopResult = { rounds: number; failures: number; longestWaitMs: number };

describe("a queue that leaves the file free between calls", () => {
  const DESKTOP_ATTEMPTS = 10;
  const DESKTOP_TIMEOUT_MS = 1000;

  // How long a call holds the lock decides how many calls and rounds fit in a stretch of time, so
  // the queue has to let the desktop in whether calls are quick or slow.
  it.each(
    [
      ["wal", 5],
      ["wal", 250],
      ["delete", 5],
      ["delete", 250],
    ] as const,
  )("lets a second writer in while it runs under sustained load (journal %s, calls of %i ms)", async (journal, callMs) => {
    const db = connect();
    db.exec(`PRAGMA journal_mode = ${journal}; CREATE TABLE load (writer TEXT NOT NULL)`);
    const queue = createCallQueue(db, { pauseMs: YIELD_PAUSE_MS });
    const desktop = new Worker(DESKTOP_WRITER, { eval: true, workerData: { file, timeoutMs: DESKTOP_TIMEOUT_MS, attempts: DESKTOP_ATTEMPTS } });
    let desktopFinished = false;
    const desktopDone = new Promise<DesktopResult>((resolve, reject) => desktop.once("message", resolve).once("error", reject)).finally(
      () => (desktopFinished = true),
    );

    // Each call holds the lock across an await, as core calls do; the next one is always waiting.
    let calls = 0;
    while (!desktopFinished) {
      await queue.write(async () => {
        db.prepare("INSERT INTO load (writer) VALUES ('server')").run();
        await new Promise((resolve) => setTimeout(resolve, callMs));
        db.prepare("INSERT INTO load (writer) VALUES ('server')").run();
      });
      calls++;
    }
    const result = await desktopDone;

    expect(result.failures).toBe(0);
    expect(result.rounds).toBe(DESKTOP_ATTEMPTS);
    expect(result.longestWaitMs).toBeLessThan(DESKTOP_TIMEOUT_MS);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM load WHERE writer = 'server'").n).toBe(2 * calls);
  });

  it("waits longer than the longest sleep of SQLite's busy handler", () => {
    expect(YIELD_PAUSE_MS).toBeGreaterThan(100);
  });
});
