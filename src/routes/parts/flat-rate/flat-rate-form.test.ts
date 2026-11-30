import { describe, expect, it } from "vitest";
import { ratesFor } from "$lib/flat-rates/rules";
import { commuteRateText, describeAmount, emptyFlatRateForm, inputFromForm } from "./flat-rate-form";

/** Intl puts a non-breaking space before the euro sign. */
const plain = (text: string | null) => text?.replace(/\u00a0/g, " ") ?? null;

const form = (overrides: Partial<ReturnType<typeof emptyFlatRateForm>>) => ({ ...emptyFlatRateForm("2026-03-31"), ...overrides });

describe("inputFromForm", () => {
  it("takes whole numbers only, so a typed fraction is reported at the field", () => {
    expect(inputFromForm(form({ quantity: "12" })).quantity).toBe(12);
    expect(inputFromForm(form({ quantity: "1,5" })).quantity).toBe(0);
    expect(inputFromForm(form({ distanceKm: "abc" })).distanceKm).toBeNull();
  });

  it("reads the list price in euros", () => {
    expect(inputFromForm(form({ listPriceText: "40.050,00" })).listPriceCent).toBe(4_005_000);
  });
});

describe("describeAmount", () => {
  it("explains a Pauschale with its count and rate", () => {
    expect(plain(describeAmount(inputFromForm(form({ quantity: "12" }))))).toBe("12 Tage × 6,00 €");
  });

  it("explains the trips with the company car with the allowance it subtracts", () => {
    const text = describeAmount(
      inputFromForm(form({ type: "company_car_commute", quantity: "6", distanceKm: "15", listPriceText: "40000", workDays: "110" })),
    );
    expect(plain(text)).toBe("0,03 % von 40.000,00 € × 15 km × 6 Monate, abzüglich Entfernungspauschale 627,00 € (110 Tage)");
  });

  it("returns null while the entry is incomplete", () => {
    expect(describeAmount(inputFromForm(form({ type: "commute", quantity: "10" })))).toBeNull();
  });
});

describe("commuteRateText", () => {
  it("names one rate in 2026 and both in 2025", () => {
    expect(plain(commuteRateText(ratesFor(2026).rates))).toBe("0,38 € je km");
    expect(plain(commuteRateText(ratesFor(2025).rates))).toBe("0,30 € je km für die ersten 20 km, 0,38 € ab dem 21.");
  });
});
