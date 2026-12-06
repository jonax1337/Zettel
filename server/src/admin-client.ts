/**
 * The commands that ask the server running on a data directory, over its admin listener on 127.0.0.1
 * with the key from `state/admin.json`: `pair` and `devices`. They work wherever the server's
 * own machine is, also through `docker exec` into its container, whose admin page the host cannot reach.
 */
import { renderUnicodeCompact } from "uqr";
import { ADMIN_ADDRESS, ADMIN_HEADER, readAdminAccess } from "./admin";
import type { DeviceInfo, Role } from "./devices";
import type { issueCode } from "./http";

export type IssuedCode = ReturnType<typeof issueCode>;

const ROLE_LABEL: Record<Role, string> = { desktop: "Desktop", phone: "Handy" };

async function adminRequest<T>(stateDir: string, method: string, path: string, body?: object): Promise<T> {
  const access = readAdminAccess(stateDir);
  let res: Response;
  try {
    res = await fetch(`http://${ADMIN_ADDRESS}:${access.port}${path}`, {
      method,
      headers: { [ADMIN_HEADER]: access.key, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(`Der Server antwortet nicht auf ${ADMIN_ADDRESS}:${access.port}. Läuft er?`);
  }
  const reply = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok) throw new Error(reply.error?.message ?? `Der Server antwortet mit ${res.status}.`);
  return reply;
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
