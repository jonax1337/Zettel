import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { buildUstvaReport } from "./ustva";

const IN_QUARTER_1 = Math.floor(new Date(2026, 1, 10).getTime() / 1000);
const db = () => sqlite.current!;

function categoryWithKz(euerKz: string): number {
  return Number(db().prepare("INSERT INTO expense_categories (name, euer_kz) VALUES (?, ?)").run(`Kz ${euerKz}`, euerKz).lastInsertRowid);
}

/** One expense at 19 % whose positions book on the given Kennzahlen, 100 € net each. */
function seedExpense(...euerKz: string[]): void {
  const net = 10_000 * euerKz.length;
  const id = Number(
    db()
      .prepare(
        `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total)
         VALUES (?, 1, ?, 'open', ?, ?, ?)`,
      )
      .run(`EX-${Math.random()}`, IN_QUARTER_1, net, net * 0.19, net * 1.19).lastInsertRowid,
  );
  euerKz.forEach((kz, i) =>
    db()
      .prepare(
        "INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total, category_id) VALUES (?, ?, 'x', 19, 10000, ?)",
      )
      .run(id, i + 1, categoryWithKz(kz)),
  );
}

async function kz(code: string): Promise<number> {
  const report = await buildUstvaReport(2026, 1, "accrual");
  return report.rows.find((r) => r.kz === code)!.amount;
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0 WHERE valid_from = 0").run();
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
});

describe("UStVA with restricted expenses", () => {
  it("leaves the input VAT of a gift above the limit out of Kz 66, keeps that of a Bewirtung", async () => {
    seedExpense("164", "175");

    expect(await kz("66")).toBe(1_900);
  });
});

describe("UStVA with the private use of the company car", () => {
  it("adds 80 % of the value to Kz 81, not as Kleinunternehmer", async () => {
    db()
      .prepare("INSERT INTO flat_rates (type, entry_date, quantity, list_price_cent, list_price_percent, amount_cent) VALUES (?, ?, 1, 4000000, 100, 40000)")
      .run("company_car_private_use", IN_QUARTER_1);

    expect(await kz("81")).toBe(32_000);

    db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1 WHERE valid_from = 0").run();
    expect(await kz("81")).toBe(0);
  });
});
