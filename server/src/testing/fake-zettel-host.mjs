// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail] migrate <db>
//   fake-zettel-host.mjs serve --data <dir> [--documents <dir>]
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, list_inbox (the files directly in <documents>/Eingang) and
// add_to_inbox (copies under a free name; without zettel-host's check of extensions) and
// remove_inbox_file (without zettel-host's check that the file lies in the folder), the validator
// commands (a canned valid report; validate_einvoice_xml takes 1.5 s and leaves `<xml>.received` when
// it starts) and write_year_archive (a stand-in file at the target), exits on "exit_now", and reports
// any other command as unknown.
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

const REPORT = { valid: true, scenario: "EN16931 XRechnung (CII)", findings: [] };
/** How long a validation takes here: long enough for a test to look at the database while it runs. */
const VALIDATION_MS = 1500;

/**
 * Pretends to run the validator: leaves `<xml>.received` at once, so that a test knows the call is
 * running, and answers after VALIDATION_MS.
 */
async function validateXml(_documents, { xmlPath }) {
  writeFileSync(`${xmlPath}.received`, "");
  await new Promise((done) => setTimeout(done, VALIDATION_MS));
  return REPORT;
}

const ANSWERS = {
  get_documents_root: (documents) => documents,
  list_inbox: listInbox,
  add_to_inbox: addToInbox,
  remove_inbox_file: (_documents, { path }) => rmSync(path) ?? null,
  validator_status: () => ({ installed: true, validator_dir: "kosit-validator", has_java: true, java_version: "17" }),
  validate_einvoice_xml: validateXml,
  validate_einvoice_pdf: () => REPORT,
  // Writes a stand-in for the ZIP, so that a test sees the target it was given.
  write_year_archive: (_documents, { target, texts }) => (writeFileSync(target, "ZIP"), { written: texts.length, missing: [] }),
};

function serve(documents) {
  // One answer after the other, in the order of the requests, also when one of them takes a while.
  let answered = Promise.resolve();
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command, payload } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    answered = answered.then(async () => {
      const response =
        command in ANSWERS
          ? { id, success: true, result: await ANSWERS[command](documents, payload) }
          : { id, success: false, error: { code: "UNKNOWN_COMMAND", message: `Unbekannter Host-Befehl: ${command}` } };
      process.stdout.write(`${JSON.stringify(response)}\n`);
    });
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
