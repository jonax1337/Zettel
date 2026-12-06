/**
 * Backups of the server's data set (plan 5.6), in the format of the desktop app: a ZIP with the
 * database and the PDF folders, the same files `src-tauri/core/src/backup.rs` writes and reads, so
 * a backup moves freely between app and server. The folder is `documents/Backups` of the data
 * directory, where the app keeps its own.
 *
 * What the server adds on top of the app's code (`$lib/utils/backup`, which runs here unchanged):
 * a schedule for the automatic backup, and a full restore that replaces the open database, which in
 * the app happens at its next start.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { CHANGE_TOPICS } from "$lib/core/change-topics";
import { maybeRunAutoBackup, type AutoBackupOutcome } from "$lib/utils/auto-backup";
import { writeSafetyBackup } from "$lib/utils/backup";
import type { ChangeFeed } from "./changes";
import type { ServerDatabase } from "./database";
import type { Log } from "./log";
import { error, HttpError } from "./reply";
import { applyRestore, migrateDatabase, type HostLauncher, type HostProcess } from "./zettel-host";

/** The app's folder names, from `backup.rs`: where a staged restore lies in `state/`. */
const PENDING_DIR = "pending_restore";
export const PENDING_MARKER = "RESTORE_PENDING";
const STAGED_DATABASE = "zettel.db";

/**
 * `state/restore-request.json`, `{ "safetyBackup": <path> }`: the admin's restore writes it once the data set
 * as it was is saved, and removes it when the restore is over. A staged restore that the start finds is
 * applied only with it (`refusedStagedRestore`).
 */
export const RESTORE_REQUEST = "restore-request.json";

const requestFile = (state: string) => join(state, RESTORE_REQUEST);

export const forgetRestoreRequest = (state: string) => rmSync(requestFile(state), { force: true });

/**
 * Why a full restore found staged at the start must not replace the database, or null when it may: only
 * the admin's restore, stopped after it saved the data set as it was, is finished without anyone asking
 * again. One staged otherwise (the server stopped before the safety backup, a tool staged it) would
 * replace the data with nothing to go back to.
 */
export function refusedStagedRestore(state: string): string | null {
  let request: { safetyBackup?: unknown };
  try {
    request = JSON.parse(readFileSync(requestFile(state), "utf8"));
  } catch {
    return "Die Verwaltung hat sie nicht angestoßen, oder der Server wurde beendet, bevor der Stand davor gesichert war.";
  }
  const { safetyBackup } = request ?? {};
  if (typeof safetyBackup !== "string" || !existsSync(safetyBackup)) return `Die Sicherung des Stands davor fehlt (${String(safetyBackup)}).`;
  return null;
}

/**
 * How often the automatic backup is due when the settings say "off" (0 days, which is what the app
 * starts with): a server has nobody who would switch it on. Switched on in the settings (the app's
 * "Auto-Backup"), the interval there counts.
 */
export const DEFAULT_AUTO_BACKUP_DAYS = 1;

export type BackupKind = "auto" | "manual" | "pre-restore" | "other";

export type BackupInfo = { name: string; kind: BackupKind; size: number; modified: string };

export type RestoreReport = {
  /** The backup the data set was restored from. */
  restored: string;
  /** What the data set was before, as a backup: nothing is lost by a restore. */
  safetyBackup: string;
  /** Files that could not be put back (the database was restored all the same). */
  warnings: string[];
};

const kindOf = (name: string): BackupKind =>
  name.startsWith("auto-") ? "auto" : name.startsWith("manual-") ? "manual" : name.startsWith("pre-restore-") ? "pre-restore" : "other";

/** A bare file name, as in the listing; anything with a separator is a path. */
const isBareName = (value: string) => !/[\\/]/.test(value);

export type BackupDeps = {
  database: ServerDatabase;
  /** Told what a restore or the automatic backup changed: they write past the queue's `publishWrites`. */
  changes: ChangeFeed;
  /** The `zettel-host serve` process, for the commands of the restore itself. */
  host: HostProcess;
  launcher: HostLauncher;
  /** The data directory and its `state/` folder, where a staged restore lies. */
  root: string;
  state: string;
  documents: string;
  now: () => number;
  log: Log;
};

export class BackupService {
  private restoring = false;

  constructor(private readonly deps: BackupDeps) {}

  private get folder(): string {
    return join(this.deps.documents, "Backups");
  }

  private info(name: string): BackupInfo {
    const { size, mtime } = statSync(join(this.folder, name));
    return { name, kind: kindOf(name), size, modified: mtime.toISOString() };
  }

  /** The backups in the folder, the newest first. */
  list(): BackupInfo[] {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".zip"))
      .map((entry) => this.info(entry.name))
      .sort((a, b) => b.modified.localeCompare(a.modified) || a.name.localeCompare(b.name));
  }

  /** A backup now, as `manual-<time>.zip`: the app's safety backup, unencrypted. */
  async create(): Promise<BackupInfo> {
    const target = await this.deps.database.core.exclusive(() => writeSafetyBackup("manual", new Date(this.deps.now())));
    return this.info(basename(target));
  }

  /** The automatic backup, if it is due: the app's own rule (`maybeRunAutoBackup`) on the server's clock. */
  async autoBackup(): Promise<AutoBackupOutcome> {
    const { database, now } = this.deps;
    try {
      const outcome = await database.core.exclusive(() => maybeRunAutoBackup({ nowMs: now(), fallbackIntervalDays: DEFAULT_AUTO_BACKUP_DAYS }));
      // It notes the time of the backup in the settings.
      if (outcome.status === "ran") this.deps.changes.publish(["settings"]);
      return outcome;
    } catch (e) {
      if (e instanceof HttpError) return { status: "skipped", message: e.message };
      return { status: "failed", message: e instanceof Error ? e.message : String(e) };
    }
  }

  private resolve(file: string): string {
    if (!isAbsolute(file) && !isBareName(file)) throw new HttpError(error(400, "BAD_REQUEST", "file ist ein Dateiname aus dem Backup-Ordner oder ein absoluter Pfad."));
    const path = isAbsolute(file) ? file : join(this.folder, file);
    if (!existsSync(path) || !statSync(path).isFile()) throw new HttpError(error(404, "NOT_FOUND", `Das Backup ${file} gibt es nicht.`));
    return path;
  }

  /** The app's check of the backup and its password, which stages it; what it refuses comes back as 422. */
  private async stage(zip: string, password: string | null): Promise<void> {
    try {
      await this.deps.host.call("stage_restore", { sourceZip: zip, sections: null, password });
    } catch (e) {
      throw new HttpError(error(422, "BACKUP_REJECTED", e instanceof Error ? e.message : String(e)));
    }
  }

  /**
   * Replaces the data set with a backup. The calls in flight finish first and new ones are answered 503
   * `RESTORING` until it is done, so no device can stage or discard a restore of its own meanwhile. The
   * backup is checked and brought to the current schema before anything is touched; then the present
   * data set is saved as `pre-restore-<time>.zip`, the database is closed, replaced (its predecessor stays
   * as `zettel.db.bak`) and opened again.
   */
  async restore(file: string, password: string | null): Promise<RestoreReport> {
    const zip = this.resolve(file);
    if (this.restoring) throw new HttpError(error(409, "RESTORING", "Es läuft schon eine Wiederherstellung."));
    this.restoring = true;
    try {
      const report = await this.deps.database.replace(() => this.replaceDataSet(zip, file, password));
      this.deps.changes.publish(CHANGE_TOPICS);
      this.deps.log(`Backup wiederhergestellt: ${file} (vorher gesichert als ${report.safetyBackup}).`);
      return report;
    } finally {
      this.restoring = false;
    }
  }

  /** The restore itself, with every other call held off; the request marker lives exactly as long as it may finish on a restart. */
  private async replaceDataSet(zip: string, file: string, password: string | null): Promise<RestoreReport> {
    const { database, launcher, state, root, now } = this.deps;
    forgetRestoreRequest(state);
    await this.stage(zip, password);
    try {
      await migrateDatabase(launcher, join(state, PENDING_DIR, STAGED_DATABASE));
      const safetyBackup = await writeSafetyBackup("pre-restore", new Date(now()));
      writeFileSync(requestFile(state), JSON.stringify({ safetyBackup }));
      database.disconnect();
      const { applied, warnings } = await applyRestore(launcher, root);
      if (!applied) throw new Error("Die vorbereitete Wiederherstellung war nicht mehr da; der Datenbestand ist unverändert.");
      return { restored: file, safetyBackup, warnings };
    } catch (e) {
      await this.deps.host.call("discard_pending_restore", {}).catch(() => undefined);
      if (e instanceof HttpError) throw e;
      throw new HttpError(error(500, "RESTORE_FAILED", `Die Wiederherstellung ist fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`));
    } finally {
      forgetRestoreRequest(state);
    }
  }
}

export type AutoBackupSchedule = { stop(): Promise<void> };

/** Looks every `everyMs` (and once now) whether the automatic backup is due, and logs what it did. */
export function scheduleAutoBackups(service: BackupService, everyMs: number, log: Log): AutoBackupSchedule {
  let running: Promise<void> = Promise.resolve();
  const tick = () => {
    running = running.then(async () => {
      const { status, message } = await service.autoBackup();
      if (status !== "skipped") log(`Auto-Backup: ${message}`);
    });
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
