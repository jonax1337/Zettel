import { FAILURE_WINDOW_MS } from "../attempts";
import { writeJsonAtomic } from "../atomic-file";
import { cleanText } from "../devices";
import { limiterKey } from "./address";
import { readStateFile } from "./state-file";

export const MAX_EVENTS = 200;
const FILE_VERSION = 1;
const ADDRESS_MAX_LENGTH = 64;
const DETAIL_MAX_LENGTH = 200;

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
  "update-requested",
  "update-completed",
  "update-rolled-back",
  "update-failed",
  "update-settings-changed",
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];
export type AdminVia = "web" | "cli" | "setup";
/** Flat on purpose: nothing nested can hide a field from the check against `DETAIL_FIELDS`. */
export type EventDetail = Readonly<Record<string, string | number | boolean | null>>;

export type AdminEvent = { at: string; action: AdminAction; detail: EventDetail; address: string; via: AdminVia };
export type NewAdminEvent = { action: AdminAction; detail?: EventDetail; address: string; via: AdminVia };

/**
 * The fields each action may record. The actions are a closed set, so this is an allow list: a code, a link, a key
 * or a password cannot get into the file under any name, however a caller calls it.
 */
const DETAIL_FIELDS: Record<AdminAction, readonly string[]> = {
  login: [],
  "login-failed": ["count", "since"],
  logout: [],
  "sessions-revoked": ["count"],
  "password-set": [],
  "password-changed": [],
  "password-reset": [],
  "device-renamed": ["id", "name"],
  "device-locked": ["id", "name"],
  "device-unlocked": ["id", "name"],
  "device-removed": ["id", "name"],
  "code-issued": ["role"],
  "setup-changed": ["fields"],
  "setup-done": [],
  "backup-created": ["name"],
  "backup-downloaded": ["name"],
  "backup-uploaded": ["name"],
  restore: ["result", "name"],
  "update-requested": ["from", "to"],
  "update-completed": ["from", "to"],
  "update-rolled-back": ["from", "to"],
  "update-failed": ["from", "to", "phase"],
  "update-settings-changed": ["fields"],
};

/** The line of the server log for an event, in German. Built from the stored fields only, which never hold a secret. */
type LineBuilder = (event: AdminEvent) => string;

const origin = ({ via, address }: AdminEvent) => (via === "cli" ? "über die Kommandozeile" : `von ${address}`);
/** In quotes, with quotes and backslashes in the text escaped, so a name cannot end the quotation early. */
const quoted = (text: string) => `"${text.replace(/[\\"]/g, "\\$&")}"`;
const subject = ({ detail }: AdminEvent) => (typeof detail.name === "string" && detail.name !== "" ? ` ${quoted(detail.name)}` : "");
const simple =
  (text: string): LineBuilder =>
  (event) =>
    `Verwaltung: ${text} ${origin(event)}.`;
const device =
  (text: string): LineBuilder =>
  (event) =>
    `Verwaltung: Gerät${subject(event)} ${text} ${origin(event)}.`;

/** "Update von 0.32.0 auf 0.33.0 angefordert über …"; a version that is not recorded is left out. */
const update =
  (text: string, note: (event: AdminEvent) => string = () => ""): LineBuilder =>
  (event) => {
    const { from, to } = event.detail;
    const versions = [typeof from === "string" ? ` von ${from}` : "", typeof to === "string" ? ` auf ${to}` : ""].join("");
    return `Verwaltung: Update${versions} ${text}${note(event)} ${origin(event)}.`;
  };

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
  "update-settings-changed": simple("Einstellungen der Update-Suche geändert"),
  "setup-done": simple("Einrichtung abgeschlossen"),
  "backup-created": simple("Sicherung erstellt"),
  "backup-downloaded": simple("Sicherung heruntergeladen"),
  "backup-uploaded": simple("Sicherung hochgeladen"),
  restore: (event) => `Verwaltung: Wiederherstellung ${event.detail.result === "ok" ? "abgeschlossen" : "fehlgeschlagen"} ${origin(event)}.`,
  "update-requested": update("angefordert"),
  "update-completed": update("abgeschlossen"),
  "update-rolled-back": update("zurückgerollt"),
  "update-failed": update("fehlgeschlagen", ({ detail }) => (typeof detail.phase === "string" ? ` (Phase ${detail.phase})` : "")),
};

export const eventLogLine = (event: AdminEvent) => LINES[event.action](event);

/** Text without control characters or line separators (no forged log lines), cut to `max`. */
const clean = (value: string, max: number) => cleanText(value.replace(/[\u2028\u2029]/g, ""), max) ?? "";

function cleanDetail(action: AdminAction, detail: EventDetail): EventDetail {
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (!DETAIL_FIELDS[action].includes(key)) throw new Error(`Das Verwaltungsprotokoll nimmt für "${action}" kein Feld "${key}" auf.`);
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
    private events: AdminEvent[],
  ) {}

  /**
   * A file that is broken or cannot be read is an error, not an empty log: the history is not dropped silently.
   * Only a broken one is worth deleting; an unreadable one raises `StateFileReadError` with the system's code.
   */
  static open(path: string): AdminEventLog {
    const text = readStateFile(path);
    if (text === null) return new AdminEventLog(path, []);
    let file: { version?: number; events?: AdminEvent[] };
    try {
      file = JSON.parse(text);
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
      detail: cleanDetail(entry.action, entry.detail ?? {}),
      address: clean(entry.address, ADDRESS_MAX_LENGTH),
      via: entry.via,
    };
    this.store([...this.events, event].slice(-MAX_EVENTS));
    return event;
  }

  /**
   * A failed login: one entry for each address the limiter counts as one (`limiterKey`) and each window, which counts
   * the further failures in its `count` instead of adding entries. Whoever guesses passwords cannot push the other
   * events, the traces of a hijacked session among them, out of the `MAX_EVENTS` the log keeps. The entry carries the
   * time of the latest failure in `at` and moves to the end of the log with it, so it is never hidden behind older
   * events; `since` keeps the first failure, which the window runs from.
   */
  recordLoginFailure(entry: { address: string; via: AdminVia }, now: number): AdminEvent {
    const key = limiterKey(clean(entry.address, ADDRESS_MAX_LENGTH));
    const index = this.indexOfLastLoginFailure(key);
    const earlier = this.events[index];
    const since = earlier && (typeof earlier.detail.since === "string" ? earlier.detail.since : earlier.at);
    if (earlier === undefined || now - Date.parse(since!) >= FAILURE_WINDOW_MS) {
      return this.record({ ...entry, action: "login-failed", detail: { count: 1 } }, now);
    }
    const count = typeof earlier.detail.count === "number" ? earlier.detail.count : 1;
    const counted: AdminEvent = { ...earlier, at: new Date(now).toISOString(), detail: cleanDetail("login-failed", { count: count + 1, since }) };
    this.store([...this.events.filter((_, i) => i !== index), counted]);
    return counted;
  }

  /** The newest entry of failed logins of the address `key`, or -1. (`findLastIndex` is not in the library the web check reads this file with.) */
  private indexOfLastLoginFailure(key: string): number {
    for (let i = this.events.length - 1; i >= 0; i--) {
      if (this.events[i].action === "login-failed" && limiterKey(this.events[i].address) === key) return i;
    }
    return -1;
  }

  private store(events: AdminEvent[]): void {
    // The file first: when it cannot be written, the memory does not claim an event the file lacks.
    writeJsonAtomic(this.path, { version: FILE_VERSION, events });
    this.events = events;
  }

  /** Newest first; nothing for a limit below 1 or one that is not a number. */
  list(limit = MAX_EVENTS): AdminEvent[] {
    if (!(limit >= 1)) return [];
    return this.events.slice(-Math.floor(limit)).reverse();
  }
}
