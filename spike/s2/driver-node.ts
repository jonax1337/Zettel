// Spike S1 (throwaway): node:sqlite driver against a real DB file, one transaction per core call.
// @ts-expect-error no @types/node in the project
import { DatabaseSync } from "node:sqlite";

type Value = string | number | null;
type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...b: Value[]): unknown[];
    run(...b: Value[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
  close(): void;
};

let db: Db | null = null;

/** Same busy timeout as sqlx's default (5 s), which tauri-plugin-sql keeps. */
export const BUSY_TIMEOUT_MS = 5000;

export function openDatabase(path: string): Db {
  db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS, enableForeignKeyConstraints: true }) as Db;
  return db;
}

function current(): Db {
  if (!db) throw new Error("no database");
  return db;
}

const normalize = (b: unknown[]): Value[] =>
  b.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as Value)));

export async function select<T>(query: string, bindings: unknown[] = []): Promise<T[]> {
  return current().prepare(query).all(...normalize(bindings)) as T[];
}

export async function execute(query: string, bindings: unknown[] = []) {
  const r = current().prepare(query).run(...normalize(bindings));
  return { rowsAffected: Number(r.changes), lastInsertId: Number(r.lastInsertRowid) };
}

// --- one transaction per call, calls strictly one after another -------------
let queue: Promise<unknown> = Promise.resolve();
export const stats = { calls: 0, maxBeginWaitMs: 0, totalBeginWaitMs: 0, rollbacks: 0 };

export function runCall<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    const t0 = performance.now();
    current().exec("BEGIN IMMEDIATE"); // blocks up to BUSY_TIMEOUT_MS while another process writes
    const waited = performance.now() - t0;
    stats.calls++;
    stats.totalBeginWaitMs += waited;
    stats.maxBeginWaitMs = Math.max(stats.maxBeginWaitMs, waited);
    try {
      const result = await fn();
      current().exec("COMMIT");
      return result;
    } catch (e) {
      stats.rollbacks++;
      current().exec("ROLLBACK");
      throw e;
    }
  });
  queue = next.catch(() => undefined);
  return next;
}
