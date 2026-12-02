import { RESTRICTED_KZ, type RestrictedPosition } from "$lib/reports/euer-deduction";
import { select } from "./client";
import { kleinunternehmerAtSql } from "./kleinunternehmer";

/**
 * Positions of open or paid expenses dated in [from, to] (inclusive) on a restricted Kennzahl
 * (Bewirtung, gifts, non-deductible expenses). The UStVA goes by the expense date, like its other sums.
 */
export async function loadRestrictedExpenseItems(from: number, to: number): Promise<RestrictedPosition[]> {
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
       AND c.euer_kz IN (${RESTRICTED_KZ.map(() => "?").join(", ")})`,
    [from, to, ...RESTRICTED_KZ],
  );
  return rows.map((r) => ({
    lineTotal: r.line_total,
    vatRate: r.vat_rate,
    euerKz: r.euer_kz,
    isReverseCharge: r.is_reverse_charge === 1,
    isKleinunternehmer: r.is_kleinunternehmer === 1,
  }));
}
