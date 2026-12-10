/**
 * What the server does before another version takes its place (`docs/server-updates.md`, 3): it stops serving devices,
 * writes the backup the update may not go without, closes its database and copies the database and `state/` raw (the way
 * back, `update-snapshot.ts`). The updater, a later part, asks for it through the control channel
 * (`zettel-server update-prepare`) and replaces the container afterwards; this file knows nothing of Docker.
 *
 * It ends in one of two states: the server as before (any failure; the maintenance mode is left, the database open), or
 * the server held in maintenance with its database closed, waiting to be stopped.
 */
import { recordEvent } from "./admin-web/audit";
import type { ApiContext, Doer } from "./api-kit";
import type { BackupInfo, BackupService } from "./backups";
import type { DataDir } from "./data-dir";
import type { ServerDatabase } from "./database";
import { error, HttpError } from "./reply";
import { sizeText } from "./mobile-write";
import { takeSnapshot } from "./update-snapshot";

/** Room left beside what the copies need: the backup is a ZIP of about the size it packs, plus the margin of the system. */
export const UPDATE_RESERVE_BYTES = 512 * 1024 ** 2;

/**
 * The free space an update needs: the backup (the database and the documents, 10 % more for a ZIP that does not shrink),
 * the raw copy of the database, and a reserve. `state/` is small and not counted.
 */
export const requiredUpdateBytes = (databaseBytes: number, documentsBytes: number): number =>
  Math.ceil((11 * (databaseBytes + documentsBytes)) / 10) + databaseBytes + UPDATE_RESERVE_BYTES;

/** How long the update waits for requests of devices that began before the maintenance mode, uploads for instance. */
export const DRAIN_TIMEOUT_MS = 30_000;

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?$/;
const VERSION_MAX_LENGTH = 64;

export const isVersion = (value: unknown): value is string => typeof value === "string" && value.length <= VERSION_MAX_LENGTH && SEMVER.test(value);

/** What the data set weighs and what the volume has left, in bytes; `documents` without the Backup folder. */
export type SpaceMeasure = { database: number; documents: number; free: number };

/** The answer of a prepared server, for the command line and the updater. */
export type UpdatePrepared = {
  from: string;
  to: string;
  /** The backup written before the update: a file of the Backup folder. */
  backup: Pick<BackupInfo, "name" | "size">;
  /** The folder with the raw copy of the database and `state/`. */
  snapshot: string;
};

export type UpdatePhase = "drain" | "backup" | "snapshot";

const refused = (status: number, code: string, message: string) => new HttpError(error(status, code, message));

/** The database to the last page into `zettel.db`: a WAL that cannot be emptied (a reader holds it) would be left out of the copy. */
function checkpointWal(database: ServerDatabase): void {
  const [row] = database.connection.prepare("PRAGMA wal_checkpoint(TRUNCATE)").all() as { busy: number }[];
  if (row.busy !== 0) throw new Error("Die Datenbank ließ sich nicht vollständig abschließen: ein anderer Prozess liest sie noch.");
}

export type UpdatePreparerDeps = {
  database: ServerDatabase;
  dir: DataDir;
  measure: () => Promise<SpaceMeasure>;
  /** How long to wait for requests of devices that are still running; `DRAIN_TIMEOUT_MS`, the tests shorten it. */
  drainTimeoutMs?: number;
};

/** Whether the server is held for an update, and for which: what the updater asks for before it stops the server. */
export type UpdateStatus = { held: true; from: string; to: string; snapshot: string } | { held: false; from: null; to: null; snapshot: null };

export class UpdatePreparer {
  private preparing = false;
  private prepared: UpdatePrepared | null = null;

  constructor(
    private readonly ctx: ApiContext,
    private readonly deps: UpdatePreparerDeps,
  ) {}

  /**
   * Prepares the server for the update to `to`; see the file's comment for how it ends. `announced`: the request of the update was
   * recorded in the event log already (by whoever asked for it, with their name), so it is not recorded again here.
   */
  async prepare(to: string, doer: Doer, { announced = false }: { announced?: boolean } = {}): Promise<UpdatePrepared> {
    const backups = this.checkPreconditions();
    this.preparing = true;
    try {
      await this.checkRoom();
      return await this.run(to, doer, backups, announced);
    } finally {
      this.preparing = false;
    }
  }

  /** Held after a successful `prepare`, until the process ends: the maintenance mode is not left on its own. */
  status(): UpdateStatus {
    return this.prepared === null ? { held: false, from: null, to: null, snapshot: null } : { held: true, from: this.prepared.from, to: this.prepared.to, snapshot: this.prepared.snapshot };
  }

  /** The backup service, once nothing speaks against an update. */
  private checkPreconditions(): BackupService {
    const { ctx } = this;
    const { backups } = ctx;
    if (ctx.maintenance.active || this.preparing) throw refused(409, "UPDATE_RUNNING", "Der Server ist schon für ein Update vorbereitet.");
    if (ctx.companion || backups === null) {
      throw refused(409, "COMPANION", "Im Begleitbetrieb gehören Datenbank und Dokumente der Desktop-App; der Server aktualisiert sich dort nicht selbst.");
    }
    if (ctx.setup.state !== "done") throw refused(409, "SETUP_OPEN", "Die Einrichtung ist noch nicht abgeschlossen. Danach lässt sich der Server aktualisieren.");
    this.checkNoImport(backups);
    return backups;
  }

  private checkNoImport(backups: BackupService): void {
    if (this.ctx.backupUpload?.busy || backups.restoring) {
      throw refused(409, "IMPORT_BUSY", "Ein Backup wird gerade hochgeladen, eingespielt oder wiederhergestellt. Danach lässt sich der Server aktualisieren.");
    }
  }

  /** Refuses with 409 `NO_ROOM` when the volume cannot hold the backup and the copy an update makes. */
  async checkRoom(): Promise<void> {
    const { database, documents, free } = await this.deps.measure();
    const required = requiredUpdateBytes(database, documents);
    if (free < required) {
      throw refused(409, "NO_ROOM", `Auf dem Server ist zu wenig Platz für das Update: Es braucht ${sizeText(required)} frei (Backup, Kopie der Datenbank und Reserve), er hat ${sizeText(free)}.`);
    }
  }

  private async run(to: string, doer: Doer, backups: BackupService, announced: boolean): Promise<UpdatePrepared> {
    const { ctx } = this;
    const { database, dir } = this.deps;
    const from = ctx.server.version;
    let phase: UpdatePhase = "drain";
    // The room check above waited: a restore or an upload may have started meanwhile, and would be answered 503 RESTORING by `retire`.
    this.checkNoImport(backups);
    ctx.maintenance.enter();
    if (!announced) recordEvent(ctx, { action: "update-requested", detail: { from, to }, ...doer });
    try {
      const retired = database.retire(async () => {
        if (!(await ctx.maintenance.drained(this.deps.drainTimeoutMs ?? DRAIN_TIMEOUT_MS))) {
          throw refused(409, "DEVICES_BUSY", "Geräte haben noch Anfragen offen, etwa einen Upload. Das Update lässt sich gleich noch einmal vorbereiten.");
        }
        phase = "backup";
        const backup = await backups.writeUpdateBackup(from);
        phase = "snapshot";
        checkpointWal(database);
        database.disconnect();
        const snapshot = takeSnapshot(dir, { from, to }, new Date(ctx.now()));
        return { from, to, backup: { name: backup.name, size: backup.size }, snapshot };
      });
      // After the hold is set, which `retire` does at once: a poll that is waiting should not hold its device for its whole time.
      ctx.changes.interrupt();
      const prepared = await retired;
      this.prepared = prepared;
      ctx.log(`Update auf ${to} vorbereitet: Backup ${prepared.backup.name}, Kopie in ${prepared.snapshot}. Der Server nimmt keine Anfragen von Geräten mehr an.`);
      return prepared;
    } catch (e) {
      ctx.maintenance.leave();
      recordEvent(ctx, { action: "update-failed", detail: { from, to, phase }, ...doer });
      if (e instanceof HttpError) throw e;
      throw new HttpError(error(500, "UPDATE_PREPARE_FAILED", `Das Update ließ sich nicht vorbereiten (${phase}): ${e instanceof Error ? e.message : String(e)}. Der Server läuft unverändert weiter.`));
    }
  }
}
