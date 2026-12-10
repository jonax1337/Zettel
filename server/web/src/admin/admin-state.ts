import type { BadgeVariant } from "$lib/ui/Badge.svelte";
import type { StatusTable } from "$lib/ui/status-meta";
import { errorMessage } from "$lib/utils/error-message";
import { ApiError, LOGIN_FAILED_CODE } from "../api";
import type { AutoBackup, BackupInfo, BackupKind, DeviceInfo, EventAction, EventRow, EventVia, LastCheck, Overview, Role, UpdateChannel, UpdateFeed, UpdatePhase, UpdateRun, UpdateRunSummary, UpdateStatus } from "../contract";
import { durationText, formatBytes, formatDateTime, formatTime, relativeTime, uptimeText } from "../format";

export const ADMIN_PAGES = [
  { href: "/", label: "Übersicht" },
  { href: "/devices", label: "Geräte" },
  { href: "/pair", label: "Koppeln" },
  { href: "/backups", label: "Backups" },
  { href: "/updates", label: "Updates" },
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
  "update-settings-changed": "Update-Suche geändert",
};

/** What an action this page does not know is called: an older server, rolled back to, may read events a newer one recorded. */
export const UNKNOWN_ACTION_LABEL = "Unbekanntes Ereignis";
export const eventActionLabel = (action: string): string => (Object.hasOwn(EVENT_ACTION_LABEL, action) ? EVENT_ACTION_LABEL[action as EventAction] : UNKNOWN_ACTION_LABEL);

/** What the server may record of the settings in `fields`; assumed: the names of the changed settings, comma separated. */
const SETUP_FIELD_LABEL: Record<string, string> = { name: "Name", address: "Adresse" };
const UPDATE_FIELD_LABEL: Record<string, string> = { check: "Suche", channel: "Kanal" };

/** The changed settings of `fields` (comma separated names) as their labels. */
const fieldLabels = (fields: string, labels: Record<string, string>): string => fields.split(",").map((f) => labels[f.trim()] ?? f.trim()).join(", ");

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
      return fields === null ? "" : fieldLabels(fields, SETUP_FIELD_LABEL);
    }
    case "update-settings-changed": {
      const fields = textOf(detail.fields);
      return fields === null ? "" : fieldLabels(fields, UPDATE_FIELD_LABEL);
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

export const UPDATE_SWITCH = [
  { value: "off", label: "Aus" },
  { value: "on", label: "Ein" },
];
export const UPDATE_CHANNELS: { value: UpdateChannel; label: string }[] = [
  { value: "stable", label: "Stabil" },
  { value: "beta", label: "Beta" },
];

/** The notes of a release as a link, when they are one: a page of this project's releases at GitHub. Anything else is shown as text. */
const RELEASE_PAGE = /^https:\/\/github\.com\/jonax1337\/[Zz]ettel\/releases\/[\w./-]+$/;
export const releaseNotesLink = (notes: string): string | null => (RELEASE_PAGE.test(notes) && !notes.includes("..") ? notes : null);

/** The steps of the manual update (website/src/content/docs/server/aktualisieren.md): the two lines of the `.env`, then Compose, for a feed the server has checked. */
export const updateCommands = ({ version, digest }: Pick<UpdateFeed, "version" | "digest">): { label: string; command: string }[] => [
  { label: "In der .env neben der compose.yml: die Version", command: `ZETTEL_VERSION=${version}` },
  { label: "In der .env: der Digest, der genau dieses Image festhält", command: `ZETTEL_DIGEST=@${digest}` },
  { label: "Neues Image holen und den Container ersetzen", command: "docker compose pull && docker compose up -d" },
];

// ---- the self-update: the updater, its run and what the page says of both ---------------------------------------------------

export const UPDATE_PHASE_LABEL: Record<UpdatePhase, string> = {
  requested: "Angefordert",
  pulled: "Neue Version geladen",
  draining: "Server wird gesichert",
  switching: "Server wird ersetzt",
  verifying: "Neue Version wird geprüft",
  done: "Abgeschlossen",
  "rolling-back": "Wird zurückgerollt",
  "rolled-back": "Zurückgerollt",
  failed: "Fehlgeschlagen",
  aborted: "Abgebrochen",
};
const UNKNOWN_PHASE_LABEL = "Unbekannter Schritt";
const UPDATE_PHASE_VARIANT: Record<UpdatePhase, BadgeVariant> = {
  requested: "calm", pulled: "calm", draining: "calm", switching: "calm", verifying: "calm", done: "paid", "rolling-back": "open", "rolled-back": "open", failed: "late", aborted: "draft",
};
const ACTIVE_UPDATE_PHASES: readonly string[] = ["requested", "pulled", "draining", "switching", "verifying", "rolling-back"];

/** A page loaded from one version may read the journal of the next: a phase it does not know is named so, and does not keep the page waiting. */
export const updatePhaseStatus = (phase: string): { label: string; variant: BadgeVariant } =>
  Object.hasOwn(UPDATE_PHASE_LABEL, phase) ? { label: UPDATE_PHASE_LABEL[phase as UpdatePhase], variant: UPDATE_PHASE_VARIANT[phase as UpdatePhase] } : { label: UNKNOWN_PHASE_LABEL, variant: "draft" };

export const isUpdateActive = (run: Pick<UpdateRun, "phase"> | null): boolean => run !== null && ACTIVE_UPDATE_PHASES.includes(run.phase);

export type UpdaterState = "off" | "ready" | "missing" | "outdated";

/** Whether an update can be started from here: the updater has to beat, and to speak this server's protocol and compose file. */
export function updaterState({ enabled, agent }: Pick<UpdateRunSummary, "enabled" | "agent">): UpdaterState {
  if (!enabled) return "off";
  if (agent === null || !agent.alive) return "missing";
  return agent.compatible ? "ready" : "outdated";
}

/** The hint under the manual update, when the updater cannot take the request: how to switch it on, or why it does not answer. */
export function updaterHint(summary: Pick<UpdateRunSummary, "enabled" | "agent">): string | null {
  switch (updaterState(summary)) {
    case "off": return null;
    case "ready": return null;
    case "outdated": return "Der Updater passt nicht zu diesem Server: Setze die compose.yml des Releases ein, dann aktualisiert sich der Server wieder selbst.";
    case "missing":
      return summary.agent === null
        ? "Das Selbst-Update ist nicht eingeschaltet. Mit COMPOSE_PROFILES=selbst-update in der .env und docker compose up -d startet der Updater, danach steht hier der Knopf „Jetzt aktualisieren“."
        : "Der Updater meldet sich seit über zwei Minuten nicht mehr. Sieh mit docker compose logs selbst-update nach, warum.";
  }
}

export type RunNotice = { tone: "info" | "ok" | "warning" | "bad"; title: string; text: string };

/** What a run says to the admin, by where it stands. `restarting`: the server did not answer, as while it is replaced. */
export function updateRunNotice(run: UpdateRun, restarting = false): RunNotice {
  const { from, to } = run;
  switch (run.phase) {
    case "done":
      return { tone: "ok", title: `Update auf ${to} abgeschlossen`, text: `Der Server läuft von ${from} auf ${to}. Geräte können wieder arbeiten.` };
    case "rolled-back":
      return {
        tone: "warning",
        title: `Update auf ${to} zurückgerollt`,
        text: `Die neue Version wurde nicht gesund. Der Server läuft wieder auf ${from}, Daten und Einstellungen sind so wie vor dem Update. Der Grund steht im Protokoll des Updaters.`,
      };
    case "failed":
      return {
        tone: "bad",
        title: `Update auf ${to} fehlgeschlagen`,
        text: "Auch das Zurückrollen ist gescheitert. Der Updater startet kein weiteres Update, bis du diesen Fehler bestätigst. Sieh vorher nach, was passiert ist: Die Anleitung nennt die Schritte.",
      };
    case "aborted":
      return { tone: "info", title: `Update auf ${to} abgebrochen`, text: `Der Server wurde nicht verändert und läuft unverändert auf ${from}.` };
    case "rolling-back":
      return { tone: "warning", title: `Update auf ${to} wird zurückgerollt`, text: `Die neue Version wurde nicht gesund. Der Updater stellt den Stand vor dem Update wieder her. Lass diese Seite offen.` };
    default:
      return {
        tone: "info",
        title: `Update auf ${to} läuft`,
        text: `${updatePhaseStatus(run.phase).label}. Währenddessen geht der Server in Wartung (Geräte sehen „Update läuft“) und startet neu${restarting ? ", er antwortet gerade nicht" : ""}; danach musst du dich vielleicht neu anmelden. Lass diese Seite offen.`,
      };
  }
}

/** The updater went away in the middle of a run: what the page says, and the command that brings it back (website/src/content/docs/server/aktualisieren.md). */
export const UPDATER_MISSING_NOTICE = {
  title: "Updater fehlt, Lauf unvollständig",
  text: "Der Updater meldet sich nicht mehr, der Lauf ist nicht zu Ende. Starte ihn wieder: Er findet sein Journal und führt den Lauf zu Ende oder zurück. Schalte das Profil selbst-update nicht ab, solange ein Lauf aktiv ist, sonst bleibt der Server in Wartung.",
  command: "docker compose up -d selbst-update",
};

/** Why the updater turned the last request away (a compose.override.yml, COMPOSE_FILE in the .env, a feed it does not accept), while no later run has started. */
export function rejectionNotice({ rejected, run }: Pick<UpdateRunSummary, "rejected" | "run">): string | null {
  if (rejected === null || (run !== null && Date.parse(run.startedAt) >= Date.parse(rejected.at))) return null;
  return `Der Updater hat das letzte Update abgelehnt: ${rejected.reason}`;
}

export function updateRunRows(run: UpdateRun): DetailRow[] {
  const rows: DetailRow[] = [
    { label: "Version", value: `${run.from} auf ${run.to}` },
    { label: "Gestartet", value: formatDateTime(run.startedAt) },
  ];
  if (run.error) rows.push({ label: "Meldung des Updaters", value: run.error });
  return rows;
}

/** The text of the banner of the overview: a running update before one that is available. */
export function overviewUpdateNotice(update: Overview["update"], run: UpdateRun | null, installed: string): string | null {
  if (run !== null && isUpdateActive(run)) return `Update auf ${run.to} läuft: ${updatePhaseStatus(run.phase).label}.`;
  return update ? `Version ${update.version} ist verfügbar, installiert ist ${installed}.` : null;
}

/** The request the page sent for a run, to tell its run from an older one in the journal. `requestedAt` is the browser's clock when the request left; only the time the updater has to take it up is measured with it. */
export type TrackedRun = { runId: string; requestedAt: number };
export type RunProgress = "waiting" | "running" | "finished" | "rejected" | "lost";
/** How long the updater has to take a request up (it looks every few seconds). */
export const PICKUP_TIMEOUT_MS = 120_000;
export const UPDATE_POLL_MS = 3_000;
/** The longest wait between two looks while the server does not answer or the updater has not taken the request up. */
export const UPDATE_POLL_MAX_MS = 30_000;
/** How often the overview looks at a running update: it only shows a line about it. */
export const OVERVIEW_POLL_MS = 10_000;

/** The wait before the next look at the run, after `misses` looks in a row that found nothing new: the normal rhythm, doubled each time, up to a ceiling. */
export const pollDelay = (misses: number): number => Math.min(UPDATE_POLL_MS * 2 ** misses, UPDATE_POLL_MAX_MS);

/**
 * Where the run the page asked for stands. Until the updater writes it, the journal still holds the run before, which must not read as
 * this one's result; a refusal is this one's only by its `runId`, not by a time (the server's clock and the browser's differ).
 */
export function runProgress(summary: Pick<UpdateRunSummary, "run" | "rejected">, tracked: TrackedRun, now: number): RunProgress {
  if (summary.run?.runId === tracked.runId) return isUpdateActive(summary.run) ? "running" : "finished";
  if (summary.rejected?.runId === tracked.runId) return "rejected";
  return now - tracked.requestedAt > PICKUP_TIMEOUT_MS ? "lost" : "waiting";
}

/** How long after its end a finished run still counts as the news of the page: the sign-in after the switch leads straight back to it. */
export const RECENT_RUN_MS = 15 * 60_000;

/** A run that ended with `done` a short while ago. The server's time against the browser's: a skew of up to the window either way is allowed for. */
export const isRecentSuccess = (run: Pick<UpdateRun, "phase" | "updatedAt"> | null, now: number): boolean =>
  run?.phase === "done" && Math.abs(now - Date.parse(run.updatedAt)) < RECENT_RUN_MS;

/** What the login says when the page was signed out while a run was going: the switch ends every session, because they live in the old server's memory. */
export const UPDATE_RESTART_NOTICE = "Der Server wurde für ein Update neu gestartet, dabei enden alle Sitzungen. Melde dich neu an: Auf der Seite Updates steht danach, wie es ausgegangen ist.";

export const lastCheckText = (lastCheck: LastCheck | null, now: Date): string =>
  lastCheck === null ? "Noch nicht geprüft" : lastCheck.ok ? relativeTime(lastCheck.at, now) : `Fehlgeschlagen, ${relativeTime(lastCheck.at, now)}`;

export function updateRows(status: UpdateStatus, now: Date): DetailRow[] {
  const rows: DetailRow[] = [{ label: "Installiert", value: status.installed }];
  if (status.latest) rows.push({ label: "Neueste Version", value: status.latest.version, note: `veröffentlicht ${formatDateTime(status.latest.pubDate)}` });
  rows.push({ label: "Zuletzt geprüft", value: lastCheckText(status.lastCheck, now) });
  return rows;
}

export type UpdateNotice = { tone: "info" | "ok"; text: string };

/** What the page says about the state of the server's version, in one sentence; nothing while a first check is still to come. */
export function updateNotice(status: UpdateStatus): UpdateNotice | null {
  if (!status.check) return { tone: "info", text: "Die Update-Suche ist aus: Der Server fragt nirgends nach neuen Versionen. Schalte sie ein, um hier zu erfahren, wenn es eine gibt." };
  if (status.available && status.latest) return { tone: "info", text: `Version ${status.latest.version} ist verfügbar, installiert ist ${status.installed}.` };
  if (status.latest) return { tone: "ok", text: "Dieser Server ist auf dem neuesten Stand." };
  return null;
}

export const SIGNED_OUT_NOTICE = "Deine Sitzung ist abgelaufen. Melde dich neu an.";

/** The server took the password, and the next question found the browser still without a session. */
export const COOKIE_NOT_KEPT =
  "Das Passwort stimmt, aber dein Browser hat die Anmeldung nicht behalten. Die Verwaltung setzt ein Cookie, das nur über https gilt: Öffne sie unter der https-Adresse des Servers. Steht ein Proxy davor, muss er das Cookie und die Header der Verwaltung durchreichen.";
