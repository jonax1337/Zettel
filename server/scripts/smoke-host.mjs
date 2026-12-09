// What the smoke tests ask of `zettel-host serve`, the interface the server uses for its files, the
// sidecar and the validator. The frozen sidecar that ships beside it renders an invoice as a PDF/A-3
// with its Factur-X XML and reads that XML back; it writes an XRechnung, which the KoSIT validator that
// ships beside it checks on the JRE that ships beside it; and the Jahresarchiv packs the invoice with
// its XRechnung, the invoice named relative to the documents folder like a filing protocol.
//   node server/scripts/smoke-host.mjs request <PDF path as zettel-host sees it>
//       prints the requests, one JSON line each, for `zettel-host serve --data <dir>`
//   node server/scripts/smoke-host.mjs verify
//       reads the answers on stdin and exits 1 with the problems if one is not what it should be
// smoke.mjs (the archive) imports the two functions; server.yml (the image) calls the commands
// through `docker exec -i … zettel-host serve --data /data`.
// The PDF path ends in `documents/Rechnungen/RE-SMOKE.pdf` below the data directory. The Jahresarchiv goes
// where zettel-host lets a device write one, `cache/archives/` (plan 5.13): `export_target` makes that
// folder, which zettel-host empties when it starts, as a connected app's export does.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testPayload = (name) => JSON.parse(readFileSync(resolve(import.meta.dirname, "../../sidecar/test-payloads", name), "utf8")).payload;
const payload = testPayload("01-standard-19.json");
const xrechnungPayload = testPayload("08-xrechnung-standard-19.json");

export const INVOICE_NUMBER = payload.invoice.number;
export const INVOICE_TOTAL_CENT = payload.invoice.total;
/** The Jahresarchiv holds the text, the invoice and its XRechnung. */
const ARCHIVED_FILES = 3;
const STORED_INVOICE = "Rechnungen/RE-SMOKE.pdf";
/** The scenario the validator picks for the XRechnung (CII) of the test; another one checked it against the wrong rules. */
const XRECHNUNG_SCENARIO = "EN16931 XRechnung (CII)";

/** The request lines, in the order of `smokeProblems`'s answers. */
export function smokeRequests(pdfPath) {
  const xmlPath = pdfPath.replace(/\.pdf$/, ".xml");
  const target = pdfPath.replace(/documents([\\/])Rechnungen[\\/]RE-SMOKE\.pdf$/, "cache$1archives$1Jahresarchiv-SMOKE.zip");
  return [
    { id: 1, command: "generate_invoice", payload: { payload: { ...payload, outputPath: pdfPath } } },
    { id: 2, command: "extract_zugferd", payload: { pdfPath } },
    { id: 3, command: "generate_xrechnung", payload: { payload: { ...xrechnungPayload, outputPath: xmlPath } } },
    { id: 4, command: "validator_status", payload: {} },
    { id: 5, command: "validate_einvoice_xml", payload: { xmlPath } },
    { id: 6, command: "export_target", payload: { filename: "Jahresarchiv-SMOKE.zip" } },
    { id: 7, command: "write_year_archive", payload: { target, texts: [{ name: "Inhalt.txt", content: "Rauchtest" }], files: [STORED_INVOICE] } },
  ].map((request) => JSON.stringify(request));
}

export const SMOKE_REQUEST_COUNT = smokeRequests("Rechnungen/RE-SMOKE.pdf").length;

const failure = (command, answer) => `${command}: ${JSON.stringify(answer)}`;

/** What is wrong with the answer lines; empty when each is what it should be. */
export function smokeProblems(answerLines) {
  const [generated, extracted, xrechnung, status, validated, exported, archived] = answerLines.map((line) => JSON.parse(line));
  const problems = [];

  if (!generated?.success) problems.push(failure("generate_invoice", generated));
  else if (generated.result?.success !== true) problems.push(failure("generate_invoice", generated.result));
  if (!extracted?.success) problems.push(failure("extract_zugferd", extracted));
  else {
    const { found, xmlFilename, data } = extracted.result ?? {};
    if (found !== true) problems.push("Im PDF steckt keine E-Rechnung (PDF/A-3-Anhang fehlt).");
    else if (xmlFilename !== "factur-x.xml") problems.push(`Anhang heißt ${xmlFilename}, erwartet factur-x.xml.`);
    else if (data?.invoiceNumber !== INVOICE_NUMBER || data?.totals?.total !== INVOICE_TOTAL_CENT) {
      problems.push(`Die E-Rechnung im PDF nennt ${data?.invoiceNumber} über ${data?.totals?.total}, erwartet ${INVOICE_NUMBER} über ${INVOICE_TOTAL_CENT}.`);
    }
  }

  if (!xrechnung?.success || xrechnung.result?.success !== true) problems.push(failure("generate_xrechnung", xrechnung));
  if (!status?.success) problems.push(failure("validator_status", status));
  else if (status.result?.installed !== true || status.result?.has_java !== true) problems.push(`Validator oder Java fehlen: ${JSON.stringify(status.result)}`);
  if (!validated?.success) problems.push(failure("validate_einvoice_xml", validated));
  else if (validated.result?.valid !== true) problems.push(`Die XRechnung besteht die Prüfung nicht: ${JSON.stringify(validated.result)}`);
  else if (validated.result?.scenario !== XRECHNUNG_SCENARIO) problems.push(`Der Validator prüfte nach dem Szenario ${JSON.stringify(validated.result?.scenario)}, erwartet ${XRECHNUNG_SCENARIO}.`);

  if (!exported?.success) problems.push(failure("export_target", exported));
  if (!archived?.success) problems.push(failure("write_year_archive", archived));
  else if (archived.result?.written !== ARCHIVED_FILES || archived.result?.missing?.length !== 0) {
    problems.push(`Das Jahresarchiv enthält nicht die ${ARCHIVED_FILES} erwarteten Dateien: ${JSON.stringify(archived.result)}`);
  }
  return problems;
}

// Run as a command, not imported (the Node of the image job is the runner's, which has no import.meta.main).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, pdfPath] = process.argv.slice(2);
  if (mode === "request" && pdfPath) {
    console.log(smokeRequests(pdfPath).join("\n"));
  } else if (mode === "verify") {
    const lines = [];
    for await (const line of createInterface({ input: process.stdin })) if (line.trim()) lines.push(line);
    const problems = lines.length === SMOKE_REQUEST_COUNT ? smokeProblems(lines) : [`${lines.length} Antworten statt ${SMOKE_REQUEST_COUNT}.`];
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(`Rechnung ${INVOICE_NUMBER} erzeugt und mit ihrer E-Rechnung wieder gelesen, XRechnung geprüft, Jahresarchiv gepackt.`);
  } else {
    console.error("Aufruf: smoke-host.mjs request <PDF-Pfad> | verify");
    process.exit(2);
  }
}
