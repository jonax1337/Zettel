import { RESTRICTED_KZ, type RestrictedPosition } from "$lib/reports/euer-deduction";
import { select } from "./client";
import { kleinunternehmerAtSql } from "./kleinunternehmer";

/**
 * Positions of open or paid expenses dated in [from, to] (inclusive) whose category books on one
 * of `kzs`. The UStVA and the tax reserve go by the expense date, like their other sums.
 */
export async function loadExpenseItemsOfKz(from: number, to: number, kzs: readonly string[]): Promise<RestrictedPosition[]> {
  const rows = await select<{
    line_total: number;
    vat_rate: number;
    euer_kz: string;
    is_reverse_charge: number;
    is_kleinunternehmer: number;
  }>(
    `SELECT ii.line_total, ii.vat_rate, c.euer_kz, e.is_reverse_charge,
            ${kleinunternehmerAtSql("e.issue_date")} AS is_kleinunternehmer
     FROM expenses e
     JOIN expense_items ii ON ii.expense_id = e.id
     JOIN expense_categories c ON c.id = ii.category_id
     WHERE e.status IN ('open','partial','paid')
       AND e.issue_date >= ? AND e.issue_date <= ?
       AND c.euer_kz IN (${kzs.map(() => "?").join(", ")})`,
    [from, to, ...kzs],
  );
  return rows.map((r) => ({
    lineTotal: r.line_total,
    vatRate: r.vat_rate,
    euerKz: r.euer_kz,
    isReverseCharge: r.is_reverse_charge === 1,
    isKleinunternehmer: r.is_kleinunternehmer === 1,
  }));
}

/** Positions on a restricted Kennzahl (Bewirtung, gifts, non-deductible expenses). */
export function loadRestrictedExpenseItems(from: number, to: number): Promise<RestrictedPosition[]> {
  return loadExpenseItemsOfKz(from, to, RESTRICTED_KZ);
}
