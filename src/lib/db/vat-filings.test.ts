import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { listVatFilings, recordVatFiling, type NewVatFiling } from "./vat-filings";

const NOVEMBER = { year: 2026, kind: "month", index: 11 } as const;
const FILING: NewVatFiling = {
  period: NOVEMBER,
  filedAt: 1_765_000_000,
  channel: "elster_upload",
  kennzahlen: { "81": 1_000_000, "66": 12_345 },
  payableCent: 177_655,
  transferTicket: "  et1a2b3c  ",
  protocolPath: "Steuer/UStVA/2026/protokoll.pdf",
  note: "   ",
};

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("vat filings", () => {
  it("records what was filed and lists it for the period", async () => {
    const id = await recordVatFiling(FILING);

    expect(await listVatFilings(NOVEMBER)).toEqual([
      {
        id,
        filedAt: 1_765_000_000,
        channel: "elster_upload",
        isCorrection: false,
        kennzahlen: { "81": 1_000_000, "66": 12_345 },
        payableCent: 177_655,
        transferTicket: "et1a2b3c",
        protocolPath: "Steuer/UStVA/2026/protokoll.pdf",
        note: null,
        createdAt: expect.any(Number),
      },
    ]);
    expect(sqlite.current!.prepare("SELECT year, period FROM vat_filings").all()).toEqual([{ year: 2026, period: "11" }]);
  });

  it("marks every later filing of the period as a correction", async () => {
    await recordVatFiling(FILING);
    await recordVatFiling({ ...FILING, filedAt: FILING.filedAt + 86_400, payableCent: 180_000, transferTicket: "et4d5e6f" });

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.isCorrection, f.payableCent])).toEqual([
      [false, 177_655],
      [true, 180_000],
    ]);
  });

  it("keeps the recording order when a correction is dated before the first filing", async () => {
    await recordVatFiling(FILING);
    await recordVatFiling({ ...FILING, filedAt: FILING.filedAt - 86_400, payableCent: 150_000, transferTicket: "et4d5e6f" });

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.isCorrection, f.payableCent])).toEqual([
      [false, 177_655],
      [true, 150_000],
    ]);
  });

  it("records a transfer ticket once", async () => {
    await recordVatFiling(FILING);

    expect(await recordVatFiling({ ...FILING, transferTicket: ` ${FILING.transferTicket} `, payableCent: 1 })).toBeNull();
    expect(await recordVatFiling({ ...FILING, transferTicket: null })).toEqual(expect.any(Number));
    expect(await recordVatFiling({ ...FILING, transferTicket: "  " })).toEqual(expect.any(Number));

    expect((await listVatFilings(NOVEMBER)).map((f) => f.transferTicket)).toEqual(["et1a2b3c", null, null]);
  });

  it("keeps months and quarters apart", async () => {
    await recordVatFiling(FILING);

    expect(await listVatFilings({ year: 2026, kind: "quarter", index: 4 })).toEqual([]);
    expect(await listVatFilings({ year: 2025, kind: "month", index: 11 })).toEqual([]);
  });

  it("logs the filing in the audit log", async () => {
    const id = await recordVatFiling(FILING);

    expect(
      sqlite.current!.prepare("SELECT action FROM audit_log WHERE table_name = 'vat_filings' AND row_id = ?").all(id),
    ).toEqual([{ action: "insert" }]);
  });
});
