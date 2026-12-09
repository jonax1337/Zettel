/** What a write reports back; the shape tauri-plugin-sql returns. */
export type QueryResult = {
  rowsAffected: number;
  lastInsertId?: number;
};

/**
 * Where the SQL of the db layer runs. The desktop app installs the Tauri driver
 * (`driver-tauri.ts`) at start (`data-source.ts`), unless it works on a Zettel Server;
 * nothing in here knows about Tauri.
 */
export type DbDriver = {
  select<T>(query: string, bindings: unknown[]): Promise<T[]>;
  execute(query: string, bindings: unknown[]): Promise<QueryResult>;
};

let driver: DbDriver | null = null;

/** `null` disconnects, so that a later call fails instead of reaching a closed database. */
export function setDbDriver(next: DbDriver | null): void {
  driver = next;
}

function currentDriver(): DbDriver {
  if (!driver) throw new Error("Keine Datenbank verbunden.");
  return driver;
}

/** Convenience: SELECT returning typed rows. */
export async function select<T>(
  query: string,
  bindings: unknown[] = [],
): Promise<T[]> {
  return currentDriver().select<T>(query, bindings);
}

/** Convenience: INSERT/UPDATE/DELETE returning affected metadata. */
export async function execute(
  query: string,
  bindings: unknown[] = [],
): Promise<QueryResult> {
  return currentDriver().execute(query, bindings);
}

/** SQLite stores booleans as 0/1. */
export function toSqlBool(value: boolean | null | undefined): 0 | 1 {
  return value ? 1 : 0;
}

/** `%term%` for a LIKE match, or null when the term is blank. */
export function containsPattern(term: string): string | null {
  const trimmed = term.trim();
  return trimmed === "" ? null : `%${trimmed}%`;
}

/** Runs an INSERT and returns the new row id. */
export async function insert(
  query: string,
  bindings: unknown[] = [],
): Promise<number> {
  const { lastInsertId } = await execute(query, bindings);
  if (lastInsertId === undefined) {
    throw new Error("INSERT lieferte keine lastInsertId.");
  }
  return lastInsertId;
}
