import { describe, expect, it } from "vitest";
import {
  capFlatRates,
  euerAmountsOf,
  isCapped,
  privateUseVatBaseCent,
  privateUseVatCent,
  profitEffectCent,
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
});

describe("euerAmountsOf and profitEffectCent", () => {
  const counted = (e: FlatRateEntry) => capFlatRates([e])[0];

  it("books a Pauschale as expense and as Einlage", () => {
    const meal = counted(entry({ type: "meals_full", amountCent: 2_800 }));
    expect(euerAmountsOf(meal)).toEqual([
      { kz: "171", cents: 2_800 },
      { kz: "123", cents: 2_800 },
    ]);
    expect(profitEffectCent(meal)).toBe(-2_800);
  });

  it("books the private use as income with its VAT and as Entnahme", () => {
    const use = counted(entry({ type: "company_car_private_use", amountCent: 48_000 }));
    expect(euerAmountsOf(use)).toEqual([
      { kz: "106", cents: 48_000 },
      { kz: "140", cents: 7_296 },
      { kz: "122", cents: 55_296 },
    ]);
    expect(profitEffectCent(use)).toBe(48_000);
  });

  it("books the trips with the company car as reduction and Entfernungspauschale", () => {
    const trips = counted(entry({ type: "company_car_commute", amountCent: 21_600, allowanceCent: 16_720 }));
    expect(euerAmountsOf(trips)).toEqual([
      { kz: "142", cents: 21_600 },
      { kz: "176", cents: 16_720 },
    ]);
    expect(profitEffectCent(trips)).toBe(21_600 - 16_720);
  });

  it("books nothing for an entry beyond the Höchstbetrag", () => {
    const [, beyond] = capFlatRates([entry({ amountCent: 126_000 }), entry({ entryDate: at(2026, 12, 31) })]);
    expect([euerAmountsOf(beyond), profitEffectCent(beyond)]).toEqual([[], 0]);
  });
});
