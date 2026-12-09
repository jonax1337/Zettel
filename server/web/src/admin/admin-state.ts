import type { StatusTable } from "$lib/ui/status-meta";
import { errorMessage } from "$lib/utils/error-message";
import { ApiError, LOGIN_FAILED_CODE } from "../api";
import type { AutoBackup, BackupInfo, BackupKind, DeviceInfo, EventAction, EventRow, EventVia, Overview, Role } from "../contract";
import { durationText, formatBytes, formatDateTime, formatTime, relativeTime, uptimeText } from "../format";

export const ADMIN_PAGES = [
  { href: "/", label: "Übersicht" },
  { href: "/devices", label: "Geräte" },
  { href: "/pair", label: "Koppeln" },
  { href: "/backups", label: "Backups" },
  { href: "/settings", label: "Einstellungen" },
  { href: "/account", label: "Konto" },
  { href: "/events", label: "Protokoll" },
] as const;

export type AdminPageHref = (typeof ADMIN_PAGES)[number]["href"];

/** What the reset needs, as the plan words it (3.9): the command prints a new password once. */
export const RESET_COMMAND = "docker compose exec zettel zettel-server admin-password --data /data";

export const ROLE_LABEL: Record<Role, string> = { phone: "Handy", desktop: "Desktop-App" };

export const DEVICE_STATUS: StatusTable<"active" | "locked"> = {
  active: { label: "Aktiv", variant: "paid" },
  locked: { label: "Gesperrt", variant: "late" },
};

export type DeviceRow = {
  device: DeviceInfo;
  roleLabel: string;
  created: string;
  lastSeen: string;
  status: "active" | "locked";
};

export const deviceRows = (devices: DeviceInfo[], now: Date): DeviceRow[] =>
  devices.map((device) => ({
    device,
    roleLabel: ROLE_LABEL[device.role],
    created: formatDateTime(device.created),
    lastSeen: device.lastSeen ? relativeTime(device.lastSeen, now) : "Noch nie",
    status: device.locked ? "locked" : "active",
  }));

/** The list's summary line: how many devices, how many of them locked. */
export function deviceSummary(devices: DeviceInfo[]): { label: string; value?: string }[] {
  const locked = devices.filter((d) => d.locked).length;
  return [
    { label: "Geräte", value: String(devices.length) },
    { label: "davon gesperrt", value: String(locked) },
  ];
}

export const BACKUP_KIND_LABEL: Record<BackupKind, string> = {
  auto: "Automatisch",
  manual: "Von Hand",
  "pre-restore": "Vor Wiederherstellung",
  "pre-update": "Vor Update",
  import: "Eingespielt",
  other: "Andere",
};

export const BACKUP_KIND_STATUS: StatusTable<BackupKind> = {
  auto: { label: BACKUP_KIND_LABEL.auto, variant: "calm" },
  manual: { label: BACKUP_KIND_LABEL.manual, variant: "calm" },
  "pre-restore": { label: BACKUP_KIND_LABEL["pre-restore"], variant: "open" },
  "pre-update": { label: BACKUP_KIND_LABEL["pre-update"], variant: "open" },
  import: { label: BACKUP_KIND_LABEL.import, variant: "open" },
  other: { label: BACKUP_KIND_LABEL.other, variant: "draft" },
};

/** Every action of the protocol in words: complete by type, and a test holds the keys to the server's `ADMIN_ACTIONS`. */
export const EVENT_ACTION_LABEL: Record<EventAction, string> = {
  login: "Anmeldung",
  "login-failed": "Anmeldung fehlgeschlagen",
  logout: "Abmeldung",
  "sessions-revoked": "Alle Sitzungen abgemeldet",
  "password-set": "Passwort festgelegt",
  "password-changed": "Passwort geändert",
  "password-reset": "Passwort zurückgesetzt",
  "device-renamed": "Gerät umbenannt",
  "device-locked": "Gerät gesperrt",
  "device-unlocked": "Gerät entsperrt",
  "device-removed": "Gerät entfernt",
  "code-issued": "Kopplungscode erzeugt",
  "setup-changed": "Einstellungen geändert",
  "setup-done": "Einrichtung abgeschlossen",
  "backup-created": "Backup erstellt",
  "backup-downloaded": "Backup heruntergeladen",
  "backup-uploaded": "Backup hochgeladen",
  restore: "Backup eingespielt",
  "update-requested": "Update angefordert",
  "update-completed": "Update abgeschlossen",
  "update-rolled-back": "Update zurückgerollt",
  "update-failed": "Update fehlgeschlagen",
};

/** What an action this page does not know is called: an older server, rolled back to, may read events a newer one recorded. */
export const UNKNOWN_ACTION_LABEL = "Unbekanntes Ereignis";
export const eventActionLabel = (action: string): string => (Object.hasOwn(EVENT_ACTION_LABEL, action) ? EVENT_ACTION_LABEL[action as EventAction] : UNKNOWN_ACTION_LABEL);

/** What the server may record of the settings in `fields`; assumed: the names of the changed settings, comma separated. */
const SETUP_FIELD_LABEL: Record<string, string> = { name: "Name", address: "Adresse" };

const textOf = (value: EventRow["detail"][string] | undefined): string | null => (typeof value === "string" && value !== "" ? value : null);

/** The fields an action records (`DETAIL_FIELDS` of the server) as a line; "" when it records none. */
export function eventDetailText({ action, detail }: Pick<EventRow, "action" | "detail">): string {
  const name = textOf(detail.name);
  const quoted = name === null ? null : `„${name}“`;
  switch (action) {
    case "sessions-revoked":
      return typeof detail.count === "number" ? `${detail.count} ${detail.count === 1 ? "Sitzung" : "Sitzungen"}` : "";
    // The server counts the failures of an address in one window into one entry (`at` is the latest, `since` the first); a single one needs no count.
    case "login-failed": {
      if (typeof detail.count !== "number" || detail.count <= 1) return "";
      const since = textOf(detail.since);
      return since === null ? `${detail.count} Versuche` : `${detail.count} Versuche seit ${formatTime(since)}`;
    }
    case "device-renamed":
    case "device-locked":
    case "device-unlocked":
    case "device-removed":
    case "backup-created":
    case "backup-downloaded":
    case "backup-uploaded":
      return quoted ?? "";
    case "code-issued": {
      const role = textOf(detail.role);
      return role === null ? "" : (ROLE_LABEL[role as Role] ?? role);
    }
    case "setup-changed": {
      const fields = textOf(detail.fields);
      return fields === null ? "" : fields.split(",").map((f) => SETUP_FIELD_LABEL[f.trim()] ?? f.trim()).join(", ");
    }
    case "restore":
      return [detail.result === "ok" ? "Erfolgreich" : "Fehlgeschlagen", quoted].filter(Boolean).join(" · ");
    case "update-requested":
    case "update-completed":
    case "update-rolled-back":
    case "update-failed": {
      const from = textOf(detail.from);
      const to = textOf(detail.to);
      const phase = textOf(detail.phase);
      return [from && to ? `von ${from} auf ${to}` : (from ?? to), phase && `Phase ${phase}`].filter(Boolean).join(" · ");
    }
    default:
      return "";
  }
}

export const EVENT_VIA_LABEL: Record<EventVia, string> = { web: "Web", cli: "Kommandozeile", setup: "Einrichtung" };

export const autoBackupText = ({ enabled, intervalDays }: AutoBackup): string =>
  !enabled ? "Aus" : intervalDays === 1 ? "Täglich" : `Alle ${intervalDays} Tage`;

export const transportText = (overview: Pick<Overview, "transport" | "companion">): string => {
  const transport = overview.transport === "tls" ? "TLS, eigenes Zertifikat" : "Hinter einem Proxy";
  return overview.companion ? `${transport}, Begleitbetrieb` : transport;
};

export const lastBackupText = (backup: BackupInfo | null, now: Date): { value: string; hint?: string } =>
  backup ? { value: relativeTime(backup.modified, now), hint: BACKUP_KIND_LABEL[backup.kind] } : { value: "Noch keins" };

export type OverviewStat = { label: string; value: string; hint?: string };

export function overviewStats(overview: Overview, now: Date): OverviewStat[] {
  const { devices, storage } = overview;
  const total = devices.phone + devices.desktop;
  const last = lastBackupText(overview.lastBackup, now);
  const dataSet = storage.documents === null ? undefined : storage.database + storage.documents;
  return [
    { label: "Geräte", value: String(total), hint: devices.locked > 0 ? `${devices.locked} gesperrt` : undefined },
    { label: "Datenbestand", value: dataSet === undefined ? "Wird berechnet" : formatBytes(dataSet) },
    { label: "Letztes Backup", value: last.value, hint: last.hint },
    { label: "Freier Speicher", value: formatBytes(storage.free) },
  ];
}

export type DetailRow = { label: string; value: string; note?: string; mono?: boolean; copy?: boolean };

export function serverDetails(overview: Overview, now: Date): DetailRow[] {
  const rows: DetailRow[] = [
    { label: "Version", value: overview.version },
    { label: "Läuft seit", value: uptimeText(overview.startedAt, now) },
    {
      label: "Adresse",
      value: overview.effectiveAddress,
      copy: true,
      note: overview.addressOverridden ? "durch --public-url festgelegt" : undefined,
    },
  ];
  if (overview.fingerprint) rows.push({ label: "Fingerabdruck des Zertifikats", value: overview.fingerprint, mono: true, copy: true });
  rows.push({ label: "Betrieb", value: transportText(overview) }, { label: "Automatisches Backup", value: autoBackupText(overview.autoBackup) });
  return rows;
}

export function storageDetails(overview: Overview): DetailRow[] {
  const { storage } = overview;
  return [
    { label: "Datenbank", value: formatBytes(storage.database) },
    { label: "Dokumente", value: storage.documents === null ? "Wird berechnet…" : formatBytes(storage.documents) },
    { label: "Backups", value: formatBytes(storage.backups) },
    { label: "Frei auf dem Datenträger", value: formatBytes(storage.free) },
  ];
}

/** The login's refusal as text: a wrong password says so at the field, too many attempts names the wait. */
export function loginProblem(e: unknown): string {
  if (!(e instanceof ApiError)) return errorMessage(e);
  if (e.status === 429) return e.retryAfterSeconds ? `Zu viele Versuche. Versuche es in ${durationText(e.retryAfterSeconds)} noch einmal.` : e.message;
  if (e.code === LOGIN_FAILED_CODE) return "Das Passwort stimmt nicht.";
  return e.message;
}

/** What saving the server's settings sends: the address only when the field differs from what the server has, so that an address it works out itself stays that way. */
export function settingsChange(fields: { name: string; address: string }, savedAddress: string): { name: string; address?: string } {
  const address = fields.address.trim();
  return { name: fields.name.trim(), ...(address === savedAddress ? {} : { address }) };
}

export const SIGNED_OUT_NOTICE = "Deine Sitzung ist abgelaufen. Melde dich neu an.";

/** The server took the password, and the next question found the browser still without a session. */
export const COOKIE_NOT_KEPT =
  "Das Passwort stimmt, aber dein Browser hat die Anmeldung nicht behalten. Die Verwaltung setzt ein Cookie, das nur über https gilt: Öffne sie unter der https-Adresse des Servers. Steht ein Proxy davor, muss er das Cookie und die Header der Verwaltung durchreichen.";
