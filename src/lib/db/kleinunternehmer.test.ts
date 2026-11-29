import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  countInvoicesWithOldStatus,
  FROM_THE_BEGINNING,
  isKleinunternehmerAt,
  isKleinunternehmerThroughout,
  listKleinunternehmerPeriods,
  recordKleinunternehmerChange,
  removeLatestKleinunternehmerChange,
  setInitialKleinunternehmerStatus,
  statusChangeError,
  type KleinunternehmerPeriod,
} from "./kleinunternehmer";
import { formatDate } from "$lib/utils/date";
import { loadExpensesForExport } from "./expenses";
import { loadSettings, saveSettings } from "./queries";

function db(): SqliteDatabase {
  return sqlite.current!;
}

function day(year: number, month: number, date: number): number {
  return Math.floor(new Date(year, month - 1, date).getTime() / 1000);
}

function settingsFlag(): number {
  const [row] = db().prepare("SELECT is_kleinunternehmer FROM settings WHERE id = 1").all() as {
    is_kleinunternehmer: number;
  }[];
  return row.is_kleinunternehmer;
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 10), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("migration 0033", () => {
  it("starts with one period from the beginning that carries the current setting", async () => {
    expect(await listKleinunternehmerPeriods()).toEqual([
      { id: expect.any(Number), validFrom: FROM_THE_BEGINNING, isKleinunternehmer: settingsFlag() === 1 },
    ]);
  });

  it("logs the periods in the audit log", async () => {
    await recordKleinunternehmerChange(day(2026, 1, 1));
    const rows = db()
      .prepare("SELECT action FROM audit_log WHERE table_name = 'kleinunternehmer_periods' ORDER BY id")
      .all() as { action: string }[];
    expect(rows.map((r) => r.action)).toEqual(["insert", "insert"]);
  });
});

describe("recordKleinunternehmerChange", () => {
  beforeEach(async () => {
    await setInitialKleinunternehmerStatus(true);
  });

  it("switches the status from the date on and keeps the settings flag on the current status", async () => {
    await recordKleinunternehmerChange(day(2026, 1, 1));

    const periods = await listKleinunternehmerPeriods();
    expect(periods.map((p) => [p.validFrom, p.isKleinunternehmer])).toEqual([
      [FROM_THE_BEGINNING, true],
      [day(2026, 1, 1), false],
    ]);
    expect(isKleinunternehmerAt(periods, day(2025, 12, 31))).toBe(true);
    expect(isKleinunternehmerAt(periods, day(2026, 1, 1))).toBe(false);
    expect(settingsFlag()).toBe(0);
  });

  it("refuses a date in the future or not after the latest change", async () => {
    await expect(recordKleinunternehmerChange(day(2026, 6, 16))).rejects.toThrow("nicht im Voraus");
    await recordKleinunternehmerChange(day(2026, 3, 1));
    await expect(recordKleinunternehmerChange(day(2026, 3, 1))).rejects.toThrow(formatDate(day(2026, 3, 1)));
    expect(await listKleinunternehmerPeriods()).toHaveLength(2);
  });

  it("is taken back by removing the latest change, never the status from the beginning", async () => {
    await recordKleinunternehmerChange(day(2026, 1, 1));
    await removeLatestKleinunternehmerChange();
    await removeLatestKleinunternehmerChange();

    expect((await listKleinunternehmerPeriods()).map((p) => p.validFrom)).toEqual([FROM_THE_BEGINNING]);
    expect(settingsFlag()).toBe(1);
  });
});

describe("setInitialKleinunternehmerStatus", () => {
  it("sets the status from the beginning while there are no documents", async () => {
    expect(await setInitialKleinunternehmerStatus(false)).toBe(true);
    expect(settingsFlag()).toBe(0);
  });

  it("leaves it alone once a document exists, so the onboarding cannot rewrite past years", async () => {
    await setInitialKleinunternehmerStatus(true);
    db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
    db().exec("INSERT INTO expenses (internal_number, vendor_id, issue_date) VALUES ('EX-1', 1, 100)");

    expect(await setInitialKleinunternehmerStatus(false)).toBe(false);
    expect((await listKleinunternehmerPeriods())[0].isKleinunternehmer).toBe(true);
    expect(settingsFlag()).toBe(1);
  });
});

describe("countInvoicesWithOldStatus", () => {
  it("counts issued invoices and drafts from the date on that carry the old status", async () => {
    db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme')");
    const seed = (number: string, status: string, issueDate: number, kleinunternehmer: number) =>
      db()
        .prepare(
          "INSERT INTO invoices (number, customer_id, issue_date, due_date, status, is_kleinunternehmer) VALUES (?, 1, ?, ?, ?, ?)",
        )
        .run(number, issueDate, issueDate, status, kleinunternehmer);
    seed("RE-OLD", "paid", day(2025, 12, 1), 1);
    seed("RE-1", "sent", day(2026, 1, 5), 1);
    seed("RE-2", "paid", day(2026, 2, 5), 0);
    seed("DRAFT-a", "draft", day(2026, 3, 1), 1);

    expect(await countInvoicesWithOldStatus(day(2026, 1, 1), false)).toEqual({ issued: 1, drafts: 1 });
  });
});

describe("loadExpensesForExport", () => {
  it("carries the status at each expense's date for the DATEV export", async () => {
    await setInitialKleinunternehmerStatus(true);
    await recordKleinunternehmerChange(day(2026, 1, 1));
    db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
    for (const [number, issueDate] of [["EX-OLD", day(2025, 12, 20)], ["EX-NEW", day(2026, 1, 2)]] as const) {
      db()
        .prepare(
          `INSERT INTO expenses (internal_number, vendor_id, vendor_snapshot, issue_date, status)
           VALUES (?, 1, '{"name":"Lieferant"}', ?, 'open')`,
        )
        .run(number, issueDate);
    }

    const exported = await loadExpensesForExport(day(2025, 12, 1), day(2026, 1, 31));
    expect(exported.map((e) => [e.expense.internalNumber, e.isKleinunternehmer])).toEqual([
      ["EX-OLD", true],
      ["EX-NEW", false],
    ]);
  });
});

describe("saveSettings", () => {
  it("leaves the Kleinunternehmer status alone, so a stale form cannot undo a recorded change", async () => {
    await setInitialKleinunternehmerStatus(true);
    const staleForm = await loadSettings();
    await recordKleinunternehmerChange(day(2026, 1, 1));
    await saveSettings({ ...staleForm, companyName: "Neu" });

    expect(settingsFlag()).toBe(0);
    expect((await loadSettings()).isKleinunternehmer).toBe(false);
  });
});

describe("status at a date", () => {
  const periods: KleinunternehmerPeriod[] = [
    { id: 1, validFrom: FROM_THE_BEGINNING, isKleinunternehmer: true },
    { id: 2, validFrom: day(2026, 11, 15), isKleinunternehmer: false },
  ];

  it("is Kleinunternehmer throughout a quarter only when no part of it is under Regelbesteuerung", () => {
    expect(isKleinunternehmerThroughout(periods, day(2026, 7, 1), day(2026, 10, 1) - 1)).toBe(true);
    expect(isKleinunternehmerThroughout(periods, day(2026, 10, 1), day(2027, 1, 1) - 1)).toBe(false);
    expect(isKleinunternehmerThroughout(periods, day(2027, 1, 1), day(2027, 4, 1) - 1)).toBe(false);
  });

  it("explains a missing date", () => {
    expect(statusChangeError(periods, Number.NaN, day(2026, 12, 1))).toBe("Bitte ein Datum wählen.");
    expect(statusChangeError(periods, day(2026, 11, 20), day(2026, 12, 1))).toBeNull();
  });
});
