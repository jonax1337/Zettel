/**
 * The Jahresarchiv: the reports of a year as CSV and every Beleg and filing protocol that belongs to
 * it, for the Rust command that packs them with SHA-256 checksums. A Beleg belongs to the year it
 * was issued in and to every year with a payment on it, because the Anlage EÜR counts payments; the
 * Beleg of a Vorgang belongs to the year of the Anlage EÜR that counts it (`euerYearOf`).
 */
import { periodForYear } from "$lib/dashboard/period";
import { select } from "$lib/db/client";
import { loadSettings } from "$lib/db/queries";
import { ustvaXmlFileName } from "$lib/elster/ustva-xml";
import { host, type ArchiveSummary } from "$lib/host";
import { hasRealNumberSql } from "$lib/utils/invoice-number";
import { euerToCsv } from "./euer";
import { buildEuerReport } from "./euer-load";
import { PROCEDURE_DOC_ARCHIVE_NOTE } from "./procedure-doc";
import { loadProcedureDoc } from "./procedure-doc-load";
import { loadUstvaPeriods, ustvaToCsv } from "./ustva";
import { loadVatAnnualReturn, vatAnnualToCsv } from "./vat-annual";
import { vatPeriodKind, vatPeriodsOfYear } from "./vat-period";
import { buildZmReport, goodsByMonthOf, loadIntraEuInvoicesForYears, zmPeriodsOfYear, zmToCsv, type ZmReport } from "./zm";

export type ArchiveText = { name: string; content: string };

export type YearArchive = {
  texts: ArchiveText[];
  /** Stored paths: absolute for Belege, relative to the documents root for protocols. */
  files: string[];
};

async function documentPaths(year: number): Promise<string[]> {
  const { start, end } = periodForYear(year);
  const rows = await select<{ path: string }>(
    `SELECT pdf_path AS path FROM invoices i
       WHERE ${hasRealNumberSql("i.number")} AND pdf_path IS NOT NULL
         AND ((issue_date >= ? AND issue_date < ?)
              OR EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.paid_at >= ? AND p.paid_at < ?))
     UNION
     SELECT pdf_path FROM expenses e
       WHERE status <> 'draft' AND pdf_path IS NOT NULL
         AND ((issue_date >= ? AND issue_date < ?)
              OR EXISTS (SELECT 1 FROM expense_payments p WHERE p.expense_id = e.id AND p.paid_at >= ? AND p.paid_at < ?)
              OR EXISTS (SELECT 1 FROM expense_discounts d WHERE d.expense_id = e.id AND d.discounted_at >= ? AND d.discounted_at < ?))
     UNION
     SELECT pdf_path FROM transactions
       WHERE pdf_path IS NOT NULL
         AND CAST(strftime('%Y', paid_at, 'unixepoch', 'localtime') AS INTEGER) - books_in_prior_year = ?
     UNION
     SELECT protocol_path FROM vat_filings WHERE year = ? AND protocol_path IS NOT NULL
     UNION
     SELECT protocol_path FROM annual_filings WHERE year = ? AND protocol_path IS NOT NULL
     UNION
     SELECT protocol_path FROM zm_filings WHERE year = ? AND protocol_path IS NOT NULL
     ORDER BY path`,
    [start, end, start, end, start, end, start, end, start, end, year, year, year, year],
  );
  return rows.map((r) => r.path);
}

const PROCEDURE_DOC_NAME = "Verfahrensdokumentation.md";
const PROCEDURE_DOC_MISSING_NOTE = PROCEDURE_DOC_NAME + " fehlt: Die Verfahrensdokumentation konnte nicht erzeugt werden.";

/** The archive is worth more than its procedure description: a failure here leaves the file out and says so. */
async function loadProcedureDocOrNull(createdAt: Date, sandbox: boolean): Promise<string | null> {
  try {
    return await loadProcedureDoc(createdAt, sandbox);
  } catch (e) {
    console.error("Generating the Verfahrensdokumentation for the Jahresarchiv failed", e);
    return null;
  }
}

function contentsNote(year: number, createdAt: Date, procedureDocIncluded: boolean): string {
  return [
    `Jahresarchiv ${year} aus Zettel, erstellt am ${createdAt.toLocaleDateString("de-DE")}.`,
    "",
    "Enthalten:",
    `- Anlage EÜR ${year}, die Umsatzsteuer-Voranmeldungen, die Umsatzsteuererklärung und die Zusammenfassenden Meldungen des Jahres als CSV, wie Zettel sie beim Erstellen berechnet.`,
    `- Die Belege der Rechnungen und Ausgaben, die ${year} ausgestellt oder bezahlt wurden, in ihren Ordnern: PDFs, bei einer XRechnung auch die XML-Datei daneben, bei Ausgaben auch E-Rechnungen als XML und Fotos.`,
    `- Die Belege der Vorgänge, die in der Anlage EÜR ${year} zählen, im Ordner Vorgaenge.`,
    `- Die Übermittlungsprotokolle der Abgaben für ${year}.`,
    "- " + (procedureDocIncluded ? PROCEDURE_DOC_ARCHIVE_NOTE : PROCEDURE_DOC_MISSING_NOTE),
    "",
    "Pruefsummen.sha256 nennt die SHA-256-Prüfsumme jeder Datei (prüfbar mit sha256sum -c).",
    "Fehlende-Dateien.txt gibt es nur, wenn ein Beleg nicht gefunden oder außerhalb des Dokumente-Ordners lag.",
    "",
  ].join("\r\n");
}

/** The Zusammenfassende Meldungen of the year that have lines. */
async function zmReportsOfYear(year: number): Promise<ZmReport[]> {
  const invoices = await loadIntraEuInvoicesForYears(year, year);
  return zmPeriodsOfYear(year, goodsByMonthOf(invoices))
    .map((period) => buildZmReport(period, invoices))
    .filter((report) => report.lines.length > 0);
}

function zmArchiveName({ period }: ZmReport): string {
  const months = [period.firstMonth, period.lastMonth].map((m) => String(m).padStart(2, "0"));
  return `ZM/ZM_${period.year}_${period.firstMonth === period.lastMonth ? months[0] : months.join("-")}.csv`;
}

/** `sandbox` goes into the Verfahrensdokumentation (see `loadProcedureDocFacts`). */
export async function loadYearArchive(year: number, createdAt: Date, sandbox: boolean): Promise<YearArchive> {
  const { vatFilingPeriod } = await loadSettings();
  const periods = vatPeriodsOfYear(year, vatPeriodKind(vatFilingPeriod));
  const [euer, ustvas, vatAnnualReturn, zms, files, procedureDoc] = await Promise.all([
    buildEuerReport(year),
    loadUstvaPeriods(periods),
    loadVatAnnualReturn(year),
    zmReportsOfYear(year),
    documentPaths(year),
    loadProcedureDocOrNull(createdAt, sandbox),
  ]);
  return {
    texts: [
      { name: "Inhalt.txt", content: contentsNote(year, createdAt, procedureDoc !== null) },
      { name: `Anlage-EUER_${year}.csv`, content: euerToCsv(euer) },
      ...ustvas.map(({ report }) => ({
        name: `UStVA/${ustvaXmlFileName(report.period, false).replace(/\.xml$/, ".csv")}`,
        content: ustvaToCsv(report),
      })),
      ...(vatAnnualReturn.kind === "return"
        ? [{ name: `Umsatzsteuererklaerung_${year}.csv`, content: vatAnnualToCsv(vatAnnualReturn) }]
        : []),
      ...zms.map((report) => ({ name: zmArchiveName(report), content: zmToCsv(report) })),
      ...(procedureDoc === null ? [] : [{ name: PROCEDURE_DOC_NAME, content: procedureDoc }]),
    ],
    files,
  };
}

/** Packs texts and files into the ZIP at `target` with SHA-256 checksums; missing files are listed, not fatal. */
export function writeArchiveZip(target: string, archive: YearArchive): Promise<ArchiveSummary> {
  return host.call("write_year_archive", { target, texts: archive.texts, files: archive.files });
}

/** Loads the Jahresarchiv of `year` and writes it to `target`. */
export async function writeYearArchive(
  target: string,
  year: number,
  createdAt: Date,
  sandbox: boolean,
): Promise<ArchiveSummary> {
  return writeArchiveZip(target, await loadYearArchive(year, createdAt, sandbox));
}
