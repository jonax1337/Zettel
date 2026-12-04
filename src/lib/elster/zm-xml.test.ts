import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { ZmLine, ZmPeriod, ZmReport } from "$lib/reports/zm";
import { buildZmPayload, zmLinesToSend, zmPeriodCode, zmXmlProblems } from "./zm-xml";

const SETTINGS = {
  companyName: "Müller & Söhne IT",
  ownerName: "Jana Müller",
  street: "Testgasse 13a",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
  vatId: "DE 123 456 788",
} as Settings;

const Q3: ZmPeriod = { year: 2025, firstMonth: 7, lastMonth: 9 };
const GOODS: ZmLine = { countryCode: "PL", vatNumber: "5630292567", kind: "L", amountCent: 1_234_500 };
const SERVICES: ZmLine = { countryCode: "DK", vatNumber: "13585627", kind: "S", amountCent: -98_000 };

function reportOf(lines: ZmLine[], patch: Partial<ZmReport> = {}): ZmReport {
  return { period: Q3, lines, problems: [], periodHints: [], ...patch };
}

describe("zmPeriodCode", () => {
  it("codes quarters, the first two months of a quarter and single months as the field quart", () => {
    expect(zmPeriodCode({ year: 2025, firstMonth: 1, lastMonth: 3 })).toBe(1);
    expect(zmPeriodCode({ year: 2025, firstMonth: 10, lastMonth: 12 })).toBe(4);
    expect(zmPeriodCode({ year: 2025, firstMonth: 1, lastMonth: 2 })).toBe(11);
    expect(zmPeriodCode({ year: 2025, firstMonth: 10, lastMonth: 11 })).toBe(14);
    expect(zmPeriodCode({ year: 2025, firstMonth: 3, lastMonth: 3 })).toBe(23);
    expect(zmPeriodCode({ year: 2025, firstMonth: 12, lastMonth: 12 })).toBe(32);
  });

  it("refuses a span the ZM does not know", () => {
    expect(() => zmPeriodCode({ year: 2025, firstMonth: 2, lastMonth: 3 })).toThrow();
  });
});

describe("buildZmPayload", () => {
  it("writes a first Meldung with the own USt-IdNr., the address and one line per customer and kind", () => {
    const payload = buildZmPayload({ report: reportOf([GOODS, SERVICES]), filedLines: null, settings: SETTINGS });
    expect(payload).toMatch(/^ *<zm xmlns="http:\/\/www\.elster\.de\/elsterxml\/schema\/v11" version="000005">/);
    expect(payload).toContain("<knri>DE123456788</knri>");
    expect(payload).toContain("<zulnr1>N</zulnr1>");
    expect(payload).toContain("<zulnr2>1111111</zulnr2>");
    expect(payload).toContain("<name>Müller &amp; Söhne IT</name>");
    expect(payload).toContain("<strasse>Testgasse</strasse>");
    expect(payload).toContain("<hausnr>13</hausnr>");
    expect(payload).toContain("<hausnrzusatz>a</hausnrzusatz>");
    expect(payload).toContain('<zm-zeilen waehrung="1" meldeart="10">');
    expect(payload).toContain("<quart>3</quart>");
    expect(payload).toContain("<jahr>2025</jahr>");
    expect(payload).toContain('<zeile umsatzart="L">');
    expect(payload).toContain("<knre>PL5630292567</knre>");
    expect(payload).toContain("<betrag>12345</betrag>");
    expect(payload).toContain("<betrag>-980</betrag>");
  });

  it("sends a berichtigte Meldung with only the changed lines and 0 for a withdrawn one", () => {
    const changed = { ...GOODS, amountCent: 1_000_000 };
    const input = { report: reportOf([changed]), filedLines: [GOODS, SERVICES], settings: SETTINGS };
    expect(zmLinesToSend(input)).toEqual([{ ...SERVICES, amountCent: 0 }, changed]);
    const payload = buildZmPayload(input);
    expect(payload).toContain('meldeart="11"');
    expect(payload).toContain("<betrag>10000</betrag>");
    expect(payload).toContain("<betrag>0</betrag>");
  });
});

describe("zmXmlProblems", () => {
  it("has none for a complete Meldung", () => {
    expect(zmXmlProblems({ report: reportOf([GOODS]), filedLines: null, settings: SETTINGS })).toEqual([]);
  });

  it("names a missing or foreign own USt-IdNr., missing lines and invoices left out", () => {
    const problems = zmXmlProblems({
      report: reportOf([], { problems: [{ invoiceId: 1, invoiceNumber: "RE-2025-0001", message: "x" }] }),
      filedLines: null,
      settings: { ...SETTINGS, vatId: "ATU12345678" } as Settings,
    });
    expect(problems).toEqual([
      "Es gibt keine Meldezeilen zu senden.",
      "Eine Rechnung fehlt in der Meldung (siehe oben).",
      "Die eigene USt-IdNr. fehlt oder ist keine deutsche (DE und neun Ziffern).",
    ]);
  });

  it("checks the address the BZSt needs", () => {
    const settings = { ...SETTINGS, street: "", city: "", postalCode: "1011", country: "GB" } as Settings;
    expect(zmXmlProblems({ report: reportOf([GOODS]), filedLines: null, settings })).toEqual([
      "Die Straße fehlt.",
      "Der Ort fehlt.",
      "Das Land der Anschrift fehlt oder ist ungültig.",
    ]);
    const german = { ...SETTINGS, postalCode: "1011" } as Settings;
    expect(zmXmlProblems({ report: reportOf([GOODS]), filedLines: null, settings: german })).toEqual(["Die PLZ muss fünfstellig sein."]);
  });
});
