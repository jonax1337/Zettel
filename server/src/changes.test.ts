import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CHANGE_TOPICS } from "$lib/core/change-topics";
import { createCallQueue, openNodeDatabase, type NodeDatabase } from "$lib/db/driver-node";
import { ChangeFeed, publishWrites, TABLE_TOPICS, topicsOf } from "./changes";
import { fakeZettelHost } from "./testing/fake-host";
import { migrateDatabase } from "./zettel-host";

const ALL = [...CHANGE_TOPICS];

let dir: string;
let migrated: string;
const opened: NodeDatabase[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "zettel-changes-"));
  migrated = join(dir, "migrated.db");
  await migrateDatabase(fakeZettelHost(), migrated);
});

afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A database at the current schema, of its own. */
function migratedDatabase(): NodeDatabase {
  const path = join(dir, `${opened.length}-${Date.now()}.db`);
  copyFileSync(migrated, path);
  const db = openNodeDatabase(path);
  opened.push(db);
  return db;
}

describe("ChangeFeed", () => {
  it("answers a first poll at once, with where to start and no topics", async () => {
    const feed = new ChangeFeed();
    feed.publish(["invoices"]);

    expect(await feed.next(null, 60_000)).toEqual({ cursor: expect.any(String), topics: [] });
  });

  it("answers the topics changed after the cursor, each once", async () => {
    const feed = new ChangeFeed();
    const { cursor } = await feed.next(null, 0);
    feed.publish(["time"]);
    feed.publish(["invoices", "time"]);

    const answer = await feed.next(cursor, 60_000);

    expect(answer.topics).toEqual(["invoices", "time"]);
    expect((await feed.next(answer.cursor, 0)).topics).toEqual([]);
  });

  it("lets a poll wait for the next change", async () => {
    const feed = new ChangeFeed();
    const { cursor } = await feed.next(null, 0);

    const waiting = feed.next(cursor, 60_000);
    feed.publish(["inbox"]);

    expect((await waiting).topics).toEqual(["inbox"]);
  });

  it("answers no topics when nothing changed while the poll waited", async () => {
    const feed = new ChangeFeed();
    const { cursor } = await feed.next(null, 0);

    expect(await feed.next(cursor, 10)).toEqual({ cursor, topics: [] });
  });

  it("takes publishing no topic for no change", async () => {
    const feed = new ChangeFeed();
    const { cursor } = await feed.next(null, 0);
    feed.publish([]);

    expect((await feed.next(cursor, 0)).cursor).toBe(cursor);
  });

  it.each([
    ["of another start", async () => (await new ChangeFeed().next(null, 0)).cursor],
    ["ahead of the feed", async (own: string) => own.replace(/\d+$/, "99")],
    ["that is none", async () => "kein Cursor"],
  ])("answers a cursor %s with every topic", async (_, cursorFrom) => {
    const feed = new ChangeFeed();
    const own = (await feed.next(null, 0)).cursor;

    expect((await feed.next(await cursorFrom(own), 60_000)).topics).toEqual(ALL);
  });

  it("answers waiting polls and later ones at once after release", async () => {
    const feed = new ChangeFeed();
    const { cursor } = await feed.next(null, 0);
    const waiting = feed.next(cursor, 60_000);

    feed.release();

    expect((await waiting).topics).toEqual([]);
    expect((await feed.next(cursor, 60_000)).topics).toEqual([]);
  });
});

describe("topicsOf", () => {
  it("names the topics of the tables, none for the change log and SQLite's own tables", () => {
    expect([...topicsOf(["invoice_payments", "audit_log", "sqlite_sequence", "time_entries"])]).toEqual(["invoices", "time"]);
  });

  it("takes an unknown table for every topic", () => {
    expect([...topicsOf(["customers", "new_table"])]).toEqual(ALL);
  });

  it("knows every table of the schema", () => {
    const tables = migratedDatabase()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);

    expect(Object.keys(TABLE_TOPICS).sort()).toEqual(tables);
  });
});

describe("publishWrites", () => {
  function setup() {
    const db = migratedDatabase();
    db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
    const feed = new ChangeFeed();
    const published = vi.spyOn(feed, "publish");
    const core = publishWrites(createCallQueue(db), () => db, feed);
    const run = (sql: string) => core.write(async () => db.prepare(sql).all());
    return { db, core, published, run };
  }

  it("reports the topics of what a call wrote, after it is committed", async () => {
    const { run, published } = setup();

    await run("UPDATE customers SET name = 'Acme AG' WHERE id = 1");

    expect(published).toHaveBeenCalledWith(new Set(["customers"]));
  });

  it("sees a write that returns rows", async () => {
    const { run, published } = setup();

    await run("UPDATE settings SET invoice_number_counter = invoice_number_counter + 1 RETURNING invoice_number_counter");

    expect(published).toHaveBeenCalledWith(new Set(["settings"]));
  });

  it.each([
    ["only reads", "SELECT name FROM customers"],
    ["changes no row", "UPDATE customers SET name = 'Niemand' WHERE id = 99"],
  ])("reports nothing for a call that %s", async (_, sql) => {
    const { run, published } = setup();

    await run(sql);

    expect(published).not.toHaveBeenCalled();
  });

  it("reports nothing for a call whose writes were rolled back", async () => {
    const { db, core, published } = setup();

    await expect(
      core.write(async () => {
        db.prepare("UPDATE customers SET name = 'Acme AG' WHERE id = 1").run();
        throw new Error("abgelehnt");
      }),
    ).rejects.toThrow("abgelehnt");

    expect(published).not.toHaveBeenCalled();
    expect(db.prepare("SELECT name FROM customers").all()).toEqual([{ name: "Acme GmbH" }]);
  });

});
