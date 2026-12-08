import { existsSync, readFileSync } from "node:fs";
import { cleanText } from "../devices";
import { writeJsonAtomic } from "./atomic-file";

export const MAX_EVENTS = 200;
const FILE_VERSION = 1;
const ADDRESS_MAX_LENGTH = 64;
const DETAIL_MAX_LENGTH = 200;
/** A key of a detail that names a secret; the guard refuses it, so a secret cannot get into the file by accident. */
const SECRET_KEY = /password|passwort|token|cookie|csrf|secret|session/i;

export const ADMIN_ACTIONS = [
  "login",
  "login-failed",
  "logout",
  "sessions-revoked",
  "password-set",
  "password-changed",
  "password-reset",
  "device-renamed",
  "device-locked",
  "device-unlocked",
  "device-removed",
  "code-issued",
  "setup-changed",
  "setup-done",
  "backup-created",
  "backup-downloaded",
  "backup-uploaded",
  "restore",
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];
export type AdminVia = "web" | "cli" | "setup";
/** Flat on purpose: nothing nested can hide a field from the guard. */
export type EventDetail = Readonly<Record<string, string | number | boolean | null>>;

export type AdminEvent = { at: string; action: AdminAction; detail: EventDetail; address: string; via: AdminVia };
export type NewAdminEvent = { action: AdminAction; detail?: EventDetail; address: string; via: AdminVia };

/** The line of the server log for an event, in German. Built from the stored fields only, which never hold a secret. */
type LineBuilder = (event: AdminEvent) => string;

const origin = ({ via, address }: AdminEvent) => (via === "cli" ? "über die Kommandozeile" : `von ${address}`);
const subject = ({ detail }: AdminEvent) => (typeof detail.name === "string" && detail.name !== "" ? ` "${detail.name}"` : "");
const simple =
  (text: string): LineBuilder =>
  (event) =>
    `Verwaltung: ${text} ${origin(event)}.`;
const device =
  (text: string): LineBuilder =>
  (event) =>
    `Verwaltung: Gerät${subject(event)} ${text} ${origin(event)}.`;

const LINES: Record<AdminAction, LineBuilder> = {
  login: simple("Anmeldung"),
  "login-failed": simple("Anmeldung fehlgeschlagen"),
  logout: simple("Abmeldung"),
  "sessions-revoked": simple("Alle Sitzungen beendet"),
  "password-set": simple("Passwort festgelegt"),
  "password-changed": simple("Passwort geändert"),
  "password-reset": simple("Passwort zurückgesetzt"),
  "device-renamed": device("umbenannt"),
  "device-locked": device("gesperrt"),
  "device-unlocked": device("entsperrt"),
  "device-removed": device("entfernt"),
  "code-issued": (event) => `Verwaltung: Kopplungscode${typeof event.detail.role === "string" ? ` für ${event.detail.role}` : ""} erstellt ${origin(event)}.`,
  "setup-changed": simple("Servereinstellungen geändert"),
  "setup-done": simple("Einrichtung abgeschlossen"),
  "backup-created": simple("Sicherung erstellt"),
  "backup-downloaded": simple("Sicherung heruntergeladen"),
  "backup-uploaded": simple("Sicherung hochgeladen"),
  restore: (event) => `Verwaltung: Wiederherstellung ${event.detail.result === "ok" ? "abgeschlossen" : "fehlgeschlagen"} ${origin(event)}.`,
};

export const eventLogLine = (event: AdminEvent) => LINES[event.action](event);

/** Text without control characters (no forged log lines), cut to `max`. */
const clean = (value: string, max: number) => cleanText(value, max) ?? "";

function cleanDetail(detail: EventDetail): EventDetail {
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (SECRET_KEY.test(key)) throw new Error(`Das Verwaltungsprotokoll nimmt kein Feld "${key}" auf.`);
    result[key] = typeof value === "string" ? clean(value, DETAIL_MAX_LENGTH) : value;
  }
  return result;
}

/**
 * The last `MAX_EVENTS` events of the administration in `state/admin-events.json` (plan 3.10), oldest first in the
 * file, each new one a whole atomic rewrite. Operations, not the GoBD audit log of the business data.
 */
export class AdminEventLog {
  private constructor(
    private readonly path: string,
    private readonly events: AdminEvent[],
  ) {}

  /** A file that cannot be read is an error, not an empty log: the history is not dropped silently. */
  static open(path: string): AdminEventLog {
    if (!existsSync(path)) return new AdminEventLog(path, []);
    let file: { version?: number; events?: AdminEvent[] };
    try {
      file = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw new Error(`${path} ist keine gültige JSON-Datei. Zum Zurücksetzen des Protokolls die Datei löschen.`);
    }
    if (file?.version !== FILE_VERSION || !Array.isArray(file.events)) {
      throw new Error(`${path}: unbekanntes Format. Zum Zurücksetzen des Protokolls die Datei löschen.`);
    }
    return new AdminEventLog(path, file.events);
  }

  record(entry: NewAdminEvent, now: number): AdminEvent {
    const event: AdminEvent = {
      at: new Date(now).toISOString(),
      action: entry.action,
      detail: cleanDetail(entry.detail ?? {}),
      address: clean(entry.address, ADDRESS_MAX_LENGTH),
      via: entry.via,
    };
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    writeJsonAtomic(this.path, { version: FILE_VERSION, events: this.events });
    return event;
  }

  /** Newest first. */
  list(limit = MAX_EVENTS): AdminEvent[] {
    const count = Math.min(this.events.length, Math.max(0, Math.floor(limit)));
    return this.events.slice(this.events.length - count).reverse();
  }
}
