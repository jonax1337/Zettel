/**
 * The db layer on Node (`node:sqlite`), for the Zettel Server: a driver for `client.ts` against a
 * database file, and the rule "one call, one transaction" (`createCallRunner`). The desktop app never
 * loads this file; it uses `driver-tauri.ts`.
 *
 * Settings follow what the desktop app's SQL plugin gets from sqlx (spike S1), so both can write the
 * same file: a busy timeout of 5 s (node:sqlite's own default is 0, an immediate "database is locked")
 * and foreign keys on. `defensive` is set explicitly because its default flips with Node 24.14; Node
 * versions before 24.12 ignore it. Migrations run through `zettel-host`, not here, so the server can
 * keep it on.
 */
// @ts-expect-error The project has no @types/node; this file only runs on Node.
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
 * Runs core calls one after another, each in `BEGIN IMMEDIATE … COMMIT`: a call that fails leaves
 * nothing behind (ROLLBACK), and no other call's statements run in between. `BEGIN IMMEDIATE` takes
 * the write lock up front, so a second writer makes it wait (up to the busy timeout) instead of failing
 * halfway through the call.
 */
export function createCallRunner(db: NodeDatabase): CallRunner {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(call: () => Promise<T>): Promise<T> => {
    const next = queue.then(async () => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await call();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        // A failed COMMIT (deferred constraint) leaves the transaction open, so this covers it too.
        db.exec("ROLLBACK");
        throw e;
      }
    });
    queue = next.catch(() => undefined);
    return next;
  };
}
