import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { latestAnnualFilings, listAnnualFilings, recordAnnualFiling, type NewAnnualFiling } from "./annual-filings";

const FILING: NewAnnualFiling = {
  kind: "euer",
  year: 2025,
  filedAt: 1_780_000_000,
  channel: "elster_form",
  kennzahlen: { "112": 5_000_000, "199": 1_234_500 },
  resultCent: 3_765_500,
  transferTicket: "  et9z8y7x  ",
  protocolPath: "Steuer/EUER/2025/protokoll.pdf",
  note: "   ",
};

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("annual filings", () => {
  it("records what was filed and lists it for the year", async () => {
    const id = await recordAnnualFiling(FILING);

    expect(await listAnnualFilings("euer", 2025)).toEqual([
      {
        id,
        kind: "euer",
        year: 2025,
        filedAt: 1_780_000_000,
        channel: "elster_form",
        isCorrection: false,
        kennzahlen: { "112": 5_000_000, "199": 1_234_500 },
        resultCent: 3_765_500,
        transferTicket: "et9z8y7x",
        protocolPath: "Steuer/EUER/2025/protokoll.pdf",
        note: null,
        createdAt: expect.any(Number),
      },
    ]);
    expect(await listAnnualFilings("euer", 2026)).toEqual([]);
  });

  it("marks every later filing of the year as a correction and keeps the recording order", async () => {
    await recordAnnualFiling(FILING);
    await recordAnnualFiling({ ...FILING, filedAt: FILING.filedAt - 86_400, resultCent: 3_800_000, transferTicket: "et4d5e6f" });

    expect((await listAnnualFilings("euer", 2025)).map((f) => [f.isCorrection, f.resultCent])).toEqual([
      [false, 3_765_500],
      [true, 3_800_000],
    ]);
    expect((await latestAnnualFilings("euer")).get(2025)?.resultCent).toBe(3_800_000);
  });

  it("refuses to change or delete a filing and logs it in the audit log", async () => {
    const id = await recordAnnualFiling(FILING);
    const db = sqlite.current!;

    expect(() => db.prepare("UPDATE annual_filings SET result_cent = 0 WHERE id = ?").run(id)).toThrow(/unveränderlich/);
    expect(() => db.prepare("DELETE FROM annual_filings WHERE id = ?").run(id)).toThrow(/unveränderlich/);
    expect(db.prepare("SELECT action FROM audit_log WHERE table_name = 'annual_filings' AND row_id = ?").all(id)).toEqual([
      { action: "insert" },
    ]);
  });
});
