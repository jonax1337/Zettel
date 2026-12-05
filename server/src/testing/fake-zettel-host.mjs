// A stand-in for zettel-host in the server's tests, which run without a Rust build:
//   fake-zettel-host.mjs [--mode ok|stale|fail] migrate <db>
//   fake-zettel-host.mjs serve --data <dir>
//   fake-zettel-host.mjs tls-cert <dir>
// migrate applies the app's migration files (src/lib/db/migrations) and prints zettel-host's report line;
// "stale" leaves out the newest one, "fail" fails as zettel-host does (message on stderr, exit 1).
// serve answers get_documents_root, exits on "exit_now", and reports any other command as unknown.
// tls-cert copies the test-only certificate from tls-test-only/ (made once by the real zettel-host) and,
// like zettel-host, fails without touching anything when cert.pem or key.pem exists.
// The real zettel-host pins the same output in src-tauri/host/src/main.rs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

function serve(dataDir) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, command } = JSON.parse(line);
    if (command === "exit_now") process.exit(3);
    const response =
      command === "get_documents_root"
        ? { id, success: true, result: join(dataDir, "documents") }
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
else if (args[0] === "serve" && args[1] === "--data") serve(args[2]);
else {
  process.stderr.write(`unexpected arguments: ${args.join(" ")}\n`);
  process.exit(2);
}
