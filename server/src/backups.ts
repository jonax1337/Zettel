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
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { maybeRunAutoBackup, type AutoBackupOutcome } from "$lib/utils/auto-backup";
import { writeSafetyBackup } from "$lib/utils/backup";
import type { ServerDatabase } from "./database";
import type { Log } from "./log";
import { error, HttpError } from "./reply";
import { applyRestore, migrateDatabase, type HostLauncher, type HostProcess } from "./zettel-host";

/** The app's folder names, from `backup.rs`: where a staged restore lies in `state/`. */
const PENDING_DIR = "pending_restore";
export const PENDING_MARKER = "RESTORE_PENDING";
const STAGED_DATABASE = "zettel.db";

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
      return await database.core.exclusive(() => maybeRunAutoBackup({ now, fallbackIntervalDays: DEFAULT_AUTO_BACKUP_DAYS }));
    } catch (e) {
      if (e instanceof HttpError) return { status: "skipped", message: "Eine Wiederherstellung läuft." };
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
   * Replaces the data set with a backup. The backup is checked and brought to the current schema before
   * anything is touched; then the calls in flight finish, new ones are answered 503 `RESTORING`, the
   * present data set is saved as `pre-restore-<time>.zip`, the database is closed, replaced (its
   * predecessor stays as `zettel.db.bak`) and opened again.
   */
  async restore(file: string, password: string | null): Promise<RestoreReport> {
    const { database, launcher, state, root, now, log } = this.deps;
    const zip = this.resolve(file);
    if (this.restoring) throw new HttpError(error(409, "RESTORING", "Es läuft schon eine Wiederherstellung."));
    this.restoring = true;
    try {
      await this.stage(zip, password);
      try {
        await migrateDatabase(launcher, join(state, PENDING_DIR, STAGED_DATABASE));
        const report = await database.replace(async () => {
          const safetyBackup = await writeSafetyBackup("pre-restore", new Date(now()));
          database.disconnect();
          const { warnings } = await applyRestore(launcher, root);
          return { restored: file, safetyBackup, warnings };
        });
        log(`Backup wiederhergestellt: ${file} (vorher gesichert als ${report.safetyBackup}).`);
        return report;
      } catch (e) {
        await this.deps.host.call("discard_pending_restore", {}).catch(() => undefined);
        if (e instanceof HttpError) throw e;
        throw new HttpError(error(500, "RESTORE_FAILED", `Die Wiederherstellung ist fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`));
      }
    } finally {
      this.restoring = false;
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
