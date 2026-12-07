// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail|slow-restore|slow-migrate|fail-restore] migrate <db>
//   fake-zettel-host.mjs serve --data <dir> [--documents <dir>]
//   fake-zettel-host.mjs apply-restore --data <dir>
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, list_inbox (the files directly in <documents>/Eingang) and
// add_to_inbox (copies under a free name; without zettel-host's check of extensions) and
// remove_inbox_file (without zettel-host's check that the file lies in the folder),
// generate_pdf_preview (writes a stand-in PDF to <data>/cache/pdf-preview/Vorschau-<Art>-<id>.pdf), exits on
// "exit_now", and reports any other command as unknown. It also reads the files of the commands that
// take a file picked on the desktop (extract_*, parse_bank_statement, validate_*, inbox_contains,
// import_*) like the real ones do, or fails with "Quelldatei nicht gefunden"; with FAKE_HOST_READS=<file> set, each file it read goes
// into that file as { command, path, size, sha256 }, and the import commands copy it
// where the real ones do (Eingangsrechnungen/, Vorgaenge/<year>/, Steuer/<form>/<year>/).
// Commands in the PENDING list of the real zettel-host (pending-commands.mjs) are refused as it refuses them
// (NOT_AVAILABLE), with { command, payload, refused } noted instead of a read; the answers below for such a
// command apply once a package moves it out of PENDING. validator_status answers a validator that is
// there, write_year_archive leaves a stand-in file at its target, and validate_einvoice_xml takes 1.5 s
// when `<xml>.slow` exists (and leaves `<xml>.received` when it starts), so that a test can look at the
// database while a validation runs.
// The backup commands (snapshot_db_path, auto_backup_target, bundle_backup, stage_restore,
// discard_pending_restore) and apply-restore work on a "backup" that is the database file itself,
// with a line "FAKE-ENC:<password>" in front when one was given: no ZIP, no PDFs, no cipher (stage_restore also takes the
// four bytes "PK\x03\x04" in front of all that, which the setup import wants as the signature of a backup; the real
// ones are tested in src-tauri/core/src/backup/portable_tests.rs and server/src/restore-real-host.test.ts).
// apply-restore in mode "slow-restore" waits until <data>/state/continue-restore exists; migrate in mode
// "slow-migrate" waits, for a staged database (in <data>/state/pending_restore), until <data>/state/continue-migrate exists.
// apply-restore in mode "fail-restore" fails and keeps the staged restore, as zettel-host does when it cannot move the database;
// with <data>/state/break-restored-database present it leaves a file the server cannot open as the restored database.
// serve refuses, as the real one does (path_rules.rs), a path into <data>/state/uploads and a backup written over in
// <documents>/Backups unless the request is the server's own (caller "server"), and with FAKE_HOST_CALLS=<file> set
// notes each request there as { command, caller }.
// serve with FAKE_HOST_PID=<file> set writes its process id there, for the test that the server's end takes it along.
// tls-cert copies the test-only certificate from tls-test-only/ (made once by the real zettel-host) and,
// like zettel-host, fails without touching anything when cert.pem or key.pem exists.
// The real zettel-host pins the same output in src-tauri/host/src/main.rs.
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pendingHostCommands } from "./pending-commands.mjs";
import { DatabaseSync } from "node:sqlite";

const migrations = resolve(import.meta.dirname, "../../../src/lib/db/migrations");
const args = process.argv.slice(2);
const mode = args[0] === "--mode" ? args.splice(0, 2)[1] : "ok";

async function migrate(path) {
  if (mode === "slow-migrate" && basename(dirname(path)) === "pending_restore") {
    const gate = join(dirname(dirname(path)), "continue-migrate");
    while (!existsSync(gate)) await new Promise((resolve) => setTimeout(resolve, 20));
  }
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

const ENC_PREFIX = "FAKE-ENC:";
const SQLITE_HEADER = "SQLite format 3";
const staging = (data) => ({ dir: join(data, "state", "pending_restore"), marker: join(data, "state", "RESTORE_PENDING") });

function bundleBackup(_documents, { snapshotPath, targetZip, password }) {
  const content = readFileSync(snapshotPath);
  writeFileSync(targetZip, password ? Buffer.concat([Buffer.from(`${ENC_PREFIX}${password}\n`), content]) : content);
  rmSync(snapshotPath);
  return null;
}

const ZIP_MAGIC = "PK\x03\x04";

function stageRestore(data, { sourceZip, password }) {
  let content = readFileSync(sourceZip);
  if (content.subarray(0, ZIP_MAGIC.length).toString("latin1") === ZIP_MAGIC) content = content.subarray(ZIP_MAGIC.length);
  if (content.subarray(0, ENC_PREFIX.length).toString() === ENC_PREFIX) {
    if (!password) throw new Error("Dieses Backup ist verschlüsselt. Bitte das Passwort angeben.");
    const end = content.indexOf("\n");
    if (content.subarray(ENC_PREFIX.length, end).toString() !== password) throw new Error("Falsches Passwort oder beschädigtes Backup.");
    content = content.subarray(end + 1);
  }
  if (content.subarray(0, SQLITE_HEADER.length).toString() !== SQLITE_HEADER) throw new Error("Das ist kein Zettel-Backup.");
  const { dir, marker } = staging(data);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "zettel.db"), content);
  writeFileSync(marker, "pending");
  return "full";
}

function discardPendingRestore(data) {
  const { dir, marker } = staging(data);
  rmSync(dir, { recursive: true, force: true });
  rmSync(marker, { force: true });
  return null;
}

const REPORT = { valid: true, scenario: null, findings: [] };
/** How long a validation takes where `<xml>.slow` exists: long enough for a test to look at the database while it runs. */
const SLOW_VALIDATION_MS = 1500;

async function validateXml(ctx, { xmlPath }) {
  readSource(ctx, xmlPath);
  if (existsSync(`${xmlPath}.slow`)) {
    writeFileSync(`${xmlPath}.received`, "");
    await new Promise((done) => setTimeout(done, SLOW_VALIDATION_MS));
  }
  return REPORT;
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

let exportCount = 0;

const ANSWERS = {
  get_documents_root: ({ documents }) => documents,
  // The folder of --resources, which the real host hands to the sidecar, the validator and the JRE.
  get_resource_dir: ({ resources }) => resources ?? null,
  // What the real host does when it has something to report besides its answers.
  write_stderr: (_, { text }) => process.stderr.write(`${text}\n`) && null,
  list_inbox: ({ documents }) => listInbox(documents),
  add_to_inbox: (ctx, { paths }) => {
    for (const path of paths) readSource(ctx, path);
    return addToInbox(ctx.documents, { paths });
  },
  remove_inbox_file: (_ctx, { path }) => rmSync(path) ?? null,
  generate_pdf_preview: (ctx, payload) => generatePdfPreview(join(ctx.data, "cache"), payload),
  inbox_contains: (ctx, { path }) => {
    readSource(ctx, path);
    return dirname(path) === join(ctx.documents, "Eingang");
  },
  extract_zugferd: reading({ success: true, found: false }),
  extract_text_pdf: reading({ success: true, found: false }),
  extract_einvoice_xml: reading({ success: true, found: false }),
  parse_bank_statement: reading({ success: true, format: "camt", bookings: [], statements: [] }),
  validator_status: () => ({ installed: true, validator_dir: "kosit-validator", has_java: true, java_version: "17" }),
  validate_einvoice_xml: validateXml,
  validate_einvoice_pdf: reading(REPORT),
  // Like export_target of the real host: a folder of its own in cache/archives, the one folder a device may name.
  export_target: (ctx, { filename }) => {
    const dir = join(ctx.data, "cache", "archives", `fake-${process.pid}-${exportCount++}`);
    mkdirSync(dir, { recursive: true });
    return join(dir, basename(filename));
  },
  write_year_archive: (_ctx, { target, texts }) => (writeFileSync(target, "ZIP"), { written: texts.length, missing: [] }),
  import_expense_pdf: (ctx, { srcPath, vendorSlug }) => copyInto(ctx, srcPath, join(ctx.documents, "Eingangsrechnungen", ...(vendorSlug ? [vendorSlug] : []))),
  import_transaction_document: (ctx, { srcPath, year }) => copyInto(ctx, srcPath, join(ctx.documents, "Vorgaenge", String(year))),
  import_filing_protocol: (ctx, { srcPath, form, year }) => {
    const target = copyInto(ctx, srcPath, join(ctx.documents, "Steuer", form.toUpperCase(), String(year)));
    return target.slice(ctx.documents.length + 1).replaceAll("\\", "/");
  },
  snapshot_db_path: (ctx) => (mkdirSync(join(ctx.data, "cache"), { recursive: true }), join(ctx.data, "cache", "zettel.backup.tmp.db")),
  auto_backup_target: (ctx, { filename }) => (mkdirSync(join(ctx.documents, "Backups"), { recursive: true }), join(ctx.documents, "Backups", filename)),
  bundle_backup: (ctx, payload) => bundleBackup(ctx.documents, payload),
  stage_restore: (ctx, payload) => stageRestore(ctx.data, payload),
  discard_pending_restore: (ctx) => discardPendingRestore(ctx.data),
};

/** Every string in a payload, however deep. */
const textsOf = (value) =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(textsOf) : [];

function serve(documents, data, resources) {
  if (process.env.FAKE_HOST_PID) writeFileSync(process.env.FAKE_HOST_PID, String(process.pid));
  if (process.env.FAKE_HOST_ARGS) writeFileSync(process.env.FAKE_HOST_ARGS, JSON.stringify(args));
  const pending = pendingHostCommands();
  // One answer after the other, in the order of the requests, also when one of them takes a while.
  let answered = Promise.resolve();
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command, payload, caller = "device" } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    if (process.env.FAKE_HOST_CALLS) appendFileSync(process.env.FAKE_HOST_CALLS, `${JSON.stringify({ command, caller })}\n`);
    answered = answered.then(async () => {
      let response;
      const refused = pending.find(({ name }) => name === command);
      const phoneUpload = caller === "server" ? undefined : textsOf(payload).find((text) => text.startsWith(join(data, "state", "uploads")));
      const backupOverwritten =
        caller !== "server" && command === "bundle_backup" && payload.targetZip.startsWith(join(documents, "Backups")) && existsSync(payload.targetZip);
      if (phoneUpload) {
        response = { id, success: false, error: { code: "PATH_REFUSED", message: `Der Pfad ${phoneUpload} liegt nicht im Datenbestand des Servers.` } };
      } else if (backupOverwritten) {
        response = { id, success: false, error: { code: "PATH_REFUSED", message: `Im Backup-Ordner des Servers darf ein Gerät nur neue Backups anlegen: ${payload.targetZip}` } };
      } else if (refused) {
        if (process.env.FAKE_HOST_READS) appendFileSync(process.env.FAKE_HOST_READS, `${JSON.stringify({ command, payload, refused: "NOT_AVAILABLE" })}\n`);
        response = { id, success: false, error: { code: "NOT_AVAILABLE", message: `${command} ist im Server noch nicht verfügbar (folgt in ${refused.follows}).` } };
      } else if (!(command in ANSWERS)) {
        response = { id, success: false, error: { code: "UNKNOWN_COMMAND", message: `Unbekannter Host-Befehl: ${command}` } };
      } else {
        try {
          response = { id, success: true, result: await ANSWERS[command]({ documents, data, resources, command }, payload) };
        } catch (e) {
          response = { id, success: false, error: { code: "FAILED", message: e.message } };
        }
      }
      process.stdout.write(`${JSON.stringify(response)}\n`);
    });
  });
}

async function applyRestore(data) {
  const { dir, marker } = staging(data);
  if (!existsSync(marker)) return console.log(JSON.stringify({ success: true, applied: false, warnings: [] }));
  if (!existsSync(join(dir, "zettel.db"))) {
    process.stderr.write("Die vorbereitete Wiederherstellung ließ sich nicht lesen.\n");
    process.exit(1);
  }
  if (mode === "fail-restore") {
    process.stderr.write("could not place restored DB, keeping the staged restore\n");
    process.exit(1);
  }
  const gate = join(data, "state", "continue-restore");
  while (mode === "slow-restore" && !existsSync(gate)) await new Promise((resolve) => setTimeout(resolve, 20));
  const live = join(data, "zettel.db");
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(live + suffix)) renameSync(live + suffix, `${live}.bak${suffix}`);
  }
  renameSync(join(dir, "zettel.db"), live);
  if (existsSync(join(data, "state", "break-restored-database"))) writeFileSync(live, "keine Datenbank");
  discardPendingRestore(data);
  console.log(JSON.stringify({ success: true, applied: true, warnings: [] }));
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

if (args[0] === "migrate") await migrate(args[1]);
else if (args[0] === "tls-cert") tlsCert(args[1]);
else if (args[0] === "apply-restore" && args[1] === "--data" && args.length === 3) await applyRestore(args[2]);
else if (args[0] === "serve" && args[1] === "--data" && args.length >= 3) {
  // `--documents <dir>` and `--resources <dir>`, each at most once, in any order after --data.
  const options = new Map();
  for (let i = 3; i < args.length; i += 2) options.set(args[i], args[i + 1]);
  const known = [...options.keys()].every((name) => name === "--documents" || name === "--resources");
  if (!known || options.size * 2 + 3 !== args.length) {
    process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
    process.exit(2);
  }
  serve(options.get("--documents") ?? join(args[2], "documents"), args[2], options.get("--resources"));
}
else {
  process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
  process.exit(2);
}
