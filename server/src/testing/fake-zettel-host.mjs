// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail] migrate <db>
//   fake-zettel-host.mjs serve --data <dir> [--documents <dir>]
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, list_inbox (the files directly in <documents>/Eingang) and
// add_to_inbox (copies under a free name; without zettel-host's check of extensions) and
// remove_inbox_file (without zettel-host's check that the file lies in the folder),
// generate_pdf_preview (writes a stand-in PDF to <data>/cache/pdf-preview/Vorschau-<Art>-<id>.pdf), exits on
// "exit_now", and reports any other command as unknown.
// tls-cert copies the test-only certificate from tls-test-only/ (made once by the real zettel-host) and,
// like zettel-host, fails without touching anything when cert.pem or key.pem exists.
// The real zettel-host pins the same output in src-tauri/host/src/main.rs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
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

// What a preview file holds; the tests of the download compare against it.
const PREVIEW_PDF = "%PDF-1.7\n\u0000\u00ff Vorschau\n";

function generatePdfPreview(cache, { kind, id }) {
  const dir = join(cache, "pdf-preview");
  mkdirSync(dir, { recursive: true });
  const pdfPath = join(dir, `Vorschau-${kind === "offer" ? "Angebot" : "Rechnung"}-${id}.pdf`);
  writeFileSync(pdfPath, PREVIEW_PDF, "latin1");
  return { success: true, pdfPath };
}

const ANSWERS = {
  get_documents_root: (documents) => documents,
  list_inbox: listInbox,
  add_to_inbox: addToInbox,
  remove_inbox_file: (_documents, { path }) => rmSync(path) ?? null,
  generate_pdf_preview: (_documents, payload, cache) => generatePdfPreview(cache, payload),
};

function serve(documents, cache) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command, payload } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    const response =
      command in ANSWERS
        ? { id, success: true, result: ANSWERS[command](documents, payload, cache) }
        : { id, success: false, error: { code: "UNKNOWN_COMMAND", message: `Unbekannter Host-Befehl: ${command}` } };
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
  serve(args[4] ?? join(args[2], "documents"), join(args[2], "cache"));
}
else {
  process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
  process.exit(2);
}
