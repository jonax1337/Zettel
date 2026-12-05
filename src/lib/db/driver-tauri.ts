import Database from "@tauri-apps/plugin-sql";
import { activeDbUrl } from "$lib/device/data-set";
import type { DbDriver } from "./client";

let dbPromise: Promise<Database> | null = null;

function getDb(): Promise<Database> {
  dbPromise ??= activeDbUrl()
    .then((url) => Database.load(url))
    .catch((e) => {
      dbPromise = null;
      throw e;
    });
  return dbPromise;
}

/** The desktop app's local SQLite through tauri-plugin-sql, opened on first use. */
export const tauriDriver: DbDriver = {
  async select<T>(query: string, bindings: unknown[]): Promise<T[]> {
    const db = await getDb();
    return db.select<T[]>(query, bindings);
  },
  async execute(query: string, bindings: unknown[]) {
    const db = await getDb();
    return db.execute(query, bindings);
  },
};
