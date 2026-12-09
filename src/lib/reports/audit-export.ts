/**
 * The Datenüberlassung of a tax year for a Betriebsprüfung (Z3 access): `index.xml` and one CSV per
 * table in the Beschreibungsstandard, as texts for the Rust command that packs them into a ZIP
 * with SHA-256 checksums (the one the Jahresarchiv uses, here without Belege).
 */
import { periodForYear } from "$lib/dashboard/period";
import { loadSettings } from "$lib/db/queries";
import { loadAuditData } from "$lib/export/gdpdu/load";
import { buildIndexXml, DTD_FILE_NAME, INDEX_FILE_NAME } from "$lib/export/gdpdu/standard";
import { auditTables, type AuditData } from "$lib/export/gdpdu/tables";
import type { ArchiveSummary } from "$lib/host";
import { writeArchiveZip, type ArchiveText, type YearArchive } from "./year-archive";

const README_FILE_NAME = "LIESMICH.txt";
/** Version of this delivery in `index.xml` (not of the standard). */
const DELIVERY_VERSION = "1.0";

export type AuditSupplier = { name: string; location: string };

function readmeText(year: number, createdAt: Date): string {
  return [
    `Datenüberlassung ${year} aus Zettel, erstellt am ${createdAt.toLocaleDateString("de-DE")}.`,
    "",
    `Die steuerlich relevanten Daten des Jahres ${year} im Beschreibungsstandard für die Datenüberlassung (Z3-Zugriff, § 147 Abs. 6 AO): ${INDEX_FILE_NAME} beschreibt jede CSV-Datei mit Spalten, Datentypen und Verknüpfungen, damit die Prüfsoftware (etwa IDEA) sie einliest. Welche Zeilen eine Tabelle enthält, steht in ihrer Beschreibung in ${INDEX_FILE_NAME}.`,
    "",
    "Format der CSV-Dateien:",
    "- UTF-8 ohne BOM, Spalten durch Semikolon, Zeilen durch CR LF; die erste Zeile nennt die Spaltennamen.",
    "- Beträge in Euro mit Dezimalkomma und zwei Nachkommastellen, ohne Tausendertrennzeichen; Minus vor der Zahl.",
    "- Datum als TT.MM.JJJJ, Uhrzeit als HH:MM:SS.",
    "- Text steht in Anführungszeichen. Der Standard kennt kein Maskierungszeichen: Anführungszeichen im Text sind durch Apostrophe, Semikolons durch Kommas, Zeilenumbrüche und Tabulatoren durch Leerzeichen ersetzt.",
    "- Status (etwa einer Rechnung) ist der Stand zum Zeitpunkt des Exports.",
    "- Das Änderungsprotokoll enthält die Einträge vom 1. Januar bis zum Export zu den gelieferten Zeilen und zu Teil-Wiederherstellungen, dazu die des Jahres zu seither gelöschten Belegen, ohne E-Mail, Telefon, Notizen und Dateipfade. Kunden und Lieferanten, die nicht geliefert werden, nennt es nur mit ihrer ID.",
    "",
    "Die DTD:",
    `${INDEX_FILE_NAME} verweist auf ${DTD_FILE_NAME}. Diese Datei gehört zum Beschreibungsstandard (Audicon GmbH) und liegt nicht bei. Verlangt die Prüfsoftware sie, lege sie in denselben Ordner wie ${INDEX_FILE_NAME}.`,
    "",
    "Nicht enthalten sind die PDF-Belege; die liefert das Jahresarchiv. Pruefsummen.sha256 nennt die SHA-256-Prüfsumme jeder Datei (prüfbar mit sha256sum -c).",
    "",
  ].join("\r\n");
}

/** `index.xml`, the CSV of every table and a note; `data` is what `loadAuditData` read. */
export function buildAuditExport(data: AuditData, supplier: AuditSupplier, createdAt: Date): ArchiveText[] {
  const { year } = data;
  const tables = auditTables(data);
  const { start, end } = periodForYear(year);
  const indexXml = buildIndexXml(
    tables.map((table) => table.description),
    {
      version: DELIVERY_VERSION,
      supplier: {
        ...supplier,
        comment: `Datenüberlassung ${year}, erstellt mit Zettel am ${createdAt.toLocaleDateString("de-DE")}.`,
      },
      mediaName: `Datenüberlassung ${year}`,
      from: start,
      // `end` is exclusive: the last second of the year.
      to: end - 1,
      exportedAt: Math.floor(createdAt.getTime() / 1000),
    },
  );
  return [
    { name: INDEX_FILE_NAME, content: indexXml },
    { name: README_FILE_NAME, content: readmeText(year, createdAt) },
    ...tables.map((table) => ({ name: table.description.file, content: table.csv })),
  ];
}

export async function loadAuditExport(year: number, createdAt: Date): Promise<YearArchive> {
  const [data, settings] = await Promise.all([loadAuditData(year), loadSettings()]);
  const supplier = { name: settings.companyName || settings.ownerName, location: settings.city };
  return { texts: buildAuditExport(data, supplier, createdAt), files: [] };
}

/** Loads the Datenüberlassung of `year` and writes it to `target`. */
export async function writeAuditExport(target: string, year: number, createdAt: Date): Promise<ArchiveSummary> {
  return writeArchiveZip(target, await loadAuditExport(year, createdAt));
}
