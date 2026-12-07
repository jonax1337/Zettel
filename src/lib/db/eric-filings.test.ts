import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migratedDatabase, openDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));
const copied = vi.hoisted(() => [] as [string, string, number][]);
vi.mock("$lib/documents", () => ({
  importFilingProtocol: async (srcPath: string, form: string, year: number) => {
    copied.push([srcPath, form, year]);
    return `Steuer/${form}/${year}/Protokoll-${copied.length}.pdf`;
  },
}));

import { ANNUAL_FILING_CHANNEL_LABELS, listAnnualFilings } from "./annual-filings";
import { recordEricFiling, type EricFilingRecord, type EricReceipt } from "./eric-filings";
import { listVatFilings, recordVatFiling, VAT_FILING_CHANNEL_LABELS } from "./vat-filings";
import { listZmFilings } from "./zm-filings";
import { ustvaFilingRecord } from "$lib/elster/eric";
import type { UstvaXmlInput } from "$lib/elster/ustva-xml";
import type { Settings } from "./schema";

const NOVEMBER = { year: 2026, kind: "month", index: 11 } as const;
const INPUT: UstvaXmlInput = {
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
const VAT = ustvaFilingRecord(INPUT);
const RECEIPT: EricReceipt = { transferTicket: "eh33abc", acceptedAt: 1_796_000_000, protocolSource: "/kept/UStVA_2026-11_Protokoll.pdf" };

beforeEach(() => {
  sqlite.current = migratedDatabase();
  copied.length = 0;
});

describe("recordEricFiling", () => {
  it("records a Voranmeldung ELSTER accepted with its ticket, the time of acceptance and its protocol below the documents", async () => {
    expect(await recordEricFiling(VAT, RECEIPT)).toBe(true);

    expect(copied).toEqual([["/kept/UStVA_2026-11_Protokoll.pdf", "ustva", 2026]]);
    expect(await listVatFilings(NOVEMBER)).toMatchObject([
      {
        channel: "eric",
        filedAt: 1_796_000_000,
        isCorrection: false,
        payableCent: 177_655,
        kennzahlen: { "81": 1_000_000, "66": 12_345 },
        transferTicket: "eh33abc",
        protocolPath: "Steuer/ustva/2026/Protokoll-1.pdf",
        note: null,
      },
    ]);
    const [recorded] = await listVatFilings(NOVEMBER);
    expect(VAT_FILING_CHANNEL_LABELS[recorded.channel]).toBe("aus Zettel an ELSTER gesendet");
  });

  it("records a send whose answer got lost only once, and copies its protocol only once", async () => {
    await recordEricFiling(VAT, RECEIPT);

    expect(await recordEricFiling(VAT, RECEIPT)).toBe(false);

    expect(copied).toHaveLength(1);
    expect((await listVatFilings(NOVEMBER)).map((f) => [f.transferTicket, f.isCorrection])).toEqual([["eh33abc", false]]);
  });

  it("records a send tried twice at once (two apps on one database) only once", async () => {
    const results = await Promise.all([recordEricFiling(VAT, RECEIPT), recordEricFiling(VAT, RECEIPT)]);

    expect(results.sort()).toEqual([false, true]);
    expect((await listVatFilings(NOVEMBER)).map((f) => [f.transferTicket, f.isCorrection])).toEqual([["eh33abc", false]]);
  });

  it("records whether a send corrected an earlier one as it was sent, in whatever order the sends are recorded", async () => {
    await recordEricFiling(ustvaFilingRecord({ ...INPUT, isCorrection: true }), { ...RECEIPT, transferTicket: "eh33def", acceptedAt: 1_796_100_000 });

    await recordEricFiling(VAT, RECEIPT);

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.transferTicket, f.isCorrection])).toEqual([
      ["eh33def", true],
      ["eh33abc", false],
    ]);
  });

  it("records a first send as no correction even after a filing recorded by hand", async () => {
    await recordVatFiling({ ...VAT.filing, filedAt: 1_796_000_000, channel: "elster_form", transferTicket: null, protocolPath: null, note: null });

    await recordEricFiling(VAT, RECEIPT);

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.channel, f.isCorrection])).toEqual([
      ["elster_form", false],
      ["eric", false],
    ]);
  });

  it("records a send once when two connections to one database file try it, as two apps do", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zettel-eric-filings-"));
    const first = migratedDatabase(undefined, join(dir, "zettel.db"));
    const second = openDatabase(join(dir, "zettel.db"));
    try {
      sqlite.current = first;
      expect(await recordEricFiling(VAT, RECEIPT)).toBe(true);
      sqlite.current = second;
      expect(await recordEricFiling(VAT, RECEIPT)).toBe(false);

      expect(await listVatFilings(NOVEMBER)).toHaveLength(1);
    } finally {
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves a send alone that was recorded by hand with its ticket and protocol", async () => {
    const hand = { ...VAT.filing, filedAt: 1_796_000_000, channel: "elster_form", transferTicket: " eh33abc ", note: null } as const;
    await recordVatFiling({ ...hand, protocolPath: "Steuer/ustva/2026/von-Hand.pdf" });

    expect(await recordEricFiling(VAT, RECEIPT)).toBe(false);

    expect(copied).toEqual([]);
    expect(await listVatFilings(NOVEMBER)).toHaveLength(1);
  });

  it("keeps the protocol of a send recorded by hand without one in the documents, leaving the filing as it is", async () => {
    await recordVatFiling({ ...VAT.filing, filedAt: 1_796_000_000, channel: "elster_form", transferTicket: "eh33abc", protocolPath: null, note: null });

    expect(await recordEricFiling(VAT, RECEIPT)).toBe(false);

    expect(copied).toEqual([["/kept/UStVA_2026-11_Protokoll.pdf", "ustva", 2026]]);
    expect(await listVatFilings(NOVEMBER)).toMatchObject([{ channel: "elster_form", protocolPath: null }]);
  });

  it("records the next send of the period as its correction", async () => {
    await recordEricFiling(VAT, RECEIPT);

    await recordEricFiling(ustvaFilingRecord({ ...INPUT, isCorrection: true }), { ...RECEIPT, transferTicket: "eh33def", acceptedAt: 1_796_100_000 });

    expect((await listVatFilings(NOVEMBER)).map((f) => [f.channel, f.transferTicket, f.isCorrection])).toEqual([
      ["eric", "eh33abc", false],
      ["eric", "eh33def", true],
    ]);
  });

  it("records a send without a protocol without copying one", async () => {
    await recordEricFiling(VAT, { ...RECEIPT, protocolSource: null });

    expect(copied).toEqual([]);
    expect((await listVatFilings(NOVEMBER))[0].protocolPath).toBeNull();
  });

  it("files the Umsatzsteuererklärung and the Anlage EÜR as annual returns with their own protocol folders", async () => {
    const annual = (kind: "vat_return" | "euer"): EricFilingRecord => ({
      table: "annual",
      filing: { kind, year: 2025, resultCent: 179_976, kennzahlen: { "816": 179_976 }, isCorrection: false },
    });

    await recordEricFiling(annual("vat_return"), { ...RECEIPT, transferTicket: "ust" });
    await recordEricFiling(annual("euer"), { ...RECEIPT, transferTicket: "euer" });

    expect(copied.map(([, form, year]) => [form, year])).toEqual([
      ["ust", 2025],
      ["euer", 2025],
    ]);
    expect(await listAnnualFilings("vat_return", 2025)).toMatchObject([{ channel: "eric", transferTicket: "ust", resultCent: 179_976 }]);
    expect(await listAnnualFilings("euer", 2025)).toMatchObject([{ channel: "eric", transferTicket: "euer" }]);
    const [ust] = await listAnnualFilings("vat_return", 2025);
    expect(ANNUAL_FILING_CHANNEL_LABELS[ust.channel]).toBe("aus Zettel an ELSTER gesendet");
  });

  it("files a ZM with its lines", async () => {
    const period = { year: 2025, firstMonth: 7, lastMonth: 9 };
    const lines = [{ countryCode: "PL", vatNumber: "5630292567", kind: "L" as const, amountCent: 1_234_500 }];

    await recordEricFiling({ table: "zm", filing: { period, lines, isCorrection: false } }, RECEIPT);
    expect(await recordEricFiling({ table: "zm", filing: { period, lines, isCorrection: false } }, RECEIPT)).toBe(false);

    expect(copied.map(([, form, year]) => [form, year])).toEqual([["zm", 2025]]);
    expect(await listZmFilings(period)).toMatchObject([{ channel: "eric", lines, transferTicket: "eh33abc", isCorrection: false }]);
  });

  it("records a ZM tried twice at once (two apps on one database) only once", async () => {
    const zm: EricFilingRecord = { table: "zm", filing: { period: { year: 2025, firstMonth: 7, lastMonth: 9 }, lines: [], isCorrection: true } };

    const results = await Promise.all([recordEricFiling(zm, RECEIPT), recordEricFiling(zm, RECEIPT)]);

    expect(results.sort()).toEqual([false, true]);
    expect(await listZmFilings(zm.filing.period)).toMatchObject([{ transferTicket: "eh33abc", isCorrection: true }]);
    // Both checked the ticket before either recorded it, so both copied the protocol: a row keeps its protocol path
    // and never changes, so the copy comes before the insert, and only tries at the same moment leave a second one.
    expect(copied).toHaveLength(2);
  });
});
