/**
 * Auto-Backup-Scheduler — läuft beim App-Start in Layout.svelte (über
 * `runAutoBackup` in `$lib/components/auto-backup-run.ts`, das sich einen
 * Fehlschlag auf diesem Rechner merkt).
 *
 * Strategie: einfache Rotation auf 7 Wochentags-Slots
 * (`auto-mon.zip`...`auto-sun.zip`). Beim Auslösen wird der Slot des
 * aktuellen Wochentags überschrieben — auf einer Woche hat man also genau 7
 * historische Stände, danach wird der älteste zyklisch ersetzt.
 *
 * `lastAutoBackupAt` aus Settings dient als Throttle — wenn das Intervall noch
 * nicht abgelaufen ist, passiert nichts.
 */
import { errorMessage } from "$lib/utils/error-message";
import { host } from "$lib/host";
import { loadSettings, saveLastAutoBackupAt } from "$lib/db/queries";
import type { Settings } from "$lib/db/schema";
import { writeBackupZip } from "./backup";
import { SECONDS_PER_DAY, toUnix } from "./date";

const WEEKDAY_SLUGS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const SECONDS_PER_HOUR = 3_600;

export type AutoBackupOutcome = { status: "ran" | "skipped" | "failed"; message: string };

/** Plain values only: a connected app calls this export across the wire. */
export type AutoBackupOptions = {
  /** The time in milliseconds since the epoch, for a clock that is not the system's (the server's tests move it). */
  nowMs?: number;
  /**
   * The interval in days when the settings say 0 (the app reads that as "off"). The server has no
   * setting to switch on and keeps a backup anyway; it passes its default here.
   */
  fallbackIntervalDays?: number;
};

function backupFilename(date: Date): string {
  return `auto-${WEEKDAY_SLUGS[date.getDay()]}.zip`;
}

/** Null when a backup is due, otherwise the reason it is not. */
function skipReason(settings: Settings, now: number, fallbackIntervalDays: number): string | null {
  const intervalDays = settings.autoBackupIntervalDays || fallbackIntervalDays;
  if (!intervalDays || intervalDays <= 0) return "Auto-Backup deaktiviert (interval = 0).";

  const last = settings.lastAutoBackupAt ?? 0;
  const dueAt = last + intervalDays * SECONDS_PER_DAY;
  // A last backup in the future (a clock that ran fast, a backup from such a machine) would put off every next one.
  if (last > 0 && last <= now && now < dueAt) {
    const hoursLeft = Math.round((dueAt - now) / SECONDS_PER_HOUR);
    return `Nächstes Auto-Backup in ~${hoursLeft} h.`;
  }
  return null;
}

async function writeAutoBackup(filename: string): Promise<string> {
  const targetPath = await host.call("auto_backup_target", { filename });
  await writeBackupZip(targetPath, null);
  return targetPath;
}

export async function maybeRunAutoBackup({ nowMs, fallbackIntervalDays = 0 }: AutoBackupOptions = {}): Promise<AutoBackupOutcome> {
  let settings: Settings;
  try {
    settings = await loadSettings();
  } catch (e) {
    return failed(`Einstellungen nicht lesbar: ${errorMessage(e)}`);
  }

  const date = nowMs === undefined ? new Date() : new Date(nowMs);
  const now = toUnix(date);
  const reason = skipReason(settings, now, fallbackIntervalDays);
  if (reason) return { status: "skipped", message: reason };

  try {
    const targetPath = await writeAutoBackup(backupFilename(date));
    await saveLastAutoBackupAt(now);
    return { status: "ran", message: `Backup gespeichert: ${targetPath}` };
  } catch (e) {
    return failed(errorMessage(e));
  }
}

function failed(message: string): AutoBackupOutcome {
  return { status: "failed", message };
}
