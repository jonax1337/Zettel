import type { StatusTable } from "$lib/ui/status-meta";
import { ApiError } from "../api";
import type { AutoBackup, BackupInfo, BackupKind, DeviceInfo, EventVia, Overview, Role } from "../contract";
import { durationText, formatBytes, formatDateTime, relativeTime, uptimeText } from "../format";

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
  import: "Eingespielt",
  other: "Andere",
};

export const BACKUP_KIND_STATUS: StatusTable<BackupKind> = {
  auto: { label: BACKUP_KIND_LABEL.auto, variant: "calm" },
  manual: { label: BACKUP_KIND_LABEL.manual, variant: "calm" },
  "pre-restore": { label: BACKUP_KIND_LABEL["pre-restore"], variant: "open" },
  import: { label: BACKUP_KIND_LABEL.import, variant: "open" },
  other: { label: BACKUP_KIND_LABEL.other, variant: "draft" },
};

/** The protocol's action codes in words. Assumed: the codes the server writes; one it does not know shows as it is. */
const EVENT_ACTION_LABEL: Record<string, string> = {
  login: "Anmeldung",
  "login-failed": "Fehlgeschlagene Anmeldung",
  logout: "Abmeldung",
  "password-change": "Passwort geändert",
  "password-reset": "Passwort zurückgesetzt",
  "sessions-revoke": "Sitzungen abgemeldet",
  pair: "Kopplungscode erzeugt",
  "device-pair": "Gerät gekoppelt",
  "device-rename": "Gerät umbenannt",
  "device-lock": "Gerät gesperrt",
  "device-unlock": "Gerät entsperrt",
  "device-remove": "Gerät entfernt",
  backup: "Backup erstellt",
  restore: "Backup eingespielt",
  "setup-change": "Einstellungen geändert",
  "setup-done": "Einrichtung abgeschlossen",
};
export const eventActionLabel = (action: string): string => EVENT_ACTION_LABEL[action] ?? action;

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
  if (!(e instanceof ApiError)) return e instanceof Error ? e.message : String(e);
  if (e.status === 429) return e.retryAfterSeconds ? `Zu viele Versuche. Versuche es in ${durationText(e.retryAfterSeconds)} noch einmal.` : e.message;
  if (e.code === "LOGIN_FAILED") return "Das Passwort stimmt nicht.";
  return e.message;
}

export const SIGNED_OUT_NOTICE = "Deine Sitzung ist abgelaufen. Melde dich neu an.";
