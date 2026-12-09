import { describe, expect, it } from "vitest";
import { CURRENT_DB_SCHEMA_VERSION } from "./schema-version";

const MIGRATIONS = import.meta.glob<string>("../db/migrations/*.sql", { query: "?raw", import: "default", eager: true });

describe("CURRENT_DB_SCHEMA_VERSION", () => {
  it("is the user_version the newest migration sets, one per file", () => {
    const files = Object.keys(MIGRATIONS).sort();

    expect(files).toHaveLength(CURRENT_DB_SCHEMA_VERSION);
    expect(MIGRATIONS[files.at(-1)!]).toContain(`PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION};`);
  });
});
