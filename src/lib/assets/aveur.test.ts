import { describe, expect, it } from "vitest";
import { assetEuerAmounts, aveurSections, disposalVatBase, mixesPoolAndGwg, vehicleAfa, type ReportAsset } from "./aveur";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;
const endOf = (y: number) => day(y + 1, 1, 1) - 1;

let nextId = 1;
function asset(over: Partial<ReportAsset>): ReportAsset {
  return {
    id: nextId++,
    name: "Gut",
    group: "other",
    method: "linear",
    acquiredOn: day(2026, 1, 10),
    contributed: false,
    costCent: 120_000,
    includedVatCent: 0,
    usefulLifeYears: 3,
    buildingRateBp: null,
    drive: null,
    specialDepreciation: [],
    expenseId: null,
    disposedOn: null,
    disposalKind: null,
    disposalProceedsCent: null,
    disposalVatRate: null,
    notes: null,
    disposalIsKleinunternehmer: false,
    ...over,
  };
}

const rows = (sections: ReturnType<typeof aveurSections>) =>
  Object.fromEntries(sections.flatMap((s) => s.rows.map((r) => [r.kz, r.text ?? r.amountCent])));

describe("aveurSections", () => {
  it("sums each group like the form and carries the movables to Kz 490", () => {
    const laptop = asset({ acquiredOn: day(2025, 3, 15) });
    const desk = asset({ group: "office", acquiredOn: day(2026, 7, 1), costCent: 130_000, usefulLifeYears: 13 });
    const r = rows(aveurSections([laptop, desk], 2026));
    expect(r).toMatchObject({ "420": 120_000, "421": 86_667, "424": 40_000, "426": 46_667 });
    // Desk: July to December, 6 of 156 months.
    expect(r).toMatchObject({ "410": null, "411": null, "412": 130_000, "414": 5_000, "416": 125_000 });
    expect(r["490"]).toBe(45_000);
    expect(r["480"]).toBeNull();
  });

  it("lists the year's Sammelposten and the earlier ones in their slots, but no GWG", () => {
    const pool26 = asset({ method: "pool", usefulLifeYears: null, costCent: 30_000 });
    const pool25 = asset({ method: "pool", usefulLifeYears: null, acquiredOn: day(2025, 5, 5), costCent: 90_000 });
    const gwg = asset({ method: "gwg", usefulLifeYears: null, costCent: 70_000 });
    const sections = aveurSections([pool26, pool25, gwg], 2026);
    expect(sections.map((s) => s.title)).toEqual(["Sammelposten aus 2026", "Sammelposten aus 2025", "Summen"]);
    expect(rows(sections)).toEqual({
      "432": 30_000,
      "434": 6_000,
      "436": 24_000,
      "440": 90_000,
      "441": 72_000,
      "444": 18_000,
      "446": 54_000,
      "499": 24_000,
    });
  });

  it("keeps the book value at the end at 0 when an asset left, as ELSTER wants it beside the disposal", () => {
    const land = asset({
      group: "land",
      method: "none",
      usefulLifeYears: null,
      acquiredOn: day(2020, 5, 1),
      costCent: 5_000_000,
      disposedOn: day(2026, 9, 1),
      disposalKind: "sale",
      disposalProceedsCent: 6_000_000,
      disposalVatRate: 0,
    });
    expect(rows(aveurSections([land], 2026))).toMatchObject({ "101": 5_000_000, "105": 5_000_000, "106": 0 });
  });

  it("answers Kz 407 for an electric or plug-in car", () => {
    const car = asset({ group: "vehicle", drive: "hybrid", costCent: 4_000_000, usefulLifeYears: 6 });
    expect(rows(aveurSections([car], 2026))["407"]).toBe("1 = Ja");
    expect(rows(aveurSections([{ ...car, drive: "combustion" }], 2026))["407"]).toBe("2 = Nein");
  });
});

const amounts = (a: ReportAsset, year: number, cutoff = endOf(year)) =>
  Object.fromEntries(assetEuerAmounts(a, year, cutoff).map((p) => [p.kz, p.cents]));

describe("assetEuerAmounts", () => {
  it("puts the AfA on the line of the group", () => {
    expect(amounts(asset({}), 2026)).toEqual({ "130": 40_000 });
    expect(amounts(asset({ group: "intangible" }), 2026)).toEqual({ "131": 40_000 });
    const study = asset({ group: "office_building", method: "building", usefulLifeYears: null, buildingRateBp: 300, costCent: 6_000_000, acquiredOn: day(2025, 1, 1) });
    expect(amounts(study, 2026)).toEqual({ "172": 180_000 });
    const house = { ...study, group: "building" as const };
    expect(amounts(house, 2026)).toEqual({ "136": 180_000 });
  });

  it("books GWG on Kz 132, the Sammelposten on Kz 137 and § 7g on Kz 134", () => {
    expect(amounts(asset({ method: "gwg", usefulLifeYears: null, costCent: 70_000 }), 2026)).toEqual({ "132": 70_000 });
    expect(amounts(asset({ method: "pool", usefulLifeYears: null, costCent: 90_000 }), 2027)).toEqual({ "137": 18_000 });
    const machine = asset({ costCent: 1_000_000, usefulLifeYears: 5, specialDepreciation: [{ year: 2026, amountCent: 400_000 }] });
    expect(amounts(machine, 2026)).toEqual({ "130": 200_000, "134": 400_000 });
  });

  it("books a sale with its proceeds, VAT and the Restbuchwert", () => {
    const sold = asset({ acquiredOn: day(2025, 3, 15), disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    expect(amounts(sold, 2026)).toEqual({ "130": 20_000, "135": 66_667, "102": 50_000, "140": 9_500 });
  });

  it("charges no VAT when the seller is a Kleinunternehmer on the day", () => {
    const sold = asset({ disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19, disposalIsKleinunternehmer: true });
    expect(amounts(sold, 2026)).not.toHaveProperty("140");
  });

  it("counts a withdrawal at its Teilwert plus VAT as Entnahme", () => {
    const car = asset({ group: "vehicle", drive: "combustion", costCent: 3_600_000, usefulLifeYears: 6, acquiredOn: day(2020, 1, 1), disposedOn: day(2026, 1, 20), disposalKind: "withdrawal", disposalProceedsCent: 1_000_000, disposalVatRate: 19 });
    expect(amounts(car, 2026)).toMatchObject({ "102": 1_000_000, "140": 190_000, "122": 1_190_000 });
  });

  it("books land at its cost when it is sold and a contribution as Einlage", () => {
    const land = asset({ group: "land", method: "none", usefulLifeYears: null, costCent: 2_000_000, acquiredOn: day(2020, 1, 1), disposedOn: day(2026, 5, 4), disposalKind: "sale", disposalProceedsCent: 3_000_000, disposalVatRate: 0 });
    expect(amounts(land, 2026)).toEqual({ "135": 2_000_000, "102": 3_000_000 });
    expect(amounts(asset({ contributed: true }), 2026)).toEqual({ "130": 40_000, "123": 120_000 });
  });

  it("counts monthly AfA only up to the cutoff's month and one-off write-offs in full", () => {
    const machine = asset({ acquiredOn: day(2026, 1, 1), costCent: 1_200_000, usefulLifeYears: 6 });
    const gwg = asset({ method: "gwg", usefulLifeYears: null, costCent: 70_000, acquiredOn: day(2026, 3, 1) });
    // January to June: 6 of 72 months of 12.000 €; the pretend end on the cutoff books no Restbuchwert.
    expect(amounts(machine, 2026, day(2026, 6, 30))).toEqual({ "130": 100_000 });
    expect(amounts(gwg, 2026, day(2026, 6, 30))).toEqual({ "132": 70_000 });
  });

  it("books a year in full as before when the asset is sold only in a later year", () => {
    const sold = asset({ acquiredOn: day(2025, 3, 15), disposedOn: day(2027, 2, 1), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    expect(amounts(sold, 2026)).toEqual(amounts(asset({ acquiredOn: day(2025, 3, 15) }), 2026));
    expect(amounts(sold, 2026)).toEqual({ "130": 40_000 });
  });

  it("leaves out what comes after the cutoff", () => {
    const later = asset({ acquiredOn: day(2026, 9, 1), contributed: true });
    const sold = asset({ acquiredOn: day(2026, 1, 1), costCent: 1_200_000, usefulLifeYears: 6, disposedOn: day(2026, 9, 1), disposalKind: "sale", disposalProceedsCent: 500_000, disposalVatRate: 19 });
    expect(amounts(later, 2026, day(2026, 6, 30))).toEqual({});
    expect(amounts(sold, 2026, day(2026, 6, 30))).toEqual({ "130": 100_000 });
  });
});

describe("disposalVatBase", () => {
  it("sums the taxed sales and withdrawals of the period", () => {
    const sold = asset({ disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    const free = asset({ disposedOn: day(2026, 6, 11), disposalKind: "sale", disposalProceedsCent: 70_000, disposalVatRate: 0 });
    expect(disposalVatBase([sold, free], day(2026, 4, 1), day(2026, 6, 30))).toEqual({ baseCent: 50_000, vatCent: 9_500 });
    expect(disposalVatBase([sold], day(2026, 7, 1), day(2026, 9, 30))).toEqual({ baseCent: 0, vatCent: 0 });
  });
});

describe("vehicleAfa and mixesPoolAndGwg", () => {
  it("adds up the cars held in the year", () => {
    const car = asset({ group: "vehicle", drive: "combustion", costCent: 3_600_000, usefulLifeYears: 6 });
    expect(vehicleAfa([car, asset({})], 2026, endOf(2026))).toEqual({ afaCent: 600_000, vehicles: 1 });
    expect(vehicleAfa([car], 2025, endOf(2025))).toEqual({ afaCent: 0, vehicles: 0 });
  });

  it("adds up the cars' AfA only up to the cutoff", () => {
    const car = asset({ group: "vehicle", drive: "combustion", costCent: 1_200_000, usefulLifeYears: 6, acquiredOn: day(2026, 1, 1) });
    expect(vehicleAfa([car], 2026, day(2026, 6, 30))).toEqual({ afaCent: 100_000, vehicles: 1 });
  });

  it("flags a year with a Sammelposten next to a GWG over 250 €", () => {
    const pool = asset({ method: "pool", usefulLifeYears: null, costCent: 30_000 });
    expect(mixesPoolAndGwg([pool, asset({ method: "gwg", usefulLifeYears: null, costCent: 25_000 })], 2026)).toBe(false);
    expect(mixesPoolAndGwg([pool, asset({ method: "gwg", usefulLifeYears: null, costCent: 25_001 })], 2026)).toBe(true);
  });
});
