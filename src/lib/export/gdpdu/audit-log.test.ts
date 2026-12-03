import { describe, expect, it } from "vitest";
import { migratedDatabase } from "$lib/db/sqlite-test-db";
import { AUDIT_LOG_TABLES, LOGGED_TABLES } from "./audit-log";

const columnsOf = (table: string): string[] =>
  (migratedDatabase().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);

describe("the columns of the change log in the Datenüberlassung", () => {
  const tables = Object.entries(LOGGED_TABLES);

  it.each(tables)("%s: every column is classified as shown or cut", (table, { shown, cut }) => {
    const unclassified = columnsOf(table).filter((column) => !shown.includes(column) && !cut.includes(column));

    // A column a migration added has to be decided here before the log shows it to an auditor.
    expect(unclassified).toEqual([]);
  });

  it.each(tables)("%s: names only columns that exist and none twice", (table, { shown, cut }) => {
    const columns = columnsOf(table);
    const classified = [...shown, ...cut];

    expect(classified.filter((column) => !columns.includes(column))).toEqual([]);
    expect(new Set(classified).size).toBe(classified.length);
  });

  it("reads the restore marker besides the logged tables", () => {
    expect(AUDIT_LOG_TABLES).toEqual([...Object.keys(LOGGED_TABLES), "backup"]);
  });
});
