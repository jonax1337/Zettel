import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import { EUER_LINES, euerGeneralRows, euerProfitRows } from "$lib/reports/euer-form";
import type { EuerReport } from "$lib/reports/euer";
import { AVEUR_LINES, type AveurSection } from "$lib/assets/aveur";
import { AVEUER_FIELDS, buildEuerPayload, EUER_FIELDS, euerXmlProblems, privateLinesSentAsZero } from "./euer-xml";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13",
  postalCode: "10115",
  city: "Berlin",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
  legalForm: "freelancer",
  elsterLegalForm: null,
  economicId: "DE123456788-00001",
  businessActivity: "Softwareentwicklung",
} as Settings;

function reportOf(amounts: Record<string, number>, options: { year?: number; aveur?: AveurSection[]; landDisposed?: boolean } = {}): EuerReport {
  const income = (amounts["112"] ?? 0) + (amounts["140"] ?? 0);
  const expense = amounts["110"] ?? 0;
  return {
    year: options.year ?? 2025,
    formYear: 2025,
    formYearExact: true,
    general: euerGeneralRows(2025, "freelancer", options.landDisposed ?? false),
    lines: EUER_LINES.map((def) => ({
      kz: def.kz,
      line: "",
      label: def.label,
      kind: def.kind,
      amountCent: def.kz === "159" ? income : def.kz === "199" ? expense : (amounts[def.kz] ?? null),
    })),
    profit: euerProfitRows(2025, income, expense),
    aveur: options.aveur ?? [],
    surplusCent: income - expense,
    warnings: [],
  };
}

function element(payload: string, name: string): string | null {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(payload)?.[1] ?? null;
}

describe("buildEuerPayload", () => {
  it("has an ELSTER field for every Kennzahl of the Anlage EÜR and exactly those of the AVEÜR that Zettel fills", () => {
    const euerKz = new Set(EUER_FIELDS.map(([kz]) => kz));
    expect(EUER_LINES.map((line) => line.kz).filter((kz) => !euerKz.has(kz))).toEqual([]);
    const aveurKz = new Set(AVEUER_FIELDS.map(([kz]) => kz));
    expect([...aveurKz].sort()).toEqual(Object.keys(AVEUR_LINES).sort());
  });

  it("writes the general details, the lines with cents and the profit", () => {
    const payload = buildEuerPayload({ report: reportOf({ "112": 5_000_000, "140": 950_000, "110": 200_050 }), settings: SETTINGS });
    expect(payload).toContain('xmlns="http://finkonsens.de/elster/elstererklaerung/euer/e77/v2025" version="2025"');
    expect(element(payload, "E6000016")).toBe("Jana Müller");
    expect(element(payload, "E6000404")).toBe("DE123456788-00001");
    expect(element(payload, "E6000017")).toBe("Softwareentwicklung");
    expect([element(payload, "E6000602"), element(payload, "E6000603"), element(payload, "E6000604"), element(payload, "E6000019")]).toEqual([
      "140",
      "3",
      "1",
      "2",
    ]);
    expect(element(payload, "E6000401")).toBe("50000,00");
    expect(element(payload, "E6001701")).toBe("2000,50");
    expect(element(payload, "E6001201")).toBe("59500,00");
    expect(element(payload, "E6007202")).toBe("57499,50");
    expect(element(payload, "Unterfallart")).toBe("77");
  });

  it("always writes the sums, Entnahmen and Einlagen, and leaves out empty lines and the AVEÜR", () => {
    const payload = buildEuerPayload({ report: reportOf({}), settings: SETTINGS });
    expect(element(payload, "E6001201")).toBe("0,00");
    expect(element(payload, "E6005301")).toBe("0,00");
    expect(element(payload, "E6006601")).toBe("0,00");
    expect(element(payload, "E6006701")).toBe("0,00");
    expect(element(payload, "E6000401")).toBeNull();
    expect(payload).not.toContain("<AVEUER>");
  });

  it("writes the AVEÜR in schema order with the yes/no answers as keys", () => {
    const aveur: AveurSection[] = [
      { title: "Büro", rows: [{ kz: "414", line: "52", label: "", amountCent: 60_000 }] },
      {
        title: "Kfz",
        rows: [
          { kz: "404", line: "44", label: "", amountCent: 500_000 },
          { kz: "407", line: "47", label: "", amountCent: null, text: "1 = Ja" },
        ],
      },
    ];
    const payload = buildEuerPayload({ report: reportOf({}, { aveur }), settings: SETTINGS });
    expect(element(payload, "E6007328")).toBe("1");
    expect(payload.indexOf("<KFZ>")).toBeLessThan(payload.indexOf("<Buero>"));
  });

  it("takes the W-IdNr. only with its Unterscheidungsmerkmal and the chosen Rechtsformschlüssel", () => {
    const payload = buildEuerPayload({
      report: reportOf({}),
      settings: { ...SETTINGS, economicId: "DE123456788", elsterLegalForm: "150" } as Settings,
    });
    expect(element(payload, "E6000404")).toBeNull();
    expect(element(payload, "E6000602")).toBe("150");
  });
});

describe("privateLinesSentAsZero", () => {
  it("names the Entnahmen and Einlagen that go out as 0 because nothing is recorded", () => {
    expect(privateLinesSentAsZero(reportOf({}))).toEqual(["122", "123"]);
    expect(privateLinesSentAsZero(reportOf({ "122": 1_200_000 }))).toEqual(["123"]);
    expect(privateLinesSentAsZero(reportOf({ "122": 1_200_000, "123": 50_000 }))).toEqual([]);
  });
});

describe("euerXmlProblems", () => {
  it("refuses another year, a missing Art des Betriebs and negative amounts where ELSTER takes none", () => {
    expect(euerXmlProblems({ report: reportOf({}, { year: 2026 }), settings: SETTINGS })).toEqual([
      "Die Anlage EÜR 2026 kann Zettel nicht an ELSTER übermitteln.",
    ]);
    expect(euerXmlProblems({ report: reportOf({}), settings: { ...SETTINGS, businessActivity: " " } as Settings })).toEqual([
      "Die Art des Betriebs fehlt in den Einstellungen unter Steuern.",
    ]);
    expect(euerXmlProblems({ report: reportOf({ "186": -5_000, "112": -100 }), settings: SETTINGS })).toEqual([
      "Kennzahl 186 ist negativ; ELSTER nimmt dort nur Beträge ab 0 an.",
    ]);
    expect(() => buildEuerPayload({ report: reportOf({}, { year: 2026 }), settings: SETTINGS })).toThrow("2026");
  });
});
