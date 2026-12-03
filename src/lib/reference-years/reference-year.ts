/**
 * The hand-calculated reference years (docs/reference-years.md) as a user enters them: the settings,
 * then every Geschäftsvorfall through the same db layer the screens use, with the dates of the JSON.
 * The amounts come from the JSON only; `reference-years.test.ts` compares the reports with `expected`.
 */
import { createAsset } from "$lib/db/assets";
import { createCategory, listCategories } from "$lib/db/expense-categories";
import { addExpenseDiscount, getExpenseDiscount } from "$lib/db/expense-discounts";
import { addExpensePayment } from "$lib/db/expense-payments";
import { createExpense, getExpense, type ExpenseItemInput } from "$lib/db/expenses";
import { createFlatRate, getFlatRate } from "$lib/db/flat-rates";
import { addPayment } from "$lib/db/invoice-payments";
import { createCreditNoteFromInvoice, createInvoice, getInvoice, issueInvoice, updateInvoice } from "$lib/db/invoices";
import { setInitialKleinunternehmerStatus } from "$lib/db/kleinunternehmer";
import { createCustomer, createVendor, loadSettings, saveSettings } from "$lib/db/queries";
import type { AssetGroup, AssetMethod, FlatRateType, Settings, TaxType, TransactionKind } from "$lib/db/schema";
import { createTransaction } from "$lib/db/transactions";
import { FIXED_ASSET_KZ } from "$lib/reports/euer-form";
import type { ReverseChargeRate } from "$lib/tax/reverse-charge";
import { toUnix } from "$lib/utils/date";
import { STANDARD_VAT_RATE } from "$lib/utils/vat";

type ReverseCharge = "none" | "intra_eu";
type SupplyKind = "goods" | "services";
type Payment = { date: string; amountCent: number };
type Party = { name: string; country: string; vatId?: string };
type Item = { description: string; quantity: number; unitPriceCent: number; vatRate: number };

type DocumentEvent = {
  id: string;
  issueDate: string;
  reverseCharge: ReverseCharge;
  supplyKind: SupplyKind;
  netCent: number;
  vatCent: number;
  grossCent: number;
  payments: Payment[];
};

export type InvoiceEvent = DocumentEvent & {
  kind: "invoice";
  customer: Party;
  items: Item[];
  deliveryDate?: string;
  servicePeriod?: { start: string; end: string };
};

/** Amounts and the refund carry the sign of the Beleg: negative. */
export type CreditNoteEvent = DocumentEvent & { kind: "credit_note"; correctsEventId: string; items: Item[] };

/**
 * `euerKz` is the Kennzahl of the category; "AV" is the fixed-asset category, "175/165" the Bewirtung.
 * `reverseChargeRate` is the rate of a § 13b purchase or Erwerb, 19 unless the item says 7.
 */
export type ExpenseEvent = DocumentEvent & {
  kind: "expense";
  vendor: Party;
  items: (Item & { euerKz: string; reverseChargeRate?: ReverseChargeRate })[];
  discount?: { date: string; amountCent: number };
  asset?: {
    name: string;
    group: AssetGroup;
    method: AssetMethod;
    acquiredOn: string;
    costCent: number;
    includedVatCent: number;
    usefulLifeYears: number | null;
  };
};

export type TransactionEvent = {
  id: string;
  kind: "transaction";
  type: TransactionKind;
  paidAt: string;
  amountCent: number;
  taxType?: TaxType;
  periodYear?: number;
  periodQuarter?: number | null;
  booksInPriorYear?: boolean;
};

export type FlatRateEvent = { id: string; kind: "flat_rate"; type: FlatRateType; entryDate: string; quantity: number; amountCent: number };

/** A Nutzungsentnahme of a fixed asset (B-12); Zettel has no input for it. */
export type PrivateUseEvent = { id: string; kind: "private_use"; entryDate: string; amountCent: number };

export type ReferenceEvent = InvoiceEvent | CreditNoteEvent | ExpenseEvent | TransactionEvent | FlatRateEvent | PrivateUseEvent;

export type Mandant = "A" | "B";

export type ReferenceYear = {
  mandant: Mandant;
  year: number;
  settings: {
    legalForm: Settings["legalForm"];
    kleinunternehmer: boolean;
    vatAccounting: Settings["vatAccounting"];
    vatFilingPeriod: Settings["vatFilingPeriod"];
    vatDeadlineExtension: boolean;
    vatId: string | null;
    /** The Gesamtumsatz of the year before, which the § 19 check reads. */
    previousYear: { gesamtumsatzCent: number };
  };
  events: ReferenceEvent[];
  expected: {
    euerGeneral: Record<string, number>;
    euer: Record<string, number>;
    aveur: { zeile: number; kz: string; cents: number }[];
    ustva: Record<string, Record<string, number>>;
    vatReturn: Record<string, number>;
    zm: Record<string, { country: string; vatId: string; amountEuro: number; kind: string }[]>;
    kleinunternehmer?: Record<string, number | boolean>;
  };
  alternatives: { path: string; value: number | null; assumption: string }[];
};

/**
 * What Zettel cannot do yet. An event entry lowers each listed field of `expected` by the event's amount;
 * a field entry is a Kennzahl Zettel does not fill. The test asserts exactly that, so closing a gap makes
 * it fail until the entry goes.
 */
export type KnownGap =
  | { mandant: Mandant; eventId: string; reason: string; lowers: string[] }
  | { mandant: Mandant; field: string; reason: string };

export const KNOWN_GAPS: KnownGap[] = [
  {
    mandant: "B",
    eventId: "B-12",
    reason:
      "Nutzungsentnahme eines Anlageguts (20 % private Nutzung des Notebooks): Zettel kennt Nutzungsentnahmen nur für den Firmenwagen (Pauschale company_car_private_use), Anlagegüter haben kein Feld für einen privaten Anteil, und Kz 108 fehlt in der Anlage EÜR.",
    lowers: ["euer.108", "euer.159", "euer.290", "euer.293", "euer.219", "euer.122"],
  },
  {
    mandant: "B",
    field: "ustva.Q2.48",
    reason:
      "Zettel füllt Kz 48 (Umsätze nach § 19 Abs. 1 UStG) in der Voranmeldung eines Kleinunternehmers nicht aus, auch wenn er sie wegen § 13b abgeben muss (§ 18 Abs. 4a UStG); die UStVA sagt das und verweist auf Mein ELSTER.",
  },
  {
    mandant: "B",
    field: "vatReturn.236",
    reason:
      "Zettel trägt die steuerfreien Umsätze nach § 19 Abs. 1 UStG (Kz 236, Zeile 48) nicht in die Umsatzsteuererklärung ein, weder im Wechseljahr noch in einem Jahr ganz unter § 19, für das die Erklärung wegen § 13b fällig ist; die Erklärung sagt das in beiden Fällen als Hinweis.",
  },
];

const day = (isoDate: string): number => {
  const [year, month, date] = isoDate.split("-").map(Number);
  return toUnix(new Date(year, month - 1, date));
};

const DUE_DAYS = 14;
const SECONDS_PER_DAY = 86_400;

/** The stored totals of a Beleg, keyed `<event id>.<net|vat|gross>`, to compare with the event's own. */
export type StoredTotals = Record<string, number>;

async function applySettings(settings: ReferenceYear["settings"]): Promise<void> {
  if (!(await setInitialKleinunternehmerStatus(settings.kleinunternehmer))) {
    throw new Error("Der Kleinunternehmer-Status lässt sich nur vor dem ersten Beleg festlegen.");
  }
  await saveSettings({
    ...(await loadSettings()),
    legalForm: settings.legalForm,
    vatAccounting: settings.vatAccounting,
    vatFilingPeriod: settings.vatFilingPeriod,
    vatDeadlineExtension: settings.vatDeadlineExtension,
    vatId: settings.vatId,
  });
}

/** Customers and vendors by name, each created once, as the pickers offer them. */
class Parties {
  private readonly customers = new Map<string, number>();
  private readonly vendors = new Map<string, number>();

  async customer(party: Party): Promise<number> {
    const known = this.customers.get(party.name);
    if (known !== undefined) return known;
    const id = await createCustomer({ ...address(party), email: null, phone: null, vatId: party.vatId ?? null, notes: null });
    this.customers.set(party.name, id);
    return id;
  }

  async vendor(party: Party): Promise<number> {
    const known = this.vendors.get(party.name);
    if (known !== undefined) return known;
    const id = await createVendor({
      ...address(party),
      email: null,
      phone: null,
      vatId: party.vatId ?? null,
      bankName: null,
      bankIban: null,
      bankBic: null,
      defaultCategory: null,
      notes: null,
    });
    this.vendors.set(party.name, id);
    return id;
  }
}

function address(party: Party) {
  return { name: party.name, contactPerson: null, street: "", postalCode: "", city: "", country: party.country };
}

const BEWIRTUNG_KZ = "175/165";

/**
 * The category a user picks for the Kennzahl: one that maps onto it, or a new one under Einstellungen →
 * Ausgabenkategorien where none does (Steuerberatung, Kz 194, has no built-in category).
 */
async function categoryFor(euerKz: string): Promise<{ id: number; name: string }> {
  const kz = euerKz === BEWIRTUNG_KZ ? "175" : euerKz;
  const existing = (await listCategories()).find((c) => c.euerKz === kz);
  if (existing) return existing;
  const name = `Kategorie Kz ${kz}`;
  const id = await createCategory({ name, datevAccountSkr03: null, datevAccountSkr04: null, euerKz: kz });
  return { id, name };
}

function storeTotals(stored: StoredTotals, id: string, totals: { subtotal: number; vatAmount: number; total: number }): void {
  stored[`${id}.net`] = totals.subtotal;
  stored[`${id}.vat`] = totals.vatAmount;
  stored[`${id}.gross`] = totals.total;
}

function invoiceItems(items: Item[]) {
  return items.map((item) => ({
    description: item.description,
    quantity: item.quantity,
    unit: "Stk",
    unitPrice: Math.abs(item.unitPriceCent),
    vatRate: item.vatRate,
  }));
}

async function enterInvoice(event: InvoiceEvent, parties: Parties): Promise<number> {
  const issueDate = day(event.issueDate);
  const id = await createInvoice({
    customerId: await parties.customer(event.customer),
    issueDate,
    deliveryDate: event.deliveryDate ? day(event.deliveryDate) : null,
    servicePeriodStart: event.servicePeriod ? day(event.servicePeriod.start) : null,
    servicePeriodEnd: event.servicePeriod ? day(event.servicePeriod.end) : null,
    dueDate: issueDate + DUE_DAYS * SECONDS_PER_DAY,
    notes: null,
    paymentTerms: null,
    reverseChargeType: event.reverseCharge,
    supplyKind: event.supplyKind,
    items: invoiceItems(event.items),
  });
  await issueInvoice(id, issueDate);
  return id;
}

/** "Stornorechnung erstellen" on the original, the draft's position set to the partial amount, then issued. */
async function enterCreditNote(event: CreditNoteEvent, originalId: number): Promise<number> {
  const id = await createCreditNoteFromInvoice(originalId);
  const draft = await getInvoice(id);
  if (!draft) throw new Error(`Stornorechnung zu ${event.correctsEventId} fehlt.`);
  const issueDate = day(event.issueDate);
  await updateInvoice(id, {
    customerId: draft.invoice.customerId,
    issueDate,
    deliveryDate: draft.invoice.deliveryDate,
    dueDate: issueDate,
    notes: draft.invoice.notes,
    paymentTerms: null,
    reverseChargeType: event.reverseCharge,
    supplyKind: event.supplyKind,
    items: invoiceItems(event.items),
  });
  await issueInvoice(id, issueDate);
  return id;
}

async function enterInvoicePayments(invoiceId: number, payments: Payment[]): Promise<void> {
  for (const payment of payments) {
    // A refund on a credit note is entered as a positive payment of the credit note.
    await addPayment({ invoiceId, paidAt: day(payment.date), amountCent: Math.abs(payment.amountCent) });
  }
}

/**
 * An asset is entered for the category "Anlagegut" only. A GWG with its own category (A-18, Kz 132) is
 * written off through that category; an asset for it as well would count the purchase twice.
 */
async function enterExpense(event: ExpenseEvent, parties: Parties, stored: StoredTotals): Promise<void> {
  const items: ExpenseItemInput[] = [];
  for (const item of event.items) {
    const category = await categoryFor(item.euerKz);
    items.push({
      description: item.description,
      category: category.name,
      categoryId: category.id,
      datevAccount: null,
      quantity: item.quantity,
      unit: "Stk",
      unitPrice: item.unitPriceCent,
      vatRate: item.vatRate,
      reverseChargeRate: item.reverseChargeRate ?? STANDARD_VAT_RATE,
    });
  }
  const id = await createExpense({
    number: null,
    vendorId: await parties.vendor(event.vendor),
    issueDate: day(event.issueDate),
    dueDate: null,
    notes: null,
    reverseChargeType: event.reverseCharge,
    supplyKind: event.supplyKind,
    pdfPath: null,
    items,
  });
  const created = await getExpense(id);
  if (!created) throw new Error(`Ausgabe ${event.id} fehlt.`);
  storeTotals(stored, event.id, created.expense);

  if (event.asset && event.items.some((item) => item.euerKz === FIXED_ASSET_KZ)) {
    await createAsset({
      name: event.asset.name,
      group: event.asset.group,
      method: event.asset.method,
      acquiredOn: day(event.asset.acquiredOn),
      contributed: false,
      costCent: event.asset.costCent,
      includedVatCent: event.asset.includedVatCent,
      usefulLifeYears: event.asset.usefulLifeYears,
      buildingRateBp: null,
      drive: null,
      specialDepreciation: [],
      expenseId: id,
      disposedOn: null,
      disposalKind: null,
      disposalProceedsCent: null,
      disposalVatRate: null,
      notes: null,
    });
  }
  for (const payment of event.payments) {
    await addExpensePayment({ expenseId: id, paidAt: day(payment.date), amountCent: payment.amountCent });
  }
  if (event.discount) {
    // Zettel books the rest still open as the Skonto; the stored amount is compared with the event's.
    await addExpenseDiscount(id, day(event.discount.date));
    stored[`${event.id}.discount`] = (await getExpenseDiscount(id))?.amountCent ?? 0;
  }
}

/**
 * The Gesamtumsatz of the year before, which a Kleinunternehmer's § 19 check reads from that year's payments: one
 * other income without VAT on 31 December, the way a user who starts with Zettel in the new year can enter it.
 */
async function enterPreviousYearTurnover({ year, settings }: ReferenceYear): Promise<void> {
  const previousYear = year - 1;
  await createTransaction({
    kind: "income",
    paidAt: day(`${previousYear}-12-31`),
    amountCent: settings.previousYear.gesamtumsatzCent,
    vatRate: 0,
    categoryId: null,
    taxType: null,
    periodYear: null,
    periodQuarter: null,
    booksInPriorYear: false,
    paymentMethod: "bank",
    counterparty: null,
    description: `Gesamtumsatz ${previousYear}`,
    notes: null,
    pdfPath: null,
  });
}

/** `paidFromPrivateAccount` has no field in Zettel: income tax stays out of the EÜR either way. */
async function enterTransaction(event: TransactionEvent): Promise<void> {
  await createTransaction({
    kind: event.type,
    paidAt: day(event.paidAt),
    amountCent: event.amountCent,
    vatRate: 0,
    categoryId: null,
    taxType: event.taxType ?? null,
    periodYear: event.periodYear ?? null,
    periodQuarter: event.periodQuarter ?? null,
    booksInPriorYear: event.booksInPriorYear ?? false,
    paymentMethod: "bank",
    counterparty: null,
    description: event.id,
    notes: null,
    pdfPath: null,
  });
}

async function enterFlatRate(event: FlatRateEvent, stored: StoredTotals): Promise<void> {
  const id = await createFlatRate({
    type: event.type,
    entryDate: day(event.entryDate),
    quantity: event.quantity,
    distanceKm: null,
    listPriceCent: null,
    listPricePercent: null,
    workDays: null,
    description: event.id,
    notes: null,
  });
  stored[`${event.id}.amount`] = (await getFlatRate(id))?.amountCent ?? 0;
}

function originalOf(event: CreditNoteEvent, invoiceIds: Map<string, number>): number {
  const id = invoiceIds.get(event.correctsEventId);
  if (id === undefined) throw new Error(`${event.id} storniert ${event.correctsEventId}, das vorher nicht erfasst wurde.`);
  return id;
}

function isKnownGap(mandant: Mandant, eventId: string): boolean {
  return KNOWN_GAPS.some((gap) => gap.mandant === mandant && "eventId" in gap && gap.eventId === eventId);
}

/**
 * Applies the settings and enters every event in the order of the JSON. Returns the totals Zettel stored
 * for each Beleg, Skonto and Pauschale, which must equal the event's own.
 */
export async function seedReferenceYear(reference: ReferenceYear): Promise<StoredTotals> {
  await applySettings(reference.settings);
  if (reference.settings.kleinunternehmer) await enterPreviousYearTurnover(reference);
  const parties = new Parties();
  const invoiceIds = new Map<string, number>();
  const stored: StoredTotals = {};

  for (const event of reference.events) {
    switch (event.kind) {
      case "invoice":
      case "credit_note": {
        const id =
          event.kind === "invoice"
            ? await enterInvoice(event, parties)
            : await enterCreditNote(event, originalOf(event, invoiceIds));
        invoiceIds.set(event.id, id);
        const entered = await getInvoice(id);
        if (!entered) throw new Error(`Rechnung ${event.id} fehlt.`);
        storeTotals(stored, event.id, entered.invoice);
        await enterInvoicePayments(id, event.payments);
        break;
      }
      case "expense":
        await enterExpense(event, parties, stored);
        break;
      case "transaction":
        await enterTransaction(event);
        break;
      case "flat_rate":
        await enterFlatRate(event, stored);
        break;
      default:
        if (!isKnownGap(reference.mandant, event.id)) throw new Error(`${event.id}: Ereignisart ${event.kind} lässt sich nicht erfassen.`);
    }
  }
  return stored;
}
