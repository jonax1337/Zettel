import { errorMessage } from "$lib/utils/error-message";
import { ApiError, NOT_FOUND_CODE, PASSWORD_MISSING_CODE } from "../api";
import type { SetupInfo } from "../contract";
import { durationText, formatBytes } from "../format";

export const SESSION_STORE = "zettel-setup-session";
export const LOG_COMMAND = "docker compose logs zettel";

export type StepId = "password" | "server" | "import" | "pair" | "finish";
export const STEPS: { id: StepId; label: string }[] = [
  { id: "password", label: "Passwort" },
  { id: "server", label: "Server" },
  { id: "import", label: "Daten" },
  { id: "pair", label: "Koppeln" },
  { id: "finish", label: "Abschluss" },
];

/**
 * The link's token arrives in the fragment, which the browser never sends. This takes it out of the address bar (and
 * of this tab's history entry) before anything else runs. The browser's own history, also a synced one, and every
 * copy of the link may still hold it: that is why the token works only once.
 */
export function takeToken(location: Pick<Location, "hash" | "pathname">, history: Pick<History, "replaceState">): string | null {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (location.hash) history.replaceState(null, "", location.pathname);
  return token;
}

/** The step a setup opens on: the password comes first, and a server that has one carries on with the server itself. */
export const firstStep = (info: Pick<SetupInfo, "adminPasswordSet">): StepId => (info.adminPasswordSet ? "server" : "password");

const USED_LINK =
  "Dieser Link wurde schon verwendet. Hast du ihn nicht selbst geöffnet, war es jemand anderes: Starte den Server neu (das gibt einen neuen Link) und prüfe die gekoppelten Geräte in der Verwaltung.";
export const NO_LINK = `Öffne den Link aus dem Protokoll des Servers (${LOG_COMMAND}): die Zeile „Einrichtung im Browser“.`;
const PASSWORD_MISSING = "Lege zuerst das Passwort für die Verwaltung fest.";

/** What stops the whole setup (the page shows it instead of the steps), and what only needs a message at the action. */
export type SetupProblem =
  | { kind: "closed" }
  | { kind: "stopped"; title: string; message: string }
  | { kind: "password-missing"; message: string }
  | { kind: "other"; message: string };

export function classifyProblem(e: unknown): SetupProblem {
  if (!(e instanceof ApiError)) return { kind: "other", message: errorMessage(e) };
  // Only the server's own answer says the setup is over: a proxy's 404 (no such code) is an error like any other.
  if (e.status === 404 && e.code === NOT_FOUND_CODE) return { kind: "closed" };
  switch (e.code) {
    case "SETUP_LINK_USED":
    case "SETUP_SESSION_INVALID":
      return { kind: "stopped", title: "Der Link gilt nicht mehr", message: USED_LINK };
    case "SETUP_EXPIRED":
      return { kind: "stopped", title: "Der Link ist abgelaufen", message: e.message };
    case "SETUP_TOKEN_INVALID":
      return { kind: "stopped", title: "Der Link ist ungültig", message: e.message };
    case PASSWORD_MISSING_CODE:
      return { kind: "password-missing", message: PASSWORD_MISSING };
    case "TOO_MANY_ATTEMPTS":
      return { kind: "other", message: e.retryAfterSeconds ? `Zu viele Fehlversuche. Versuche es in ${durationText(e.retryAfterSeconds)} noch einmal.` : e.message };
    default:
      return { kind: "other", message: e.message };
  }
}

/** The address of the server as the step shows it: fixed by `--public-url`, locked by a paired device, or free. */
export type AddressMode = "public-url" | "locked" | "free";
export const addressMode = (info: Pick<SetupInfo, "publicUrl" | "setupLink">): AddressMode =>
  info.publicUrl !== null ? "public-url" : info.setupLink.address ? "free" : "locked";

/** What the field starts with: the stored address, else the one this page was opened under. */
export const proposedAddress = (info: Pick<SetupInfo, "publicUrl" | "address">, origin: string): string => info.publicUrl ?? info.address ?? origin;

/** An address that leads back to the machine it is typed on: a phone or a desktop app would look for the server on itself. */
const OWN_ADDRESS = /^(?:https?:[/][/])?(?:localhost|[^/:@]*[.]localhost|127(?:[.][0-9]{1,3}){3}|\[::1\])(?::[0-9]+)?(?:[/?#]|$)/i;
export const pointsToThisMachine = (value: string): boolean => OWN_ADDRESS.test(value.trim());

export const LOCALHOST_WARNING =
  "Diese Adresse führt zurück auf den Rechner, an dem du gerade sitzt. Handy und Desktop-App finden den Server damit nicht. Trage die Adresse ein, unter der sie ihn im Netz erreichen, zum Beispiel https://192.168.1.10:8420 (die Adresse des Hosts im Heimnetz), nie localhost.";

/** The server takes an https origin without a path; the same check before the request, with the fix named. */
export function addressProblem(value: string): string | null {
  const text = value.trim();
  if (text === "") return "Gib die Adresse ein, unter der deine Geräte den Server erreichen, zum Beispiel https://192.168.1.10:8420.";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "Das ist keine Adresse. Sie sieht so aus: https://192.168.1.10:8420.";
  }
  if (url.protocol !== "https:") return "Die Adresse muss mit https:// beginnen.";
  if (url.pathname !== "/" || url.search || url.hash) return "Gib die Adresse ohne Pfad an, zum Beispiel https://192.168.1.10:8420.";
  return null;
}

export const ENCRYPTED_MAGIC = "ZETTEL-ENC-1";
const ZIP_MAGIC = "PK\u0003\u0004";
export const GIGABYTE = 1024 ** 3;

export const isEncryptedBackup = (head: string): boolean => head === ENCRYPTED_MAGIC;

export type BackupLimits = Pick<SetupInfo, "backupMaxBytes" | "backupFitsBytes" | "backupFreeBytes">;

/**
 * What the server would refuse after the first bytes or at the room check, asked before the upload costs minutes, so
 * that the browser sends nothing and no connection error follows. `head` is the file's first bytes as text.
 */
export function backupProblem(file: { size: number }, head: string, limits: BackupLimits): string | null {
  if (!head.startsWith(ZIP_MAGIC) && !isEncryptedBackup(head)) return "Das ist kein Zettel-Backup: Erwartet wird die ZIP-Datei eines Backups, auch verschlüsselt.";
  if (file.size > limits.backupMaxBytes) return `Das Backup ist größer als die erlaubten ${limits.backupMaxBytes / GIGABYTE} GB.`;
  if (file.size > limits.backupFitsBytes) {
    return `Auf dem Server ist zu wenig Platz: Für ${formatBytes(file.size)} braucht er das Doppelte plus 1 GB frei, er hat ${formatBytes(limits.backupFreeBytes)}.`;
  }
  return null;
}

export const IMPORT_LOCKED =
  "Ein Gerät ist schon gekoppelt: Ein Backup lässt sich hier nicht mehr einspielen. Auf dem Server geht es mit „zettel-server restore“.";
const UPLOAD_BROKEN =
  "Die Verbindung brach beim Hochladen ab. Das passiert auch, wenn der Server das Backup abweist, bevor er es liest, zum Beispiel bei zu wenig freiem Platz. Prüfe den Platz auf dem Server und versuche es noch einmal.";
const BACKUP_REMOVED = "Der Server hat das hochgeladene Backup gelöscht; für einen neuen Versuch lädst du es noch einmal hoch.";

/** A server that refuses an upload before it reads it closes the connection: what the setup allows now says whether the cause was the lock. */
export const brokenUploadText = (info: Pick<SetupInfo, "setupLink">): string => (info.setupLink.import ? UPLOAD_BROKEN : IMPORT_LOCKED);

/** A failed restore says when the server removed the upload with it; `message` is the problem's text (see `classifyProblem`). */
export const restoreFailureText = (e: ApiError, message: string = e.message): string => (e.removed ? `${message} ${BACKUP_REMOVED}` : message);

/** The upload cap of the server (`MAX_BACKUP_UPLOAD_BYTES`, pinned by a test) and the room it keeps free besides the file's double. */
export const BACKUP_MAX_BYTES = 8 * GIGABYTE;
export const BACKUP_FREE_RESERVE_BYTES = GIGABYTE;

/** What the setup tells (`backupFitsBytes`) worked out from the free space, for a page that only knows that. */
export const backupLimits = (freeBytes: number): BackupLimits => ({
  backupMaxBytes: BACKUP_MAX_BYTES,
  backupFitsBytes: Math.min(BACKUP_MAX_BYTES, Math.max(0, Math.floor((freeBytes - BACKUP_FREE_RESERVE_BYTES) / 2))),
  backupFreeBytes: freeBytes,
});

export function certificateHint(fingerprint: string | null): string {
  return fingerprint
    ? "Der Browser warnt vor dem eigenen Zertifikat des Servers. Vergleiche vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem im Protokoll des Servers, unter der Zeile mit dem Link. Stimmen sie nicht überein, brich ab, starte den Server neu und sperre unbekannte Geräte. Der Fingerabdruck hier ist nur eine spätere Kontrolle: Eine vorgetäuschte Seite zeigt auch hier einen beliebigen."
    : "Der Server steht hinter einem Proxy: Es gilt dessen Zertifikat, einen Fingerabdruck des Servers gibt es nicht.";
}

export type SummaryRow = { label: string; value: string };

/** What the last step lists: what the earlier steps settled, in the order of the steps. */
export function summarize(info: Pick<SetupInfo, "name" | "address" | "publicUrl" | "updateCheck">, imported: boolean, codes: number, pairedDevices: number): SummaryRow[] {
  return [
    { label: "Passwort für die Verwaltung", value: "Festgelegt. Du meldest dich damit unter /admin an." },
    { label: "Server", value: `${info.name}, erreichbar unter ${info.publicUrl ?? info.address ?? "der Adresse dieser Seite"}` },
    { label: "Updates", value: updatesText(info.updateCheck) },
    { label: "Daten", value: imported ? "Ein Backup ist eingespielt." : "Leerer Datenbestand: Du fängst von vorn an." },
    { label: "Geräte", value: devicesText(pairedDevices, codes) },
  ];
}

/** What the question of the server step settled: whether the server looks for newer releases. */
export const updatesText = (check: boolean): string =>
  check ? "Der Server sucht einmal am Tag bei GitHub nach neuen Versionen." : "Aus: Der Server fragt nirgends nach neuen Versionen. Einschalten kannst du das in der Verwaltung unter Updates.";

/** What is true of the devices: how many are paired, or that codes exist which no device has used yet. */
function devicesText(pairedDevices: number, codes: number): string {
  if (pairedDevices > 0) return pairedDevices === 1 ? "Ein Gerät ist gekoppelt." : `${pairedDevices} Geräte sind gekoppelt.`;
  if (codes === 0) return "Noch kein Code erzeugt: Geräte koppelst du in der Verwaltung.";
  return `Noch kein Gerät gekoppelt: ${codes === 1 ? "Ein Code ist erzeugt, wurde" : `${codes} Codes sind erzeugt, wurden`} aber noch nicht benutzt.`;
}
