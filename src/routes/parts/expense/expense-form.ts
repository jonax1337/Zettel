import { DEFAULT_CURRENCY } from "$lib/db/doc-queries";
import type { ExpenseItemInput } from "$lib/db/expenses";
import type { CatalogItem, Expense, ExpenseCategory, Vendor } from "$lib/db/schema";
import type {
  ExtractedInvoice,
  ExtractedLineItem,
  ExtractedTaxGroup,
  ExtractedText,
} from "$lib/sidecar/extract";
import { nowUnix, toIsoDate } from "$lib/utils/date";
import { computeLineTotal } from "$lib/utils/totals";
import { DEFAULT_UNIT } from "$lib/utils/units";
import { centsToPriceText, commitPriceText } from "../entity/format";
import { reverseChargeRateFor, type ReverseChargeRate } from "$lib/tax/reverse-charge";
import { STANDARD_VAT_RATE } from "$lib/utils/vat";

type ReverseChargeType = Expense["reverseChargeType"];
type SupplyKind = Expense["supplyKind"];

export type ExpenseItemRow = ExpenseItemInput & { priceText: string };

export type ExpenseFormState = {
  vendorId: string;
  vendorNumber: string;
  issueDateIso: string;
  dueDateIso: string;
  notes: string;
  reverseChargeType: ReverseChargeType;
  /** Tells an innergemeinschaftlicher Erwerb (goods) from a § 13b purchase (services) under reverse charge from the EU. */
  supplyKind: SupplyKind;
  items: ExpenseItemRow[];
};

type StoredExpenseItem = {
  description: string;
  category: string | null;
  categoryId: number | null;
  datevAccount: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number;
  reverseChargeRate: ReverseChargeRate;
};

const LUMP_SUM_UNIT = "Pauschal";

export function emptyItemRow(overrides: Partial<ExpenseItemRow> = {}): ExpenseItemRow {
  return {
    description: "",
    category: null,
    categoryId: null,
    datevAccount: null,
    quantity: 1,
    unit: DEFAULT_UNIT,
    unitPrice: 0,
    vatRate: STANDARD_VAT_RATE,
    reverseChargeRate: STANDARD_VAT_RATE,
    priceText: "",
    ...overrides,
  };
}

/**
 * The price field commits on blur only; Enter submits first, so pending text must be
 * parsed before the form is validated or saved.
 */
/** A catalog entry as a position; with reverse charge it keeps the 7 % the entry is invoiced at as the rate owed. */
export function catalogItemRow(catalogItem: CatalogItem, category: string | null, reverseCharge: boolean): ExpenseItemRow {
  return emptyItemRow({
    description: catalogItem.name + (catalogItem.descriptionDe ? ` — ${catalogItem.descriptionDe}` : ""),
    category,
    datevAccount: catalogItem.defaultDatevAccount ?? null,
    unit: catalogItem.unit,
    unitPrice: catalogItem.defaultUnitPrice,
    vatRate: reverseCharge ? 0 : catalogItem.defaultVatRate,
    reverseChargeRate: reverseChargeRateFor(catalogItem.defaultVatRate),
    priceText: centsToPriceText(catalogItem.defaultUnitPrice),
  });
}

export function commitPendingPrices(items: ExpenseItemRow[]): void {
  for (const item of items) commitPriceText(item);
}

export function itemRowFromStored(item: StoredExpenseItem): ExpenseItemRow {
  return {
    description: item.description,
    category: item.category,
    categoryId: item.categoryId,
    datevAccount: item.datevAccount,
    quantity: item.quantity,
    unit: item.unit,
    unitPrice: item.unitPrice,
    vatRate: item.vatRate,
    reverseChargeRate: item.reverseChargeRate,
    priceText: centsToPriceText(item.unitPrice),
  };
}

export function emptyExpenseForm(): ExpenseFormState {
  return {
    vendorId: "",
    vendorNumber: "",
    issueDateIso: toIsoDate(nowUnix()),
    dueDateIso: "",
    notes: "",
    reverseChargeType: "none",
    supplyKind: "services",
    items: [emptyItemRow()],
  };
}

export function isReverseCharge(form: Pick<ExpenseFormState, "reverseChargeType">): boolean {
  return form.reverseChargeType !== "none";
}

/** How the Umsatzsteuer of an expense works: one choice in the form, two columns in the database. */
export type ExpenseVatTreatment = "invoiced" | "reverse_charge_eu" | "reverse_charge_third_country" | "eu_acquisition";

const TREATMENT_COLUMNS: Record<ExpenseVatTreatment, { reverseChargeType: ReverseChargeType; supplyKind: SupplyKind }> = {
  invoiced: { reverseChargeType: "none", supplyKind: "services" },
  reverse_charge_eu: { reverseChargeType: "intra_eu", supplyKind: "services" },
  reverse_charge_third_country: { reverseChargeType: "third_country", supplyKind: "services" },
  eu_acquisition: { reverseChargeType: "intra_eu", supplyKind: "goods" },
};

export const EXPENSE_VAT_TREATMENT_ITEMS: { value: ExpenseVatTreatment; label: string }[] = [
  { value: "invoiced", label: "Mit Umsatzsteuer auf der Rechnung" },
  { value: "reverse_charge_eu", label: "§ 13b: Leistung eines Unternehmers aus der EU" },
  { value: "reverse_charge_third_country", label: "§ 13b: Leistung eines Unternehmers aus dem Drittland" },
  { value: "eu_acquisition", label: "Innergemeinschaftlicher Erwerb: Ware aus der EU" },
];

export const EXPENSE_VAT_TREATMENT_HINTS: Record<ExpenseVatTreatment, string> = {
  invoiced: "Eine normale Rechnung mit ausgewiesener Umsatzsteuer, oder ohne, etwa von einem Kleinunternehmer.",
  reverse_charge_eu:
    "Der Lieferant berechnet keine Umsatzsteuer, du schuldest sie (Voranmeldung Kennzahl 46 und 47). Den Steuersatz wählst du je Position.",
  reverse_charge_third_country:
    "Der Lieferant sitzt außerhalb der EU und berechnet keine Umsatzsteuer, du schuldest sie (Kennzahl 84 und 85). Den Steuersatz wählst du je Position.",
  eu_acquisition:
    "Ware von einem EU-Lieferanten ohne Umsatzsteuer: Du schuldest die Erwerbsteuer (Kennzahl 89 zu 19 %, 93 zu 7 %) und ziehst sie als Vorsteuer ab (61). " +
    "Als Kleinunternehmer nur mit deiner USt-IdNr. oder über der Erwerbsschwelle von 12.500 €, dann ohne Abzug.",
};

export function vatTreatmentOf(form: Pick<ExpenseFormState, "reverseChargeType" | "supplyKind">): ExpenseVatTreatment {
  if (form.reverseChargeType === "third_country") return "reverse_charge_third_country";
  if (form.reverseChargeType === "intra_eu") return form.supplyKind === "goods" ? "eu_acquisition" : "reverse_charge_eu";
  return "invoiced";
}

/**
 * Switching to reverse charge keeps the rate an invoiced position had (the table then shows the rate
 * the user owes). A position already at 0 % keeps the reverse-charge rate it has.
 */
export function applyVatTreatment(
  form: Pick<ExpenseFormState, "reverseChargeType" | "supplyKind" | "items">,
  treatment: ExpenseVatTreatment,
): void {
  const entersReverseCharge = !isReverseCharge(form) && TREATMENT_COLUMNS[treatment].reverseChargeType !== "none";
  if (entersReverseCharge) {
    for (const item of form.items) {
      if (item.vatRate !== 0) item.reverseChargeRate = reverseChargeRateFor(item.vatRate);
    }
  }
  Object.assign(form, TREATMENT_COLUMNS[treatment]);
}

export function itemInputFromRow(row: ExpenseItemRow): ExpenseItemInput {
  return {
    description: row.description,
    category: row.category?.trim() || null,
    categoryId: row.categoryId ?? null,
    datevAccount: row.datevAccount?.trim() || null,
    quantity: row.quantity,
    unit: row.unit,
    unitPrice: row.unitPrice,
    vatRate: row.vatRate,
    reverseChargeRate: row.reverseChargeRate,
  };
}

/**
 * The categories an item can pick: the active ones, plus the archived one it already carries,
 * so an older expense still shows its category.
 */
export function categoryChoices(
  categories: ExpenseCategory[],
  selectedId: number | null,
): { value: string; label: string }[] {
  return categories
    .filter((c) => !c.archived || c.id === selectedId)
    .map((c) => ({ value: String(c.id), label: c.archived ? `${c.name} (archiviert)` : c.name }));
}

/** The DATEV account is resolved per category and SKR at export time; only an account typed in is stored. */
export function applyCategory(item: ExpenseItemRow, category: ExpenseCategory | undefined): void {
  if (!category) {
    item.categoryId = null;
    return;
  }
  item.categoryId = category.id;
  item.category = category.name;
}

/**
 * Why the amounts of an e-invoice cannot become the positions of an expense, or null when they can.
 * Expenses are positive and in euros, so a credit note or a foreign currency would book wrong figures.
 */
export function untakenAmountsReason(data: Pick<ExtractedInvoice, "isCreditNote" | "currency">): string | null {
  if (data.isCreditNote) {
    return "Das ist eine Gutschrift des Lieferanten. Zettel bucht sie nicht als Ausgabe; trage die Beträge von Hand ein.";
  }
  if (data.currency !== DEFAULT_CURRENCY) {
    return `Die Rechnung lautet auf ${data.currency}. Trage die Beträge in Euro von Hand ein.`;
  }
  return null;
}

/** Fills the form from the supplier's e-invoice; fields the invoice does not carry stay untouched. */
export function applyInvoiceExtract(
  form: ExpenseFormState,
  data: ExtractedInvoice,
  vendor: Vendor | null,
): void {
  applyHeaderFields(form, data, vendor);
  form.reverseChargeType = data.reverseChargeType;
  // Category K covers intra-EU goods and services alike, so the file cannot tell an Erwerb; the user picks it.
  form.supplyKind = "services";
  if (data.lineItems.length === 0 || untakenAmountsReason(data)) return;
  const category = vendor?.defaultCategory ?? null;
  const lines = data.lineItems.map((line) => lineItemRow(line, category));
  form.items = matchesTaxGroups(lines, data.taxGroups)
    ? lines
    : data.taxGroups.map((group) => taxGroupRow(group, category));
}

/**
 * Item prices are whole cents, so a price like 0,3249 EUR cannot be kept as
 * quantity x unit price. The supplier's line total is authoritative: such a line
 * becomes one lump-sum position that carries the original quantity and price in
 * its description.
 */
function lineItemRow(line: ExtractedLineItem, category: string | null): ExpenseItemRow {
  if (computeLineTotal(line) === line.lineTotal) {
    return emptyItemRow({
      description: line.description,
      category,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      vatRate: line.vatRate,
      priceText: centsToPriceText(line.unitPrice),
    });
  }
  const price = line.unitPriceDecimal.replace(".", ",");
  return emptyItemRow({
    description: `${line.description} (${line.quantity} ${line.unit} × ${price} €)`,
    category,
    quantity: 1,
    unit: LUMP_SUM_UNIT,
    unitPrice: line.lineTotal,
    vatRate: line.vatRate,
    priceText: centsToPriceText(line.lineTotal),
  });
}

/** Document-level allowances or charges are not part of the lines, only of the VAT breakdown. */
function matchesTaxGroups(rows: ExpenseItemRow[], groups: ExtractedTaxGroup[]): boolean {
  if (groups.length === 0) return true;
  const netByRate = new Map<number, number>();
  for (const row of rows) {
    netByRate.set(row.vatRate, (netByRate.get(row.vatRate) ?? 0) + computeLineTotal(row));
  }
  const groupNetByRate = new Map(groups.map((group) => [group.vatRate, group.basis]));
  return (
    netByRate.size === groupNetByRate.size &&
    [...netByRate].every(([rate, net]) => groupNetByRate.get(rate) === net)
  );
}

function taxGroupRow(group: ExtractedTaxGroup, category: string | null): ExpenseItemRow {
  return emptyItemRow({
    description: `Rechnungsposten ${group.vatRate} % USt`,
    category,
    unit: LUMP_SUM_UNIT,
    unitPrice: group.basis,
    vatRate: group.vatRate,
    priceText: centsToPriceText(group.basis),
  });
}

/** Text-layer heuristics only know the gross total, so it becomes one lump-sum position. */
export function applyTextExtract(
  form: ExpenseFormState,
  data: ExtractedText,
  vendor: Vendor | null,
): void {
  applyHeaderFields(form, data, vendor);
  const [onlyItem] = form.items;
  const hasBlankSingleItem = form.items.length === 1 && onlyItem.unitPrice === 0;
  if (!data.totalCents || data.totalCents <= 0 || !hasBlankSingleItem) return;

  const reverseCharge = isReverseCharge(form);
  const vatRate = reverseCharge ? 0 : STANDARD_VAT_RATE;
  const netCents = reverseCharge
    ? data.totalCents
    : Math.round(data.totalCents / (1 + vatRate / 100));
  onlyItem.description = data.invoiceNumber
    ? `Rechnung ${data.invoiceNumber}`
    : "Rechnung (heuristisch)";
  onlyItem.quantity = 1;
  onlyItem.unit = LUMP_SUM_UNIT;
  onlyItem.vatRate = vatRate;
  onlyItem.unitPrice = netCents;
  onlyItem.priceText = centsToPriceText(netCents);
}

function applyHeaderFields(
  form: ExpenseFormState,
  data: { invoiceNumber: string | null; issueDate: number | null; dueDate: number | null },
  vendor: Vendor | null,
): void {
  if (vendor) form.vendorId = String(vendor.id);
  if (data.invoiceNumber) form.vendorNumber = data.invoiceNumber;
  if (data.issueDate) form.issueDateIso = toIsoDate(data.issueDate);
  if (data.dueDate) form.dueDateIso = toIsoDate(data.dueDate);
}
