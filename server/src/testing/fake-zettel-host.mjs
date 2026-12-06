// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail|slow-restore|slow-migrate|fail-restore] migrate <db>
//   fake-zettel-host.mjs serve --data <dir> [--documents <dir>]
//   fake-zettel-host.mjs apply-restore --data <dir>
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, list_inbox (the files directly in <documents>/Eingang) and
// add_to_inbox (copies under a free name; without zettel-host's check of extensions) and
// remove_inbox_file (without zettel-host's check that the file lies in the folder), exits on
// "exit_now", and reports any other command as unknown.
// The backup commands (snapshot_db_path, auto_backup_target, bundle_backup, stage_restore,
// discard_pending_restore) and apply-restore work on a "backup" that is the database file itself,
// with a line "FAKE-ENC:<password>" in front when one was given: no ZIP, no PDFs, no cipher (the real
// ones are tested in src-tauri/core/src/backup/portable_tests.rs and server/src/restore-real-host.test.ts).
// apply-restore in mode "slow-restore" waits until <data>/state/continue-restore exists; migrate in mode
// "slow-migrate" waits, for a staged database (in <data>/state/pending_restore), until <data>/state/continue-migrate exists.
// apply-restore in mode "fail-restore" fails and keeps the staged restore, as zettel-host does when it cannot move the database.
// tls-cert copies the test-only certificate from tls-test-only/ (made once by the real zettel-host) and,
// like zettel-host, fails without touching anything when cert.pem or key.pem exists.
// The real zettel-host pins the same output in src-tauri/host/src/main.rs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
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

const ENC_PREFIX = "FAKE-ENC:";
const SQLITE_HEADER = "SQLite format 3";
const staging = (data) => ({ dir: join(data, "state", "pending_restore"), marker: join(data, "state", "RESTORE_PENDING") });

function bundleBackup(_documents, { snapshotPath, targetZip, password }) {
  const content = readFileSync(snapshotPath);
  writeFileSync(targetZip, password ? Buffer.concat([Buffer.from(`${ENC_PREFIX}${password}\n`), content]) : content);
  rmSync(snapshotPath);
  return null;
}

function stageRestore(data, { sourceZip, password }) {
  let content = readFileSync(sourceZip);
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

const ANSWERS = {
  get_documents_root: (documents) => documents,
  list_inbox: listInbox,
  add_to_inbox: addToInbox,
  remove_inbox_file: (_documents, { path }) => rmSync(path) ?? null,
  snapshot_db_path: (_documents, _payload, data) => (mkdirSync(join(data, "cache"), { recursive: true }), join(data, "cache", "zettel.backup.tmp.db")),
  auto_backup_target: (documents, { filename }) => (mkdirSync(join(documents, "Backups"), { recursive: true }), join(documents, "Backups", filename)),
  bundle_backup: bundleBackup,
  stage_restore: (_documents, payload, data) => stageRestore(data, payload),
  discard_pending_restore: (_documents, _payload, data) => discardPendingRestore(data),
};

function serve(documents, data) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command, payload } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    let response;
    try {
      response =
        command in ANSWERS
          ? { id, success: true, result: ANSWERS[command](documents, payload, data) }
          : { id, success: false, error: { code: "UNKNOWN_COMMAND", message: `Unbekannter Host-Befehl: ${command}` } };
    } catch (e) {
      response = { id, success: false, error: { code: "FAILED", message: e.message } };
    }
    process.stdout.write(`${JSON.stringify(response)}\n`);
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
else if (args[0] === "serve" && args[1] === "--data" && (args.length === 3 || (args.length === 5 && args[3] === "--documents"))) {
  serve(args[4] ?? join(args[2], "documents"), args[2]);
}
else {
  process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
  process.exit(2);
}
