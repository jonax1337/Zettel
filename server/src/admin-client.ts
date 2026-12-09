/**
 * The commands that ask the server running on a data directory, over its control channel on 127.0.0.1
 * with the key from `state/admin.json`: `pair`, `devices`, `backups`, `backup`, `restore`, `admin-password`, `update-prepare` and `health`. They work wherever the
 * server's own machine is, also through `docker exec` into its container, whose loopback port the host cannot reach.
 */
import { request } from "node:http";
import { isAbsolute, resolve } from "node:path";
import { renderUnicodeCompact } from "uqr";
import { ADMIN_ADDRESS, ADMIN_HEADER, readAdminAccess } from "./admin";
import type { BackupInfo, RestoreReport } from "./backups";
import type { UpdatePrepared } from "./update-prepare";
import type { InstallAccepted, UpdateRunSummary } from "./update-channel";
import type { DeviceInfo, Role } from "./devices";
import type { issueCode } from "./api-kit";

export type IssuedCode = ReturnType<typeof issueCode>;

const ROLE_LABEL: Record<Role, string> = { desktop: "Desktop", phone: "Handy" };

function connectionError(e: NodeJS.ErrnoException, port: number): Error {
  if (e.code === "ECONNREFUSED") return new Error(`Der Server antwortet nicht auf ${ADMIN_ADDRESS}:${port}. Läuft er?`);
  return new Error(`Die Verbindung zum Server brach ab (${e.message}). Was er bis dahin getan hat, steht in seinem Protokoll.`);
}

/**
 * One request to the control channel, answered when the server is done. Over `node:http`, which sets no
 * time limit of its own, not `fetch`, whose undici client brings some (300 s for the answer's headers by
 * default): a restore or backup of a large data set can take longer, and an admin told the server does
 * not answer would restart one that is still at work.
 */
async function adminRequest<T>(stateDir: string, method: string, path: string, body?: object, timeoutMs?: number): Promise<T> {
  const access = readAdminAccess(stateDir);
  return new Promise((resolveReply, reject) => {
    const req = request(
      { host: ADMIN_ADDRESS, port: access.port, method, path, headers: { [ADMIN_HEADER]: access.key, "content-type": "application/json" } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("error", (e) => reject(connectionError(e, access.port)));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          let reply: T & { error?: { message: string } };
          try {
            reply = JSON.parse(text);
          } catch {
            reject(new Error(`Der Server antwortet mit ${status} und unverständlich.`));
            return;
          }
          if (status >= 200 && status < 300) resolveReply(reply);
          else reject(new Error(reply.error?.message ?? `Der Server antwortet mit ${status}.`));
        });
      },
    );
    req.on("error", (e) => reject(connectionError(e, access.port)));
    if (timeoutMs !== undefined) req.setTimeout(timeoutMs, () => req.destroy(new Error(`keine Antwort innerhalb von ${timeoutMs / 1000} Sekunden`)));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

export function requestPairingCode(stateDir: string, role: Role): Promise<IssuedCode> {
  return adminRequest<IssuedCode>(stateDir, "POST", "/api/codes", { role });
}

/** A new password for the web administration, as the running server made it: shown once, never stored in plain text. */
export async function resetAdminPassword(stateDir: string): Promise<string> {
  return (await adminRequest<{ password: string }>(stateDir, "POST", "/api/admin-password/reset", {})).password;
}

export async function listDevices(stateDir: string): Promise<DeviceInfo[]> {
  return (await adminRequest<{ devices: DeviceInfo[] }>(stateDir, "GET", "/api/devices")).devices;
}

/** Locks a device (its token stops working at once) or unlocks it again. */
export async function changeDeviceLock(stateDir: string, id: string, locked: boolean): Promise<DeviceInfo> {
  const path = `/api/devices/${encodeURIComponent(id)}/${locked ? "lock" : "unlock"}`;
  return (await adminRequest<{ device: DeviceInfo }>(stateDir, "POST", path, {})).device;
}

export async function listBackups(stateDir: string): Promise<BackupInfo[]> {
  return (await adminRequest<{ backups: BackupInfo[] }>(stateDir, "GET", "/api/backups")).backups;
}

export async function createBackup(stateDir: string): Promise<BackupInfo> {
  return (await adminRequest<{ backup: BackupInfo }>(stateDir, "POST", "/api/backups", {})).backup;
}

/** Puts the server into maintenance and makes the backup and the raw copy of the data an update to `to` needs; the server answers when it is done. */
export function prepareUpdate(stateDir: string, to: string): Promise<UpdatePrepared> {
  return adminRequest<UpdatePrepared>(stateDir, "POST", "/api/update/prepare", { to });
}

/** Asks the updater for the update to `to`; the server checks everything it can before it writes the request. `feed`: the signed feed the command line read itself. */
export function requestUpdate(stateDir: string, to: string, options: { feed?: { json: string; signature: string }; confirmFailed: boolean }): Promise<InstallAccepted> {
  const { feed, confirmFailed } = options;
  return adminRequest<InstallAccepted>(stateDir, "POST", "/api/update/install", { version: to, confirmFailed, ...(feed && { feedJson: feed.json, feedSignature: feed.signature }) });
}

export function updateRun(stateDir: string): Promise<UpdateRunSummary> {
  return adminRequest<UpdateRunSummary>(stateDir, "GET", "/api/update/run");
}

/** What `zettel-server update` prints. */
export const formatUpdateRequested = ({ from, to, runId }: InstallAccepted) =>
  [`Update von ${from} auf ${to} angefordert (Lauf ${runId}).`, "Der Updater prüft die Anfrage noch einmal, sichert die Daten und tauscht den Server aus; der Stand steht mit zettel-server update-status."].join("\n");

/** What `zettel-server update-status` prints. */
export function formatUpdateRun({ agent, run, rejected, needsConfirmation, updaterMissing }: UpdateRunSummary): string {
  const lines = [
    agent === null ? "Updater: noch nie gemeldet (das Compose-Profil selbst-update läuft nicht)" : `Updater: Version ${agent.version}, ${agent.alive ? "meldet sich" : "meldet sich nicht mehr"} (zuletzt ${agent.at})${agent.compatible ? "" : ", passt nicht zu diesem Server"}`,
    run === null ? "Update: noch keins" : `Update ${run.from} auf ${run.to}: ${run.phase}${run.error ? ` (${run.error})` : ""}, Stand ${run.updatedAt}`,
  ];
  if (updaterMissing) lines.push("Updater fehlt, Lauf unvollständig: den Updater wieder starten (docker compose up -d selbst-update), er macht den Lauf aus seinem Journal fertig. Das Profil selbst-update währenddessen nicht abschalten.");
  if (rejected) lines.push(`Zuletzt abgelehnt (${rejected.at}): ${rejected.reason}`);
  if (needsConfirmation) lines.push("Das letzte Update ist fehlgeschlagen: Der Zustand des Servers ist zu prüfen; ein neues Update braucht --confirm-failed.");
  return lines.join("\n");
}

/** How long `zettel-server health` waits: less than the 10 seconds the container's HEALTHCHECK gives it. */
export const HEALTH_TIMEOUT_MS = 8000;

/** Resolves when the running server listens and has its database open (or being replaced); rejects with the reason otherwise. Never waits behind a backup. */
export async function checkHealth(stateDir: string): Promise<void> {
  await adminRequest<{ ok: true }>(stateDir, "GET", "/api/health", undefined, HEALTH_TIMEOUT_MS);
}

/** How long `assertNoServerRunning` waits for an answer before it takes the server for a running one. */
const PROBE_TIMEOUT_MS = 3000;

/**
 * Throws when a server runs on this data directory: `state/admin.json` names its control channel and something answers
 * there. No file, or nobody listening (`ECONNREFUSED`: a server that did not end cleanly leaves the file), means none runs.
 * A rollback while one does would pull the files away from under it.
 */
export async function assertNoServerRunning(stateDir: string): Promise<void> {
  let access;
  try {
    access = readAdminAccess(stateDir);
  } catch {
    return;
  }
  const answers = await new Promise<boolean>((resolveProbe) => {
    const req = request({ host: ADMIN_ADDRESS, port: access.port, method: "GET", path: "/api/update/status", headers: { [ADMIN_HEADER]: access.key } }, (res) => {
      res.resume();
      resolveProbe(true);
    });
    req.on("error", (e: NodeJS.ErrnoException) => resolveProbe(e.code !== "ECONNREFUSED"));
    req.setTimeout(PROBE_TIMEOUT_MS, () => req.destroy(new Error("keine Antwort")));
    req.end();
  });
  if (answers) {
    throw new Error(`Auf diesem Datenverzeichnis läuft ein Server (Steuerkanal ${ADMIN_ADDRESS}:${access.port}). Zurückrollen geht nur bei gestopptem Server: erst den Server beenden, dann noch einmal versuchen.`);
  }
}

/** What `zettel-server update-prepare` prints. */
export const formatUpdatePrepared = ({ from, to, backup, snapshot }: UpdatePrepared) =>
  [
    `Update von ${from} auf ${to} vorbereitet. Der Server nimmt keine Anfragen von Geräten mehr an und bleibt so, bis er ersetzt oder neu gestartet wird.`,
    "Ein Neustart des Servers bricht das Update ab: Er läuft danach wie zuvor, die Kopie unten gilt dann nicht mehr.",
    `Backup davor: ${backup.name}`,
    `Kopie der Datenbank und von state/: ${snapshot}`,
  ].join("\n");

/** A bare name stays the name of a backup in the server's folder; a relative path is made absolute from here, which the server cannot know. */
export const backupFile = (file: string) => (/[\\/]/.test(file) && !isAbsolute(file) ? resolve(file) : file);

/** Replaces the data set with a backup of the Backup folder (a bare name) or at a path; the server answers when it is done. */
export function restoreBackup(stateDir: string, file: string, password: string | null): Promise<RestoreReport> {
  return adminRequest<RestoreReport>(stateDir, "POST", "/api/restore", { file, password });
}

/** What `zettel-server admin-password` prints: the password in the groups it is shown in, and where to change it. */
export const formatResetPassword = (password: string) =>
  [`Neues Passwort der Verwaltung (wird nur jetzt angezeigt):`, "", `  ${password}`, "", "Alle Sitzungen sind beendet. Nach der Anmeldung unter Konto ändern."].join("\n");

/** What `zettel-server pair` prints: the QR code to scan and the same as text to type. */
export function formatPairing(issued: IssuedCode): string {
  const until = new Date(issued.expiresAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return [
    `Neues Gerät koppeln (Rolle ${ROLE_LABEL[issued.role]}), Code gültig bis ${until} Uhr, nur einmal:`,
    "",
    renderUnicodeCompact(issued.link, { ecc: "M", border: 2 }),
    "",
    `Adresse        ${issued.address}`,
    `Code           ${issued.code}`,
    `Fingerabdruck  ${issued.fingerprint ?? "– (Zertifikat des Proxys)"}`,
  ].join("\n");
}

const dateTime = (iso: string | null) =>
  iso === null ? "–" : new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });

const KIND_LABEL: Record<BackupInfo["kind"], string> = {
  auto: "automatisch",
  manual: "von Hand",
  "pre-restore": "vor einer Wiederherstellung",
  "pre-update": "vor einem Update",
  import: "eingespielt",
  other: "andere",
};

/** What `zettel-server backups` prints: one line per backup, the newest first. */
export function formatBackups(backups: BackupInfo[]): string {
  if (backups.length === 0) return "Noch kein Backup.";
  const rows = [["Datei", "Art", "Größe", "Stand"], ...backups.map((b) => [b.name, KIND_LABEL[b.kind], `${(b.size / 1_048_576).toFixed(1)} MB`, dateTime(b.modified)])];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd()).join("\n");
}

/** What `zettel-server devices` prints: one line per device with the id `--lock` takes. */
export function formatDevices(devices: DeviceInfo[]): string {
  if (devices.length === 0) return "Noch kein Gerät gekoppelt.";
  const rows = [
    ["Name", "Rolle", "Plattform", "Gekoppelt", "Zuletzt gesehen", "Zustand", "Kennung"],
    ...devices.map((d) => [d.name, ROLE_LABEL[d.role], d.platform, dateTime(d.created), dateTime(d.lastSeen), d.locked ? "gesperrt" : "aktiv", d.id]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd()).join("\n");
}
