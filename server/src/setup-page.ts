import { ADMIN_CSS } from "./admin-page";

/**
 * The setup page of a new server (plan 6.2), served on the port for devices while the setup is open: plain HTML and
 * script like the admin page, with the same headers; every text from the server goes in as text, the QR code as an
 * image. The link's token arrives in the fragment, which the browser never sends; the script exchanges it for a
 * session key at once and removes the fragment from the address. The sections follow the order of the setup: name and
 * address, certificate, then (plan 6.3) the backup to import, then the codes for the devices, and "Fertig" last.
 */
export const SETUP_PAGE = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Zettel Server – Einrichtung</title>
<link rel="stylesheet" href="/setup.css">
<script src="/setup.js" defer></script>
</head>
<body>
<main>
<h1>Zettel Server einrichten</h1>
<p id="status" role="status"></p>
<div id="setup" hidden>
<section>
<h2>Name und Adresse</h2>
<form id="identity">
<label for="name">Name des Servers</label>
<input id="name" type="text" maxlength="64" autocomplete="off" required>
<label for="address">Adresse für Geräte</label>
<input id="address" type="text" inputmode="url" autocomplete="off" spellcheck="false">
<p id="address-hint" class="hint"></p>
<p id="address-warning" class="hint warn" hidden></p>
<button type="submit">Speichern</button>
</form>
</section>
<section>
<h2>Zertifikat</h2>
<p id="certificate-hint" class="hint"></p>
<p id="fingerprint" class="mono"></p>
</section>
<section>
<h2>Backup einspielen</h2>
<p id="backup-hint" class="hint"></p>
<form id="backup-form">
<label for="backup-file">Backup (ZIP-Datei)</label>
<input id="backup-file" type="file" accept=".zip,application/zip">
<div id="backup-password-field" hidden>
<label for="backup-password">Passwort des Backups</label>
<input id="backup-password" type="password" autocomplete="off">
</div>
<button id="backup-button" type="submit" disabled>Backup einspielen</button>
</form>
<pre id="backup-report" class="mono" hidden></pre>
</section>
<section>
<h2>Geräte koppeln</h2>
<p id="codes-hint" class="hint"></p>
<div class="pairing">
<div>
<h3>Handy</h3>
<button id="phone-button" type="button" disabled>QR-Code für das Handy erzeugen</button>
<div id="phone" hidden>
<img id="qr" class="qr" alt="QR-Code zum Koppeln des Handys" width="320" height="320">
<p>Code <span id="phone-code" class="mono"></span>, gültig bis <span id="phone-expires"></span></p>
</div>
</div>
<div>
<h3>Desktop-App</h3>
<button id="desktop-button" type="button" disabled>Link für die Desktop-App erzeugen</button>
<div id="desktop" hidden>
<input id="desktop-link" type="text" class="mono" readonly aria-label="Kopplungslink für die Desktop-App">
<p class="hint">Gültig bis <span id="desktop-expires"></span>. In der Desktop-App unter Einstellungen → Zettel Server einfügen.</p>
</div>
</div>
</div>
</section>
<section>
<h2>Abschluss</h2>
<p class="hint">Schließt die Einrichtung. Danach lässt sich diese Seite nicht mehr öffnen; weitere Geräte koppelt die Desktop-App.</p>
<button id="finish" type="button" class="primary">Fertig</button>
</section>
</div>
<p id="closed" hidden>Die Einrichtung ist abgeschlossen. Weitere Geräte koppelt die Desktop-App unter Einstellungen → Zettel Server.</p>
</main>
</body>
</html>
`;

export const SETUP_CSS = ADMIN_CSS + `h3 { font-size: 1rem; margin: 0 0 .6rem; }
label { display: block; margin-top: .8rem; font-weight: 600; }
input[type=text], input[type=password] { font: inherit; width: 100%; box-sizing: border-box; padding: .35rem .5rem; border: 1px solid #a8a29e; border-radius: 6px; background: #fff; }
input[type=file] { font: inherit; display: block; margin-top: .3rem; }
input[type=text]:disabled, input[type=text][readonly] { background: #f5f5f4; }
form button { margin-top: .8rem; background: #fff; color: inherit; border-color: #a8a29e; }
button.primary { background: #1c1917; color: #fff; border-color: #1c1917; }
button:disabled { opacity: .5; cursor: default; }
.hint { color: #57534e; margin: .4rem 0; }
.warn { color: #9a3412; font-weight: 600; }
.mono { font-family: ui-monospace, monospace; word-break: break-all; }
pre.mono { white-space: pre-wrap; background: #f5f5f4; padding: .6rem .8rem; border-radius: 6px; }
.pairing { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 2rem; }
.qr { display: block; width: min(320px, 100%); height: auto; margin: 1rem 0 .5rem; background: #fff; }
#status.ok { background: #f0fdf4; color: #166534; }
`;

export const SETUP_JS = `"use strict";
const SESSION_STORE = "zettel-setup-session";
const token = new URLSearchParams(location.hash.slice(1)).get("token");
// Before anything else: this takes the token out of the address bar and of this tab's history entry. The browser's own
// history (also a synced one) and every copy of the link may still hold it: that is why the token works only once.
if (location.hash) history.replaceState(null, "", location.pathname);
let session = sessionStorage.getItem(SESSION_STORE);
let confirmed = false;
let backupMaxBytes = 0;
let backupFitsBytes = 0;
let backupFreeBytes = 0;
const el = (id) => document.getElementById(id);
const status = el("status");
const time = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

async function answer(res) {
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error?.message ?? "Fehler " + res.status), { status: res.status, code: data.error?.code, removed: data.error?.removed === true });
  return data;
}

const request = async (method, path, headers, body) =>
  answer(await fetch(path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));

const api = (method, path, body) => request(method, path, session ? { "x-zettel-setup-session": session } : {}, body);

const IMPORT_LOCKED = "Ein Gerät ist schon gekoppelt: Ein Backup lässt sich hier nicht mehr einspielen. Auf dem Server geht es mit „zettel-server restore“.";
const UPLOAD_BROKEN =
  "Die Verbindung brach beim Hochladen ab. Das passiert auch, wenn der Server das Backup abweist, bevor er es liest, zum Beispiel bei zu wenig freiem Platz. Prüfe den Platz auf dem Server und versuche es noch einmal.";

// A server that refuses an upload before it reads it closes the connection, and the browser then fails the fetch without the answer:
// what the setup allows now says whether the cause was the lock.
async function upload(path, file) {
  let res;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/zip", "x-zettel-setup-session": session }, body: file });
  } catch {
    const info = await api("GET", "/api/setup");
    renderBackup(info);
    throw new Error(info.setupLink.import ? UPLOAD_BROKEN : IMPORT_LOCKED);
  }
  return answer(res);
}

function say(text, ok) {
  status.textContent = text;
  status.className = ok ? "ok" : "";
}

const USED_LINK =
  "Dieser Link wurde schon verwendet. Hast du ihn nicht selbst geöffnet, war es jemand anderes: Starte den Server neu (das gibt einen neuen Link) und prüfe die gekoppelten Geräte mit „zettel-server devices“.";

function forgetSession() {
  session = null;
  sessionStorage.removeItem(SESSION_STORE);
}

function showClosed() {
  sessionStorage.removeItem(SESSION_STORE);
  el("setup").hidden = true;
  el("closed").hidden = false;
}

async function run(task) {
  say("");
  try {
    await task();
  } catch (e) {
    if (e.status === 404) showClosed();
    else if (e.code === "SETUP_LINK_USED" || e.code === "SETUP_SESSION_INVALID") {
      // Never carry on with an older session after the link was used: a takeover has to show.
      forgetSession();
      say(USED_LINK);
    } else say(e.message);
  }
}

async function enter() {
  if (token) {
    session = (await request("POST", "/api/setup/session", { "x-zettel-setup": token }, {})).sessionKey;
    sessionStorage.setItem(SESSION_STORE, session);
  }
  if (!session) throw new Error("Den Link aus dem Protokoll des Servers öffnen: die Zeile „Einrichtung im Browser“.");
}

const GIGABYTE = 1024 ** 3;
const ENCRYPTED_MAGIC = "ZETTEL-ENC-1";
const BACKUP_REMOVED = "Der Server hat das hochgeladene Backup gelöscht; für einen neuen Versuch lädst du es noch einmal hoch.";

// Sizes as the server words them: gigabytes with one decimal, megabytes, kilobytes.
const sizeText = (bytes) =>
  bytes >= GIGABYTE ? Math.round((bytes / GIGABYTE) * 10) / 10 + " GB" : bytes >= 1024 ** 2 ? Math.round(bytes / 1024 ** 2) + " MB" : Math.round(bytes / 1024) + " KB";

function renderBackup(info) {
  backupMaxBytes = info.backupMaxBytes;
  backupFitsBytes = info.backupFitsBytes;
  backupFreeBytes = info.backupFreeBytes;
  el("backup-form").hidden = !info.setupLink.import;
  el("backup-hint").textContent = info.setupLink.import
    ? "Soll dieser Server die Daten einer Desktop-App oder eines anderen Servers übernehmen, spiele das Backup ein, bevor du Geräte koppelst. Es ersetzt die leere Datenbank dieses Servers. Backups erzeugt die Desktop-App unter Einstellungen → Daten und Backup, ein Server mit „zettel-server backup“. Erlaubt sind bis zu " +
      info.backupMaxBytes / GIGABYTE +
      " GB; der Server braucht freien Platz für das Doppelte der Größe plus 1 GB. Danach koppelst du hier die Geräte, bevor du den Server neu startest: Nach einem Neustart gibt es keinen Einrichtungslink mehr."
    : IMPORT_LOCKED;
}

// An address that leads back to the machine it is typed on: a phone or a desktop app would look for the server on itself.
const OWN_ADDRESS = /^(?:https?:[/][/])?(?:localhost|[^/:@]*[.]localhost|127(?:[.][0-9]{1,3}){3}|\\[::1\\])(?::[0-9]+)?(?:[/?#]|$)/i;

function showAddressWarning() {
  el("address-warning").hidden = el("address").disabled || !OWN_ADDRESS.test(el("address").value.trim());
}

function render(info) {
  renderBackup(info);
  const addressFixed = info.publicUrl !== null || !info.setupLink.address;
  el("name").value = info.name;
  el("address").value = info.publicUrl ?? info.address ?? location.origin;
  el("address").disabled = addressFixed;
  el("address").required = !addressFixed;
  el("address-warning").textContent =
    "Diese Adresse führt zurück auf den Rechner, an dem du gerade sitzt. Handy und Desktop-App finden den Server damit nicht. Trage die Adresse ein, unter der sie ihn im Netz erreichen, zum Beispiel https://192.168.1.10:8420 (die Adresse des Hosts im Heimnetz), nie localhost.";
  el("address-hint").textContent =
    info.publicUrl !== null
      ? "Die Adresse ist beim Start festgelegt (--public-url)."
      : !info.setupLink.address
        ? "Ein Gerät ist schon gekoppelt, die Adresse bleibt, wie sie ist. Ändern geht in der Verwaltung des Servers."
        : "So erreichen deine Geräte den Server. Vorgeschlagen ist die Adresse, unter der du diese Seite gerade geöffnet hast; im Heimnetz ist ein Name oder eine feste Adresse besser als eine, die der Router neu vergibt.";
  el("fingerprint").textContent = info.fingerprint ?? "";
  el("certificate-hint").textContent = info.fingerprint
    ? "Der Browser warnt vor dem eigenen Zertifikat des Servers. Vergleiche vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem im Protokoll des Servers, unter der Zeile mit dem Link. Stimmen sie nicht überein, brich ab, starte den Server neu und sperre unbekannte Geräte (zettel-server devices). Der Fingerabdruck hier ist nur eine spätere Kontrolle: Eine vorgetäuschte Seite zeigt auch hier einen beliebigen."
    : "Der Server steht hinter einem Proxy: Es gilt dessen Zertifikat, einen Fingerabdruck des Servers gibt es nicht.";
  confirmed = confirmed || info.publicUrl !== null || info.address !== null || !info.setupLink.address;
  for (const id of ["phone-button", "desktop-button"]) el(id).disabled = !confirmed;
  showAddressWarning();
  el("codes-hint").textContent = confirmed ? "Die Codes gelten zehn Minuten und je einmal." : "Zuerst Name und Adresse speichern: Die Adresse steht in den Codes.";
}

el("address").addEventListener("input", showAddressWarning);

el("identity").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const change = { name: el("name").value };
    if (!el("address").disabled) change.address = el("address").value.trim();
    const info = await api("PUT", "/api/setup", change);
    confirmed = true;
    render(info);
    say("Gespeichert.", true);
  });
});

el("backup-file").addEventListener("change", async () => {
  const file = el("backup-file").files[0];
  el("backup-button").disabled = !file;
  // The password is asked for before the upload: a wrong one costs the upload, the server keeps nothing of a refused backup.
  const encrypted = file !== undefined && (await file.slice(0, ENCRYPTED_MAGIC.length).text()) === ENCRYPTED_MAGIC;
  el("backup-password-field").hidden = !encrypted;
  el("backup-password").required = encrypted;
});

const ZIP_MAGIC = "PK\u0003\u0004";

async function importBackup(file) {
  // The server refuses it after the first bytes too; this spares the browser sending anything, and the connection error that follows.
  const head = await file.slice(0, ENCRYPTED_MAGIC.length).text();
  if (!head.startsWith(ZIP_MAGIC) && head !== ENCRYPTED_MAGIC) throw new Error("Das ist kein Zettel-Backup: Erwartet wird die ZIP-Datei eines Backups, auch verschlüsselt.");
  if (file.size > backupMaxBytes) throw new Error("Das Backup ist größer als die erlaubten " + backupMaxBytes / GIGABYTE + " GB.");
  // What the server will check anyway, asked before the upload costs minutes: it fits when the volume has twice the size plus 1 GB.
  if (file.size > backupFitsBytes) {
    throw new Error("Auf dem Server ist zu wenig Platz: Für " + sizeText(file.size) + " braucht er das Doppelte plus 1 GB frei, er hat " + sizeText(backupFreeBytes) + ".");
  }
  say("Das Backup wird hochgeladen. Die Seite offen lassen, das dauert bei großen Backups.");
  const { name } = await upload("/api/setup/backup", file);
  say("Das Backup wird eingespielt. Die Seite offen lassen.");
  try {
    return await api("POST", "/api/setup/restore", { name, password: el("backup-password").value || null });
  } catch (e) {
    if (e.removed) e.message += " " + BACKUP_REMOVED;
    throw e;
  }
}

el("backup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  el("backup-report").hidden = true;
  el("backup-button").disabled = true;
  run(async () => {
    try {
      const report = await importBackup(el("backup-file").files[0]);
      el("backup-report").textContent = report.text;
      el("backup-report").hidden = false;
      say("Das Backup ist eingespielt. Koppele jetzt unten die Geräte und schließe mit „Fertig“ ab. Nach einem Neustart des Servers gibt es keinen Einrichtungslink mehr; das erste Gerät koppelst du dann am Server mit „zettel-server pair --role desktop“.", true);
    } finally {
      el("backup-button").disabled = false;
    }
  });
});

el("phone-button").addEventListener("click", () =>
  run(async () => {
    const issued = await api("POST", "/api/setup/codes", { role: "phone" });
    el("qr").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(issued.qrSvg);
    el("phone-code").textContent = issued.code;
    el("phone-expires").textContent = time(issued.expiresAt);
    el("phone").hidden = false;
  }),
);

el("desktop-button").addEventListener("click", () =>
  run(async () => {
    const issued = await api("POST", "/api/setup/codes", { role: "desktop" });
    el("desktop-link").value = issued.link;
    el("desktop-expires").textContent = time(issued.expiresAt);
    el("desktop").hidden = false;
    el("desktop-link").select();
  }),
);

el("finish").addEventListener("click", () =>
  run(async () => {
    await api("POST", "/api/setup/done", {});
    showClosed();
  }),
);

run(async () => {
  await enter();
  render(await api("GET", "/api/setup"));
  el("setup").hidden = false;
});
`;
