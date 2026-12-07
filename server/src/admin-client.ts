/**
 * The commands that ask the server running on a data directory, over its admin listener on 127.0.0.1
 * with the key from `state/admin.json`: `pair`, `devices`, `backups`, `restore` and `stop`. They work wherever the server's
 * own machine is, also through `docker exec` into its container, whose admin page the host cannot reach.
 */
import { request } from "node:http";
import { isAbsolute, resolve } from "node:path";
import { renderUnicodeCompact } from "uqr";
import { ADMIN_ADDRESS, ADMIN_HEADER, readAdminAccess } from "./admin";
import { describeIntegrity, type BackupInfo, type RestoreReport } from "./backups";
import type { DeviceInfo, Role } from "./devices";
import type { issueCode } from "./http";

export type IssuedCode = ReturnType<typeof issueCode>;

const ROLE_LABEL: Record<Role, string> = { desktop: "Desktop", phone: "Handy" };

function connectionError(e: NodeJS.ErrnoException, port: number): Error {
  if (e.code === "ECONNREFUSED") return new Error(`Der Server antwortet nicht auf ${ADMIN_ADDRESS}:${port}. Läuft er?`);
  return new Error(`Die Verbindung zum Server brach ab (${e.message}). Was er bis dahin getan hat, steht in seinem Protokoll.`);
}

/**
 * One request to the admin listener, answered when the server is done. Over `node:http`, which sets no
 * time limit of its own, not `fetch`, whose undici client brings some (300 s for the answer's headers by
 * default): a restore or backup of a large data set can take longer, and an admin told the server does
 * not answer would restart one that is still at work.
 */
async function adminRequest<T>(stateDir: string, method: string, path: string, body?: object): Promise<T> {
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
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

export function requestPairingCode(stateDir: string, role: Role): Promise<IssuedCode> {
  return adminRequest<IssuedCode>(stateDir, "POST", "/api/codes", { role });
}

export async function listDevices(stateDir: string): Promise<DeviceInfo[]> {
  return (await adminRequest<{ devices: DeviceInfo[] }>(stateDir, "GET", "/api/devices")).devices;
}

/** Locks a device (its token stops working at once) or unlocks it again. */
export async function changeDeviceLock(stateDir: string, id: string, locked: boolean): Promise<DeviceInfo> {
  const path = `/api/devices/${encodeURIComponent(id)}/${locked ? "lock" : "unlock"}`;
  return (await adminRequest<{ device: DeviceInfo }>(stateDir, "POST", path, {})).device;
}

const STOP_TIMEOUT_MS = 60_000;
const STOP_POLL_MS = 100;

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process is there, it only belongs to someone else.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Asks the server to end like it does on SIGTERM, and returns once its process is gone: a caller that
 * replaces the server's files next (the installer) must not find them in use. The server answers before it ends.
 */
export async function stopServer(stateDir: string): Promise<void> {
  const { pid } = readAdminAccess(stateDir);
  await adminRequest<{ stopping: true }>(stateDir, "POST", "/api/stop", {});
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (isRunning(pid)) {
    if (Date.now() > deadline) {
      throw new Error(`Der Server (Prozess ${pid}) läuft ${STOP_TIMEOUT_MS / 1000} Sekunden nach der Anfrage noch. Sein Protokoll sagt, was ihn aufhält; dann Strg+C oder den Prozess beenden.`);
    }
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
  }
}

export async function listBackups(stateDir: string): Promise<BackupInfo[]> {
  return (await adminRequest<{ backups: BackupInfo[] }>(stateDir, "GET", "/api/backups")).backups;
}

export async function createBackup(stateDir: string): Promise<BackupInfo> {
  return (await adminRequest<{ backup: BackupInfo }>(stateDir, "POST", "/api/backups", {})).backup;
}

/** A bare name stays the name of a backup in the server's folder; a relative path is made absolute from here, which the server cannot know. */
export const backupFile = (file: string) => (/[\\/]/.test(file) && !isAbsolute(file) ? resolve(file) : file);

/** Replaces the data set with a backup of the Backup folder (a bare name) or at a path; the server answers when it is done. */
export function restoreBackup(stateDir: string, file: string, password: string | null): Promise<RestoreReport> {
  return adminRequest<RestoreReport>(stateDir, "POST", "/api/restore", { file, password });
}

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

const schemaLine = ({ backup, current }: RestoreReport["schema"]) =>
  backup < current ? `Schema: Backup ${backup}, auf ${current} gebracht.` : `Schema: ${current}, aktuell.`;

/** What `zettel-server restore` prints when it is done. */
export function formatRestore({ restored, kept, safetyBackup, schema, warnings, integrity }: RestoreReport): string {
  return [
    `Wiederhergestellt: ${restored}`,
    ...(kept === null ? [] : [`Im Backup-Ordner abgelegt als: ${kept}`]),
    schemaLine(schema),
    `Der Stand davor liegt als Backup bereit: ${safetyBackup}`,
    ...warnings.map((w) => `Hinweis: ${w}`),
    ...describeIntegrity(integrity),
  ].join("\n");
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
