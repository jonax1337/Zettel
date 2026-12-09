// What the container smoke test (server.yml, job "image") asks of a server in its first start: the setup
// in the browser (plan 6.2, 6.3) played over HTTP, as the page plays it, and what a restart leaves of it.
// The log of the start arrives on stdin (`docker compose logs --no-log-prefix`); the link and the
// certificate's fingerprint are read from it as a person reads them, and the certificate is pinned to that
// fingerprint, which stands in for the browser's warning.
// The administration password comes from the environment (ZETTEL_SMOKE_ADMIN_PASSWORD), never from an argument: the
// workflow masks it, and an argument would show in the process list.
//   node server/scripts/smoke-setup.mjs setup --port <port> --backup <backup.zip> --name <name> --device <out.json> < start.log
//       wrong token 401, the right one 201, the same one again 409; the steps before the password 409; the password set;
//       name and address; the backup uploaded and restored; a phone paired with a code of the setup; `meta` names the
//       name; "Fertig" and /setup is gone; then the administration: no way in without the password, the login with the
//       CSRF header, the paired device in the list, a backup made and downloaded as a ZIP
//   node server/scripts/smoke-setup.mjs restarted --port <port> --device <in.json> < restart.log
//       the log of a restart has no link, and name and certificate are what they were; the password still opens
//       the administration
// The address is 127.0.0.1:<port> in both: the link in the log names the container's own address.
import { readFileSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:https";
import { connect } from "node:tls";
import { parseArgs } from "node:util";

const HOST = "127.0.0.1";
/** A server that does not answer ends the test instead of the job's timeout (a restore of a large backup is not part of it). */
const REQUEST_TIMEOUT_MS = 120_000;
const SETUP_TOKEN_HEADER = "x-zettel-setup";
const SETUP_SESSION_HEADER = "x-zettel-setup-session";
const ADMIN_PASSWORD_VARIABLE = "ZETTEL_SMOKE_ADMIN_PASSWORD";
const ADMIN_CSRF_HEADER = "x-zettel-admin-csrf";
/** The fixed CSRF value of the login request, which has no session token yet (plan 3.4). */
const LOGIN_CSRF_VALUE = "1";
const SESSION_COOKIE = "__Host-zettel-admin";
const ZIP_SIGNATURE = Buffer.from("PK\x03\x04", "latin1");
const LINK_LINE = /Einrichtung im Browser: https:\/\/\S+?\/setup#token=([\w-]+)/;
const FINGERPRINT_LINE = /Zertifikat \(SHA-256\)[^\n:]*: ([0-9a-f]{64})/;

/** The log as the messages of a failure may show it: the token of a link is a credential for 24 hours. */
const withoutToken = (log) => log.replaceAll(/#token=[\w-]+/g, "#token=***");

const fail = (message) => {
  throw new Error(message);
};
const expect = (condition, message) => condition || fail(message);

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** The token and the fingerprint the log names for the setup link: of the last start, the only one whose link works. */
function linkFrom(log) {
  const last = [...log.matchAll(new RegExp(LINK_LINE, "g"))].at(-1);
  expect(last, `Im Protokoll steht kein Einrichtungslink:\n${withoutToken(log)}`);
  const token = last[1];
  const fingerprint = FINGERPRINT_LINE.exec(log.slice(last.index))?.[1];
  expect(fingerprint, `Unter dem Einrichtungslink steht kein Fingerabdruck des Zertifikats:\n${withoutToken(log)}`);
  return { token, fingerprint };
}

/**
 * An agent that trusts exactly the certificate the server presents, once its fingerprint is the one in the log:
 * the certificate is self-signed, so naming it as the only authority pins every later connection to it.
 */
async function pinnedAgent(port, fingerprint) {
  const certificate = await new Promise((resolveCertificate, reject) => {
    const socket = connect({ host: HOST, port, rejectUnauthorized: false }, () => {
      const presented = socket.getPeerCertificate();
      socket.end();
      resolveCertificate(presented);
    });
    socket.setTimeout(REQUEST_TIMEOUT_MS, () => socket.destroy(new Error(`Keine Verbindung zu Port ${port} nach ${REQUEST_TIMEOUT_MS / 1000} s.`)));
    socket.on("error", reject);
  });
  const presented = certificate.fingerprint256.replaceAll(":", "").toLowerCase();
  expect(presented === fingerprint, `Das Zertifikat auf Port ${port} hat den Fingerabdruck ${presented}, im Protokoll steht ${fingerprint}.`);
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate.raw.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
  return new Agent({ ca: pem, checkServerIdentity: () => undefined });
}

/** One HTTPS request to the server; `body` is JSON unless it is a Buffer (the backup). */
function call(agent, port, method, path, { headers = {}, body } = {}) {
  const payload = Buffer.isBuffer(body) ? body : body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const type = Buffer.isBuffer(body) ? "application/zip" : "application/json";
  return new Promise((resolveReply, reject) => {
    const req = request({ agent, host: HOST, port, method, path, headers: { ...(payload ? { "content-type": type, "content-length": payload.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const bytes = Buffer.concat(chunks);
        const text = bytes.toString("utf8");
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // A page or a bare 404: only the status counts.
        }
        resolveReply({ status: res.statusCode, headers: res.headers, json, text, bytes });
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(`Keine Antwort auf ${method} ${path} nach ${REQUEST_TIMEOUT_MS / 1000} s.`)));
    req.on("error", reject);
    req.end(payload);
  });
}

/** The password the workflow made for this run; the log and the messages of a failure never show it. */
function adminPassword() {
  const password = process.env[ADMIN_PASSWORD_VARIABLE];
  expect(password, `${ADMIN_PASSWORD_VARIABLE} ist nicht gesetzt: das Passwort der Verwaltung für diesen Lauf.`);
  return password;
}

/** Logs in to the administration as the page does and returns the calls that carry cookie and CSRF token. */
async function administration(send) {
  const password = adminPassword();
  const login = (body, headers = {}) => send("POST", "/api/admin/login", { headers: { [ADMIN_CSRF_HEADER]: LOGIN_CSRF_VALUE, ...headers }, body });
  expectReply("Anmeldung ohne Passwort", await send("GET", "/api/admin/devices"), 401, "SESSION_REQUIRED");
  expectReply("Anmeldung ohne Schutzkopf", await send("POST", "/api/admin/login", { body: { password } }), 403, "CSRF_REJECTED");
  expectReply("Anmeldung mit falschem Passwort", await login({ password: `${password}x` }), 401, "LOGIN_FAILED");
  const signedIn = expectReply("Anmeldung", await login({ password }), 204);
  const cookie = [signedIn.headers["set-cookie"] ?? []].flat().find((line) => line.startsWith(`${SESSION_COOKIE}=`))?.split(";")[0];
  expect(cookie, "Die Anmeldung setzt kein Cookie der Verwaltung.");
  const state = expectReply("Zustand der Verwaltung", await send("GET", "/api/admin/state", { headers: { cookie } }), 200).json;
  expect(state.signedIn === true && typeof state.csrf === "string", `Der Zustand nach der Anmeldung: ${JSON.stringify({ ...state, csrf: "***" })}`);
  return (method, path, body) => send(method, path, { headers: { cookie, [ADMIN_CSRF_HEADER]: state.csrf }, body });
}

const describe = (what, reply) => `${what}: ${reply.status} ${reply.text.slice(0, 300)}`;
function expectReply(what, reply, status, code) {
  expect(reply.status === status && (code === undefined || reply.json?.error?.code === code), `${describe(what, reply)} (erwartet ${status}${code ? ` ${code}` : ""})`);
  return reply;
}

async function setup({ port, backup, name, device }) {
  const { token, fingerprint } = linkFrom(await readStdin());
  const agent = await pinnedAgent(port, fingerprint);
  const send = (...args) => call(agent, port, ...args);
  const exchange = (given) => send("POST", "/api/setup/session", { headers: { [SETUP_TOKEN_HEADER]: given }, body: {} });

  expectReply("Falsches Token", await exchange(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`), 401, "SETUP_TOKEN_INVALID");
  const { sessionKey } = expectReply("Token aus dem Protokoll", await exchange(token), 201).json;
  expect(typeof sessionKey === "string" && sessionKey !== "", "Der Tausch des Tokens gibt keinen Sitzungsschlüssel.");
  expectReply("Zweiter Tausch desselben Tokens", await exchange(token), 409, "SETUP_LINK_USED");
  const api = (method, path, body) => send(method, path, { headers: { [SETUP_SESSION_HEADER]: sessionKey }, body });

  const password = adminPassword();
  expectReply("Name vor dem Passwort", await api("PUT", "/api/setup", { name }), 409, "ADMIN_PASSWORD_MISSING");
  expectReply("Passwort der Verwaltung", await api("PUT", "/api/setup/password", { password }), 204);

  const address = `https://${HOST}:${port}`;
  const named = expectReply("Name und Adresse", await api("PUT", "/api/setup", { name, address }), 200).json;
  expect(named.name === name && named.address === address, `Name und Adresse nach dem Speichern: ${JSON.stringify(named)}`);

  const file = readFileSync(backup);
  const uploaded = expectReply("Backup hochladen", await api("POST", "/api/setup/backup", file), 201).json;
  expect(uploaded.size === file.length, `Der Server hat ${uploaded.size} Byte gespeichert, hochgeladen wurden ${file.length}.`);
  const restored = expectReply("Backup einspielen", await api("POST", "/api/setup/restore", { name: uploaded.name }), 200).json;
  expect(typeof restored.text === "string" && restored.text !== "", `Das Einspielen gibt keinen Bericht: ${JSON.stringify(restored)}`);
  const afterRestore = (await api("GET", "/api/setup")).json;
  expect(afterRestore.state === "open" && afterRestore.name === name, `Nach dem Einspielen: ${JSON.stringify(afterRestore)}`);

  const issued = expectReply("Code für das Handy", await api("POST", "/api/setup/codes", { role: "phone" }), 201).json;
  const code = new URL(issued.link).searchParams.get("c");
  expect(code && issued.address === address, `Der Code nennt die Adresse ${issued.address}, erwartet ${address}.`);
  const paired = expectReply("Handy koppeln", await send("POST", "/api/v1/pair", { body: { code, deviceName: "Rauchtest-Handy", platform: "android" } }), 201).json;
  const meta = expectReply("meta mit dem Gerät", await send("GET", "/api/v1/meta", { headers: { authorization: `Bearer ${paired.token}` } }), 200).json;
  expect(meta.name === name && meta.role === "phone", `meta nennt ${JSON.stringify({ name: meta.name, role: meta.role })}, erwartet ${name} und phone.`);

  expectReply("Fertig", await api("POST", "/api/setup/done", {}), 200);
  expectReply("/setup nach „Fertig“", await send("GET", "/setup"), 404);

  const admin = await administration(send);
  const devices = expectReply("Geräte", await admin("GET", "/api/admin/devices"), 200).json.devices;
  expect(devices.some((d) => d.name === "Rauchtest-Handy" && d.role === "phone"), `Die Geräteliste der Verwaltung kennt das Handy nicht: ${JSON.stringify(devices.map((d) => d.name))}`);
  const made = expectReply("Backup erstellen", await admin("POST", "/api/admin/backups", {}), 201).json.backup;
  const download = expectReply("Backup laden", await admin("GET", `/api/admin/backups/${encodeURIComponent(made.name)}/download`), 200);
  expect(download.bytes.subarray(0, 4).equals(ZIP_SIGNATURE) && download.bytes.length === made.size, `Der Download von ${made.name} ist kein ZIP der gemeldeten Größe (${download.bytes.length} Byte, gemeldet ${made.size}).`);
  expectReply("Abmelden", await admin("POST", "/api/admin/logout", {}), 204);
  writeFileSync(device, JSON.stringify({ token: paired.token, name, fingerprint }));
  console.log(`Einrichtung bestanden (Name ${name}, Adresse ${address}, Backup ${uploaded.name} mit ${file.length} Byte eingespielt, Handy gekoppelt, Verwaltung mit Passwort, Backup ${made.name} geladen).`);
}

async function restarted({ port, device }) {
  const log = await readStdin();
  const known = JSON.parse(readFileSync(device, "utf8"));
  expect(/Bereit auf https:\/\//.test(log), `Das Protokoll des Neustarts zeigt keinen Start:\n${withoutToken(log)}`);
  expect(!LINK_LINE.test(log) && !log.includes("/setup#"), `Nach dem Neustart steht ein Einrichtungslink im Protokoll:\n${withoutToken(log)}`);
  const agent = await pinnedAgent(port, known.fingerprint);
  const send = (...args) => call(agent, port, ...args);
  const meta = expectReply("meta mit dem Gerät", await send("GET", "/api/v1/meta", { headers: { authorization: `Bearer ${known.token}` } }), 200).json;
  expect(meta.name === known.name, `Nach dem Neustart nennt meta ${JSON.stringify(meta.name)}, erwartet ${known.name}.`);
  expectReply("/setup nach dem Neustart", await send("GET", "/setup"), 404);
  const admin = await administration(send);
  expectReply("Geräte nach dem Neustart", await admin("GET", "/api/admin/devices"), 200);
  console.log(`Neustart bestanden (kein Link im Protokoll, Zertifikat und Name ${known.name} wie vorher, /setup 404, das Passwort öffnet die Verwaltung).`);
}

const modes = { setup, restarted };
const mode = process.argv[2];
const { values } = parseArgs({
  args: process.argv.slice(3),
  options: { port: { type: "string" }, backup: { type: "string" }, name: { type: "string" }, device: { type: "string" } },
});
const required = { setup: ["port", "backup", "name", "device"], restarted: ["port", "device"] }[mode];
if (!required || required.some((option) => !values[option])) {
  console.error("Aufruf: smoke-setup.mjs setup --port <Port> --backup <ZIP> --name <Name> --device <Datei> | restarted --port <Port> --device <Datei>   (das Protokoll auf stdin)");
  process.exit(2);
}
try {
  await modes[mode]({ ...values, port: Number(values.port) });
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
