/**
 * The Verfahrensdokumentation (GoBD) as Markdown, prefilled from what Zettel knows. What it cannot know
 * stays a visible placeholder in [square brackets]. The text of docs/verfahrensdokumentation.md follows
 * this file section by section; procedure-doc.test.ts fails when their headings drift apart.
 */
import { FROM_THE_BEGINNING, type KleinunternehmerPeriod } from "$lib/db/kleinunternehmer";
import type { Settings } from "$lib/db/schema";
import { formatInvoiceNumber } from "$lib/utils/invoice-number";

export type ProcedureDocSettings = Pick<
  Settings,
  | "companyName"
  | "ownerName"
  | "street"
  | "postalCode"
  | "city"
  | "taxNumber"
  | "vatId"
  | "registerCourt"
  | "registerNumber"
  | "legalForm"
  | "isKleinunternehmer"
  | "vatAccounting"
  | "vatFilingPeriod"
  | "vatDeadlineExtension"
  | "zugferdProfile"
  | "invoiceNumberFormat"
  | "offerNumberFormat"
  | "expenseNumberFormat"
  | "reminderNumberFormat"
  | "vendorNumberFormat"
  | "autoBackupIntervalDays"
  | "lastAutoBackupAt"
>;

/** Optional features Zettel can tell are in use from the data (number of records each). */
export const FEATURE_LABELS = {
  offers: "Angebote",
  reminders: "Mahnungen",
  recurringInvoices: "Wiederkehrende Rechnungen",
  timeEntries: "Zeiterfassung",
  foreignCurrency: "Rechnungen und Ausgaben in Fremdwährung",
  bankTransactions: "Bank-Abgleich (eingelesene Kontoumsätze)",
  bankStatements: "Saldenprüfung (eingelesene Kontoauszüge mit Salden)",
  expenseDiscounts: "Skonto auf Ausgaben",
  recurringExpenses: "Wiederkehrende Ausgaben",
  transactions: "Vorgänge (sonstige Einnahmen und Ausgaben, Privat, Steuerzahlungen)",
  flatRates: "Pauschalen",
  assets: "Anlageverzeichnis (Anlagen und AfA)",
  filings: "Abgabevermerke (UStVA, Anlage EÜR, Umsatzsteuererklärung, ZM)",
} as const;

export type FeatureKey = keyof typeof FEATURE_LABELS;
export type FeatureUsage = Record<FeatureKey, number>;

export type ProcedureDocFacts = {
  generatedAt: Date;
  appVersion: string;
  settings: ProcedureDocSettings;
  /** Oldest first. */
  kleinunternehmerPeriods: KleinunternehmerPeriod[];
  /** Null when the documents root could not be resolved. */
  documentsRoot: string | null;
  usage: FeatureUsage;
};

const INCOME_KIND: Record<Settings["legalForm"], string> = {
  freelancer: "Einkünfte aus selbständiger Arbeit (Freiberufler)",
  trade: "Einkünfte aus Gewerbebetrieb",
};

const VAT_ACCOUNTING: Record<Settings["vatAccounting"], string> = {
  accrual: "Sollversteuerung (nach vereinbarten Entgelten)",
  cash: "Istversteuerung (nach vereinnahmten Entgelten, § 20 UStG)",
};

const VAT_FILING: Record<Settings["vatFilingPeriod"], string> = {
  month: "Voranmeldung monatlich",
  quarter: "Voranmeldung vierteljährlich",
  none: "keine Voranmeldung (vom Finanzamt befreit)",
};

const ZUGFERD_PROFILE: Record<Settings["zugferdProfile"], string> = {
  basic: "Basic",
  en16931: "EN 16931",
  extended: "Extended",
};

const placeholder = (hint: string) => "[" + hint + "]";
const orPlaceholder = (value: string | null | undefined, hint: string) => value?.trim() || placeholder(hint);
const code = (text: string) => "`" + text + "`";

function companyName({ ownerName, companyName }: ProcedureDocSettings): string {
  const names = [ownerName, companyName].map((name) => name.trim()).filter(Boolean);
  return names.length > 0 ? names.join(", ") : placeholder("Name");
}

function legalFormText(settings: ProcedureDocSettings): string {
  const register = [settings.registerCourt, settings.registerNumber].filter(Boolean).join(" ");
  return [placeholder("Rechtsform"), register && "Handelsregister: " + register].filter(Boolean).join(", ");
}

function address({ street, postalCode, city }: ProcedureDocSettings): string {
  const cityLine = [postalCode, city].filter(Boolean).join(" ");
  const parts = [street, cityLine].filter(Boolean);
  return parts.length === 2 ? parts.join(", ") : placeholder("Straße, PLZ Ort");
}

function taxIds({ taxNumber, vatId }: ProcedureDocSettings): string {
  return [
    "Steuernummer " + orPlaceholder(taxNumber, "Nummer"),
    "USt-IdNr. " + orPlaceholder(vatId, "Nummer, falls vorhanden"),
  ].join("; ");
}

function periodText({ validFrom, isKleinunternehmer }: KleinunternehmerPeriod): string {
  const from = validFrom === FROM_THE_BEGINNING ? "von Beginn an" : "ab " + new Date(validFrom * 1000).toLocaleDateString("de-DE");
  return from + ": " + (isKleinunternehmer ? "Kleinunternehmer (§ 19 UStG)" : "Regelbesteuerung");
}

function taxationText({ settings, kleinunternehmerPeriods: periods }: ProcedureDocFacts): string {
  const status =
    periods.length > 0
      ? periods.map(periodText)
      : [settings.isKleinunternehmer ? "Kleinunternehmer (§ 19 UStG)" : "Regelbesteuerung"];
  const regular = periods.some((p) => !p.isKleinunternehmer) || (periods.length === 0 && !settings.isKleinunternehmer);
  return [
    ...status,
    regular ? VAT_ACCOUNTING[settings.vatAccounting] : null,
    VAT_FILING[settings.vatFilingPeriod],
    settings.vatDeadlineExtension ? "mit Dauerfristverlängerung (§ 46 UStDV)" : "ohne Dauerfristverlängerung",
  ]
    .filter(Boolean)
    .join("; ");
}

function row(...cells: string[]): string {
  return "| " + cells.join(" | ") + " |";
}

function featureTable(usage: FeatureUsage): string[] {
  return [
    row("Funktion", "Genutzt", "Datensätze"),
    row("---", "---", "---"),
    ...(Object.keys(FEATURE_LABELS) as FeatureKey[]).map((key) =>
      row(FEATURE_LABELS[key], usage[key] > 0 ? "ja" : "bisher nicht", String(usage[key])),
    ),
  ];
}

function numberRow(label: string, format: string, date: Date, counter = 1): string {
  return row(label, code(format), code(formatInvoiceNumber(format, counter, date)));
}

function numberTable(settings: ProcedureDocSettings, date: Date): string[] {
  return [
    row("Beleg", "Format", "Beispiel"),
    row("---", "---", "---"),
    numberRow("Rechnungen", settings.invoiceNumberFormat, date),
    numberRow("Angebote", settings.offerNumberFormat, date),
    numberRow("Ausgaben", settings.expenseNumberFormat, date),
    numberRow("Mahnungen", settings.reminderNumberFormat, date),
    numberRow("Lieferanten", settings.vendorNumberFormat, date),
    row("Kunden", code("K-NNNN") + " (fest)", code("K-0001")),
    row("Vorgänge, Pauschalen, Anlagen", code("VG-NNNN") + ", " + code("PA-NNNN") + ", " + code("AV-NNNN") + " (fest)", code("VG-0001")),
  ];
}

function intervalText(days: number): string {
  if (days === 1) return "täglich";
  if (days === 7) return "wöchentlich";
  return "alle " + days + " Tage";
}

function autoBackupText({ autoBackupIntervalDays: days, lastAutoBackupAt: last }: ProcedureDocSettings): string {
  if (days <= 0) return "Das automatische Backup ist ausgeschaltet. " + placeholder("Manuell jeweils ___.");
  const lastRun = last ? "zuletzt am " + new Date(last * 1000).toLocaleDateString("de-DE") : "bisher noch nie";
  return (
    "Das automatische Backup läuft " + intervalText(days) + " beim Start der App als rotierender Wochen-Snapshot (" +
    code("auto-<Wochentag>.zip") + ", unverschlüsselt, " + lastRun + "). Zusätzlich sind manuelle Backups möglich."
  );
}

function rootText(root: string | null): string {
  return root ? code(root) : placeholder("Pfad des Dokumente-Roots auf dem eingesetzten Rechner");
}

function generalSection(facts: ProcedureDocFacts): string[] {
  const { settings, appVersion, generatedAt } = facts;
  return [
    "## 1. Allgemeine Beschreibung",
    "",
    row("", ""),
    row("---", "---"),
    row("Unternehmen / Inhaber", companyName(settings)),
    row("Rechtsform", legalFormText(settings)),
    row("Anschrift", address(settings)),
    row("Steuernummer / USt-IdNr.", taxIds(settings)),
    row("Besteuerung", taxationText(facts)),
    row("Einkunftsart", INCOME_KIND[settings.legalForm]),
    row("Gewinnermittlung", "Einnahmenüberschussrechnung (Anlage EÜR)"),
    row("Tätigkeit", placeholder("kurze Beschreibung der Leistungen")),
    row("Verantwortlich für die Dokumentation", placeholder("Name")),
    row("Stand dieser Fassung", generatedAt.toLocaleDateString("de-DE")),
    row("Gültig ab", placeholder("Datum")),
    "",
    "**Eingesetzte Software**",
    "",
    row("Software", "Zweck", "Version", "Einsatz seit"),
    row("---", "---", "---", "---"),
    row("Zettel", "Angebote, Rechnungen, Mahnungen, Ausgaben, Auswertungen", orPlaceholder(appVersion, "Versionsnummer"), placeholder("Datum")),
    row(placeholder("Bank-Software / Online-Banking"), "Zahlungseingänge, Kontoauszüge", placeholder("–"), placeholder("Datum")),
    row(placeholder("Steuerberater-Schnittstelle, z. B. DATEV"), "Übergabe der Buchungsdaten", placeholder("–"), placeholder("Datum")),
    row(placeholder("weitere Software, z. B. Mail-Programm, Textverarbeitung, Mein ELSTER"), placeholder("Zweck"), placeholder("–"), placeholder("Datum")),
    "",
    "Bei jedem Versionswechsel von Zettel die Tabelle und die Änderungshistorie (Abschnitt 6) ergänzen.",
    "",
    "**Genutzte Funktionen von Zettel**",
    "",
    ...featureTable(facts.usage),
    "",
    "Die Tabelle zeigt, was in den Daten vorkommt. Abschnitte zu Funktionen, die du nicht nutzt, kannst du streichen.",
    "",
  ];
}

function userDocSection(facts: ProcedureDocFacts): string[] {
  const { settings } = facts;
  return [
    "## 2. Anwenderdokumentation",
    "",
    "### 2.1 Belegfluss Ausgangsrechnungen",
    "",
    "1. **Angebot** (" + code("AN-JJJJ-NNNN") + "): wird als PDF/A-3 erzeugt. Angebote können in eine Rechnung umgewandelt werden.",
    "2. **Rechnung als Entwurf**: Positionen, Kunde und Konditionen erfassen. Ein Entwurf trägt nur einen Platzhalter (" + code("Entwurf #xxxx") + ") und noch keine Rechnungsnummer. Entwürfe dürfen frei geändert und gelöscht werden. „PDF-Vorschau“ zeigt einen Entwurf als PDF mit dem Aufdruck „ENTWURF“; sie ist kein Beleg (siehe 3.2).",
    "3. **Rechnung ausstellen** (Versand oder PDF-Erzeugung): Erst jetzt wird die fortlaufende Rechnungsnummer vergeben, das PDF erzeugt und die Rechnung **versiegelt** (siehe 3.5). Ab hier ist sie nicht mehr änderbar, außer über „Zurück zu Entwurf“ (nur für versendete Rechnungen ohne erfasste Zahlung und ohne Stornorechnung; die Rechnung behält ihre Nummer, der Schritt wird versiegelt und protokolliert, siehe 3.3).",
    "4. **Versand**: " + placeholder("per E-Mail aus dem Mailprogramm / per Post / Download aus Zettel") + ". Zettel setzt den Versendet-Zeitpunkt beim Ausstellen, nicht erst, wenn die E-Mail im Mailprogramm tatsächlich abgeschickt wird (Zettel übergibt nur PDF und Empfänger an das Mailprogramm). " + placeholder("Wie du den tatsächlichen Versand nachweist, z. B. gesendete E-Mail im Mail-Archiv.") ,
    "5. **Zahlung**: Zahlungseingänge werden je Rechnung erfasst (Datum, Betrag), von Hand oder aus dem Kontoauszug (2.3). Teilzahlungen sind möglich; die Rechnung gilt erst bei vollständiger Zahlung als bezahlt.",
    "6. **Mahnung** (" + code("MA-JJJJ-NNNN") + "): bei Zahlungsverzug erzeugt Zettel eine Mahnung als PDF zur Rechnung.",
    "7. **Korrektur / Storno**: Fehler in einer ausgestellten Rechnung werden nicht durch Ändern, sondern durch eine **Stornorechnung** (Gutschrift mit Bezug auf die Originalrechnung) und eine neue Rechnung korrigiert. " + placeholder("Ergänzen: eigener Ablauf bei Stornos, z. B. Rücksprache mit dem Kunden."),
    "",
    "Rechnungsformat: PDF/A-3 mit eingebettetem ZUGFeRD/Factur-X-XML (Profil " + ZUGFERD_PROFILE[settings.zugferdProfile] + "); für Behörden mit Leitweg-ID zusätzlich XRechnung (CII-XML). " + placeholder("Abweichungen, z. B. nur PDF ohne XML an Privatkunden"),
    "",
    "Weitere Wege zu einer Rechnung:",
    "",
    "- **Wiederkehrende Rechnungen**: Eine Vorlage (Kunde, Rhythmus, Positionen) erzeugt auf deinen Klick einen Rechnungsentwurf, nie von selbst. Die Rechnung entsteht erst beim Ausstellen wie oben. Die Vorlage selbst steht nicht im Änderungsprotokoll, die erzeugten Rechnungen schon.",
    "- **Zeiterfassung**: Die Abrechnung legt zuerst einen Rechnungsentwurf an und ordnet ihm die Zeiteinträge zu; ein Eintrag lässt sich nicht doppelt abrechnen. Einträge werden erst frei, wenn der Entwurf gelöscht oder verworfen wird. Zeiteinträge und Projekte stehen nicht im Änderungsprotokoll.",
    "- **Fremdwährung**: Eine Rechnung in Fremdwährung trägt Währung und Wechselkurs; Zettel speichert den Eurobetrag beim Ausstellen und ändert ihn danach nicht mehr. Auswertungen und der DATEV-Export nehmen diesen Wert.",
    "",
    "### 2.2 Eingangsrechnungen und Ausgaben",
    "",
    "- Eingangsrechnungen werden als Ausgabe erfasst (Lieferant, Datum, Beträge, Positionen) und das Original importiert: PDF, E-Rechnung als XML oder Foto bzw. Scan. Zettel legt es unter " + code("Eingangsrechnungen/<Lieferant>/") + " ab.",
    "- ZUGFeRD-/Factur-X-Rechnungen und reine XML-E-Rechnungen (XRechnung/CII, UBL) werden beim Import ausgelesen. Bei PDFs ohne XML, Fotos und Scans werden Datum, Betrag, Rechnungsnummer und Lieferant als Vorschlag erkannt (bei Fotos und Scans über die Texterkennung des Betriebssystems, lokal) und von dir geprüft. Bei Gutschriften und Rechnungen in fremder Währung übernimmt Zettel die Beträge nicht.",
    "- Belege, die noch nicht erfasst sind, landen im Eingangsordner " + code("Eingang/") + " unter dem Dokumente-Root, etwa vom Handy über einen synchronisierten Ordner. Die Ausgabenliste zeigt sie als „zu erfassen“; nach dem Erfassen verschiebt Zettel die Datei nach " + code("Eingangsrechnungen/<Lieferant>/") + ", Fehlgriffe nach " + code("Eingang/Aussortiert/") + ". Gelöscht wird nichts. " + placeholder("Wie Papierbelege digitalisiert werden, wer sie prüft und ob und wann Papieroriginale vernichtet werden."),
    "- Regelmäßige Kosten (Miete, Abos) werden als **wiederkehrende Ausgabe** angelegt; Zettel erzeugt die einzelne Ausgabe nur auf deinen Klick oder beim Zuordnen des Kontoumsatzes, mit der Dauerrechnung oder dem Vertrag als Beleg. Die Vorlage steht nicht im Änderungsprotokoll, die erzeugten Ausgaben schon.",
    "- Der Originalbeleg ist maßgeblich, nicht die erfassten Felder; bei einer reinen XML-E-Rechnung ist das die XML-Datei.",
    "- Zahlungen werden je Ausgabe erfasst (Datum, Betrag, Bank oder bar), von Hand oder aus dem Kontoauszug (2.3). Teilzahlungen sind möglich; die Ausgabe gilt erst bei vollständiger Zahlung als bezahlt, und die Anlage EÜR zählt jede Zahlung an ihrem Tag. Eine Ausgabe mit Zahlungen ist nicht mehr änderbar, bis die Zahlungen entfernt sind.",
    "- Zieht ein Lieferant Skonto ab, wird der offene Rest einer teilbezahlten Ausgabe als **Skonto** ausgebucht (Datum, Betrag); die Ausgabe gilt dann als bezahlt. Der Skonto ist keine Zahlung: Die Anlage EÜR zählt weiter nur die Zahlungen, die Vorsteuer sinkt um seinen Steueranteil in der Voranmeldung des Skontodatums (§ 17 UStG). Solange ein Skonto besteht, lassen sich die Zahlungen der Ausgabe nicht ändern; bei Reverse Charge bucht Zettel keinen Skonto aus.",
    "- Bei einer Ausgabe wählst du, wie die Umsatzsteuer läuft: Steuer auf der Rechnung, § 13b UStG (Leistung aus der EU oder dem Drittland) oder innergemeinschaftlicher Erwerb. Zettel überträgt das in die Voranmeldung (2.4).",
    "- Prüfung und Freigabe: " + placeholder("wer, wann, z. B. wöchentlich") + ".",
    "- Geld ohne Rechnung wird als **Vorgang** erfasst (Finanzen → Vorgänge): sonstige Einnahmen und Ausgaben ohne Kunden oder Lieferanten, Privatentnahmen und -einlagen, Zahlungen an das und Erstattungen vom Finanzamt, jeweils per Bank oder bar. Jeder Vorgang trägt eine Nummer " + code("VG-…") + ", die auch im DATEV-Export als Belegfeld steht. Zu einem Vorgang lässt sich ein Beleg anhängen (PDF, E-Rechnung als XML oder Foto, z. B. Kassenbon oder Steuerbescheid): Zettel kopiert die Datei beim Speichern in " + code("Vorgaenge/<Jahr der Zahlung>/") + " und überschreibt dort nie etwas; wird der Vorgang gelöscht oder der Beleg ersetzt oder entfernt, bleibt die Datei liegen. Der Jahresabschluss weist darauf hin, wenn sonstige Einnahmen oder Ausgaben eines Jahres keinen Beleg haben; Privatbewegungen und Steuerzahlungen brauchen keinen. " + placeholder("Wo Belege liegen, die nicht in Zettel hängen, z. B. Kontoauszug; wann ein Eigenbeleg angefertigt wird."),
    "- Beträge ohne Beleg und ohne Zahlung vom Geschäftskonto werden als **Pauschale** erfasst (Vorgänge → Pauschalen): Homeoffice-Tagespauschale, Jahrespauschale fürs Arbeitszimmer, Verpflegungsmehraufwand, Fahrten mit dem Privatwagen, Entfernungspauschale sowie private Nutzung und Wege mit dem Firmenwagen. Zettel rechnet den Betrag aus Tagen, Monaten oder Kilometern mit den Sätzen des Jahres und speichert ihn; jede Pauschale trägt eine Nummer " + code("PA-…") + ". Die Aufzeichnungen dazu liegen außerhalb von Zettel: " + placeholder("z. B. Kalender für Homeoffice-Tage, Reisekostenaufstellung, Fahrtenliste, Bruttolistenpreis aus dem Kaufvertrag") + ".",
    "- Das **Anlageverzeichnis** (§ 4 Abs. 3 Satz 5 EStG) führt Zettel unter Finanzen → Anlagen: Bezeichnung, Tag der Anschaffung oder Einlage, Anschaffungskosten oder Einlagewert, Abschreibungsmethode und Nutzungsdauer, Abgang mit Tag, Art und Erlös. Die AfA rechnet Zettel bei jeder Auswertung neu aus diesen Angaben; jedes Anlagegut trägt eine Nummer " + code("AV-…") + ", ein Kauf verweist auf seine Ausgabe. GWG über 250 € stehen im Verzeichnis, wenn sie als Anlagegut erfasst sind; als Ausgabe der Kategorie „Hardware (Sofortabschreibung GWG)“ gehen Tag und Kosten aus der Ausgabe hervor (§ 6 Abs. 2 Satz 5 EStG). " + placeholder("Wo Kaufverträge, Gutachten zum Teilwert und Nachweise zur betrieblichen Nutzung liegen") + ".",
    "",
    "### 2.3 Bankimport und Zahlungsabgleich",
    "",
    "- Kontoauszüge werden als CAMT.053- oder MT940-Datei aus dem Online-Banking eingelesen (Finanzen → Bank-Abgleich). Zettel speichert jeden Umsatz mit Konto, Datum, Betrag, Gegenpartei, IBAN und Verwendungszweck; ein Umsatz, der schon eingelesen ist, wird an Datum, Betrag, Währung und Bankreferenz erkannt und nicht doppelt gespeichert. Aus CAMT.053- und MT940-Dateien speichert Zettel außerdem Anfangs- und Schlusssaldo je Auszug; die Saldenprüfung meldet im Bank-Abgleich und im Jahresabschluss, wenn der Schlusssaldo eines Auszugs nicht der Anfangssaldo des nächsten ist (ein Auszug fehlt) oder die Salden eines Auszugs nicht zu seinen Umsätzen passen. " + placeholder("Wie oft du Auszüge einliest, z. B. monatlich, und welche Konten."),
    "- Jeder Umsatz wird zugeordnet: als Zahlung auf eine Rechnung oder Ausgabe (ein Umsatz kann mehrere Rechnungen oder Ausgaben bezahlen), als Vorgang (sonstige Einnahme oder Ausgabe, Privatbewegung, Steuerzahlung) oder als „kein Betriebsvorgang“, etwa eine Umbuchung zwischen eigenen Konten. Zettel schlägt Zuordnungen vor; zugeordnet wird nur, was du bestätigst. Fehlt der Beleg noch, legst du die Ausgabe oder den Vorgang aus dem Umsatz heraus an.",
    "- Jede Zuordnung, jedes Lösen und jede Markierung erscheint im Änderungsprotokoll (3.4). Offene Umsätze nennt die Aufgabenliste der Übersicht.",
    "- Nicht zuordenbare Zahlungen: " + placeholder("Vorgehen, z. B. Rückfrage beim Kunden, Eigenbeleg") + ".",
    "",
    "### 2.4 Steuerauswertungen und Übergabe an die Steuerberatung",
    "",
    "- Zettel bereitet die Steuerangaben vor: Umsatzsteuer-Voranmeldung (UStVA, je Monat oder Quartal), Anlage EÜR, Umsatzsteuererklärung (Ausfüllhilfe) und Zusammenfassende Meldung (ZM) für innergemeinschaftliche Leistungen. Die Zahlen kommen aus den erfassten Rechnungen, Ausgaben, Vorgängen, Pauschalen und Anlagen; bei einem Wechsel der Besteuerung gilt je Beleg der Status zu seinem Datum (Kleinunternehmer-Zeiträume, Abschnitt 1).",
    "- Eine Dauerfristverlängerung verschiebt jede Voranmeldung um einen Monat. Wer monatlich abgibt, meldet dann bis 10. Februar eine Sondervorauszahlung an; Zettel schlägt den Betrag vor, die Anmeldung wird wie eine Voranmeldung vermerkt, die Dezember-Voranmeldung rechnet sie an.",
    "- Die Aufgabenliste der Übersicht nennt fällige Voranmeldungen, ZM und Berichtigungen mit Termin. Sie erinnert nur; die Abgabe löst Zettel nicht aus.",
    "- DATEV-Export (Format 700) und weitere Exporte: " + placeholder("Zeitpunkt, Empfänger, Übertragungsweg") + ".",
    "- Die elektronische Übermittlung an das Finanzamt (ELSTER) erfolgt **außerhalb** von Zettel: in Mein ELSTER, für die Umsatzsteuer-Voranmeldung auf Wunsch per XML-Import aus Zettel.",
    "- Jede abgegebene Voranmeldung wird in Zettel vermerkt (UStVA → Abgabe vermerken): Datum, Weg, Transferticket, Übermittlungsprotokoll (PDF unter " + code("Steuer/UStVA/<Jahr>/") + " im Dokumente-Ordner) und die abgegebenen Kennzahlen. Vermerke sind unveränderlich und stehen im Änderungsprotokoll; eine Berichtigung ist ein weiterer Vermerk. Für die Anlage EÜR und die Umsatzsteuererklärung gilt dasselbe (Abgabe vermerken im jeweiligen Bericht, Protokolle unter " + code("Steuer/EUER/<Jahr>/") + " und " + code("Steuer/USt/<Jahr>/") + "), ebenso für die Anmeldung der Sondervorauszahlung (UStVA, Protokolle unter " + code("Steuer/UStVA/<Jahr>/") + ") und für die ZM (Protokolle unter " + code("Steuer/ZM/<Jahr>/") + "). Ändern sich die Werte eines Zeitraums nach der Abgabe, weisen Bericht und Aufgabenliste darauf hin. " + placeholder("Wer vermerkt, wann (z. B. am Tag der Abgabe)."),
    "",
    "### 2.5 Jahresabschluss und Jahresarchiv",
    "",
    "- Auswertungen → Jahresabschluss zeigt für ein Jahr, was vor der Anlage EÜR erledigt sein sollte: Kontoumsätze eingelesen und zugeordnet (mit Saldenprüfung), keine Entwürfe, jede Ausgabe mit Beleg, Voranmeldungen vermerkt und unverändert, keine Hinweise der Anlage EÜR, die Abgabe vermerkt. Offene Punkte sind zu klären oder zu begründen: " + placeholder("wer, Nachweis") + ".",
    "- „Jahresarchiv speichern“ legt eine ZIP-Datei an: Anlage EÜR, Voranmeldungen, Umsatzsteuererklärung und ZM als CSV, die Belege der Rechnungen, Ausgaben und Vorgänge des Jahres, die Übermittlungsprotokolle, **diese Verfahrensdokumentation in der Fassung zum Zeitpunkt der Erstellung** und eine SHA-256-Prüfsumme je Datei. Das Archiv ist nach dem Speichern an einem getrennten Ort abzulegen: " + placeholder("Ablageort") + ".",
    "",
  ];
}

function technicalSection(facts: ProcedureDocFacts): string[] {
  const { settings, generatedAt, documentsRoot } = facts;
  return [
    "## 3. Technische Systemdokumentation",
    "",
    "### 3.1 Systemüberblick",
    "",
    "- Zettel ist eine **lokale Desktop-Anwendung** (Windows / macOS / Linux). Es gibt keinen Server und keine Cloud; die Daten verlassen den Rechner nur durch Aktionen, die du auslöst (E-Mail-Versand, Backup in einen Cloud-Ordner, Export).",
    "- Daten liegen in einer **SQLite-Datenbank** im Anwendungsdatenordner (Windows: " + code("%APPDATA%\\digital.laux.zettel\\") + ", macOS: " + code("~/Library/Application Support/digital.laux.zettel/") + ", Linux: Datenbanken in " + code("~/.config/digital.laux.zettel/") + ", übrige App-Daten wie " + code("sandbox.flag") + ", " + code("tenants.json") + " und " + code("pending_restore/") + " in " + code("~/.local/share/digital.laux.zettel/") + ").",
    "- Belege liegen im Dokumentenordner " + code("<Dokumente-Root>/{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen,Eingang,Vorgaenge,Steuer,Backups}/") + ". Der Root ist " + code("<Dokumente>/Zettel") + " (Standard), " + code("<Dokumente>/Zettel-Sandbox") + " (Sandbox) bzw. " + code("<Dokumente>/Zettel/Mandanten/<Mandanten-ID>") + " (eigener Mandant); " + code("<Dokumente>") + " ist der Ordner „Dokumente“ des Betriebssystems (unter Windows folgt er einer Umleitung nach OneDrive). Tatsächlicher Root beim Erzeugen dieser Fassung: " + rootText(documentsRoot) + ".",
    "- Eingesetzter Rechner: " + placeholder("Gerät, Betriebssystem, Speicherort der Daten, Festplattenverschlüsselung ja/nein") + ".",
    "",
    "### 3.2 Belegformate und Nummern",
    "",
    "- Ausgangsrechnungen: PDF/A-3 mit eingebettetem maschinenlesbarem XML (ZUGFeRD/Factur-X, Profil " + ZUGFERD_PROFILE[settings.zugferdProfile] + ") oder XRechnung 3.0 (CII). Bei ZUGFeRD/Factur-X ist das PDF das archivierte Original. Bei XRechnung ist die " + code(".xml") + " das Original, das PDF nur eine Darstellung; die versendete Datei bleibt aufbewahrt (ein späterer erneuter Export liest Leitweg-ID und E-Mail des Kunden aus den dann aktuellen Kundendaten und kann abweichen).",
    "- Eingehende reine XML-E-Rechnungen (XRechnung, CII, UBL) liest Zettel beim Erfassen einer Ausgabe aus; die XML-Datei bleibt als Original unter " + code("Eingangsrechnungen/<Lieferant>/") + ".",
    "- Die „PDF-Vorschau“ eines Entwurfs ist kein Beleg: kein XML, kein PDF/A, kein Zahlungs-QR-Code, keine Nummer, nicht archiviert und nicht im Änderungsprotokoll oder in der Siegelkette. Die Datei liegt im Cache-Ordner der App (Windows " + code("%LOCALAPPDATA%\\digital.laux.zettel\\pdf-preview\\") + ", macOS " + code("~/Library/Caches/digital.laux.zettel/pdf-preview/") + ", Linux " + code("~/.cache/digital.laux.zettel/pdf-preview/") + "), wird je Dokument überschrieben und beim Start und Beenden der App sowie bei „Daten löschen“ gelöscht.",
    "- Beträge werden als ganze Cent gespeichert (keine Rundungsfehler durch Fließkommazahlen).",
    "- Die Rechnungsnummern sind fortlaufend und lückenlos; Entwürfe verbrauchen keine Nummer. Eingestellte Nummernkreise:",
    "",
    ...numberTable(settings, generatedAt),
    "",
    "- Zettel kann erzeugte E-Rechnungen mit dem KoSIT-Validator prüfen (Auswertungen → „E-Rechnung prüfen“ bzw. „Validieren“ im Rechnungsdetail).",
    "",
    "### 3.3 Unveränderbarkeit ausgestellter Rechnungen",
    "",
    "- Nur **Entwürfe** sind änderbar. Eine ausgestellte Rechnung (versendet, teilweise bezahlt, bezahlt) kann in der Oberfläche nicht bearbeitet werden.",
    "- Korrekturen erfolgen per Stornorechnung und neuer Rechnung (2.1).",
    "- Ausnahme „Zurück zu Entwurf“: möglich nur für versendete Rechnungen ohne erfasste Zahlung und ohne Stornorechnung. Die Rechnung behält ihre Nummer; der Schritt wird als eigenes Siegel („reopen“) festgehalten und im Änderungsprotokoll geführt. Beim erneuten Ausstellen entsteht ein neues Siegel. " + placeholder("Wann du das nutzt und wie du es dokumentierst, z. B. nur vor dem Versand an den Kunden.") ,
    "- Die PDF-Dateien werden bei einer Neuerzeugung versioniert und nicht überschrieben.",
    "",
    "### 3.4 Änderungsprotokoll (Audit-Log)",
    "",
    "- Datenbank-Trigger schreiben jede Änderung (Anlegen, Ändern, Löschen) an Rechnungen, Positionen, Zahlungen, Mahnungen, Ausgaben mit ihren Zahlungen und Skonti, Kunden, Lieferanten, Einstellungen, Kleinunternehmer-Status, Ausgabenkategorien, Vorgängen, Pauschalen, Anlagen, Bankkonten, Kontoumsätzen und Kontoauszug-Salden in die Tabelle " + code("audit_log") + ": Zeitpunkt, Tabelle, Datensatz, Aktion, alte und neue Werte. Nicht protokolliert werden Zeiteinträge und die Vorlagen für wiederkehrende Rechnungen und Ausgaben; die daraus erzeugten Rechnungen und Ausgaben stehen im Protokoll.",
    "- Das Protokoll wird **in der Datenbank** geführt und ist damit auch bei Änderungen über die Kommandozeile (" + code("zettel-cli") + ") vollständig.",
    "- Die Tabelle ist **append-only**: Datenbank-Trigger verhindern das Ändern und Löschen von Protokollzeilen (Schutz vor Versehen und Fehlern der App, nicht vor gezielten Eingriffen in die Datenbank, siehe 3.5).",
    "- Daten löschen („Gefahrenbereich“) entfernt das Protokoll nicht; gelöschte ausgestellte Rechnungen bleiben darin sichtbar.",
    "- Eine Teil-Wiederherstellung aus einem Backup (4.3) wird als ein Eintrag " + code("restore") + " protokolliert.",
    "",
    "### 3.5 Rechnungssiegel und Hash-Kette",
    "",
    "- Beim Ausstellen einer Rechnung berechnet Zettel einen SHA-256-Hash über den Inhalt (Rechnungskopf und Positionen) und hängt ihn als **Siegel** an eine Kette (" + code("invoice_seals") + "). Jedes Siegel enthält zusätzlich den Hash seines Vorgängers; eine nachträglich geänderte, entfernte oder eingefügte Zeile bricht die Kette.",
    "- Nicht versiegelt sind Felder, die sich legitim nach dem Ausstellen ändern (Status, Versand-/Zahlungsdatum, bezahlter Betrag, interne Notizen, PDF-Pfad).",
    "- Rechnungen, die aus einer älteren Programmversion stammen, werden beim Programmstart nachträglich versiegelt. Der Nachweis beginnt für diese Rechnungen dann erst zu diesem Zeitpunkt.",
    "- Die Hash-Kette macht Änderungen sichtbar, die an ihr vorbei erfolgen (z. B. über einen Fehler oder ein anderes Programm). Sie ist ein einfacher SHA-256 ohne geheimen Schlüssel und ohne externen Anker, **keine qualifizierte Signatur** und kein Zeitstempel einer dritten Stelle; die Sperr-Trigger sind gewöhnliche SQLite-Trigger. Wer die Datenbank mit einem SQLite-Werkzeug bearbeitet, kann Trigger entfernen und die Kette neu berechnen oder die gesamte Datenbank ersetzen. Dagegen helfen Zugriffsschutz (5.2) und Backups an getrennten Orten (4.1) sowie das regelmäßige Festhalten des letzten Prüfstands (5.1).",
    "",
    "### 3.6 Integritätsprüfung",
    "",
    "- Einstellungen → Daten und Backup → Integritätsprüfung prüft die Siegelkette (Verkettung, Hashes) und vergleicht jede ausgestellte Rechnung mit ihrem Siegel.",
    "- Gemeldet werden u. a.: unterbrochene Kette, manipuliertes Siegel, geänderter Rechnungsinhalt, gelöschte Rechnung, nicht versiegelte Rechnung (Warnung).",
    "- Jede Meldung ist zu klären und das Ergebnis zu dokumentieren (5.1).",
    "",
    "### 3.7 Schnittstellen und Exporte",
    "",
    "- Export: DATEV-Buchungsstapel (CSV), UStVA-, Anlage-EÜR-, Umsatzsteuererklärungs- und ZM-Auswertung (CSV), UStVA als XML für Mein ELSTER, Änderungsprotokoll (CSV), XRechnung-XML, Backup-ZIP, Jahresarchiv (2.5) und diese Verfahrensdokumentation (Markdown; Einstellungen → Daten und Backup).",
    "- Kommandozeile: " + code("zettel-cli") + " steuert dieselbe Datenbank ohne die App (Rechnungen, Angebote, Mahnungen, Kunden) und führt Siegel und Änderungsprotokoll nach denselben Regeln. " + placeholder("Falls genutzt: wofür, durch wen"),
    "- Versand per E-Mail: Zettel übergibt PDF und Empfänger an das lokale Mail-Programm (kein SMTP, keine Kopie der Nachricht in Zettel). Die versendete E-Mail archivierst du im Mail-Programm (Aufbewahrung siehe 4.2).",
    "- Maschinelle Auswertbarkeit für Betriebsprüfungen (Datenzugriff Z1–Z3): " + placeholder("Vorgehen, z. B. Export als CSV/DATEV und Herausgabe der PDF-Belege auf Datenträger") + ".",
    "",
  ];
}

function operationSection(facts: ProcedureDocFacts): string[] {
  const { settings, documentsRoot } = facts;
  return [
    "## 4. Betriebsdokumentation",
    "",
    "### 4.1 Datensicherung",
    "",
    "- Zettel erstellt auf Wunsch ein **Backup** (ZIP mit Datenbank-Snapshot, den Belegen aus " + code("Rechnungen") + ", " + code("Angebote") + ", " + code("Mahnungen") + ", " + code("Eingangsrechnungen") + ", " + code("Vorgaenge") + " und " + code("Steuer") + " sowie Manifest). " + autoBackupText(settings),
    "- Manuelle Backups können mit einem Passwort **verschlüsselt** werden (AES-256-GCM, Schlüsselableitung Argon2id). Es wird kein Passwort gespeichert; **ohne Passwort ist ein verschlüsseltes Backup unbrauchbar**. Passwort ablegen: " + placeholder("Passwortmanager / Tresor") + ".",
    "- Speicherorte: lokal " + (documentsRoot ? code(documentsRoot) + ", Unterordner " + code("Backups/") : code("<Dokumente-Root>/Backups/") + " (siehe 3.1)") + ", und zusätzlich " + placeholder("externe Festplatte / verschlüsselter Cloud-Ordner / NAS") + ". Mindestens eine Kopie liegt außerhalb des Rechners.",
    "- Prüfung: " + placeholder("vierteljährlich") + " ein Backup testweise wiederherstellen (am besten im Sandbox-Modus von Zettel) und die Integritätsprüfung durchführen.",
    "",
    "### 4.2 Aufbewahrung",
    "",
    "*Keine Rechtsberatung — Fristen im Einzelfall mit Steuerberater abstimmen.*",
    "",
    row("Unterlagen", "Frist"),
    row("---", "---"),
    row("Buchungsbelege, z. B. Ausgangs- und Eingangsrechnungen", "8 Jahre¹"),
    row("Bücher, Aufzeichnungen (auch die Zettel-Datenbank und DATEV-Exporte), Jahresabschlüsse, Inventare, Verfahrensdokumentation", "10 Jahre"),
    row("Empfangene und abgesandte Handels- und Geschäftsbriefe (z. B. Angebote, Mahnungen, versendete E-Mails)", "6 Jahre"),
    "",
    "¹ § 147 Abs. 3 AO in der Fassung des Bürokratieentlastungsgesetzes IV; gilt für Unterlagen, deren Aufbewahrungsfrist am 1.1.2025 noch nicht abgelaufen war.",
    "",
    "- Die Frist beginnt mit Ende des Kalenderjahres, in dem der Beleg entstanden ist. Sie läuft nicht ab, solange die Steuer, für die die Unterlagen von Bedeutung sind, noch festgesetzt werden kann, z. B. bei laufender Betriebsprüfung (Ablaufhemmung, § 147 Abs. 3 Satz 5 AO).",
    "- Die Verfahrensdokumentation wird so lange aufbewahrt wie die Unterlagen, auf die sie sich bezieht, auch in älteren Fassungen. Das Jahresarchiv (2.5) legt die jeweils gültige Fassung mit ab.",
    "- Während der Frist werden Daten und Belege **nicht gelöscht**. Die Funktion „Daten löschen“ in Zettel wird für Echtdaten nicht benutzt.",
    "- Lesbarkeit: Backups und PDF/A-Belege werden " + placeholder("jährlich") + " auf Lesbarkeit geprüft. Bei einem Datenträger- oder Systemwechsel werden Daten vollständig migriert.",
    "",
    "### 4.3 Wiederherstellung",
    "",
    "- **Vollständige Wiederherstellung**: ersetzt die gesamte Datenbank samt Änderungsprotokoll und Siegelkette durch den Stand des Backups und wird beim nächsten Programmstart angewendet. Alles, was nach dem Backup entstanden ist, geht verloren; Zettel legt vorher ein Sicherheits-Backup an.",
    "- **Teil-Wiederherstellung** (Kunden, Rechnungen, Einstellungen einzeln): ersetzt nur die gewählten Bereiche.",
    "  - Das Änderungsprotokoll bleibt erhalten; es erhält genau einen Eintrag " + code("restore") + " mit den wiederhergestellten Bereichen. Die einzelnen ersetzten Zeilen werden nicht protokolliert.",
    "  - **Ausnahme von „append-only“:** Wird der Bereich Rechnungen wiederhergestellt, entfernt Zettel dafür kurzzeitig alle Trigger, ersetzt " + code("invoice_seals") + " durch die Siegel aus dem Backup und stellt die Trigger wieder her. Siegel, die nach dem Backup entstanden sind, gehen dabei verloren (Zettel warnt davor); protokolliert wird der Vorgang als der eine Eintrag " + code("restore") + ". Enthält das Backup noch keine Siegel (ältere Version), werden die Rechnungen beim nächsten Start neu versiegelt; danach die Integritätsprüfung ausführen.",
    "  - Rechnungsnummernzähler werden nie zurückgesetzt, damit keine Nummer doppelt vergeben wird.",
    "- Jede Wiederherstellung wird hier festgehalten: " + placeholder("Datum, Grund, Backup-Datei, durchgeführt von, Ergebnis der Integritätsprüfung") + ".",
    "",
    "### 4.4 Programmaktualisierungen",
    "",
    "- Zettel prüft auf Updates (signiert) und installiert sie nach Bestätigung. " + placeholder("Update-Kanal stabil / Beta") + ".",
    "- Vor einem Update: aktuelles Backup erstellen. Nach einem Update: Version in Abschnitt 1 eintragen und die Integritätsprüfung ausführen.",
    "- Datenbank-Migrationen laufen automatisch beim Start. Wirkung auf die Dokumentation: siehe CHANGELOG.md.",
    "",
  ];
}

function controlSection(): string[] {
  return [
    "## 5. Internes Kontrollsystem (IKS)",
    "",
    "### 5.1 Regelmäßige Kontrollen",
    "",
    row("Kontrolle", "Rhythmus", "Verantwortlich", "Nachweis"),
    row("---", "---", "---", "---"),
    row("Integritätsprüfung durchführen, Meldungen klären", placeholder("monatlich und vor jeder Übergabe an die Steuerberatung"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Letzten Prüfstand festhalten: Ergebnis der Integritätsprüfung (Anzahl Siegel/Rechnungen) und Siegel-Hash der zuletzt ausgestellten Rechnung (Rechnungsdetail → Änderungsverlauf, erste 12 Zeichen) notieren und getrennt vom Rechner ablegen", placeholder("monatlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Lückenlose Rechnungsnummern prüfen (Rechnungsliste)", placeholder("vierteljährlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Offene Posten und Zahlungseingänge abgleichen", placeholder("wöchentlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Kontoauszüge eingelesen, Saldenprüfung ohne Meldung", placeholder("monatlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Eingangsordner leer, Eingangsrechnungen vollständig erfasst", placeholder("monatlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Abgabevermerke der Voranmeldungen vollständig", placeholder("monatlich"), placeholder("Name"), placeholder("Notiz/Ablage")),
    row("Backup erstellt und extern abgelegt", placeholder("wöchentlich"), placeholder("Name"), placeholder("Backup-Dateiname/Datum")),
    row("Wiederherstellungstest", placeholder("vierteljährlich"), placeholder("Name"), placeholder("Protokoll")),
    row("Jahresabschluss durchgehen, Jahresarchiv speichern und ablegen", placeholder("jährlich"), placeholder("Name"), placeholder("Archivdatei")),
    "",
    "Auffälligkeiten (z. B. Meldung der Integritätsprüfung) werden mit Datum, Ursache und Maßnahme hier oder in " + placeholder("Ablageort") + " festgehalten.",
    "",
    "### 5.2 Zugriffsschutz",
    "",
    "- Der Rechner ist durch " + placeholder("Anmeldepasswort / PIN / Biometrie") + " geschützt, die Bildschirmsperre aktiviert sich nach " + placeholder("Minuten") + ". Die Festplatte ist " + placeholder("verschlüsselt: BitLocker / FileVault / LUKS") + ".",
    "- Zettel selbst kennt keine Benutzerverwaltung; der Zugriff auf die Daten entspricht dem Zugriff auf das Benutzerkonto des Betriebssystems. " + placeholder("Nur der Inhaber nutzt das Konto / weitere Personen: ___ mit eigenem Konto") + ".",
    "- Betriebssystem und Virenschutz werden aktuell gehalten: " + placeholder("Verfahren") + ".",
    "- Backup-Passwörter und Zugänge werden getrennt vom Rechner aufbewahrt.",
    "",
    "### 5.3 Mandanten und Sandbox",
    "",
    "- Zettel kann mehrere Mandanten (eigene Datenbank und Ablage) verwalten. Eingesetzte Mandanten: " + placeholder("Liste") + ".",
    "- Der **Sandbox-Modus** arbeitet mit einer getrennten Testdatenbank. Echte Belege entstehen ausschließlich im Echtbetrieb; das Banner „Sandbox“ ist zu beachten.",
    "",
  ];
}

function historySection(facts: ProcedureDocFacts): string[] {
  return [
    "## 6. Änderungshistorie der Dokumentation",
    "",
    row("Datum", "Version der Dokumentation", "Änderung", "Zettel-Version", "Bearbeiter"),
    row("---", "---", "---", "---", "---"),
    row(facts.generatedAt.toLocaleDateString("de-DE"), "1.0", "Erstfassung, mit Zettel erzeugt", orPlaceholder(facts.appVersion, "Version"), placeholder("Name")),
    row(placeholder("Datum"), placeholder("1.1"), placeholder("z. B. neues Backup-Ziel"), placeholder("Version"), placeholder("Name")),
    "",
    "Frühere Fassungen werden aufbewahrt: " + placeholder("Ablageort") + ".",
    "",
  ];
}

function introduction({ appVersion, generatedAt }: ProcedureDocFacts): string[] {
  return [
    "# Verfahrensdokumentation nach GoBD",
    "",
    "> **Hinweise**",
    "> - Erzeugt am " + generatedAt.toLocaleDateString("de-DE") + " aus Zettel" + (appVersion ? " " + appVersion : "") + ". Angaben, die Zettel aus den Einstellungen und den Daten kennt, sind eingetragen. Alles in " + code("[eckigen Klammern]") + " kann Zettel nicht wissen und ist von dir auszufüllen oder anzupassen; nicht zutreffende Abschnitte streichen.",
    "> - Zettel ist **nicht GoBD-zertifiziert**. Es gibt keine offizielle Zertifizierung von Buchhaltungssoftware durch die Finanzverwaltung. Zettel bietet technische Unterstützung (Änderungsprotokoll, Rechnungssiegel, Integritätsprüfung); die Ordnungsmäßigkeit hängt davon ab, wie du die Software einsetzt und organisierst.",
    "> - Diese Dokumentation ist **keine Rechts- oder Steuerberatung**. Lass sie im Zweifel von deiner Steuerberatung prüfen.",
    "",
  ];
}

export function buildProcedureDoc(facts: ProcedureDocFacts): string {
  return [
    ...introduction(facts),
    ...generalSection(facts),
    ...userDocSection(facts),
    ...technicalSection(facts),
    ...operationSection(facts),
    ...controlSection(),
    ...historySection(facts),
  ].join("\n");
}
