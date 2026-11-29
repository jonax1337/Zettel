import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { loadGesamtumsatzCent, loadKleinunternehmerTurnover } from "./kleinunternehmer-turnover";

const YEAR = 2026;

function db(): SqliteDatabase {
  return sqlite.current!;
}

function at(year: number, month: number, day: number): number {
  return Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);
}

type Seed = {
  net: number;
  vat?: number;
  paidAt: number;
  paidCent?: number;
  reverseCharge?: "intra_eu" | "third_country";
  supplyKind?: "goods" | "services";
  creditNote?: boolean;
};

let counter = 0;
function seedPaidInvoice(seed: Seed): void {
  counter += 1;
  const sign = seed.creditNote ? -1 : 1;
  const vat = seed.vat ?? 0;
  const total = (seed.net + vat) * sign;
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount,
                             total, reverse_charge_type, is_reverse_charge, supply_kind, is_credit_note, currency)
       VALUES (?, 1, '{"name":"Acme"}', ?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, 'EUR')`,
    )
    .run(
      `RE-${counter}`,
      seed.paidAt,
      seed.paidAt,
      seed.net * sign,
      vat * sign,
      total,
      seed.reverseCharge ?? "none",
      seed.reverseCharge ? 1 : 0,
      seed.supplyKind ?? "services",
      seed.creditNote ? 1 : 0,
    );
  const id = Number(lastInsertRowid);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'x', ?, ?)")
    .run(id, vat === 0 ? 0 : 19, seed.net);
  db()
    .prepare("INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent) VALUES (?, ?, ?)")
    .run(id, seed.paidAt, seed.paidCent ?? Math.abs(total));
}

beforeEach(() => {
  counter = 0;
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme')");
});

describe("loadGesamtumsatzCent", () => {
  it("adds the net of other income received in the year, but no private deposit", async () => {
    seedPaidInvoice({ net: 100_000, paidAt: at(YEAR, 3, 1) });
    db().prepare("INSERT INTO transactions (kind, paid_at, amount_cent, vat_rate, vat_cent, description) VALUES (?, ?, ?, ?, ?, 'x')").run("income", at(YEAR, 4, 1), 11_900, 19, 1_900);
    db().prepare("INSERT INTO transactions (kind, paid_at, amount_cent, description) VALUES (?, ?, ?, 'x')").run("income", at(YEAR - 1, 12, 31), 5_000);
    db().prepare("INSERT INTO transactions (kind, paid_at, amount_cent, description) VALUES (?, ?, ?, 'x')").run("private_deposit", at(YEAR, 5, 1), 70_000);

    expect(await loadGesamtumsatzCent(YEAR)).toBe(100_000 + 10_000);
  });

  it("sums the net received in the year, exports and intra-EU goods included", async () => {
    seedPaidInvoice({ net: 1_000_000, paidAt: at(YEAR, 3, 1) });
    seedPaidInvoice({ net: 100_000, vat: 19_000, paidAt: at(YEAR, 4, 1) });
    seedPaidInvoice({ net: 50_000, paidAt: at(YEAR, 5, 1), reverseCharge: "intra_eu", supplyKind: "goods" });
    seedPaidInvoice({ net: 30_000, paidAt: at(YEAR, 6, 1), reverseCharge: "third_country", supplyKind: "goods" });

    expect(await loadGesamtumsatzCent(YEAR)).toBe(1_000_000 + 100_000 + 50_000 + 30_000);
  });

  it("leaves out services whose place of supply is abroad", async () => {
    seedPaidInvoice({ net: 400_000, paidAt: at(YEAR, 3, 1), reverseCharge: "intra_eu", supplyKind: "services" });
    seedPaidInvoice({ net: 200_000, paidAt: at(YEAR, 3, 1), reverseCharge: "third_country", supplyKind: "services" });

    expect(await loadGesamtumsatzCent(YEAR)).toBe(0);
  });

  it("counts by the date of payment, a part payment pro rata, and lowers it by refunds", async () => {
    seedPaidInvoice({ net: 300_000, paidAt: at(YEAR - 1, 12, 20) });
    seedPaidInvoice({ net: 200_000, paidAt: at(YEAR, 2, 1), paidCent: 50_000 });
    seedPaidInvoice({ net: 20_000, paidAt: at(YEAR, 7, 1), creditNote: true });

    expect(await loadGesamtumsatzCent(YEAR)).toBe(50_000 - 20_000);
    expect(await loadGesamtumsatzCent(YEAR - 1)).toBe(300_000);
  });
});

describe("loadKleinunternehmerTurnover", () => {
  it("returns both years while the Kleinunternehmer status applies, and nothing under Regelbesteuerung", async () => {
    seedPaidInvoice({ net: 300_000, paidAt: at(YEAR - 1, 12, 20) });
    seedPaidInvoice({ net: 200_000, paidAt: at(YEAR, 2, 1) });
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const now = at(YEAR, 11, 29);

    expect(await loadKleinunternehmerTurnover(now)).toEqual({ year: YEAR, currentYearCent: 200_000, priorYearCent: 300_000 });

    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
    expect(await loadKleinunternehmerTurnover(now)).toBeNull();
  });
});
