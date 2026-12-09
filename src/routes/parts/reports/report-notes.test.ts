import { describe, expect, it } from "vitest";
import { TAX_REPORT_FILING_NOTE, ZM_SETTINGS_LINKS } from "./report-notes";

describe("TAX_REPORT_FILING_NOTE", () => {
  it("no longer claims Zettel has no ELSTER connection", () => {
    expect(TAX_REPORT_FILING_NOTE).not.toContain("keine ELSTER-Anbindung");
  });

  it("makes sending conditional on ERiC", () => {
    expect(TAX_REPORT_FILING_NOTE).toContain("senden, wenn ERiC");
  });

  it("names the returns Zettel sends and the one it does not", () => {
    expect(TAX_REPORT_FILING_NOTE).toContain("Einkommensteuererklärung überträgt Zettel nicht");
    for (const sent of ["Umsatzsteuer-Voranmeldung", "Umsatzsteuererklärung", "Zusammenfassende Meldung", "EÜR"]) {
      expect(TAX_REPORT_FILING_NOTE).toContain(sent);
    }
  });
});

describe("ZM_SETTINGS_LINKS", () => {
  it("sends the VAT ID to Steuern, where it is kept", () => {
    expect(ZM_SETTINGS_LINKS.vatId).toEqual({ href: "/settings/tax", label: "Einstellungen › Steuern" });
  });

  it("keeps name and address with Unternehmen", () => {
    expect(ZM_SETTINGS_LINKS.company).toEqual({ href: "/settings/company", label: "Unternehmen" });
  });
});
