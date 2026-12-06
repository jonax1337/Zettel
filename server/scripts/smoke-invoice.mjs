// The invoice of the smoke tests: through `zettel-host serve`, the interface the server uses for its
// files and the sidecar, so the frozen sidecar that ships beside it renders a PDF/A-3 with its
// Factur-X XML, and the same sidecar reads the XML back.
//   node server/scripts/smoke-invoice.mjs request <PDF path as zettel-host sees it>
//       prints the two requests, one JSON line each, for `zettel-host serve --data <dir>`
//   node server/scripts/smoke-invoice.mjs verify
//       reads the two answers on stdin and exits 1 with the problems if they are not an invoice
// smoke.mjs (the archive) imports the two functions; server.yml (the image) calls the commands
// through `docker exec -i … zettel-host serve --data /data`.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const payloadFile = resolve(import.meta.dirname, "../../sidecar/test-payloads/01-standard-19.json");
const { payload } = JSON.parse(readFileSync(payloadFile, "utf8"));

export const INVOICE_NUMBER = payload.invoice.number;
export const INVOICE_TOTAL_CENT = payload.invoice.total;

/** The two request lines: render the invoice to `pdfPath`, then read the e-invoice out of that PDF. */
export function invoiceRequests(pdfPath) {
  return [
    { id: 1, command: "generate_invoice", payload: { payload: { ...payload, outputPath: pdfPath } } },
    { id: 2, command: "extract_zugferd", payload: { pdfPath } },
  ].map((request) => JSON.stringify(request));
}

/** What is wrong with the two answer lines; empty when they are an invoice with its XML inside. */
export function invoiceProblems(answerLines) {
  const [generated, extracted] = answerLines.map((line) => JSON.parse(line));
  const problems = [];
  if (!generated?.success) problems.push(`generate_invoice: ${JSON.stringify(generated)}`);
  else if (generated.result?.success !== true) problems.push(`generate_invoice: ${JSON.stringify(generated.result)}`);
  if (!extracted?.success) problems.push(`extract_zugferd: ${JSON.stringify(extracted)}`);
  else {
    const { found, xmlFilename, data } = extracted.result ?? {};
    if (found !== true) problems.push("Im PDF steckt keine E-Rechnung (PDF/A-3-Anhang fehlt).");
    else if (xmlFilename !== "factur-x.xml") problems.push(`Anhang heißt ${xmlFilename}, erwartet factur-x.xml.`);
    else if (data?.invoiceNumber !== INVOICE_NUMBER || data?.totals?.total !== INVOICE_TOTAL_CENT) {
      problems.push(`Die E-Rechnung im PDF nennt ${data?.invoiceNumber} über ${data?.totals?.total}, erwartet ${INVOICE_NUMBER} über ${INVOICE_TOTAL_CENT}.`);
    }
  }
  return problems;
}

// Run as a command, not imported (the Node of the image job is the runner's, which has no import.meta.main).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, pdfPath] = process.argv.slice(2);
  if (mode === "request" && pdfPath) {
    console.log(invoiceRequests(pdfPath).join("\n"));
  } else if (mode === "verify") {
    const lines = [];
    for await (const line of createInterface({ input: process.stdin })) if (line.trim()) lines.push(line);
    const problems = lines.length === 2 ? invoiceProblems(lines) : [`${lines.length} Antworten statt 2.`];
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(`Rechnung ${INVOICE_NUMBER} erzeugt und mit ihrer E-Rechnung wieder gelesen.`);
  } else {
    console.error("Aufruf: smoke-invoice.mjs request <PDF-Pfad> | verify");
    process.exit(2);
  }
}
