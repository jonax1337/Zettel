import Database from "@tauri-apps/plugin-sql";
import { device } from "$lib/device/commands";
import type { DbDriver } from "./client";

let dbPromise: Promise<Database> | null = null;

/** Rust opens the active data set's database (`open_database`); the webview only names it by the key it gets. */
function getDb(): Promise<Database> {
  dbPromise ??= device
    .call("open_database")
    .then((key) => Database.get(key))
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
