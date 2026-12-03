import { describe, expect, it } from "vitest";
import type { CatalogItem, Vendor } from "$lib/db/schema";
import type { ExtractedInvoice, ExtractedText } from "$lib/sidecar/extract";
import { fromIsoDate } from "$lib/utils/date";
import { computeLineTotal } from "$lib/utils/totals";
import type { ExpenseCategory } from "$lib/db/schema";
import {
  applyCategory,
  applyInvoiceExtract,
  applyTextExtract,
  untakenAmountsReason,
  categoryChoices,
  commitPendingPrices,
  emptyExpenseForm,
  emptyItemRow,
  applyVatTreatment,
  catalogItemRow,
  EXPENSE_VAT_TREATMENT_ITEMS,
  isReverseCharge,
  itemInputFromRow,
  itemRowFromStored,
  vatTreatmentOf,
} from "./expense-form";

const vendor = { id: 7, defaultCategory: "Hosting" } as Vendor;

function invoice(overrides: Partial<ExtractedInvoice> = {}): ExtractedInvoice {
  return {
    invoiceNumber: "R-1",
    typeCode: "380",
    isCreditNote: false,
    issueDate: fromIsoDate("2026-02-03"),
    dueDate: fromIsoDate("2026-02-17"),
    deliveryDate: null,
    currency: "EUR",
    reverseChargeType: "none",
    seller: {} as ExtractedInvoice["seller"],
    buyer: {} as ExtractedInvoice["buyer"],
    lineItems: [
      {
        description: "Server",
        quantity: 2,
        unit: "Monat",
        unitPrice: 1250,
        unitPriceDecimal: "12.5",
        vatRate: 19,
        lineTotal: 2500,
        categoryCode: null,
      },
    ],
    taxGroups: [{ vatRate: 19, basis: 2500, tax: 475, categoryCode: "S" }],
    totals: { subtotal: 2500, net: 2500, vatAmount: 475, total: 2975 },
    ...overrides,
  };
}

function text(overrides: Partial<ExtractedText> = {}): ExtractedText {
  return {
    invoiceNumber: "T-9",
    issueDate: null,
    dueDate: null,
    totalCents: 11900,
    currency: "EUR",
    vendorName: null,
    vendorVatId: null,
    ...overrides,
  };
}

describe("untakenAmountsReason", () => {
  it("takes the amounts of a euro invoice", () => {
    expect(untakenAmountsReason(invoice())).toBeNull();
  });

  it("refuses the amounts of a credit note and of a foreign currency", () => {
    expect(untakenAmountsReason(invoice({ isCreditNote: true }))).toMatch(/Gutschrift/);
    expect(untakenAmountsReason(invoice({ currency: "USD" }))).toMatch(/lautet auf USD/);
  });
});

describe("applyInvoiceExtract", () => {
  it("keeps the header of a credit note but leaves its amounts to the user", () => {
    const form = emptyExpenseForm();
    const before = form.items;

    applyInvoiceExtract(form, invoice({ isCreditNote: true }), vendor);

    expect(form.vendorNumber).toBe("R-1");
    expect(form.items).toBe(before);
  });

  it("copies header fields, vendor and line items into the form", () => {
    const form = emptyExpenseForm();
    applyInvoiceExtract(form, invoice(), vendor);

    expect(form.vendorId).toBe("7");
    expect(form.vendorNumber).toBe("R-1");
    expect(form.issueDateIso).toBe("2026-02-03");
    expect(form.dueDateIso).toBe("2026-02-17");
    expect(form.items).toHaveLength(1);
    expect(form.items[0]).toMatchObject({
      description: "Server",
      category: "Hosting",
      quantity: 2,
      unit: "Monat",
      unitPrice: 1250,
      priceText: "12,50",
    });
  });

  it("books the supplier's line total when the unit price has sub-cent precision", () => {
    // 1000 kWh x 0,3249 EUR = 324,90 EUR; the cent-rounded price would give 320,00.
    const form = emptyExpenseForm();
    applyInvoiceExtract(
      form,
      invoice({
        lineItems: [
          {
            description: "Strom",
            quantity: 1000,
            unit: "kWh",
            unitPrice: 32,
            unitPriceDecimal: "0.3249",
            vatRate: 19,
            lineTotal: 32490,
            categoryCode: "S",
          },
        ],
        taxGroups: [{ vatRate: 19, basis: 32490, tax: 6173, categoryCode: "S" }],
      }),
      null,
    );

    expect(form.items).toHaveLength(1);
    expect(computeLineTotal(form.items[0])).toBe(32490);
    expect(form.items[0]).toMatchObject({
      description: "Strom (1000 kWh × 0,3249 €)",
      quantity: 1,
      unit: "Pauschal",
      unitPrice: 32490,
      priceText: "324,90",
    });
  });

  it("keeps quantity and unit price when they reproduce the line total", () => {
    const form = emptyExpenseForm();
    applyInvoiceExtract(form, invoice(), null);

    expect(form.items[0]).toMatchObject({ quantity: 2, unit: "Monat", unitPrice: 1250 });
  });

  it("falls back to the VAT breakdown when a document allowance makes the lines disagree with it", () => {
    // Lines add up to 100,00 net, but a 10,00 document allowance leaves 90,00 owed.
    const form = emptyExpenseForm();
    applyInvoiceExtract(
      form,
      invoice({
        lineItems: [
          {
            description: "Beratung",
            quantity: 1,
            unit: "Pauschal",
            unitPrice: 10000,
            unitPriceDecimal: "100",
            vatRate: 19,
            lineTotal: 10000,
            categoryCode: "S",
          },
        ],
        taxGroups: [{ vatRate: 19, basis: 9000, tax: 1710, categoryCode: "S" }],
      }),
      vendor,
    );

    expect(form.items).toHaveLength(1);
    expect(form.items[0]).toMatchObject({
      description: "Rechnungsposten 19 % USt",
      category: "Hosting",
      unitPrice: 9000,
      vatRate: 19,
      priceText: "90,00",
    });
  });

  it("books one position per VAT rate when the breakdown has several", () => {
    const form = emptyExpenseForm();
    applyInvoiceExtract(
      form,
      invoice({
        taxGroups: [
          { vatRate: 7, basis: 1000, tax: 70, categoryCode: "S" },
          { vatRate: 19, basis: 2500, tax: 475, categoryCode: "S" },
        ],
      }),
      null,
    );

    expect(form.items.map((item) => [item.vatRate, item.unitPrice])).toEqual([
      [7, 1000],
      [19, 2500],
    ]);
  });

  it("keeps the lines when the invoice has no VAT breakdown to check against", () => {
    const form = emptyExpenseForm();
    applyInvoiceExtract(form, invoice({ taxGroups: [] }), null);

    expect(form.items).toHaveLength(1);
    expect(form.items[0].description).toBe("Server");
  });

  it("keeps the kind of reverse charge the supplier declared", () => {
    for (const kind of ["intra_eu", "third_country"] as const) {
      const form = emptyExpenseForm();
      applyInvoiceExtract(form, invoice({ reverseChargeType: kind }), null);
      expect(form.reverseChargeType).toBe(kind);
      expect(isReverseCharge(form)).toBe(true);
    }
  });

  it("reads an intra-EU invoice as a § 13b service until the user picks an Erwerb", () => {
    const form = emptyExpenseForm();
    applyVatTreatment(form, "eu_acquisition");
    applyInvoiceExtract(form, invoice({ reverseChargeType: "intra_eu" }), null);
    expect(vatTreatmentOf(form)).toBe("reverse_charge_eu");
  });

  it("keeps the manual line item when the invoice carries none", () => {
    const form = emptyExpenseForm();
    applyInvoiceExtract(form, invoice({ lineItems: [] }), null);
    expect(form.items).toHaveLength(1);
    expect(form.items[0].description).toBe("");
  });

  it("leaves the vendor alone when none matched", () => {
    const form = emptyExpenseForm();
    form.vendorId = "3";
    applyInvoiceExtract(form, invoice(), null);
    expect(form.vendorId).toBe("3");
  });
});

describe("commitPendingPrices", () => {
  it("parses typed price text that never saw a blur", () => {
    const row = emptyItemRow({ priceText: "12,5", unitPrice: 0 });
    commitPendingPrices([row]);
    expect(row.unitPrice).toBe(1250);
    expect(row.priceText).toBe("12,50");
  });
});

describe("applyTextExtract", () => {
  it("turns the gross total into one net lump-sum position", () => {
    const form = emptyExpenseForm();
    applyTextExtract(form, text(), vendor);

    expect(form.vendorId).toBe("7");
    expect(form.items[0]).toMatchObject({
      description: "Rechnung T-9",
      unit: "Pauschal",
      quantity: 1,
      vatRate: 19,
      unitPrice: 10000,
      priceText: "100,00",
    });
  });

  it("takes the total as net under reverse charge", () => {
    const form = emptyExpenseForm();
    form.reverseChargeType = "intra_eu";
    applyTextExtract(form, text(), null);
    expect(form.items[0]).toMatchObject({ vatRate: 0, unitPrice: 11900 });
  });

  it("does not overwrite items the user already filled in", () => {
    const form = emptyExpenseForm();
    form.items[0].unitPrice = 500;
    applyTextExtract(form, text(), null);
    expect(form.items[0].unitPrice).toBe(500);
  });

  it("ignores a missing or non-positive total", () => {
    const form = emptyExpenseForm();
    applyTextExtract(form, text({ totalCents: null }), null);
    applyTextExtract(form, text({ totalCents: 0 }), null);
    expect(form.items[0].unitPrice).toBe(0);
  });
});

describe("applyCategory", () => {
  const hosting = {
    id: 1,
    name: "Hosting",
    datevAccountSkr03: "4930",
    datevAccountSkr04: "6805",
  } as ExpenseCategory;

  it("stores category id and name but no account, since the SKR is only chosen at export", () => {
    const row = emptyItemRow();
    applyCategory(row, hosting);
    expect([row.categoryId, row.category, row.datevAccount]).toEqual([1, "Hosting", null]);
  });

  it("keeps an account the user typed", () => {
    const row = emptyItemRow({ datevAccount: "4999" });
    applyCategory(row, hosting);
    expect(row.datevAccount).toBe("4999");
  });

  it("switches to free text without touching name or account", () => {
    const row = emptyItemRow({ categoryId: 1, category: "Hosting", datevAccount: "4999" });
    applyCategory(row, undefined);
    expect([row.categoryId, row.category, row.datevAccount]).toEqual([null, "Hosting", "4999"]);
  });
});

describe("categoryChoices", () => {
  const category = (id: number, name: string, archived: boolean) => ({ id, name, archived }) as ExpenseCategory;
  const categories = [category(1, "Software", false), category(2, "Altes Abo", true), category(3, "Reisekosten", false)];

  it("offers only the active categories to an item without an archived one", () => {
    expect(categoryChoices(categories, null)).toEqual([
      { value: "1", label: "Software" },
      { value: "3", label: "Reisekosten" },
    ]);
    expect(categoryChoices(categories, 1).map((c) => c.value)).toEqual(["1", "3"]);
  });

  it("keeps the archived category an item already carries, marked as archived", () => {
    expect(categoryChoices(categories, 2)).toEqual([
      { value: "1", label: "Software" },
      { value: "2", label: "Altes Abo (archiviert)" },
      { value: "3", label: "Reisekosten" },
    ]);
  });
});

describe("item rows", () => {
  it("derives the price text from stored cents and trims text fields for saving", () => {
    const row = itemRowFromStored({
      description: "Lizenz",
      category: " Software ",
      categoryId: null,
      datevAccount: "  ",
      quantity: 1,
      unit: "Stk",
      unitPrice: 990,
      vatRate: 19,
      reverseChargeRate: 19,
    });
    expect(row.priceText).toBe("9,90");
    expect(itemInputFromRow(row)).toEqual({
      description: "Lizenz",
      category: "Software",
      categoryId: null,
      datevAccount: null,
      quantity: 1,
      unit: "Stk",
      unitPrice: 990,
      vatRate: 19,
      reverseChargeRate: 19,
    });
  });

  it("starts with the standard VAT rate, also as the rate a reverse-charge position owes", () => {
    expect(emptyItemRow().vatRate).toBe(19);
    expect(emptyItemRow({ vatRate: 0 }).vatRate).toBe(0);
    expect(emptyItemRow().reverseChargeRate).toBe(19);
  });

  it("carries the rate of a reverse-charge position from storage to saving", () => {
    const row = itemRowFromStored({
      description: "Lizenz",
      category: null,
      categoryId: null,
      datevAccount: null,
      quantity: 1,
      unit: "Stk",
      unitPrice: 990,
      vatRate: 0,
      reverseChargeRate: 7,
    });

    expect(row.reverseChargeRate).toBe(7);
    expect(itemInputFromRow(row)).toMatchObject({ vatRate: 0, reverseChargeRate: 7 });
  });
});

describe("catalogItemRow", () => {
  const software = {
    name: "Lizenz",
    descriptionDe: "",
    defaultDatevAccount: null,
    unit: "Stk",
    defaultUnitPrice: 5000,
    defaultVatRate: 7,
  } as CatalogItem;

  it("keeps the 7 % of the entry as the rate owed in reverse-charge mode, with the position at 0 %", () => {
    const row = catalogItemRow(software, null, true);
    expect([row.vatRate, row.reverseChargeRate]).toEqual([0, 7]);
  });

  it("books the rate of the entry as invoiced outside reverse charge", () => {
    expect(catalogItemRow(software, null, false).vatRate).toBe(7);
  });

  it("takes 19 % as the rate owed for any rate other than 7 %", () => {
    expect(catalogItemRow({ ...software, defaultVatRate: 0 }, null, true).reverseChargeRate).toBe(19);
  });
});

describe("vatTreatmentOf", () => {
  it("round-trips every choice through the two stored columns", () => {
    for (const { value } of EXPENSE_VAT_TREATMENT_ITEMS) {
      const form = emptyExpenseForm();
      applyVatTreatment(form, value);
      expect(vatTreatmentOf(form)).toBe(value);
    }
  });

  it("stores an Erwerb as intra-EU goods and a third-country purchase as services", () => {
    const form = emptyExpenseForm();
    applyVatTreatment(form, "eu_acquisition");
    expect([form.reverseChargeType, form.supplyKind]).toEqual(["intra_eu", "goods"]);
    applyVatTreatment(form, "reverse_charge_third_country");
    expect([form.reverseChargeType, form.supplyKind]).toEqual(["third_country", "services"]);
    applyVatTreatment(form, "invoiced");
    expect([form.reverseChargeType, form.supplyKind]).toEqual(["none", "services"]);
  });

  it("carries the invoiced 7 % rate of a position over when switching to reverse charge, any other rate becomes 19 %", () => {
    const form = emptyExpenseForm();
    form.items = [emptyItemRow({ vatRate: 7 }), emptyItemRow({ vatRate: 19 })];
    applyVatTreatment(form, "reverse_charge_eu");
    expect(form.items.map((item) => item.reverseChargeRate)).toEqual([7, 19]);
  });

  it("keeps the reverse-charge rate of a position at 0 % when switching to reverse charge", () => {
    const form = emptyExpenseForm();
    form.items = [emptyItemRow({ vatRate: 0, reverseChargeRate: 7 })];
    applyVatTreatment(form, "eu_acquisition");
    expect(form.items[0].reverseChargeRate).toBe(7);
  });

  it("keeps the rates of the positions when the kind of reverse charge changes", () => {
    const form = emptyExpenseForm();
    form.items = [emptyItemRow({ vatRate: 0, reverseChargeRate: 7 })];
    applyVatTreatment(form, "reverse_charge_eu");
    form.items[0].vatRate = 19;
    applyVatTreatment(form, "reverse_charge_third_country");
    expect(form.items[0].reverseChargeRate).toBe(7);
  });
});
