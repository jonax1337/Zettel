// node server/scripts/smoke.mjs <zettel-server executable> [--resources <folder>]
// Starts the packaged server (zettel-host next to it) on a fresh data directory and checks that it
// answers over TLS, pairs through its admin listener and ends on request; then lets its zettel-host,
// with the sidecar, the validator and the JRE that ship beside it, create an invoice, check an XRechnung
// and pack a Jahresarchiv (smoke-host.mjs).
// `--resources` is the layout of the Windows installer (plan 6.6): the server in `server/` of the app's folder, and
// the sidecar, the validator and the JRE in that folder; the server and its zettel-host are given it.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SMOKE_REQUEST_COUNT, smokeProblems, smokeRequests } from "./smoke-host.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { resources: { type: "string" } } });
const executable = resolve(positionals[0]);
const resources = values.resources === undefined ? undefined : resolve(values.resources);
const resourcesArgs = resources === undefined ? [] : ["--resources", resources];
const data = join(mkdtempSync(join(tmpdir(), "zettel-smoke-")), "daten");
const fail = (message) => {
  console.error(message);
  process.exitCode = 1;
};

const server = spawn(executable, ["serve", "--data", data, "--listen", "127.0.0.1", "--port", "0", "--admin-port", "0", ...resourcesArgs], { stdio: ["ignore", "pipe", "inherit"] });
let output = "";
const ready = await new Promise((resolveReady, reject) => {
  const timer = setTimeout(() => reject(new Error(`Kein "Bereit auf" nach 60 s:\n${output}`)), 60_000);
  server.stdout.on("data", (chunk) => {
    output += chunk;
    const match = /Bereit auf https:\/\/127\.0\.0\.1:(\d+)/.exec(output);
    if (match) {
      clearTimeout(timer);
      resolveReady(Number(match[1]));
    }
  });
  server.once("exit", (code) => reject(new Error(`Server beendet (${code}):\n${output}`)));
});

// Like a device: the self-signed certificate is accepted by its fingerprint, the one the log names.
const logged = /Zertifikat \(SHA-256\): ([0-9a-f]{64})/.exec(output)?.[1];
const { status, fingerprint } = await new Promise((resolveReply, reject) => {
  request({ host: "127.0.0.1", port: ready, path: "/api/v1/overview", rejectUnauthorized: false }, (res) => {
    res.resume();
    const presented = res.socket.getPeerCertificate().fingerprint256.replaceAll(":", "").toLowerCase();
    resolveReply({ status: res.statusCode, fingerprint: presented });
  })
    .on("error", reject)
    .end();
});
if (!logged || fingerprint !== logged) fail(`Zertifikat ${fingerprint} passt nicht zum Fingerabdruck im Protokoll (${logged})`);
if (status !== 401) fail(`GET /api/v1/overview ohne Token: ${status}, erwartet 401`);

const pairing = execFileSync(executable, ["pair", "--data", data], { encoding: "utf8" });
if (!/Code {11}[A-Z0-9]{4,}/.test(pairing)) fail(`pair gibt keinen Code aus:\n${pairing}`);

// An invoice, an XRechnung check and a Jahresarchiv from the zettel-host next to the server, on the data
// directory the server prepared; the frozen sidecar renders (the first start of a PyInstaller bundle can
// take a while) and the validator runs on the JRE beside it. A java on the PATH would also pass the
// check, so the host gets a PATH without one: a missing jre/ in the archive fails the test.
const zettelHost = join(dirname(executable), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
// The licence texts of what ships: the project's, the third parties' and the EUPL of the Schematron in the validator.
// The installer ships the validator's folder with the EUPL text, not the other two.
const licences = resources === undefined ? ["LICENSE", "THIRD_PARTY_LICENSES.md", join("kosit-validator", "EUPL-1.2.txt")] : [join("kosit-validator", "EUPL-1.2.txt")];
for (const licence of licences) {
  if (!existsSync(join(resources ?? dirname(executable), licence))) fail(`${licence} fehlt im ${resources === undefined ? "Archiv" : "Ressourcenordner"}.`);
}
// The executable is a copy of Node: its licence sits next to it, in the archive and in the installer's `server/`.
if (!existsSync(join(dirname(executable), "LICENSE.node"))) fail("LICENSE.node fehlt neben dem Server.");
const pdfPath = join(data, "documents", "Rechnungen", "RE-SMOKE.pdf");
const emptyPath = join(data, "..", "leer");
mkdirSync(emptyPath);
const withoutJava = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")), PATH: emptyPath };
const rendered = spawnSync(zettelHost, ["serve", "--data", data, ...resourcesArgs], { input: smokeRequests(pdfPath).join("\n") + "\n", encoding: "utf8", timeout: 300_000, env: withoutJava });
const answers = (rendered.stdout ?? "").split("\n").filter((line) => line.trim());
const problems = answers.length === SMOKE_REQUEST_COUNT ? smokeProblems(answers) : [`zettel-host antwortet ${answers.length} Mal statt ${SMOKE_REQUEST_COUNT} (Code ${rendered.status}):\n${rendered.stderr}`];
if (!existsSync(pdfPath) || !readFileSync(pdfPath).subarray(0, 5).equals(Buffer.from("%PDF-"))) problems.push(`${pdfPath} ist kein PDF.`);
for (const problem of problems) fail(problem);

server.kill("SIGTERM");
await new Promise((done) => server.once("exit", done));
rmSync(join(data, ".."), { recursive: true, force: true });
console.log(output.trim());
if (!process.exitCode) console.log(`Rauchtest bestanden (Port ${ready}, ohne Token ${status}, Kopplungscode ausgegeben, Rechnung mit E-Rechnung erzeugt, XRechnung geprüft, Jahresarchiv gepackt).`);
