import { describe, expect, it } from "vitest";
import {
  capFlatRates,
  euerAmountsOf,
  isCapped,
  privateUseVatBaseCent,
  privateUseVatCent,
  type FlatRateEntry,
} from "./effects";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

let nextId = 1;
const entry = (overrides: Partial<FlatRateEntry> = {}): FlatRateEntry => ({
  id: nextId++,
  type: "home_office_day",
  entryDate: at(2026, 6, 30),
  amountCent: 60_000,
  allowanceCent: null,
  quantity: 1,
  listPriceCent: null,
  listPricePercent: null,
  vatBaseCent: null,
  isKleinunternehmer: false,
  ...overrides,
});

describe("capFlatRates", () => {
  it("counts the Tagespauschale up to 1.260 € a year in date order, the crossing entry in part", () => {
    const counted = capFlatRates([
      entry({ entryDate: at(2026, 12, 31) }),
      entry({ entryDate: at(2026, 3, 31) }),
      entry({ entryDate: at(2026, 6, 30) }),
    ]);

    expect(counted.map((e) => e.countedCent)).toEqual([60_000, 60_000, 6_000]);
    expect(isCapped(counted)).toBe(true);
  });

  it("caps each year and each capped type on its own", () => {
    const counted = capFlatRates([
      entry({ amountCent: 126_000 }),
      entry({ amountCent: 126_000, entryDate: at(2025, 6, 30) }),
      entry({ type: "study_annual", amountCent: 126_000 }),
    ]);

    expect(counted.map((e) => e.countedCent)).toEqual([126_000, 126_000, 126_000]);
    expect(isCapped(counted)).toBe(false);
  });

  it("leaves uncapped types alone", () => {
    expect(capFlatRates([entry({ type: "commute", amountCent: 500_000 })])[0].countedCent).toBe(500_000);
  });
});

describe("private use of the company car", () => {
  it("owes 19 % on 80 % of the value, nothing as Kleinunternehmer", () => {
    expect([privateUseVatBaseCent(entry({ amountCent: 48_000 })), privateUseVatCent(entry({ amountCent: 48_000 }))]).toEqual([
      38_400, 7_296,
    ]);
    expect(privateUseVatCent(entry({ amountCent: 48_000, isKleinunternehmer: true }))).toBe(0);
  });

  it("bases the VAT of an electric or hybrid car on the full list price (UStAE 15.23 Abs. 5)", () => {
    // 40.000 € list price, a quarter for income tax: 1 % of 10.000 € × 12 = 1.200 €; for VAT 1 % of 40.000 € × 12.
    const electric = entry({ type: "company_car_private_use", quantity: 12, listPriceCent: 4_000_000, listPricePercent: 25, amountCent: 120_000 });
    expect(privateUseVatBaseCent(electric)).toBe(384_000);
    expect(privateUseVatCent(electric)).toBe(72_960);
    expect(euerAmountsOf(capFlatRates([electric])[0])).toEqual([
      { kz: "106", cents: 120_000 },
      { kz: "140", cents: 72_960 },
      { kz: "122", cents: 192_960 },
    ]);
  });
});

describe("private use of an asset", () => {
  it("takes the saved VAT base, nothing as Kleinunternehmer, and books Kz 108", () => {
    const notebook = entry({ type: "asset_private_use", quantity: 20, amountCent: 11_111, vatBaseCent: 6_667 });

    expect([privateUseVatBaseCent(notebook), privateUseVatCent(notebook)]).toEqual([6_667, 1_267]);
    expect(privateUseVatCent({ ...notebook, isKleinunternehmer: true })).toBe(0);
    expect(euerAmountsOf(capFlatRates([notebook])[0])).toEqual([
      { kz: "108", cents: 11_111 },
      { kz: "140", cents: 1_267 },
      { kz: "122", cents: 12_378 },
    ]);
  });
});

describe("euerAmountsOf", () => {
  const counted = (e: FlatRateEntry) => capFlatRates([e])[0];

  it("books a Pauschale as expense and as Einlage", () => {
    const meal = counted(entry({ type: "meals_full", amountCent: 2_800 }));
    expect(euerAmountsOf(meal)).toEqual([
      { kz: "171", cents: 2_800 },
      { kz: "123", cents: 2_800 },
    ]);  });

  it("books the private use as income with its VAT and as Entnahme", () => {
    const use = counted(entry({ type: "company_car_private_use", amountCent: 48_000 }));
    expect(euerAmountsOf(use)).toEqual([
      { kz: "106", cents: 48_000 },
      { kz: "140", cents: 7_296 },
      { kz: "122", cents: 55_296 },
    ]);  });

  it("books the trips with the company car as reduction and Entfernungspauschale", () => {
    const trips = counted(entry({ type: "company_car_commute", amountCent: 21_600, allowanceCent: 16_720 }));
    expect(euerAmountsOf(trips)).toEqual([
      { kz: "142", cents: 21_600 },
      { kz: "176", cents: 16_720 },
    ]);  });

  it("books nothing for an entry beyond the Höchstbetrag", () => {
    const [, beyond] = capFlatRates([entry({ amountCent: 126_000 }), entry({ entryDate: at(2026, 12, 31) })]);
    expect(euerAmountsOf(beyond)).toEqual([]);
  });
});
