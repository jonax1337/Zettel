export interface ExpenseSums {
  netCent: number;
  /** Like `netCent`, but expenses dated in the time as Kleinunternehmer count gross. */
  netWithKleinunternehmerGrossCent: number;
}

export interface ReserveExpenseSettings {
  isKleinunternehmer: boolean;
  taxReserveExpensesGross: boolean;
}

/** Kleinunternehmer:innen ziehen keine Vorsteuer, deshalb ist brutto dort die steuerlich korrekte Betriebsausgabe. */
export function deductsExpensesGross(settings: ReserveExpenseSettings): boolean {
  return settings.isKleinunternehmer && settings.taxReserveExpensesGross;
}

/** Gross counts only for expenses from the time as Kleinunternehmer; afterwards the input VAT is deductible. */
export function deductibleExpenseCent(sums: ExpenseSums, taxReserveExpensesGross: boolean): number {
  return taxReserveExpensesGross ? sums.netWithKleinunternehmerGrossCent : sums.netCent;
}
