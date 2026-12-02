import { describe, expect, it } from "vitest";
import type { AnnualFiling } from "$lib/db/annual-filings";
import type { EuerReport } from "$lib/reports/euer";
import type { VatAnnualReturn } from "$lib/reports/vat-annual";
import type { YearEndFacts } from "$lib/reports/year-end";
import { yearEndChecks, type YearEndCheck } from "./year-end-checks";

const CURRENT_YEAR = 2026;

const CLEAN: YearEndFacts = {
  year: 2025,
  bank: { total: 120, open: 0 },
  invoiceDrafts: 0,
  expenseDrafts: 0,
  expensesWithoutDocument: 0,
  transactionsWithoutDocument: 0,
  unpaidInvoices: 0,
  unpaidExpenses: 0,
  vatReturns: { unfiled: [], changed: [] },
  vatAnnualReturn: { kind: "none", year: 2025 },
  vatAnnualFilings: [],
  vatAnnualChangedSinceFiling: false,
  zm: { unfiled: [], changed: [], filed: [] },
  euer: { warnings: [] as string[] } as EuerReport,
  filings: [{ filedAt: Math.floor(new Date(2026, 5, 30).getTime() / 1000) } as AnnualFiling],
  changedSinceFiling: false,
};

function check(id: string, overrides: Partial<YearEndFacts> = {}, currentYear = CURRENT_YEAR): YearEndCheck | undefined {
  return yearEndChecks({ ...CLEAN, ...overrides }, currentYear).find((c) => c.id === id);
}

describe("yearEndChecks", () => {
  it("has nothing open for a settled and filed year", () => {
    const checks = yearEndChecks(CLEAN, CURRENT_YEAR);
    expect(checks.map((c) => [c.id, c.state])).toEqual([
      ["bank", "done"],
      ["drafts", "done"],
      ["documents", "done"],
      ["vat-returns", "done"],
      ["euer-warnings", "done"],
      ["euer-filing", "done"],
    ]);
    expect(checks.at(-1)?.title).toBe("Anlage EÜR am 30.6.2026 abgegeben");
  });

  it.each([
    [{ total: 0, open: 0 }, "open", "Keine Kontoumsätze für 2025 eingelesen"],
    [{ total: 10, open: 1 }, "open", "1 Kontoumsatz ist nicht zugeordnet"],
    [{ total: 10, open: 3 }, "open", "3 Kontoumsätze sind nicht zugeordnet"],
    [{ total: 1, open: 0 }, "done", "Alle Kontoumsätze zugeordnet"],
  ] as const)("judges the bank bookings %o", (bank, state, title) => {
    expect(check("bank", { bank })).toMatchObject({ state, title });
  });

  it("names drafts of both kinds and links to the invoices first", () => {
    expect(check("drafts", { invoiceDrafts: 2, expenseDrafts: 1 })).toMatchObject({
      state: "open",
      title: "2 Rechnungsentwürfe und 1 Ausgabenentwurf aus 2025",
      link: { href: "/invoices" },
    });
    expect(check("drafts", { expenseDrafts: 1 })?.link?.href).toBe("/expenses");
  });

  it("asks for the missing Belege", () => {
    expect(check("documents", { expensesWithoutDocument: 4 })).toMatchObject({ state: "open", title: "4 Ausgaben ohne Beleg" });
  });

  it("hints at Vorgänge without a Beleg but does not count them as open", () => {
    expect(check("transaction-documents", { transactionsWithoutDocument: 1 })).toMatchObject({
      state: "note",
      title: "1 Vorgang aus 2025 ohne Beleg",
      link: { href: "/transactions" },
    });
    expect(check("transaction-documents", { transactionsWithoutDocument: 3 })?.title).toBe("3 Vorgänge aus 2025 ohne Beleg");
    expect(check("transaction-documents")).toBeUndefined();
  });

  it("mentions unpaid documents as a note only", () => {
    expect(check("unpaid", { unpaidInvoices: 1, unpaidExpenses: 2 })).toMatchObject({
      state: "note",
      title: "1 Rechnung und 2 Ausgaben aus 2025 noch offen",
    });
    expect(check("unpaid")).toBeUndefined();
  });

  it("puts changed Voranmeldungen before unfiled ones", () => {
    const q1 = { year: 2025, kind: "quarter", index: 1 } as const;
    const q2 = { year: 2025, kind: "quarter", index: 2 } as const;
    expect(check("vat-returns", { vatReturns: { unfiled: [{ period: q2, dueDate: 0 }], changed: [q1] } })).toMatchObject({
      state: "open",
      title: "1 abgegebene Voranmeldung hat sich geändert",
      link: { href: "/reports/ustva?year=2025" },
    });
    expect(check("vat-returns", { vatReturns: { unfiled: [{ period: q2, dueDate: 0 }], changed: [] } })).toMatchObject({
      state: "open",
      title: "1 Voranmeldung ohne Abgabevermerk",
      detail: "Q2 2025",
    });
  });

  it("passes on the warnings of the Anlage EÜR", () => {
    const euer = { warnings: ["Erster Hinweis", "Zweiter", "Dritter"] } as EuerReport;
    expect(check("euer-warnings", { euer })).toMatchObject({
      state: "open",
      title: "Anlage EÜR: 3 Hinweise",
      detail: "Erster Hinweis (und 2 weitere)",
      link: { href: "/reports/euer?year=2025" },
    });
  });

  const filingCases: [Partial<YearEndFacts>, number, YearEndCheck["state"], string][] = [
    [{ filings: [] }, CURRENT_YEAR, "open", "Anlage EÜR 2025 abgeben und vermerken"],
    [{ changedSinceFiling: true }, CURRENT_YEAR, "open", "Anlage EÜR hat sich seit der Abgabe geändert"],
    [{ filings: [] }, 2025, "note", "Die Anlage EÜR gibst du nach dem Jahresende ab"],
  ];
  it.each(filingCases)("judges the filing of the Anlage EÜR %o in %i", (overrides, currentYear, state, title) => {
    expect(check("euer-filing", overrides, currentYear)).toMatchObject({ state, title });
  });

  describe("Umsatzsteuererklärung", () => {
    const due = { kind: "return", year: 2025, balanceCent: -12_345 } as VatAnnualReturn;
    const filed = [{ filedAt: Math.floor(new Date(2026, 6, 20).getTime() / 1000) } as AnnualFiling];

    it("has no check for a Kleinunternehmer who files none", () => {
      expect(check("vat-annual-return")).toBeUndefined();
    });

    it("asks to file and record it, naming the refund", () => {
      expect(check("vat-annual-return", { vatAnnualReturn: due })).toMatchObject({
        state: "open",
        title: "Umsatzsteuererklärung 2025 abgeben und vermerken",
        link: { href: "/reports/vat-return?year=2025" },
      });
      expect(check("vat-annual-return", { vatAnnualReturn: due })?.detail).toContain("Erstattung nach den Voranmeldungen: 123,45");
    });

    it("is done once filed, open again when the figures changed", () => {
      expect(check("vat-annual-return", { vatAnnualReturn: due, vatAnnualFilings: filed })).toMatchObject({
        state: "done",
        title: "Umsatzsteuererklärung am 20.7.2026 abgegeben",
      });
      expect(
        check("vat-annual-return", { vatAnnualReturn: due, vatAnnualFilings: filed, vatAnnualChangedSinceFiling: true }),
      ).toMatchObject({ state: "open", title: "Umsatzsteuererklärung hat sich seit der Abgabe geändert" });
    });

    it("waits for the end of the year", () => {
      expect(check("vat-annual-return", { vatAnnualReturn: due }, 2025)).toMatchObject({ state: "note" });
    });
  });

  describe("Zusammenfassende Meldungen", () => {
    const q1 = { year: 2025, firstMonth: 1, lastMonth: 3 };
    const q2 = { year: 2025, firstMonth: 4, lastMonth: 6 };

    it("has no check for a year without intra-EU sales", () => {
      expect(check("zm")).toBeUndefined();
    });

    it("names the periods without filing and links to the ZM of the year", () => {
      expect(check("zm", { zm: { unfiled: [{ period: q2, dueDate: 0 }], changed: [], filed: [q1] } })).toMatchObject({
        state: "open",
        title: "1 Zusammenfassende Meldung ohne Abgabevermerk",
        detail: "Q2 2025",
        link: { href: "/reports/zm?year=2025" },
      });
    });

    it("asks for corrections first and is done when every one is filed and unchanged", () => {
      expect(check("zm", { zm: { unfiled: [{ period: q2, dueDate: 0 }], changed: [q1], filed: [] } })).toMatchObject({
        state: "open",
        title: "1 abgegebene ZM hat sich geändert",
      });
      expect(check("zm", { zm: { unfiled: [], changed: [], filed: [q1, q2] } })).toMatchObject({
        state: "done",
        title: "Keine Zusammenfassende Meldung offen",
      });
    });
  });
});
