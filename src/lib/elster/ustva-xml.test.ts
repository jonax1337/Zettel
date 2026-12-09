import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { UstvaReport, UstvaRow, UstvaSummary } from "$lib/reports/ustva";
import type { VatPeriod } from "$lib/reports/vat-period";
import {
  buildUstvaXml,
  encodeLatin9,
  sameFiledValues,
  ustvaFiledValues,
  ustvaXmlFileName,
  ustvaXmlProblems,
} from "./ustva-xml";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13",
  postalCode: "10115",
  city: "Berlin",
  phone: "030 1234567",
  email: "jana@example.de",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
} as Settings;

const NOVEMBER: VatPeriod = { year: 2026, kind: "month", index: 11 };

function row(kz: string, amount: number, wholeEuros = true): UstvaRow {
  return { kz, label: "", amount, wholeEuros, computedFrom: "" };
}

function report(rows: UstvaRow[], period: VatPeriod = NOVEMBER): UstvaReport {
  return { period, dateFrom: 0, dateTo: 0, vatAccounting: "accrual", rows };
}

const ROWS = [
  row("81", 1_000_000),
  row("86", 0),
  row("41", 0),
  row("21", 250_000),
  row("43", 0),
  row("45", 0),
  row("46", 50_000),
  row("47", 9_500, false),
  row("84", 0),
  row("85", 0, false),
  row("89", 0),
  row("93", 0),
  row("61", 0, false),
  row("66", 12_345, false),
  row("67", 9_500, false),
];
const COMPUTED: UstvaSummary = { kind: "computed", outputVatCent: 199_500, inputVatCent: 21_845, payableCent: 177_655 };
const CREATED = new Date(2026, 11, 3);

describe("buildUstvaXml", () => {
  it("writes only <Anmeldungssteuern> for the year, with the ELSTER tax number and the filled Kennzahlen in schema order", () => {
    const xml = buildUstvaXml({ report: report(ROWS), summary: COMPUTED, settings: SETTINGS, isCorrection: false, createdOn: CREATED });

    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="ISO-8859-15" standalone="no"?>',
        '<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2026" version="2026">',
        "  <Erstellungsdatum>20261203</Erstellungsdatum>",
        "  <DatenLieferant>",
        "    <Name>Müller IT-Services</Name>",
        "    <Strasse>Testgasse 13</Strasse>",
        "    <PLZ>10115</PLZ>",
        "    <Ort>Berlin</Ort>",
        "    <Telefon>030 1234567</Telefon>",
        "    <Email>jana@example.de</Email>",
        "  </DatenLieferant>",
        "  <Steuerfall>",
        "    <Umsatzsteuervoranmeldung>",
        "      <Jahr>2026</Jahr>",
        "      <Zeitraum>11</Zeitraum>",
        "      <Steuernummer>1197081508154</Steuernummer>",
        "      <Kz09>74931</Kz09>",
        "      <Kz21>2500</Kz21>",
        "      <Kz46>500</Kz46>",
        "      <Kz47>95.00</Kz47>",
        "      <Kz66>123.45</Kz66>",
        "      <Kz67>95.00</Kz67>",
        "      <Kz81>10000</Kz81>",
        "      <Kz83>1776.55</Kz83>",
        "    </Umsatzsteuervoranmeldung>",
        "  </Steuerfall>",
        "</Anmeldungssteuern>",
        "",
      ].join("\n"),
    );
  });

  it("codes a quarter as 41 to 44 and marks a correction with Kennzahl 10", () => {
    const xml = buildUstvaXml({
      report: report(ROWS, { year: 2025, kind: "quarter", index: 3 }),
      summary: COMPUTED,
      settings: SETTINGS,
      isCorrection: true,
      createdOn: CREATED,
    });

    expect(xml).toContain('xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2025" version="2025"');
    expect(xml).toContain("<Zeitraum>43</Zeitraum>");
    expect(xml).toContain("<Kz09>74931</Kz09>\n      <Kz10>1</Kz10>\n      <Kz21>");
  });

  it("writes a refund and a negative base with their sign, and Kennzahl 83 even when it is zero", () => {
    const rows = [row("81", -200_000), row("66", 0, false)];
    const refund = buildUstvaXml({
      report: report(rows),
      summary: { kind: "computed", outputVatCent: -38_000, inputVatCent: 0, payableCent: -38_000 },
      settings: SETTINGS,
      isCorrection: false,
      createdOn: CREATED,
    });
    const zero = buildUstvaXml({
      report: report([row("81", 0)]),
      summary: { kind: "computed", outputVatCent: 0, inputVatCent: 0, payableCent: 0 },
      settings: SETTINGS,
      isCorrection: false,
      createdOn: CREATED,
    });

    expect(refund).toContain("<Kz81>-2000</Kz81>");
    expect(refund).toContain("<Kz83>-380.00</Kz83>");
    expect(refund).not.toContain("<Kz66>");
    expect(zero).toContain("<Kz83>0.00</Kz83>");
    expect(zero).not.toContain("<Kz81>");
  });

  it("escapes markup in the company data", () => {
    const xml = buildUstvaXml({
      report: report(ROWS),
      summary: COMPUTED,
      settings: { ...SETTINGS, companyName: "Müller & Söhne <GbR>" },
      isCorrection: false,
      createdOn: CREATED,
    });

    expect(xml).toContain("<Name>Müller &amp; Söhne &lt;GbR&gt;</Name>");
  });

  it("writes the W-IdNr. without Unterscheidungsmerkmal after the tax number from 2025 on", () => {
    const settings = { ...SETTINGS, economicId: "DE123456788-00001" };
    const xmlOf = (year: number) =>
      buildUstvaXml({ report: report(ROWS, { year, kind: "month", index: 1 }), summary: COMPUTED, settings, isCorrection: false, createdOn: CREATED });

    expect(xmlOf(2025)).toContain("</Steuernummer>\n      <WIdNr>DE123456788</WIdNr>\n      <Kz09>");
    expect(xmlOf(2024)).not.toContain("WIdNr");
  });

  it("refuses to build while something is missing", () => {
    expect(() =>
      buildUstvaXml({ report: report(ROWS), summary: COMPUTED, settings: { ...SETTINGS, taxOfficeState: "" }, isCorrection: false, createdOn: CREATED }),
    ).toThrow("Das Bundesland des Finanzamts fehlt.");
  });
});

describe("ustvaFiledValues", () => {
  it("keeps the filled Kennzahlen and both halves of a § 13b pair", () => {
    const rows = [row("81", 100_000), row("84", 0), row("85", 1, false), row("66", 0, false)];

    expect(ustvaFiledValues(report(rows), COMPUTED)).toEqual({
      kennzahlen: { "81": 100_000, "84": 0, "85": 1 },
      payableCent: 177_655,
    });
  });

  it("keeps the Erwerb in 89 beside its Vorsteuer in 61, even when it truncates to 0 €", () => {
    const rows = [row("81", 100_000), row("89", 0), row("61", 19, false)];

    expect(ustvaFiledValues(report(rows), COMPUTED)?.kennzahlen).toEqual({ "81": 100_000, "89": 0, "61": 19 });
  });

  it("keeps an Erwerb at 7 % in 93 beside its Vorsteuer in 61, without adding 89", () => {
    const rows = [row("81", 100_000), row("89", 0), row("93", 20_000), row("61", 1_400, false)];

    expect(ustvaFiledValues(report(rows), COMPUTED)?.kennzahlen).toEqual({ "81": 100_000, "93": 20_000, "61": 1_400 });
  });

  it("files a Kleinunternehmer's Erwerb in 89 without a 61", () => {
    const rows = [row("89", 50_000), row("61", 0, false)];

    expect(ustvaFiledValues(report(rows), { kind: "kleinunternehmerOwing", payableCent: 9_500 })).toEqual({
      kennzahlen: { "89": 50_000 },
      payableCent: 9_500,
    });
  });

  it("has nothing to file for a Kleinunternehmer without § 13b purchases", () => {
    expect(ustvaFiledValues(report(ROWS), { kind: "kleinunternehmer" })).toBeNull();
  });

  it("takes the § 13b tax as the amount a Kleinunternehmer files", () => {
    const rows = [row("46", 50_000), row("47", 9_500, false)];

    expect(ustvaFiledValues(report(rows), { kind: "kleinunternehmerOwing", payableCent: 9_500 })).toEqual({
      kennzahlen: { "46": 50_000, "47": 9_500 },
      payableCent: 9_500,
    });
  });

  it("compares filed values by every Kennzahl and Kennzahl 83", () => {
    const filed = { kennzahlen: { "81": 100_000 }, payableCent: 19_000 };

    expect(sameFiledValues(filed, { kennzahlen: { "81": 100_000 }, payableCent: 19_000 })).toBe(true);
    expect(sameFiledValues(filed, { kennzahlen: { "81": 100_000, "66": 500 }, payableCent: 19_000 })).toBe(false);
    expect(sameFiledValues(filed, { kennzahlen: { "81": 100_000 }, payableCent: 18_500 })).toBe(false);
  });

  it("does not count Kennzahl 48 as changed against a filing recorded before Zettel filled it", () => {
    const filedBefore = { kennzahlen: { "46": 50_000, "47": 9_500 }, payableCent: 9_500 };
    const filedSince = { kennzahlen: { "46": 50_000, "47": 9_500, "48": 64_000 }, payableCent: 9_500 };
    const current = { kennzahlen: { "46": 50_000, "47": 9_500, "48": 64_000 }, payableCent: 9_500 };

    expect(sameFiledValues(filedBefore, current)).toBe(true);
    expect(sameFiledValues(filedSince, current)).toBe(true);
    expect(sameFiledValues(filedSince, { ...current, kennzahlen: { ...current.kennzahlen, "48": 70_000 } })).toBe(false);
  });

  it("files Kennzahl 48 with the § 13b tax of a Kleinunternehmer", () => {
    const rows = [row("46", 50_000), row("47", 9_500, false), row("48", 64_000)];
    const xml = buildUstvaXml({ report: report(rows), summary: { kind: "kleinunternehmerOwing", payableCent: 9_500 }, settings: SETTINGS, isCorrection: false, createdOn: CREATED });

    expect([...xml.matchAll(/<Kz(\d+)>/g)].map((match) => match[1])).toEqual(["09", "46", "47", "48", "83"]);
    expect(xml).toContain("<Kz48>640</Kz48>");
  });
});

describe("buildUstvaXml with a Sondervorauszahlung", () => {
  it("writes Kennzahl 39 after 21 and before 41 and takes it off Kennzahl 83", () => {
    const rows = [row("21", 100_000), row("41", 50_000), row("81", 1_000_000), row("39", 34_500, false)];
    const xml = buildUstvaXml({ report: report(rows), summary: COMPUTED, settings: SETTINGS, isCorrection: false, createdOn: CREATED });
    const kennzahlen = [...xml.matchAll(/<Kz(\d+)>/g)].map((match) => match[1]);

    expect(kennzahlen).toEqual(["09", "21", "39", "41", "81", "83"]);
    expect(xml).toContain("<Kz39>345.00</Kz39>");
    expect(xml).toContain(`<Kz83>${((177_655 - 34_500) / 100).toFixed(2)}</Kz83>`);
  });
});

describe("buildUstvaXml with an innergemeinschaftlicher Erwerb", () => {
  it("writes 61 before 66 and 89 after 86, as the schema orders them", () => {
    const rows = [row("81", 100_000), row("86", 10_000), row("89", 20_000), row("61", 3_800, false), row("66", 500, false)];
    const xml = buildUstvaXml({ report: report(rows), summary: COMPUTED, settings: SETTINGS, isCorrection: false, createdOn: CREATED });
    const kennzahlen = [...xml.matchAll(/<Kz(\d+)>/g)].map((match) => match[1]);

    expect(kennzahlen).toEqual(["09", "61", "66", "81", "83", "86", "89"]);
    expect(xml).toContain("<Kz89>200</Kz89>");
    expect(xml).toContain("<Kz61>38.00</Kz61>");
  });
});

describe("buildUstvaXml with an innergemeinschaftlicher Erwerb at 7 %", () => {
  it("writes 93 as whole euros after 89, before the Kennzahlen of later rows", () => {
    const rows = [row("81", 100_000), row("89", 20_000), row("93", 30_000), row("61", 5_100, false), row("66", 500, false)];
    const xml = buildUstvaXml({ report: report(rows), summary: COMPUTED, settings: SETTINGS, isCorrection: false, createdOn: CREATED });
    const kennzahlen = [...xml.matchAll(/<Kz(\d+)>/g)].map((match) => match[1]);

    expect(kennzahlen).toEqual(["09", "61", "66", "81", "83", "89", "93"]);
    expect(xml).toContain("<Kz93>300</Kz93>");
  });
});

describe("ustvaXmlProblems", () => {
  it("is empty when the file can be written", () => {
    expect(ustvaXmlProblems(report(ROWS), COMPUTED, SETTINGS)).toEqual([]);
  });

  it("names missing or too long company data, a wrong tax number and an unknown year", () => {
    const settings = { ...SETTINGS, street: "", city: "Berlin-Charlottenburg-Wilmersdorf-Nord", taxNumber: "815/08154" } as Settings;

    expect(ustvaXmlProblems(report(ROWS, { year: 2027, kind: "month", index: 1 }), COMPUTED, settings)).toEqual([
      "Für 2027 kennt Zettel das Formular der Voranmeldung nicht.",
      "Die Steuernummer braucht die Finanzamtsnummer davor, so wie auf dem Bescheid.",
      "Straße fehlt in den Firmendaten.",
      "Ort ist für ELSTER zu lang (höchstens 30 Zeichen).",
    ]);
  });

  it("rejects characters outside ISO-8859-15", () => {
    expect(ustvaXmlProblems(report(ROWS), COMPUTED, { ...SETTINGS, companyName: "Łukasz Design" } as Settings)).toEqual([
      "Firmenname enthält Zeichen, die ELSTER nicht annimmt.",
    ]);
  });

  it("offers no file to a Kleinunternehmer without a Voranmeldung, but one to a Kleinunternehmer owing tax on purchases", () => {
    expect(ustvaXmlProblems(report(ROWS), { kind: "kleinunternehmer" }, SETTINGS)).toHaveLength(1);
    expect(ustvaXmlProblems(report(ROWS), { kind: "kleinunternehmerOwing", payableCent: 1 }, SETTINGS)).toEqual([]);
  });
});

describe("encodeLatin9", () => {
  it("writes umlauts as single bytes and the euro sign at A4", () => {
    expect([...encodeLatin9("äöüß€Šž")]).toEqual([0xe4, 0xf6, 0xfc, 0xdf, 0xa4, 0xa6, 0xb8]);
  });

  it("refuses characters ISO-8859-15 lacks, also the Latin-1 ones it replaced", () => {
    expect(() => encodeLatin9("Ł")).toThrow("ISO-8859-15");
    expect(() => encodeLatin9("¤")).toThrow("ISO-8859-15");
  });
});

describe("ustvaXmlFileName", () => {
  it("names month, quarter and correction", () => {
    expect(ustvaXmlFileName(NOVEMBER, false)).toBe("UStVA_2026-11.xml");
    expect(ustvaXmlFileName({ year: 2026, kind: "quarter", index: 4 }, true)).toBe("UStVA_2026-Q4_berichtigt.xml");
  });
});
