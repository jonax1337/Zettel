import { describe, expect, it } from "vitest";
import type { AssetRecord } from "$lib/db/assets";
import {
  defaultDisposalVatRate,
  emptyAssetForm,
  formFromAsset,
  formFromPurchase,
  inputFromForm,
  methodShortLabel,
  scheduleRows,
} from "./asset-form";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

describe("inputFromForm", () => {
  it("reads euro texts and the useful life", () => {
    const input = inputFromForm({ ...emptyAssetForm("2026-03-15"), name: "Laptop", costText: "1.200,00", usefulLifeYears: "3" });
    expect(input).toMatchObject({ name: "Laptop", acquiredOn: day(2026, 3, 15), costCent: 120_000, usefulLifeYears: 3, buildingRateBp: null });
  });

  it("reads the building rate in per cent for buildings only", () => {
    const form = { ...emptyAssetForm("2026-03-15"), group: "building" as const, method: "building" as const, buildingRateText: "2,5" };
    expect(inputFromForm(form).buildingRateBp).toBe(250);
    expect(inputFromForm({ ...form, buildingRateText: "3 %" }).buildingRateBp).toBeNull();
  });

  it("maps the § 7g fields onto the year of purchase and the years after it", () => {
    const input = inputFromForm({ ...emptyAssetForm("2026-01-15"), specialTexts: ["4.000,00", "", "1.000", "", ""] });
    expect(input.specialDepreciation).toEqual([
      { year: 2026, amountCent: 400_000 },
      { year: 2028, amountCent: 100_000 },
    ]);
  });

  it("falls back to the group's first method when the chosen one does not fit", () => {
    expect(inputFromForm({ ...emptyAssetForm("2026-01-15"), group: "land", method: "linear" }).method).toBe("none");
  });

  it("leaves the disposal out until it is ticked", () => {
    const form = { ...emptyAssetForm("2026-01-15"), proceedsText: "500" };
    expect(inputFromForm(form)).toMatchObject({ disposedOn: null, disposalKind: null, disposalProceedsCent: null });
    expect(inputFromForm({ ...form, disposed: true, disposedIso: "2026-06-10" })).toMatchObject({
      disposedOn: day(2026, 6, 10),
      disposalKind: "sale",
      disposalProceedsCent: 50_000,
      disposalVatRate: 19,
    });
  });
});

describe("formFromAsset", () => {
  it("round-trips a saved asset", () => {
    const record: AssetRecord = {
      id: 3,
      name: "Maschine",
      group: "other",
      method: "degressive",
      acquiredOn: day(2025, 8, 1),
      contributed: false,
      costCent: 1_000_000,
      includedVatCent: 0,
      usefulLifeYears: 10,
      buildingRateBp: null,
      drive: null,
      specialDepreciation: [{ year: 2026, amountCent: 50_000 }],
      expenseId: 9,
      disposedOn: null,
      disposalKind: null,
      disposalProceedsCent: null,
      disposalVatRate: null,
      notes: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const { createdAt, updatedAt, id, ...input } = record;
    void [createdAt, updatedAt, id];
    expect(inputFromForm(formFromAsset(record, "2026-11-30"))).toEqual({ ...input, notes: "" });
  });
});

describe("formFromPurchase", () => {
  it("takes the position's net amount, or the gross one with the VAT noted for a Kleinunternehmer", () => {
    const base = emptyAssetForm("2026-11-30");
    const purchase = { description: "Notebook", lineTotal: 100_000, vatRate: 19 };
    const expense = { id: 4, issueDate: day(2026, 2, 3), isReverseCharge: false, isKleinunternehmer: false };
    expect(formFromPurchase(base, purchase, expense)).toMatchObject({ name: "Notebook", acquiredIso: "2026-02-03", costText: "1000,00", includedVatText: "", expenseId: 4 });
    expect(formFromPurchase(base, purchase, { ...expense, isKleinunternehmer: true })).toMatchObject({ costText: "1190,00", includedVatText: "190,00" });
  });
});

describe("scheduleRows", () => {
  it("lists the years until the asset is written off", () => {
    const input = inputFromForm({ ...emptyAssetForm("2025-03-15"), name: "Laptop", costText: "1200", usefulLifeYears: "3" });
    expect(scheduleRows(input, 2026).map((r) => [r.year, r.afaCent, r.endBookCent])).toEqual([
      [2025, 33_333, 86_667],
      [2026, 40_000, 46_667],
      [2027, 40_000, 6_667],
      [2028, 6_667, 0],
    ]);
  });

  it("stops in the year of an immediate write-off", () => {
    const input = inputFromForm({ ...emptyAssetForm("2026-03-10"), name: "Notebook", costText: "1785", method: "immediate" });
    expect(scheduleRows(input, 2026).map((r) => r.year)).toEqual([2026]);
  });

  it("shows land up to the current year", () => {
    const input = inputFromForm({ ...emptyAssetForm("2024-05-01"), name: "Grundstück", group: "land", costText: "50000" });
    expect(scheduleRows(input, 2026).map((r) => [r.year, r.endBookCent])).toEqual([
      [2024, 5_000_000],
      [2025, 5_000_000],
      [2026, 5_000_000],
    ]);
  });
});

describe("methodShortLabel", () => {
  it("names the method briefly, with the useful life or the rate", () => {
    expect(methodShortLabel({ method: "linear", usefulLifeYears: 6, buildingRateBp: null })).toBe("Linear, 6 Jahre");
    expect(methodShortLabel({ method: "degressive", usefulLifeYears: 1, buildingRateBp: null })).toBe("Degressiv, 1 Jahr");
    expect(methodShortLabel({ method: "building", usefulLifeYears: null, buildingRateBp: 250 })).toBe("Gebäude, 2,5 %");
    expect(methodShortLabel({ method: "gwg", usefulLifeYears: null, buildingRateBp: null })).toBe("GWG");
  });
});

describe("defaultDisposalVatRate", () => {
  const form = emptyAssetForm("2026-01-01");

  it("sells movable assets with 19 % and land and buildings without", () => {
    expect(defaultDisposalVatRate({ ...form, disposalKind: "sale" })).toBe("19");
    expect(defaultDisposalVatRate({ ...form, group: "land", disposalKind: "sale" })).toBe("0");
    expect(defaultDisposalVatRate({ ...form, group: "office_building", disposalKind: "sale" })).toBe("0");
  });

  it("taxes a withdrawal only when the purchase allowed input VAT deduction", () => {
    expect(defaultDisposalVatRate({ ...form, disposalKind: "withdrawal" })).toBe("19");
    expect(defaultDisposalVatRate({ ...form, disposalKind: "withdrawal", includedVatText: "76,00" })).toBe("0");
    expect(defaultDisposalVatRate({ ...form, disposalKind: "withdrawal", contributed: true })).toBe("0");
    expect(defaultDisposalVatRate({ ...form, disposalKind: "sale", includedVatText: "76,00" })).toBe("19");
  });
});
