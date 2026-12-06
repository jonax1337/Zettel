// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail] migrate <db>
//   fake-zettel-host.mjs serve --data <dir> [--documents <dir>]
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, list_inbox (the files directly in <documents>/Eingang) and
// add_to_inbox (copies under a free name; without zettel-host's check of extensions) and
// remove_inbox_file (without zettel-host's check that the file lies in the folder), exits on
// "exit_now", and reports any other command as unknown. It also reads the files of the commands that
// take a file picked on the desktop (extract_*, parse_bank_statement, validate_*, inbox_contains,
// import_*) like the real ones do, or fails with "Quelldatei nicht gefunden"; with FAKE_HOST_READS=<file> set, each file it read goes
// into that file as { command, path, size, sha256 }, and the import commands copy it
// where the real ones do (Eingangsrechnungen/, Vorgaenge/<year>/, Steuer/<form>/<year>/).
// Commands in the PENDING list of the real zettel-host (pending-commands.mjs) are refused as it refuses them
// (NOT_AVAILABLE), with { command, payload, refused } noted instead of a read; the answers below for such a
// command (validate_*) apply once a package moves it out of PENDING.
// tls-cert copies the test-only certificate from tls-test-only/ (made once by the real zettel-host) and,
// like zettel-host, fails without touching anything when cert.pem or key.pem exists.
// The real zettel-host pins the same output in src-tauri/host/src/main.rs.
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pendingHostCommands } from "./pending-commands.mjs";
import { DatabaseSync } from "node:sqlite";

const migrations = resolve(import.meta.dirname, "../../../src/lib/db/migrations");
const args = process.argv.slice(2);
const mode = args[0] === "--mode" ? args.splice(0, 2)[1] : "ok";

function migrate(path) {
  if (mode === "fail") {
    process.stderr.write("error returned from database: unable to open database file\n");
    process.exit(1);
  }
  const files = readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort();
  const wanted = mode === "stale" ? files.length - 1 : files.length;
  // Some migrations rebuild tables through sqlite_master, which defensive mode forbids.
  const db = new DatabaseSync(path, { defensive: false });
  const [{ user_version: current }] = db.prepare("PRAGMA user_version").all();
  const applied = [];
  for (let version = current + 1; version <= wanted; version++) {
    db.exec(readFileSync(join(migrations, files[version - 1]), "utf8"));
    applied.push(version);
  }
  db.close();
  console.log(JSON.stringify({ success: true, applied, latest: wanted }));
}

function listInbox(documents) {
  const dir = join(documents, "Eingang");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(dir, entry.name);
      const { size, mtimeMs } = statSync(path);
      return { path, name: entry.name, size, modifiedUnix: Math.floor(mtimeMs / 1000) };
    });
}

function addToInbox(documents, { paths }) {
  const dir = join(documents, "Eingang");
  mkdirSync(dir, { recursive: true });
  return paths.map((source) => {
    const ext = extname(source);
    const stem = basename(source, ext);
    let target = join(dir, `${stem}${ext}`);
    for (let n = 2; existsSync(target); n++) target = join(dir, `${stem} (${n})${ext}`);
    copyFileSync(source, target);
    return target;
  });
}

/** Reads a source file as the real commands do and notes what it read. */
function readSource(ctx, path) {
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`Quelldatei nicht gefunden: ${path}`);
  const content = readFileSync(path);
  if (process.env.FAKE_HOST_READS) appendFileSync(process.env.FAKE_HOST_READS, `${JSON.stringify({ command: ctx.command, path, size: content.length, sha256: createHash("sha256").update(content).digest("hex") })}\n`);
}

function copyInto(ctx, source, dir) {
  readSource(ctx, source);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, basename(source));
  copyFileSync(source, target);
  return target;
}

const reading = (shape) => (ctx, args) => {
  readSource(ctx, args.pdfPath ?? args.xmlPath ?? args.path);
  return shape;
};

const ANSWERS = {
  get_documents_root: ({ documents }) => documents,
  list_inbox: ({ documents }) => listInbox(documents),
  add_to_inbox: (ctx, { paths }) => {
    for (const path of paths) readSource(ctx, path);
    return addToInbox(ctx.documents, { paths });
  },
  remove_inbox_file: (_ctx, { path }) => rmSync(path) ?? null,
  inbox_contains: (ctx, { path }) => {
    readSource(ctx, path);
    return dirname(path) === join(ctx.documents, "Eingang");
  },
  extract_zugferd: reading({ success: true, found: false }),
  extract_text_pdf: reading({ success: true, found: false }),
  extract_einvoice_xml: reading({ success: true, found: false }),
  parse_bank_statement: reading({ success: true, format: "camt", bookings: [], statements: [] }),
  validate_einvoice_xml: reading({ valid: true, scenario: null, findings: [] }),
  validate_einvoice_pdf: reading({ valid: true, scenario: null, findings: [] }),
  import_expense_pdf: (ctx, { srcPath, vendorSlug }) => copyInto(ctx, srcPath, join(ctx.documents, "Eingangsrechnungen", ...(vendorSlug ? [vendorSlug] : []))),
  import_transaction_document: (ctx, { srcPath, year }) => copyInto(ctx, srcPath, join(ctx.documents, "Vorgaenge", String(year))),
  import_filing_protocol: (ctx, { srcPath, form, year }) => {
    const target = copyInto(ctx, srcPath, join(ctx.documents, "Steuer", form.toUpperCase(), String(year)));
    return target.slice(ctx.documents.length + 1).replaceAll("\\", "/");
  },
};

function serve(documents) {
  const pending = pendingHostCommands();
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command, payload } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    let response;
    const refused = pending.find(({ name }) => name === command);
    if (refused) {
      if (process.env.FAKE_HOST_READS) appendFileSync(process.env.FAKE_HOST_READS, `${JSON.stringify({ command, payload, refused: "NOT_AVAILABLE" })}\n`);
      response = { id, success: false, error: { code: "NOT_AVAILABLE", message: `${command} ist im Server noch nicht verfügbar (folgt in ${refused.follows}).` } };
    } else if (!(command in ANSWERS)) {
      response = { id, success: false, error: { code: "UNKNOWN_COMMAND", message: `Unbekannter Host-Befehl: ${command}` } };
    } else {
      try {
        response = { id, success: true, result: ANSWERS[command]({ documents, command }, payload) };
      } catch (e) {
        response = { id, success: false, error: { code: "FAILED", message: e.message } };
      }
    }
    process.stdout.write(`${JSON.stringify(response)}\n`);
  });
}

function tlsCert(dir) {
  const files = ["key.pem", "cert.pem"];
  const existing = files.find((name) => existsSync(join(dir, name)));
  if (existing) {
    process.stderr.write(`zettel-host tls-cert: ${join(dir, existing)}: File exists\n`);
    process.exit(1);
  }
  mkdirSync(dir, { recursive: true });
  for (const name of files) copyFileSync(join(import.meta.dirname, "tls-test-only", name), join(dir, name));
}

if (args[0] === "migrate") migrate(args[1]);
else if (args[0] === "tls-cert") tlsCert(args[1]);
else if (args[0] === "serve" && args[1] === "--data" && (args.length === 3 || (args.length === 5 && args[3] === "--documents"))) {
  serve(args[4] ?? join(args[2], "documents"));
}
else {
  process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
  process.exit(2);
}
