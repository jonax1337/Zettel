/**
 * Test harness that runs the real migrations and the real SQL of the db layer on
 * node:sqlite, through the server's driver. A test mocks "./client" with
 * `sqliteClient(state)` (see seals.test.ts).
 */
import { DatabaseSync } from "node:sqlite";
import { nodeDriver } from "./driver-node";

export type SqliteValue = string | number | null;

export type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...bindings: SqliteValue[]): unknown[];
    run(...bindings: SqliteValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
};

export type SqliteState = {
  current: SqliteDatabase | null;
  /** Runs before every write through the mocked client; may throw to make the write fail. */
  beforeExecute: ((query: string) => void) | null;
};

const MIGRATIONS = import.meta.glob<string>("./migrations/*.sql", { query: "?raw", import: "default", eager: true });

const migrationName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * All migrations, or with `before` (a file name prefix such as "0035") only those sorting before it; in memory, or in
 * the file `path` (in WAL mode, as the app opens it), which `openDatabase` opens a second time.
 */
export function migratedDatabase(before?: string, path?: string): SqliteConnection {
  const db = openDatabase(":memory:");
  for (const path of Object.keys(MIGRATIONS).sort()) {
    if (before !== undefined && migrationName(path) >= before) break;
    db.exec(MIGRATIONS[path]);
  }
  if (path === undefined) return db;
  // Migrated in memory and copied: on a file, every statement of the migrations would wait for the disk.
  db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
  db.close();
  const file = openDatabase(path);
  file.exec("PRAGMA journal_mode = WAL");
  return file;
}

export type SqliteConnection = SqliteDatabase & { close(): void };

/** A connection to the database `path`. */
export function openDatabase(path: string): SqliteConnection {
  // Some migrations rebuild tables through sqlite_master, which node:sqlite's defensive mode forbids.
  return new DatabaseSync(path, { defensive: false }) as SqliteConnection;
}

/** Runs the one migration whose file name starts with `prefix`, for tests of what it does to existing data. */
export function applyMigration(db: SqliteDatabase, prefix: string): void {
  const path = Object.keys(MIGRATIONS).find((p) => migrationName(p).startsWith(prefix));
  if (!path) throw new Error(`No migration starts with ${prefix}`);
  db.exec(MIGRATIONS[path]);
}

/** `client.ts` on the test database, through the server's driver (`driver-node.ts`). */
export function sqliteClient(state: SqliteState) {
  const driver = () => nodeDriver(state.current!);
  const execute = async (query: string, bindings: unknown[] = []) => {
    state.beforeExecute?.(query);
    return driver().execute(query, bindings);
  };
  return {
    select: async <T>(query: string, bindings: unknown[] = []) => driver().select<T>(query, bindings),
    execute,
    insert: async (query: string, bindings: unknown[] = []) => (await execute(query, bindings)).lastInsertId!,
  };
}
