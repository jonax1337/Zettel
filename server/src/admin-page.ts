/**
 * The admin page on 127.0.0.1: devices with role and state, lock/unlock, and a pairing code with its
 * QR code. Plain HTML and script, no framework; every text from the server goes in as text, the QR
 * code as an image.
 */
/** What every page the server serves carries (admin and setup page): scripts and styles only from its own address, nothing framed. */
export const PAGE_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

export const ADMIN_PAGE = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Zettel Server – Verwaltung</title>
<link rel="stylesheet" href="/admin.css">
<script src="/admin.js" defer></script>
</head>
<body>
<main>
<h1>Zettel Server</h1>
<p id="status" role="status"></p>
<section>
<h2>Gerät koppeln</h2>
<form id="pair">
<label>Rolle
<select name="role"><option value="phone">Handy</option><option value="desktop">Desktop</option></select>
</label>
<button type="submit">Code erzeugen</button>
</form>
<div id="code" hidden>
<img id="qr" alt="QR-Code zum Koppeln" width="240" height="240">
<dl>
<dt>Code</dt><dd id="code-text"></dd>
<dt>Gültig bis</dt><dd id="code-expires"></dd>
<dt>Adresse</dt><dd id="code-address"></dd>
<dt>Fingerabdruck</dt><dd id="code-fingerprint"></dd>
</dl>
</div>
</section>
<section>
<h2>Geräte</h2>
<table>
<thead><tr><th>Name</th><th>Rolle</th><th>Plattform</th><th>Gekoppelt</th><th>Zuletzt gesehen</th><th>Zustand</th><th></th></tr></thead>
<tbody id="devices"></tbody>
</table>
</section>
</main>
</body>
</html>
`;

export const ADMIN_CSS = `body { font: 15px/1.5 system-ui, sans-serif; margin: 0; color: #1c1917; background: #fafaf9; }
main { max-width: 880px; margin: 2rem auto; padding: 0 1rem; }
h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 2rem; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: .4rem .5rem; border-bottom: 1px solid #e7e5e4; }
th { font-weight: 600; color: #57534e; }
button { font: inherit; padding: .3rem .8rem; border: 1px solid #a8a29e; border-radius: 6px; background: #fff; cursor: pointer; }
form button { background: #1c1917; color: #fff; border-color: #1c1917; }
select { font: inherit; margin: 0 .5rem; }
#code { margin-top: 1rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .2rem 1rem; }
dd { margin: 0; font-family: ui-monospace, monospace; word-break: break-all; }
#status:empty { display: none; }
#status { padding: .5rem .8rem; background: #fef2f2; color: #991b1b; border-radius: 6px; }
`;

export const ADMIN_JS = `"use strict";
const KEY_STORE = "zettel-admin-key";
const fromLink = new URLSearchParams(location.hash.slice(1)).get("key");
if (fromLink) {
  sessionStorage.setItem(KEY_STORE, fromLink);
  history.replaceState(null, "", location.pathname);
}
const key = sessionStorage.getItem(KEY_STORE);
const ROLE = { desktop: "Desktop", phone: "Handy" };
const status = document.getElementById("status");
const when = (iso) => (iso ? new Date(iso).toLocaleString("de-DE") : "–");

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { "x-zettel-admin": key ?? "", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? "Fehler " + res.status);
  return data;
}

function cell(row, text) {
  const td = row.insertCell();
  td.textContent = text;
  return td;
}

async function loadDevices() {
  const { devices } = await api("GET", "/api/devices");
  const body = document.getElementById("devices");
  body.replaceChildren();
  for (const device of devices) {
    const row = body.insertRow();
    cell(row, device.name);
    cell(row, ROLE[device.role] ?? device.role);
    cell(row, device.platform);
    cell(row, when(device.created));
    cell(row, when(device.lastSeen));
    cell(row, device.locked ? "Gesperrt" : "Aktiv");
    const button = document.createElement("button");
    button.textContent = device.locked ? "Entsperren" : "Sperren";
    button.addEventListener("click", () => run(async () => {
      await api("POST", "/api/devices/" + encodeURIComponent(device.id) + (device.locked ? "/unlock" : "/lock"), {});
      await loadDevices();
    }));
    row.insertCell().append(button);
  }
}

async function run(task) {
  status.textContent = "";
  try {
    await task();
  } catch (e) {
    status.textContent = e.message;
  }
}

document.getElementById("pair").addEventListener("submit", (event) => {
  event.preventDefault();
  const role = new FormData(event.target).get("role");
  run(async () => {
    const issued = await api("POST", "/api/codes", { role });
    document.getElementById("qr").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(issued.qrSvg);
    document.getElementById("code-text").textContent = issued.code + " (" + (ROLE[issued.role] ?? issued.role) + ")";
    document.getElementById("code-expires").textContent = when(issued.expiresAt);
    document.getElementById("code-address").textContent = issued.address;
    document.getElementById("code-fingerprint").textContent = issued.fingerprint ?? "– (Zertifikat des Proxys)";
    document.getElementById("code").hidden = false;
  });
});

if (!key) status.textContent = "Schlüssel fehlt. Die Adresse mit „zettel-server admin --data <Verzeichnis>“ öffnen.";
else run(loadDevices);
`;
