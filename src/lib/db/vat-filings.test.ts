import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { listVatFilings, recordVatFiling, type NewVatFiling } from "./vat-filings";
import { ericVatFiling, type EricResult } from "$lib/elster/eric";
import type { UstvaXmlInput } from "$lib/elster/ustva-xml";
import type { Settings } from "./schema";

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
    await recordVatFiling({ ...FILING, filedAt: FILING.filedAt + 86_400, payableCent: 180_000 });

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.isCorrection, f.payableCent])).toEqual([
      [false, 177_655],
      [true, 180_000],
    ]);
  });

  it("keeps the recording order when a correction is dated before the first filing", async () => {
    await recordVatFiling(FILING);
    await recordVatFiling({ ...FILING, filedAt: FILING.filedAt - 86_400, payableCent: 150_000 });

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.isCorrection, f.payableCent])).toEqual([
      [false, 177_655],
      [true, 150_000],
    ]);
  });

  it("keeps months and quarters apart", async () => {
    await recordVatFiling(FILING);

    expect(await listVatFilings({ year: 2026, kind: "quarter", index: 4 })).toEqual([]);
    expect(await listVatFilings({ year: 2025, kind: "month", index: 11 })).toEqual([]);
  });

  it("records a Voranmeldung ELSTER accepted through ERiC, and the next one as its correction", async () => {
    const input: UstvaXmlInput = {
      report: {
        period: NOVEMBER,
        dateFrom: 0,
        dateTo: 0,
        vatAccounting: "accrual",
        rows: [
          { kz: "81", label: "", amount: 1_000_000, wholeEuros: true, computedFrom: "" },
          { kz: "66", label: "", amount: 12_345, wholeEuros: false, computedFrom: "" },
        ],
      },
      summary: { kind: "computed", outputVatCent: 190_000, inputVatCent: 12_345, payableCent: 177_655 },
      settings: {} as Settings,
      isCorrection: false,
      createdOn: new Date(2026, 11, 3),
    };
    const accepted: EricResult = {
      code: 0,
      message: "",
      details: "",
      serverResponse: null,
      transferTicket: "eh33abc",
      delivery: "accepted",
      protocolPath: "Steuer/UStVA/2026/UStVA_2026-11_Protokoll.pdf",
      protocolError: null,
      testTransmission: false,
    };

    await recordVatFiling(ericVatFiling(input, accepted, 1_796_000_000));
    await recordVatFiling(ericVatFiling({ ...input, isCorrection: true }, { ...accepted, transferTicket: "eh33def" }, 1_796_100_000));

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.channel, f.transferTicket, f.isCorrection, f.kennzahlen])).toEqual([
      ["eric", "eh33abc", false, { "81": 1_000_000, "66": 12_345 }],
      ["eric", "eh33def", true, { "81": 1_000_000, "66": 12_345 }],
    ]);
  });

  it("logs the filing in the audit log", async () => {
    const id = await recordVatFiling(FILING);

    expect(
      sqlite.current!.prepare("SELECT action FROM audit_log WHERE table_name = 'vat_filings' AND row_id = ?").all(id),
    ).toEqual([{ action: "insert" }]);
  });
});
