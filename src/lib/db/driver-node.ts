/**
 * The db layer on Node (`node:sqlite`), for the Zettel Server: a driver for `client.ts` against a
 * database file, and the rule "one call, one transaction" (`createCallQueue`). The desktop app never
 * loads this file; it uses `driver-tauri.ts`.
 *
 * Settings follow what the desktop app's SQL plugin gets from sqlx (spike S1), so both can write the
 * same file: a busy timeout of 5 s (node:sqlite's own default is 0, an immediate "database is locked")
 * and foreign keys on. `defensive` is set explicitly because its default flips with Node 24.14; Node
 * versions before 24.12 ignore it. Migrations run through `zettel-host`, not here, so the server can
 * keep it on.
 */
import { DatabaseSync } from "node:sqlite";
import type { DbDriver, QueryResult } from "./client";

/** sqlx's default busy timeout, which tauri-plugin-sql keeps. */
export const BUSY_TIMEOUT_MS = 5000;

export type NodeDatabase = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...bindings: unknown[]): unknown[];
    run(...bindings: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
  /** SQLite calls `callback` for what a statement does while preparing it; `null` removes it. */
  setAuthorizer(callback: ((action: number, table: string | null) => number) | null): void;
  close(): void;
};

export type OpenOptions = {
  /** How long a statement waits for another writer's lock before failing. */
  timeoutMs?: number;
  /** SQLite's defensive flag: ordinary SQL cannot corrupt the file (no writes to `sqlite_master`). */
  defensive?: boolean;
};

export function openNodeDatabase(path: string, options: OpenOptions = {}): NodeDatabase {
  return new DatabaseSync(path, {
    timeout: options.timeoutMs ?? BUSY_TIMEOUT_MS,
    defensive: options.defensive ?? true,
    enableForeignKeyConstraints: true,
  }) as NodeDatabase;
}

/**
 * Values as tauri-plugin-sql binds them from JSON: `undefined` (dropped by JSON) as NULL, booleans as
 * 0/1. node:sqlite rejects both.
 */
export function bindValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/** `client.ts`'s driver on a node:sqlite connection; each statement runs on its own unless a call runner holds a transaction. */
export function nodeDriver(db: Pick<NodeDatabase, "prepare">): DbDriver {
  return {
    async select<T>(query: string, bindings: unknown[]): Promise<T[]> {
      return db.prepare(query).all(...bindings.map(bindValue)) as T[];
    },
    async execute(query: string, bindings: unknown[]): Promise<QueryResult> {
      const result = db.prepare(query).run(...bindings.map(bindValue));
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    },
  };
}

export type CallRunner = <T>(call: () => Promise<T>) => Promise<T>;

/**
 * Longer than the longest sleep of SQLite's busy handler (100 ms, the step sqlx and node:sqlite both
 * use). A writer waiting for the lock wakes inside such a pause and gets it; without one, a queue under
 * sustained load takes the lock back each time before the other writer looks again (spike S1: the
 * desktop app failed in 21 of 28 rounds).
 */
export const YIELD_PAUSE_MS = 120;

export type QueueOptions = {
  /** Time after each call in which the queue leaves the file to another process (`YIELD_PAUSE_MS`). */
  pauseMs?: number;
};

/**
 * Core calls on one connection, run one after another, each in its own transaction, so that no other
 * call's statements run in between (core functions await between statements) and a call that fails
 * leaves nothing behind (ROLLBACK).
 *
 * `write` begins with `BEGIN IMMEDIATE`, which takes the write lock up front: a second writer makes it
 * wait (up to the busy timeout) instead of failing halfway through the call. `read` takes no write
 * lock, so it does not hold up the desktop app on the same file, and runs with `query_only`, so a read
 * that tries to write fails instead of writing outside the write lock.
 *
 * `exclusive` takes its turn in the same line but opens no transaction, for what SQLite does not do
 * inside one: `VACUUM INTO` (the backup's copy of the file) and a second connection that writes to the
 * file (a partial restore). Nothing of another call runs meanwhile, and nothing is rolled back if it fails.
 */
export type CallQueue = { write: CallRunner; read: CallRunner; exclusive: CallRunner };

type Transaction = { begin: string; end: string };

const WRITE: Transaction = { begin: "BEGIN IMMEDIATE", end: "" };
const READ: Transaction = { begin: "BEGIN; PRAGMA query_only = ON", end: "PRAGMA query_only = OFF" };

export function createCallQueue(db: NodeDatabase, { pauseMs = 0 }: QueueOptions = {}): CallQueue {
  let queue: Promise<unknown> = Promise.resolve();
  const pause = () => (pauseMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, pauseMs)) : undefined);
  const enqueue = <T>(call: () => Promise<T>, transaction: Transaction | null): Promise<T> => {
    const next = queue.then(async () => {
      if (transaction === null) return call();
      db.exec(transaction.begin);
      try {
        const result = await call();
        db.exec(transaction.end);
        db.exec("COMMIT");
        return result;
      } catch (e) {
        // A failed COMMIT (deferred constraint) leaves the transaction open, so this covers it too.
        db.exec(`${transaction.end}; ROLLBACK`);
        throw e;
      }
    });
    queue = next.catch(() => undefined).then(pause);
    return next;
  };
  return { write: (call) => enqueue(call, WRITE), read: (call) => enqueue(call, READ), exclusive: (call) => enqueue(call, null) };
}
