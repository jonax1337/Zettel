import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { VatFigures } from "$lib/reports/ustva";
import { vatAnnualReturnOf } from "$lib/reports/vat-annual";
import { nestedXml } from "./elster-xml";
import { buildUstPayload, UST_FIELD_PATHS, ustXmlProblems } from "./ust-xml";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13a",
  postalCode: "10115",
  city: "Berlin",
  phone: "",
  email: "jana@example.de",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
  vatAccounting: "accrual",
  economicId: "",
  businessActivity: "",
} as Settings;

const NO_FIGURES: VatFigures = {
  domestic: { net19: 0, net7: 0, computedFrom: () => "" },
  assetSaleBase: 0,
  withdrawalBase: 0,
  privateUseBase: 0,
  outgoing: { net19: 0, net7: 0, netIntraEuGoods: 0, netIntraEuServices: 0, netExportGoods: 0, netThirdCountryServices: 0 },
  smallBusinessNet: 0,
  purchases: {
    netIntraEu: 0,
    netThirdCountry: 0,
    taxIntraEu: 0,
    taxThirdCountry: 0,
    deductibleTax: 0,
    netEuAcquisition: { 19: 0, 7: 0 },
    netDeductibleEuAcquisition: { 19: 0, 7: 0 },
  },
  inputVat: 0,
};

function returnOf(figures: Partial<VatFigures>, options: { year?: number; switchedOn?: number; prepaymentsCent?: number } = {}) {
  const ret = vatAnnualReturnOf({
    year: options.year ?? 2025,
    figures: { ...NO_FIGURES, ...figures },
    vatAccounting: "accrual",
    switchedOn: options.switchedOn ?? null,
    prepaymentsCent: options.prepaymentsCent ?? 0,
    kleinunternehmerOnly: false,
    partlyKleinunternehmer: options.switchedOn !== undefined,
  });
  if (ret.kind !== "return") throw new Error("expected a return");
  return ret;
}

const EVERYTHING: Partial<VatFigures> = {
  domestic: { net19: 5_000_000, net7: 200_000, computedFrom: () => "" },
  withdrawalBase: 50_000,
  privateUseBase: 120_000,
  smallBusinessNet: 300_000,
  outgoing: { net19: 0, net7: 0, netIntraEuGoods: 300_000, netIntraEuServices: 150_000, netExportGoods: 100_000, netThirdCountryServices: 80_000 },
  purchases: {
    netIntraEu: 100_000,
    netThirdCountry: 40_000,
    taxIntraEu: 19_000,
    taxThirdCountry: 7_600,
    deductibleTax: 26_600,
    netEuAcquisition: { 19: 50_000, 7: 10_000 },
    netDeductibleEuAcquisition: { 19: 50_000, 7: 10_000 },
  },
  inputVat: 450_000,
};

function payloadOf(ret: ReturnType<typeof returnOf>, settings: Settings = SETTINGS, isCorrection = false): string {
  return buildUstPayload({ vatReturn: ret, settings, isCorrection });
}

function element(payload: string, name: string): string | null {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(payload)?.[1] ?? null;
}

describe("buildUstPayload", () => {
  it("has an ELSTER field for every line of the return that carries a value", () => {
    for (const year of [2025, 2026]) {
      const ret = returnOf(EVERYTHING, { year, switchedOn: new Date(year, 6, 1).getTime() / 1000 });
      const lines = ret.sections.flatMap((s) => s.lines).filter((l) => l.text !== undefined || l.baseCent || l.amountCent);
      expect(lines.length).toBeGreaterThan(20);
      expect(lines.filter((l) => !UST_FIELD_PATHS[l.key]).map((l) => l.key)).toEqual([]);
    }
  });

  it("writes bases in whole euros and taxes with cents, with the year's namespace", () => {
    const payload = payloadOf(returnOf(EVERYTHING, { year: 2026 }));
    expect(payload).toContain('xmlns="http://finkonsens.de/elster/elstererklaerung/ust/e50/v2026" version="2026"');
    expect(element(payload, "E3003303")).toBe("50000");
    expect(element(payload, "E3003304")).toBe("9500,00");
    expect(element(payload, "E3004402")).toBe("140,00");
  });

  it("keeps a sum at 0 when its addends are filled, as ELSTER requires", () => {
    const payload = payloadOf(returnOf({ domestic: { net19: 1_000_000, net7: 0, computedFrom: () => "" }, inputVat: 190_000 }));
    expect(element(payload, "E3010201")).toBe("0,00");
    expect(element(payload, "E3010601")).toBe("0,00");
    expect(element(payload, "E3011101")).toBe("0,00");
  });

  it("leaves out empty lines but always writes the result, the prepayments and the balance", () => {
    const payload = payloadOf(returnOf({ inputVat: 5_000 }, { prepaymentsCent: -5_000 }));
    expect(element(payload, "E3003303")).toBeNull();
    expect(element(payload, "E3009801")).toBeNull();
    expect(element(payload, "E3011101")).toBe("-50,00");
    expect(element(payload, "E3011301")).toBe("-50,00");
    expect(element(payload, "E3011401")).toBe("0,00");
  });

  it("splits the house number off the street", () => {
    const payload = payloadOf(returnOf(EVERYTHING));
    expect([element(payload, "E3001101"), element(payload, "E3001203"), element(payload, "E3001204")]).toEqual(["Testgasse", "13", "a"]);
    const withoutNumber = payloadOf(returnOf(EVERYTHING), { ...SETTINGS, street: "Am Markt" } as Settings);
    expect(element(withoutNumber, "E3001101")).toBe("Am Markt");
    expect(element(withoutNumber, "E3001203")).toBeNull();
  });

  it("takes the W-IdNr. without Unterscheidungsmerkmal and the kind of business from the settings", () => {
    const payload = payloadOf(returnOf(EVERYTHING), { ...SETTINGS, economicId: "DE123456789-00001", businessActivity: "Softwareentwicklung" } as Settings);
    expect(element(payload, "E3000401")).toBe("DE123456789");
    expect(element(payload, "E3001001")).toBe("Softwareentwicklung");
    expect(element(payloadOf(returnOf(EVERYTHING)), "E3000401")).toBeNull();
  });

  it("refuses texts ELSTER cannot take", () => {
    expect(ustXmlProblems({ vatReturn: returnOf(EVERYTHING), settings: { ...SETTINGS, businessActivity: "Apps 📱" } as Settings })).toEqual([
      "Art des Betriebs enthält Zeichen, die ELSTER nicht annimmt.",
    ]);
  });

  it("names the owner as Unternehmer and the company beside it", () => {
    const payload = payloadOf(returnOf(EVERYTHING));
    expect(element(payload, "E3000901")).toBe("Jana Müller");
    expect(element(payload, "E3000902")).toBe("Müller IT-Services");
    expect(element(payload, "AbsName")).toBe("Müller IT-Services");
  });

  it("marks a correction and the cash basis, and dates the switch from Kleinunternehmer", () => {
    const ret = returnOf(EVERYTHING, { switchedOn: new Date(2025, 6, 1).getTime() / 1000 });
    const payload = payloadOf(ret, { ...SETTINGS, vatAccounting: "cash" } as Settings, true);
    expect(element(payload, "E3000601")).toBe("1");
    expect(element(payload, "E3002203")).toBe("2");
    expect(element(payload, "E3001601")).toBe("01.07.2025");
  });

  it("writes Zeile 22 as 0 with its sums in a switch year without taxable supplies, as ELSTER wants an entry", () => {
    const switchedOn = new Date(2025, 6, 1).getTime() / 1000;
    const payload = payloadOf(returnOf({ smallBusinessNet: 800_000 }, { switchedOn }));
    expect([element(payload, "E3003303"), element(payload, "E3003304"), element(payload, "E3006001")]).toEqual(["0", "0,00", "0,00"]);
    expect([element(payload, "E3009201"), element(payload, "E3009801"), element(payload, "E3010601")]).toEqual(["0,00", "0,00", "0,00"]);

    const regular = payloadOf(returnOf({ smallBusinessNet: 800_000 }));
    expect(element(regular, "E3003303")).toBeNull();
    const withSupplies = payloadOf(returnOf(EVERYTHING, { switchedOn }));
    expect(element(withSupplies, "E3003303")).toBe("50000");
  });

  it("refuses a year without a known schema and missing sender data", () => {
    expect(ustXmlProblems({ vatReturn: returnOf(EVERYTHING, { year: 2024 }), settings: SETTINGS })).toEqual([
      "Die Umsatzsteuererklärung 2024 kann Zettel nicht an ELSTER übermitteln.",
    ]);
    expect(ustXmlProblems({ vatReturn: returnOf(EVERYTHING), settings: { ...SETTINGS, city: "" } as Settings })).toEqual([
      "Ort fehlt in den Firmendaten.",
    ]);
    expect(() => payloadOf(returnOf(EVERYTHING, { year: 2024 }))).toThrow("2024");
  });
});

describe("nestedXml", () => {
  it("refuses fields out of schema order instead of writing a parent twice", () => {
    expect(() =>
      nestedXml(
        [
          { path: "A/B/x", value: "1" },
          { path: "A/C/y", value: "2" },
          { path: "A/B/z", value: "3" },
        ],
        0,
      ),
    ).toThrow("A/B");
  });
});
