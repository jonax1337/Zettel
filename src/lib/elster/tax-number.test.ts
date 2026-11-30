import { describe, expect, it } from "vitest";
import { FEDERAL_STATES, isTaxIdentificationNumber, toElsterTaxNumber } from "./tax-number";

// Tabelle 4-1 aus „Prüfung der Steuer- und Steueridentifikationsnummer“ (BayLfSt, Stand 02.09.2026):
// Teststeuernummern im Bescheid- und im ELSTER-Format.
const OFFICIAL_EXAMPLES: [state: string, bescheid: string, elster: string][] = [
  ["BW", "66815/08156", "2866081508156"],
  ["BY", "198/815/08152", "9198081508152"],
  ["BY", "296/815/08153", "9296081508153"],
  ["BE", "97/815/08154", "1197081508154"],
  ["BB", "098/815/08157", "3098081508157"],
  ["HB", "97 123 01233", "2497012301233"],
  ["HH", "93/815/08150", "2293081508150"],
  ["HE", "053 815 08158", "2653081508158"],
  ["MV", "098/815/08157", "4098081508157"],
  ["NI", "88/815/08158", "2388081508158"],
  ["NW", "400/8150/8159", "5400081508159"],
  ["NW", "500/8150/8151", "5500081508151"],
  ["NW", "600/8150/8154", "5600081508154"],
  ["RP", "99/815/08152", "2799081508152"],
  ["SL", "096/815/08187", "1096081508187"],
  ["SN", "248/815/08156", "3248081508156"],
  ["ST", "198/815/08152", "3198081508152"],
  ["SH", "38/815/08154", "2138081508154"],
  ["TH", "198/815/08152", "4198081508152"],
];

// Tabelle 2-1 derselben Quelle: Beispiele für die Steuer-ID (nur zur Veranschaulichung).
const TAX_ID_EXAMPLES = ["86095742719", "47036892816", "65929970489", "57549285017", "25768131411"];

describe("isTaxIdentificationNumber", () => {
  it.each(TAX_ID_EXAMPLES)("accepts %s", (taxId) => {
    expect(isTaxIdentificationNumber(taxId)).toBe(true);
  });

  it("rejects a wrong check digit, a leading 0, no or two repeated digits and other lengths", () => {
    expect(isTaxIdentificationNumber("86095742710")).toBe(false);
    expect(isTaxIdentificationNumber("02476291358")).toBe(false);
    expect(isTaxIdentificationNumber("12345678903")).toBe(false);
    expect(isTaxIdentificationNumber("11223456789")).toBe(false);
    expect(isTaxIdentificationNumber("9708150815")).toBe(false);
  });
});

describe("toElsterTaxNumber", () => {
  it.each(OFFICIAL_EXAMPLES)("%s: %s becomes %s", (state, bescheid, elster) => {
    expect(toElsterTaxNumber(bescheid, state)).toEqual({ ok: true, value: elster });
  });

  it("covers every Land with an official example", () => {
    const covered = new Set(OFFICIAL_EXAMPLES.map(([state]) => state));
    expect(FEDERAL_STATES.filter((s) => !covered.has(s.code))).toEqual([]);
  });

  it("accepts the Hessian number without the leading 0 that advisers often drop", () => {
    expect(toElsterTaxNumber("53 815 08158", "HE")).toEqual({ ok: true, value: "2653081508158" });
  });

  it("keeps a number already in ELSTER format when it belongs to the Land", () => {
    expect(toElsterTaxNumber("1197081508154", "BE")).toEqual({ ok: true, value: "1197081508154" });
    expect(toElsterTaxNumber("1197081508154", "HH")).toEqual({
      ok: false,
      reason: "Die Steuernummer gehört nicht zu einem Finanzamt in Hamburg.",
    });
  });

  it("asks for the office number when a Bavarian Bescheid leaves it out", () => {
    expect(toElsterTaxNumber("815/08152", "BY")).toEqual({
      ok: false,
      reason: "Die Steuernummer braucht die Finanzamtsnummer davor, so wie auf dem Bescheid.",
    });
  });

  it("rejects a number of the wrong length for the Land", () => {
    // A Berlin number entered with Bavaria chosen: 10 digits where Bavaria has 11.
    expect(toElsterTaxNumber("97/815/08154", "BY")).toEqual({
      ok: false,
      reason: "Eine Steuernummer aus Bayern hat 11 Ziffern.",
    });
  });

  it("recognises the Steuer-ID entered instead of the Steuernummer, with or without a Land", () => {
    const reason = "Das ist die Steuer-ID (11 Ziffern, persönlich), nicht die Steuernummer, die das Finanzamt für den Betrieb vergibt.";
    expect(toElsterTaxNumber("86095742719", "BE")).toEqual({ ok: false, reason });
    expect(toElsterTaxNumber("86095742719", "")).toEqual({ ok: false, reason });
  });

  it("names what is missing", () => {
    expect(toElsterTaxNumber("", "BE")).toEqual({ ok: false, reason: "Die Steuernummer fehlt." });
    expect(toElsterTaxNumber("97/815/08154", "")).toEqual({
      ok: false,
      reason: "Das Bundesland des Finanzamts fehlt.",
    });
  });
});
