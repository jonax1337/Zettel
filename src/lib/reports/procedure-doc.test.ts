import { describe, expect, it } from "vitest";
import {
  FEATURE_LABELS,
  PROCEDURE_DOC_TEMPLATE_FACTS,
  buildProcedureDoc,
  type FeatureUsage,
  type ProcedureDocFacts,
  type ProcedureDocSettings,
} from "./procedure-doc";
import template from "../../../docs/verfahrensdokumentation.md?raw";

const BLANK_SETTINGS: ProcedureDocSettings = {
  companyName: "",
  ownerName: "",
  street: "",
  postalCode: "",
  city: "",
  taxNumber: "",
  vatId: null,
  registerCourt: null,
  registerNumber: null,
  legalForm: "freelancer",
  isKleinunternehmer: true,
  vatAccounting: "accrual",
  vatFilingPeriod: "quarter",
  vatDeadlineExtension: false,
  zugferdProfile: "en16931",
  invoiceNumberFormat: "RE-{YYYY}-{NNNN}",
  offerNumberFormat: "AN-{YYYY}-{NNNN}",
  expenseNumberFormat: "EX-{YYYY}-{NNNN}",
  reminderNumberFormat: "MA-{YYYY}-{NNNN}",
  autoBackupIntervalDays: 0,
  lastAutoBackupAt: null,
};

const NO_USAGE = Object.fromEntries(Object.keys(FEATURE_LABELS).map((key) => [key, 0])) as FeatureUsage;
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

function facts(overrides: Partial<ProcedureDocFacts> = {}, settings: Partial<ProcedureDocSettings> = {}): ProcedureDocFacts {
  return {
    generatedAt: new Date(2026, 11, 3),
    appVersion: "0.28.0",
    settings: { ...BLANK_SETTINGS, ...settings },
    kleinunternehmerPeriods: [],
    documentsRoot: null,
    usage: NO_USAGE,
    sandbox: false,
    ...overrides,
  };
}

const KLEINUNTERNEHMER_FROM_THE_BEGINNING = { id: 1, validFrom: 0, isKleinunternehmer: true };
const REGULAR_FROM_JULY_2025 = { id: 2, validFrom: at(2025, 7, 1), isKleinunternehmer: false };

const besteuerungOf = (doc: string) => doc.split("\n").find((line) => line.startsWith("| Besteuerung |"));
const bodyOf = (doc: string) => doc.slice(doc.indexOf("## 1. "));

describe("docs/verfahrensdokumentation.md", () => {
  it("is the generator output without any facts", () => {
    expect(buildProcedureDoc(PROCEDURE_DOC_TEMPLATE_FACTS)).toBe(template.replaceAll("\r\n", "\n"));
  });
});

describe("buildProcedureDoc", () => {
  it("fills in what the settings state", () => {
    const doc = buildProcedureDoc(
      facts(
        {},
        {
          ownerName: "Erika Muster",
          companyName: "Muster Webdesign",
          street: "Hauptstr. 1",
          postalCode: "10115",
          city: "Berlin",
          taxNumber: "12/345/67890",
          vatId: "DE123456789",
          legalForm: "trade",
          zugferdProfile: "extended",
        },
      ),
    );
    expect(doc).toContain("| Unternehmen / Inhaber | Erika Muster, Muster Webdesign |");
    expect(doc).toContain("| Anschrift | Hauptstr. 1, 10115 Berlin |");
    expect(doc).toContain("| Steuernummer / USt-IdNr. | Steuernummer 12/345/67890; USt-IdNr. DE123456789 |");
    expect(doc).toContain("| Einkunftsart | Einkünfte aus Gewerbebetrieb |");
    expect(doc).toContain("ZUGFeRD/Factur-X-XML (Profil Extended)");
    expect(doc).toContain("| Zettel | Angebote, Rechnungen, Mahnungen, Ausgaben, Auswertungen | 0.28.0 |");
    expect(doc).toContain("| Stand dieser Fassung | 3.12.2026 |");
  });

  it("leaves a placeholder where the settings are empty", () => {
    const doc = buildProcedureDoc(facts({ appVersion: "" }));
    expect(doc).toContain("| Unternehmen / Inhaber | [Name] |");
    expect(doc).toContain("| Anschrift | [Straße, PLZ Ort] |");
    expect(doc).toContain("Steuernummer [Nummer]; USt-IdNr. [Nummer, falls vorhanden]");
    expect(doc).toContain("| Tätigkeit | [kurze Beschreibung der Leistungen] |");
    expect(doc).toContain("[Versionsnummer]");
    expect(doc).toContain("[Pfad des Dokumente-Roots auf dem eingesetzten Rechner]");
  });

  it("states what only the owner can confirm as a placeholder, not as a fact", () => {
    const doc = buildProcedureDoc(facts());
    expect(doc).toContain("| Gewinnermittlung | [bestätigen: Einnahmenüberschussrechnung (Anlage EÜR)] |");
    expect(doc).toContain("[bestätigen: Mindestens eine Kopie liegt außerhalb des Rechners]");
    expect(doc).toContain("[bestätigen: Backup-Passwörter werden getrennt vom Rechner aufbewahrt]");
    expect(doc).toContain("[bestätigen: Echte Belege entstehen ausschließlich im Echtbetrieb]");
    expect(doc).not.toMatch(/^- Mindestens eine Kopie liegt außerhalb des Rechners/m);
  });

  describe("Besteuerung", () => {
    it("names each Kleinunternehmer period with its start date", () => {
      const doc = buildProcedureDoc(
        facts(
          { kleinunternehmerPeriods: [KLEINUNTERNEHMER_FROM_THE_BEGINNING, REGULAR_FROM_JULY_2025] },
          { isKleinunternehmer: false, vatAccounting: "cash", vatFilingPeriod: "month", vatDeadlineExtension: true },
        ),
      );
      expect(besteuerungOf(doc)).toBe(
        "| Besteuerung | von Beginn an: Kleinunternehmer (§ 19 UStG); ab 1.7.2025: Regelbesteuerung; Istversteuerung (nach vereinnahmten Entgelten, § 20 UStG); Voranmeldung monatlich; mit Dauerfristverlängerung (§ 46 UStDV) |",
      );
    });

    it("names no Voranmeldung and no Dauerfristverlängerung for a Kleinunternehmer throughout", () => {
      const doc = buildProcedureDoc(
        facts({ kleinunternehmerPeriods: [KLEINUNTERNEHMER_FROM_THE_BEGINNING] }, { vatFilingPeriod: "month", vatDeadlineExtension: true }),
      );
      expect(besteuerungOf(doc)).toBe(
        "| Besteuerung | von Beginn an: Kleinunternehmer (§ 19 UStG); keine Umsatzsteuer-Voranmeldung, außer für Zeiträume mit Steuer auf Leistungen nach § 13b UStG oder auf innergemeinschaftliche Erwerbe |",
      );
    });

    it("names no Dauerfristverlängerung when the Finanzamt exempted from the Voranmeldung", () => {
      const doc = buildProcedureDoc(
        facts({}, { isKleinunternehmer: false, vatFilingPeriod: "none", vatDeadlineExtension: true }),
      );
      expect(besteuerungOf(doc)).toBe(
        "| Besteuerung | Regelbesteuerung; Sollversteuerung (nach vereinbarten Entgelten); keine Voranmeldung (vom Finanzamt befreit) |",
      );
      expect(doc).not.toContain("Dauerfristverlängerung (§ 46 UStDV)");
    });

    it("states Voranmeldung and no Dauerfristverlängerung for a regularly taxed quarter filer", () => {
      expect(besteuerungOf(buildProcedureDoc(facts({}, { isKleinunternehmer: false })))).toBe(
        "| Besteuerung | Regelbesteuerung; Sollversteuerung (nach vereinbarten Entgelten); Voranmeldung vierteljährlich; ohne Dauerfristverlängerung |",
      );
    });
  });

  it("escapes pipes and line breaks of user values in tables", () => {
    const doc = buildProcedureDoc(
      facts({}, { companyName: "Muster | Söhne\nund Töchter", street: "Weg 1", postalCode: "1", city: "A|B", invoiceNumberFormat: "RE|{NNNN}" }),
    );
    expect(doc).toContain("| Unternehmen / Inhaber | Muster \\| Söhne und Töchter |");
    expect(doc).toContain("| Anschrift | Weg 1, 1 A\\|B |");
    expect(doc).toContain("| Rechnungen | \x60RE\\|{NNNN}\x60 | \x60RE\\|0001\x60 |");
  });

  it("shows the number formats with an example and fixed formats for the rest", () => {
    const doc = buildProcedureDoc(facts({}, { invoiceNumberFormat: "R{YY}{MM}-{NNN}" }));
    expect(doc).toContain("| Rechnungen | \x60R{YY}{MM}-{NNN}\x60 | \x60R2612-001\x60 |");
    expect(doc).toContain("| Kunden | \x60K-NNNN\x60 (fest) | \x60K-0001\x60 |");
    expect(doc).toContain("| Lieferanten | \x60L-NNNN\x60 (fest) | \x60L-0001\x60 |");
  });

  it("describes the automatic backup from the settings", () => {
    expect(buildProcedureDoc(facts())).toContain("Das automatische Backup ist ausgeschaltet.");
    const weekly = buildProcedureDoc(facts({}, { autoBackupIntervalDays: 7, lastAutoBackupAt: at(2026, 11, 29) }));
    expect(weekly).toContain("Intervall des automatischen Backups: wöchentlich (zuletzt am 29.11.2026)");
    expect(buildProcedureDoc(facts({}, { autoBackupIntervalDays: 3 }))).toContain("alle 3 Tage (bisher noch nie)");
  });

  it("names the documents root and uses it for the backup folder", () => {
    const doc = buildProcedureDoc(facts({ documentsRoot: "C:\\Users\\erika\\Documents\\Zettel" }));
    expect(doc).toContain("Tatsächlicher Root beim Erzeugen dieser Fassung: \x60C:\\Users\\erika\\Documents\\Zettel\x60");
    expect(doc).toContain("lokal \x60C:\\Users\\erika\\Documents\\Zettel\x60, Unterordner \x60Backups/\x60");
  });

  it("marks each feature as used or not from its record count", () => {
    const doc = buildProcedureDoc(facts({ usage: { ...NO_USAGE, bankTransactions: 12, assets: 2 } }));
    expect(doc).toContain("| Bank-Abgleich (eingelesene Kontoumsätze) | ja | 12 |");
    expect(doc).toContain("| Anlageverzeichnis (Anlagen und AfA) | ja | 2 |");
    expect(doc).toContain("| Zeiterfassung | bisher nicht | 0 |");
  });

  it("warns on top that a document made in the Sandbox is no real one", () => {
    const sandboxDoc = buildProcedureDoc(facts({ sandbox: true }));
    expect(sandboxDoc.startsWith("> **Erzeugt in der Sandbox (Testdaten), nicht für die Buchführung verwenden.**")).toBe(true);
    expect(buildProcedureDoc(facts())).not.toContain("Sandbox (Testdaten)");
  });

  it("describes a full restore without a safety backup and with the counters of the backup", () => {
    const doc = buildProcedureDoc(facts());
    expect(doc).toContain("legt die vollständige Wiederherstellung nicht an");
    expect(doc).toContain("zettel.db.bak");
    expect(doc).toContain("Die Nummernzähler stehen danach auf dem Stand des Backups");
  });

  it("keeps the Verfahrensdokumentation impersonal outside the hint block", () => {
    expect(bodyOf(buildProcedureDoc(facts())).replace(/^Hinweis \(löschen\):.*$/m, "")).not.toMatch(/\b(du|dein\w*|dir|dich)\b/i);
  });

  it("keeps bullets short enough to read", () => {
    const tooLong = bodyOf(buildProcedureDoc(facts()))
      .split("\n")
      .filter((line) => /^\s*(- |\d\. )/.test(line) && line.length > 480);
    expect(tooLong).toEqual([]);
  });
});
