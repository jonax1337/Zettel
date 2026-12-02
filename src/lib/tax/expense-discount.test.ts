import { describe, expect, it } from "vitest";
import { EUER_KZ } from "$lib/reports/euer-form";
import { discountInputVatCent, restLooksLikeDiscount, splitDiscount } from "./expense-discount";

const item = (lineTotal: number, vatRate: number, euerKz: string | null = null) => ({ lineTotal, vatRate, euerKz });

describe("splitDiscount", () => {
  it("takes the VAT share of a discount on a 19 % expense", () => {
    // 2 % of 119,00 € gross: 2,38 € gross, of which 0,38 € Vorsteuer.
    const shares = splitDiscount([item(10_000, 19)], 238, false);

    expect(shares).toEqual([{ vatRate: 19, grossCent: 238, inputVatCent: 38 }]);
    expect(discountInputVatCent(shares)).toBe(38);
  });

  it("splits over the VAT rates by their gross amounts, the parts adding up to the discount", () => {
    // 119,00 € at 19 % and 107,00 € at 7 %; 2 % of 226,00 € is 4,52 €.
    const shares = splitDiscount([item(10_000, 19), item(10_000, 7)], 452, false);

    expect(shares).toEqual([
      { vatRate: 19, grossCent: 238, inputVatCent: 38 },
      { vatRate: 7, grossCent: 214, inputVatCent: 14 },
    ]);
    expect(shares.reduce((sum, s) => sum + s.grossCent, 0)).toBe(452);
  });

  it("rounds the parts so they never add up to more than the discount", () => {
    // Two equal gross groups halve 1 cent; both halves would round up.
    const shares = splitDiscount([item(10_000, 19), item(11_900, 0)], 1, false);

    expect(shares).toEqual([{ vatRate: 0, grossCent: 1, inputVatCent: 0 }]);
  });

  it("takes back no Vorsteuer for an expense from the time as Kleinunternehmer", () => {
    const shares = splitDiscount([item(10_000, 19), item(10_000, 7)], 452, true);

    expect(shares).toEqual([{ vatRate: 0, grossCent: 452, inputVatCent: 0 }]);
  });

  it("takes back no Vorsteuer for positions whose Vorsteuer § 15 Abs. 1a UStG bars", () => {
    const shares = splitDiscount([item(10_000, 19), item(10_000, 19, EUER_KZ.giftsNondeductible)], 476, false);

    expect(shares).toEqual([
      { vatRate: 19, grossCent: 238, inputVatCent: 38 },
      { vatRate: 0, grossCent: 238, inputVatCent: 0 },
    ]);
  });

  it("keeps the Vorsteuer of Bewirtung, which stays deductible", () => {
    expect(discountInputVatCent(splitDiscount([item(10_000, 19, EUER_KZ.entertainment)], 238, false))).toBe(38);
  });
});

describe("restLooksLikeDiscount", () => {
  it.each([
    [238, 11_900, true],
    [357, 11_900, true],
    [358, 11_900, false],
    [0, 11_900, false],
  ])("a rest of %i on %i is %s", (rest, total, expected) => {
    expect(restLooksLikeDiscount(rest, total)).toBe(expected);
  });
});
