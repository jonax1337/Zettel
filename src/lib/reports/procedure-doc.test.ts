import { describe, expect, it } from "vitest";
import { FEATURE_LABELS, buildProcedureDoc, type FeatureUsage, type ProcedureDocFacts, type ProcedureDocSettings } from "./procedure-doc";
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
  vendorNumberFormat: "L-{NNNN}",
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
    ...overrides,
  };
}

const headingsOf = (markdown: string, level: "##" | "###") =>
  markdown.split("\n").filter((line) => line.startsWith(level + " "));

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

  it("names each Kleinunternehmer period with its start date", () => {
    const doc = buildProcedureDoc(
      facts({
        kleinunternehmerPeriods: [
          { id: 1, validFrom: 0, isKleinunternehmer: true },
          { id: 2, validFrom: at(2025, 7, 1), isKleinunternehmer: false },
        ],
      }, { isKleinunternehmer: false, vatAccounting: "cash", vatFilingPeriod: "month", vatDeadlineExtension: true }),
    );
    expect(doc).toContain(
      "von Beginn an: Kleinunternehmer (§ 19 UStG); ab 1.7.2025: Regelbesteuerung; Istversteuerung (nach vereinnahmten Entgelten, § 20 UStG); Voranmeldung monatlich; mit Dauerfristverlängerung",
    );
  });

  it("names no Soll- or Istversteuerung for a Kleinunternehmer throughout", () => {
    const doc = buildProcedureDoc(facts({ kleinunternehmerPeriods: [{ id: 1, validFrom: 0, isKleinunternehmer: true }] }));
    expect(doc).toContain("| Besteuerung | von Beginn an: Kleinunternehmer (§ 19 UStG); Voranmeldung vierteljährlich; ohne Dauerfristverlängerung |");
  });

  it("states Voranmeldung and Dauerfristverlängerung for each filing period", () => {
    expect(buildProcedureDoc(facts({}, { vatFilingPeriod: "none" }))).toContain("keine Voranmeldung (vom Finanzamt befreit)");
  });

  it("shows the number formats with an example", () => {
    const doc = buildProcedureDoc(facts({}, { invoiceNumberFormat: "R{YY}{MM}-{NNN}", vendorNumberFormat: "LF{NNN}" }));
    expect(doc).toContain("| Rechnungen | `R{YY}{MM}-{NNN}` | `R2612-001` |");
    expect(doc).toContain("| Lieferanten | `LF{NNN}` | `LF001` |");
    expect(doc).toContain("| Kunden | `K-NNNN` (fest) | `K-0001` |");
  });

  it("describes the automatic backup from the settings", () => {
    expect(buildProcedureDoc(facts())).toContain("Das automatische Backup ist ausgeschaltet.");
    const weekly = buildProcedureDoc(facts({}, { autoBackupIntervalDays: 7, lastAutoBackupAt: at(2026, 11, 29) }));
    expect(weekly).toContain("Das automatische Backup läuft wöchentlich beim Start der App");
    expect(weekly).toContain("zuletzt am 29.11.2026");
    expect(buildProcedureDoc(facts({}, { autoBackupIntervalDays: 3 }))).toContain("läuft alle 3 Tage");
  });

  it("names the documents root and uses it for the backup folder", () => {
    const doc = buildProcedureDoc(facts({ documentsRoot: "C:\\Users\\erika\\Documents\\Zettel" }));
    expect(doc).toContain("Tatsächlicher Root beim Erzeugen dieser Fassung: `C:\\Users\\erika\\Documents\\Zettel`");
    expect(doc).toContain("lokal `C:\\Users\\erika\\Documents\\Zettel`, Unterordner `Backups/`");
  });

  it("marks each feature as used or not from its record count", () => {
    const doc = buildProcedureDoc(facts({ usage: { ...NO_USAGE, bankTransactions: 12, assets: 2 } }));
    expect(doc).toContain("| Bank-Abgleich (eingelesene Kontoumsätze) | ja | 12 |");
    expect(doc).toContain("| Anlageverzeichnis (Anlagen und AfA) | ja | 2 |");
    expect(doc).toContain("| Zeiterfassung | bisher nicht | 0 |");
  });

  it("has every section and subsection of docs/verfahrensdokumentation.md", () => {
    const doc = buildProcedureDoc(facts());
    for (const level of ["##", "###"] as const) {
      const missing = headingsOf(template, level).filter((heading) => !headingsOf(doc, level).includes(heading));
      expect(missing).toEqual([]);
    }
  });
});
