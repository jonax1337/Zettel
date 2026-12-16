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
import { constants, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { copyFile, mkdir, open, realpath, type FileHandle } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { CHANGE_TOPICS } from "$lib/core/change-topics";
import type { CallQueue } from "$lib/db/driver-node";
import { INTEGRITY_PROBLEM_TEXT, verifyInvoiceChain, type IntegrityReport } from "$lib/db/seals";
import { maybeRunAutoBackup, type AutoBackupOutcome } from "$lib/utils/auto-backup";
import { backupTimestamp, writeSafetyBackup } from "$lib/utils/backup";
import type { ChangeFeed } from "./changes";
import { asServerCall } from "./core-host";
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

export type BackupKind = "auto" | "manual" | "pre-restore" | "pre-update" | "import" | "other";

export type BackupInfo = { name: string; kind: BackupKind; size: number; modified: string };

/** The app's integrity check (GoBD, `verifyInvoiceChain`) on the data set, or why it could not run. */
export type IntegrityCheck = IntegrityReport | { error: string };

export type RestoreReport = {
  /** The backup the data set was restored from. */
  restored: string;
  /** Its copy in the Backup folder, for a backup given by path or an upload, so that it is listed with the others. */
  kept: string | null;
  /** What the data set was before, as a backup: nothing is lost by a restore. */
  safetyBackup: string;
  /** The schema of the backup's database and the server's, which the restore brought it to. */
  schema: { backup: number; current: number };
  /** Files that could not be put back or that a row names but this server cannot reach (the database was restored all the same). */
  warnings: string[];
  integrity: IntegrityCheck;
};

/** The exit code of `zettel-server restore` when the data set was restored but its integrity check found errors or could not run. */
export const INTEGRITY_FINDINGS_EXIT_CODE = 2;

export const IMPORT_PREFIX = "import";
/** The backup an update is prepared with, `pre-update-<version>-<time>.zip`: no weekday slot, so the rotation of the automatic backup never replaces it. */
export const UPDATE_BACKUP_PREFIX = "pre-update-";
/** How many of these a finished update leaves: the one just made and the one before. */
export const KEPT_UPDATE_BACKUPS = 2;

/** Where the backups of a documents folder lie. */
export const backupFolder = (documents: string) => join(documents, "Backups");
/** The note on a backup read where it lies because its copy into the Backup folder failed. */
const copyFailed = (reason: string, given: string) =>
  `Das Backup ließ sich nicht in den Backup-Ordner kopieren (${reason}); es wird direkt von ${given} gelesen und nicht als ${IMPORT_PREFIX}-…zip aufbewahrt.`;

const kindOf = (name: string): BackupKind =>
  name.startsWith("auto-")
    ? "auto"
    : name.startsWith("manual-")
      ? "manual"
      : name.startsWith("pre-restore-")
        ? "pre-restore"
        : name.startsWith(UPDATE_BACKUP_PREFIX)
          ? "pre-update"
          : name.startsWith(`${IMPORT_PREFIX}-`)
            ? "import"
            : "other";

/** Runs the integrity check on the open data set; it only reads. */
export async function checkIntegrity(core: CallQueue): Promise<IntegrityCheck> {
  try {
    return await core.read(() => verifyInvoiceChain());
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const hasErrors = (check: IntegrityCheck) => "error" in check || check.problems.some((p) => p.severity === "error");

/** The exit code of a restore that went through: 0, or `INTEGRITY_FINDINGS_EXIT_CODE` when the check found errors or could not run. */
export const restoreExitCode = (report: RestoreReport) => (hasErrors(report.integrity) ? INTEGRITY_FINDINGS_EXIT_CODE : 0);

/** The integrity check as lines for the command line and the log. */
export function describeIntegrity(check: IntegrityCheck): string[] {
  if ("error" in check) return [`Integritätsprüfung nicht möglich: ${check.error}`];
  const { sealCount, sealedInvoiceCount, problems } = check;
  if (problems.length === 0) return [`Integritätsprüfung: ohne Befund (${sealCount} Siegel, ${sealedInvoiceCount} versiegelte Rechnungen).`];
  const errors = problems.filter((p) => p.severity === "error").length;
  return [
    `Integritätsprüfung: ${errors} Fehler, ${problems.length - errors} Hinweise.`,
    ...problems.map((p) =>
      p.kind === "chain_truncated" ? `  ${INTEGRITY_PROBLEM_TEXT[p.kind]}` : `  ${p.invoiceNumber ?? `Rechnung ${p.invoiceId}`}: ${INTEGRITY_PROBLEM_TEXT[p.kind]}`,
    ),
  ];
}

const schemaLine = ({ backup, current }: RestoreReport["schema"]) =>
  backup < current ? `Schema: Backup ${backup}, auf ${current} gebracht.` : `Schema: ${current}, aktuell.`;

/** What `zettel-server restore` prints when it is done, and what the setup page shows after an import. */
export function formatRestore({ restored, kept, safetyBackup, schema, warnings, integrity }: RestoreReport): string {
  return [
    `Wiederhergestellt: ${restored}`,
    ...(kept === null ? [] : [`Im Backup-Ordner abgelegt als: ${kept}`]),
    schemaLine(schema),
    `Der Stand davor liegt als Backup bereit: ${safetyBackup}`,
    ...warnings.map((w) => `Hinweis: ${w}`),
    ...describeIntegrity(integrity),
  ].join("\n");
}

/** A folder as the file system names it (links followed, Windows' case), or as given when it cannot be read. */
const canonical = (folder: string) => realpath(folder).catch(() => resolve(folder));

/** The schema a database file has, read without changing it. */
function schemaOf(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const [row] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
    return row.user_version;
  } finally {
    db.close();
  }
}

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
  private isRestoring = false;

  constructor(private readonly deps: BackupDeps) {}

  /** Whether a full restore is in progress, from the check of the backup to the end of its report. */
  get restoring(): boolean {
    return this.isRestoring;
  }

  private get folder(): string {
    return backupFolder(this.deps.documents);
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

  /**
   * A backup of the listing opened for a download: only a name the listing shows, which is never a path (a separator or
   * `..` is no listed name). Null for any other, and for a file that vanished meanwhile.
   */
  async openListed(name: string): Promise<{ handle: FileHandle; size: number } | null> {
    if (!this.list().some((backup) => backup.name === name)) return null;
    let handle: FileHandle;
    try {
      handle = await open(join(this.folder, name), "r");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
    try {
      return { handle, size: (await handle.stat()).size };
    } catch (e) {
      await handle.close();
      throw e;
    }
  }

  /** A backup now, as `manual-<time>.zip`: the app's safety backup, unencrypted. */
  async create(): Promise<BackupInfo> {
    const target = await this.deps.database.core.exclusive(() => asServerCall(() => writeSafetyBackup("manual", new Date(this.deps.now()))));
    return this.info(basename(target));
  }

  /**
   * The backup before an update, `pre-update-<from>-<time>.zip`. Written directly, not through the call queue: the caller
   * holds the database (`ServerDatabase.retire`), as a restore does for its safety backup.
   */
  async writeUpdateBackup(from: string): Promise<BackupInfo> {
    const target = await asServerCall(() => writeSafetyBackup(`${UPDATE_BACKUP_PREFIX}${from}`, new Date(this.deps.now())));
    return this.info(basename(target));
  }

  /** Removes the backups of updates beyond the `keep` newest, which a completed update calls; returns the names it removed. */
  pruneUpdateBackups(keep = KEPT_UPDATE_BACKUPS): string[] {
    const removed = this.list()
      .filter((backup) => backup.kind === "pre-update")
      .slice(keep)
      .map((backup) => backup.name);
    for (const name of removed) rmSync(join(this.folder, name), { force: true });
    return removed;
  }

  /** The automatic backup, if it is due: the app's own rule (`maybeRunAutoBackup`) on the server's clock. */
  async autoBackup(): Promise<AutoBackupOutcome> {
    const { database, now } = this.deps;
    try {
      const outcome = await database.core.exclusive(() => asServerCall(() => maybeRunAutoBackup({ nowMs: now(), fallbackIntervalDays: DEFAULT_AUTO_BACKUP_DAYS })));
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
  private async stage(zip: string, password: string | null, copyFailure: string | null): Promise<void> {
    try {
      await this.deps.host.call("stage_restore", { sourceZip: zip, sections: null, password }, "server");
    } catch (e) {
      const refusal = e instanceof Error ? e.message : String(e);
      const why = copyFailure === null ? "" : ` Die Kopie in den Backup-Ordner war vorher gescheitert (${copyFailure}); ohne sie liest zettel-host ein Backup nur aus dem Datenbestand des Servers.`;
      throw new HttpError(error(422, "BACKUP_REJECTED", refusal + why));
    }
  }

  /**
   * Replaces the data set with a backup. The calls in flight finish first and new ones are answered 503
   * `RESTORING` until it is done, so no device can stage or discard a restore of its own meanwhile. The
   * backup is checked and brought to the current schema before anything is touched; then the present
   * data set is saved as `pre-restore-<time>.zip`, the database is closed, replaced (its predecessor stays
   * as `zettel.db.bak`) and opened again.
   *
   * `ownsFile`: the file lies in the Backup folder as a copy made for this restore (an upload). Like the copy of a
   * backup given by path it is listed as its `kept`, and removed when the data set did not come from it.
   * `onKept` runs the moment the data set is replaced: from then on the file is the source of the current data and
   * stays, whatever fails afterwards.
   */
  async restore(file: string, password: string | null, { ownsFile = false, onKept }: { ownsFile?: boolean; onKept?: () => void } = {}): Promise<RestoreReport> {
    const given = this.resolve(file);
    if (this.isRestoring) throw new HttpError(error(409, "RESTORING", "Es läuft schon eine Wiederherstellung."));
    this.isRestoring = true;
    try {
      const { zip, kept, copyFailure } = await this.inBackupFolder(given, ownsFile);
      let replaced = false;
      let restored: Omit<RestoreReport, "kept" | "integrity">;
      try {
        restored = await this.deps.database.replace(async () => {
          const done = await this.replaceDataSet(zip, file, password, copyFailure);
          replaced = true;
          onKept?.();
          return done;
        });
      } catch (e) {
        // Only while the data set did not come from it: once it is replaced, the copy stays listed, also when
        // opening the database afterwards fails.
        if (kept !== null && !replaced) rmSync(join(this.folder, kept), { force: true });
        throw e;
      }
      this.deps.changes.publish(CHANGE_TOPICS);
      // After the replacement, not inside it: the data set is restored whatever the check finds.
      const integrity = await checkIntegrity(this.deps.database.core);
      const warnings = copyFailure === null ? restored.warnings : [copyFailed(copyFailure, given), ...restored.warnings];
      const report: RestoreReport = { ...restored, warnings, kept, integrity };
      this.deps.log(`Backup wiederhergestellt: ${file} (vorher gesichert als ${report.safetyBackup}).`);
      for (const line of describeIntegrity(integrity)) this.deps.log(line);
      return report;
    } finally {
      this.isRestoring = false;
    }
  }

  /**
   * The backup to restore as a file of the Backup folder. One given by path is copied there first, as
   * `import-<time>.zip`, so that the listing shows what the data set came from (a file of that name is never
   * replaced), and because `zettel-host` reads a backup only from the data set (`path_rules.rs`). A failed copy
   * (a full disk) is no refusal: the backup is then read where it is, which `zettel-host` allows inside the data
   * set only, and `copyFailure` says why. One that lies there already, under whatever path, is named by its place there
   * (and `kept` too when the caller owns it).
   */
  private async inBackupFolder(given: string, ownsFile: boolean): Promise<{ zip: string; kept: string | null; copyFailure: string | null }> {
    if ((await canonical(dirname(given))) === (await canonical(this.folder))) {
      return { zip: join(this.folder, basename(given)), kept: ownsFile ? basename(given) : null, copyFailure: null };
    }
    const name = `${IMPORT_PREFIX}-${backupTimestamp(new Date(this.deps.now()))}.zip`;
    try {
      await mkdir(this.folder, { recursive: true });
      await copyFile(given, join(this.folder, name), constants.COPYFILE_EXCL);
    } catch (e) {
      // A file that was there is not this copy's; a partial copy is.
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") rmSync(join(this.folder, name), { force: true });
      const copyFailure = e instanceof Error ? e.message : String(e);
      this.deps.log(`Warnung: ${copyFailed(copyFailure, given)}`);
      return { zip: given, kept: null, copyFailure };
    }
    return { zip: join(this.folder, name), kept: name, copyFailure: null };
  }

  /** The restore itself, with every other call held off; the request marker lives exactly as long as it may finish on a restart. */
  private async replaceDataSet(zip: string, file: string, password: string | null, copyFailure: string | null): Promise<Omit<RestoreReport, "kept" | "integrity">> {
    const { database, launcher, state, root, now } = this.deps;
    forgetRestoreRequest(state);
    await this.stage(zip, password, copyFailure);
    try {
      const staged = join(state, PENDING_DIR, STAGED_DATABASE);
      const backupSchema = schemaOf(staged);
      const { latest } = await migrateDatabase(launcher, staged);
      const safetyBackup = await asServerCall(() => writeSafetyBackup("pre-restore", new Date(now())));
      writeFileSync(requestFile(state), JSON.stringify({ safetyBackup }));
      database.disconnect();
      const { applied, warnings } = await applyRestore(launcher, root);
      if (!applied) throw new Error("Die vorbereitete Wiederherstellung war nicht mehr da; der Datenbestand ist unverändert.");
      return { restored: file, safetyBackup, schema: { backup: backupSchema, current: latest }, warnings };
    } catch (e) {
      await this.deps.host.call("discard_pending_restore", {}, "server").catch(() => undefined);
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
