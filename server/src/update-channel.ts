/**
 * The server's side of the self-update (`docs/server-updates.md`, 3). The updater runs in a container without a network, so the
 * two never speak; this is everything the server does with the two volumes:
 * - **Asking** (`install`): checks that an update may start, verifies the signed feed, and writes it with the request into
 *   `/update/request`.
 * - **Answering**: when the updater's journal says `draining` for a run from this version, it prepares (`update-prepare`: backup,
 *   snapshot, database closed) and writes its word into `server-status.json`, fresh as long as it is held.
 * - **The new version is locked** until the updater has written `done`: devices get 503 UPDATING (the server is healthy, so
 *   the update can finish), because a rollback would orphan what they did meanwhile.
 * - **Recording** what happened (completed, rolled back, failed) in the event log, once per run, and pruning the update backups.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "./atomic-file";
import { readStateFile } from "./admin-web/state-file";
import { recordEvent } from "./admin-web/audit";
import type { ApiContext, Doer } from "./api-kit";
import { error, HttpError } from "./reply";
import { acceptFeed } from "./update-agent/feed";
import { isActive, isHandled, mayStartRun, readJournal, type Journal, type Run } from "./update-agent/journal";
import {
  ageMs, AGENT_FILE, COMPOSE_REVISION, FEED_FILE, HEARTBEAT_FRESH_MS, isRunId, parseAgentBeat, REQUEST_FILE, SERVER_STATUS_FILE, SIGNATURE_FILE, UPDATE_PROTOCOL, type AgentBeat,
} from "./update-agent/protocol";
import { readFixedFile } from "./update-agent/safe-read";
import { builtInTrust, type UpdateTrust } from "./update-agent/update-trust";
import type { FeedSource, SignedFeed } from "./update-feed-source";
import { type UpdatePreparer } from "./update-prepare";

/** How often the server looks at the journal: the updater waits for its answer while a run is draining. */
export const CHANNEL_POLL_MS = 2_000;
/** How long a request counts as waiting for the updater (it looks every few seconds); the page gives up on it at the same time (`PICKUP_TIMEOUT_MS`). */
export const REQUEST_PICKUP_MS = 120_000;

/** The control channel's doer: what the command line does is recorded as `cli`. */
const UPDATER: Doer = { via: "cli", address: "127.0.0.1" };
const RUNS_FILE = "update-runs.json";
/** Phases of a run towards this version in which it is not yet confirmed. */
/** The phases of a run in which the new server is not to serve devices: the updater has not confirmed it, or has given up and left the state to the admin (`failed`). */
const UNCONFIRMED_PHASES = ["switching", "verifying", "rolling-back", "failed"];

export type UpdateChannelOptions = {
  requestDir: string;
  statusDir: string;
  /** `state/`: where the last run the log has recorded is kept. */
  stateDir: string;
  feed: FeedSource;
  /** The key and repository the update is checked against; the one built into the server unless a test hands over its own. */
  trust?: UpdateTrust;
  pollMs?: number;
  /** How files of the status volume are opened (`SAFE_OPEN_FLAGS` unless a test says otherwise). */
  openFlags?: number | null;
};

export type InstallRequest = { version: string; doer: Doer; confirmFailed?: boolean; feed?: SignedFeed };
export type InstallAccepted = { runId: string; from: string; to: string };

/** What the administration shows of the updater and of the run it knows. */
export type UpdateRunSummary = {
  enabled: boolean;
  agent: (AgentBeat & { alive: boolean; compatible: boolean }) | null;
  run: Pick<Run, "runId" | "phase" | "from" | "to" | "step" | "error" | "startedAt" | "updatedAt"> | null;
  rejected: { runId: string; reason: string; at: string } | null;
  /** The request this server wrote and the updater has neither started nor refused yet: no other one is taken meanwhile. */
  pending: { runId: string; version: string; requestedAt: string } | null;
  /** The last run failed and the next one waits for the admin to confirm it. */
  needsConfirmation: boolean;
  /** A run is going and the updater does not report: it stopped in the middle (start it again; its journal carries the run on). */
  updaterMissing: boolean;
};

const refused = (status: number, code: string, message: string) => new HttpError(error(status, code, message));
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const messageOf = (e: unknown): string => (e instanceof HttpError ? ((e.reply.body as { error: { message: string } }).error.message) : e instanceof Error ? e.message : String(e));

export class UpdateChannel {
  private timer: NodeJS.Timeout | null = null;
  private update: UpdatePreparer | null = null;
  private ticking = false;
  /** The run whose drain this server has answered (or is answering), and the one it holds itself for. */
  private answered: string | null = null;
  private held: string | null = null;
  private preparing = false;
  private complained: string | null = null;
  /** One install at a time: the next waits for the one before it, then looks at the state it left. */
  private installs: Promise<unknown> = Promise.resolve();
  /** The request this server wrote last, for `describe` and to keep a second one from replacing it before the updater has read it. */
  private requested: { runId: string; version: string; at: number } | null = null;

  constructor(
    private readonly ctx: ApiContext,
    private readonly options: UpdateChannelOptions,
    private readonly version: string,
  ) {}

  /** Companion mode has no data set of its own to update; whether an updater is there is the heartbeat's to say. */
  get enabled(): boolean {
    return !this.ctx.companion;
  }

  private journal(): ReturnType<typeof readJournal> {
    return readJournal(this.options.statusDir, this.options.openFlags);
  }

  private agentBeat(): AgentBeat | null {
    const file = readFixedFile(this.options.statusDir, AGENT_FILE, { flags: this.options.openFlags });
    const beat = file.kind === "ok" ? parseAgentBeat(file.bytes) : null;
    return beat?.ok ? beat.value : null;
  }

  /** Whether the run is for this version as its new one and is not confirmed yet. */
  private awaitsConfirmation(run: Run | null | undefined): boolean {
    return run != null && run.to === this.version && UNCONFIRMED_PHASES.includes(run.phase);
  }

  /** Before the server listens: a start into a run that has not been confirmed keeps devices out until it is. */
  lockUnconfirmedRun(): void {
    const journal = this.journal();
    if (journal.ok && this.awaitsConfirmation(journal.value?.run)) {
      this.ctx.maintenance.holdUntilConfirmed();
      const failed = journal.value?.run?.phase === "failed";
      this.ctx.log(failed ? `Das Update auf ${this.version} ist fehlgeschlagen und das Zurückrollen auch: Geräte bleiben draußen, bis der Zustand von Hand geklärt ist.` : `Das Update auf ${this.version} ist noch nicht bestätigt: Geräte warten, bis der Updater es abschließt.`);
    }
  }

  start(update: UpdatePreparer): void {
    this.update = update;
    this.timer = setInterval(() => void this.tick(), this.options.pollMs ?? CHANNEL_POLL_MS);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One look at the journal: answer a drain, keep or lift the lock, record what has ended. Never throws; the next look tries again. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const read = this.journal();
      if (!read.ok) return this.complainOnce(read.reason);
      const run = read.value?.run ?? null;
      this.syncLock(run);
      this.answerDrain(run);
      this.record(run);
    } catch (e) {
      this.ctx.log(`Der Update-Kanal ließ sich nicht abarbeiten: ${messageOf(e)}`);
    } finally {
      this.ticking = false;
    }
  }

  private complainOnce(reason: string): void {
    if (this.complained === reason) return;
    this.complained = reason;
    this.ctx.log(`Das Journal des Updaters ist nicht zu lesen: ${reason}`);
  }

  /** Lifts the lock once the updater has confirmed the run, or when the journal no longer speaks of this version. */
  private syncLock(run: Run | null): void {
    const { maintenance } = this.ctx;
    if (maintenance.awaitsConfirmation && !this.awaitsConfirmation(run)) {
      maintenance.confirm();
      this.ctx.log(`Das Update auf ${this.version} ist abgeschlossen oder abgelöst: Geräte werden wieder bedient.`);
    }
  }

  private answerDrain(run: Run | null): void {
    const { update } = this;
    if (update === null || run === null || run.phase !== "draining" || run.from !== this.version) return;
    if (this.answered === run.runId) {
      // The word that the server is held, renewed: the updater switches only on a fresh one.
      const { held, snapshot } = update.status();
      if (this.held === run.runId && held) this.writeStatus({ runId: run.runId, held: true, from: this.version, snapshot, error: null });
      return;
    }
    if (this.ctx.maintenance.active) return;
    this.answered = run.runId;
    void this.prepareFor(update, run);
  }

  private async prepareFor(update: UpdatePreparer, run: Run): Promise<void> {
    this.preparing = true;
    try {
      const prepared = await update.prepare(run.to, UPDATER, { announced: true });
      this.held = run.runId;
      this.writeStatus({ runId: run.runId, held: true, from: prepared.from, snapshot: prepared.snapshot, error: null });
    } catch (e) {
      this.writeStatus({ runId: run.runId, held: false, from: null, snapshot: null, error: messageOf(e) });
    } finally {
      this.preparing = false;
    }
  }

  private writeStatus(status: { runId: string; held: boolean; from: string | null; snapshot: string | null; error: string | null }): void {
    try {
      writeJsonAtomic(join(this.options.requestDir, SERVER_STATUS_FILE), { ...status, at: new Date(this.ctx.now()).toISOString() });
    } catch (e) {
      this.ctx.log(`${SERVER_STATUS_FILE} ließ sich nicht schreiben: ${messageOf(e)}`);
    }
  }

  // ---- what ended -----------------------------------------------------------------------------------------------------

  private lastRecorded(): string | null {
    try {
      const text = readStateFile(join(this.options.stateDir, RUNS_FILE));
      const { lastRecordedRun } = text === null ? { lastRecordedRun: null } : (JSON.parse(text) as { lastRecordedRun?: unknown });
      return isRunId(lastRecordedRun) ? lastRecordedRun : null;
    } catch {
      return null;
    }
  }

  /** The event of a run that has ended, once: by the server that ended up running (the new one for `done`, the old one otherwise). */
  private record(run: Run | null): void {
    if (run === null || isActive(run.phase) || this.lastRecorded() === run.runId) return;
    const { from, to } = run;
    if (run.phase === "done" && to === this.version) {
      recordEvent(this.ctx, { action: "update-completed", detail: { from, to }, ...UPDATER });
      this.ctx.backups?.pruneUpdateBackups();
    } else if (run.phase === "rolled-back" && from === this.version) {
      recordEvent(this.ctx, { action: "update-rolled-back", detail: { from, to }, ...UPDATER });
    } else if ((run.phase === "failed" || run.phase === "aborted") && from === this.version) {
      recordEvent(this.ctx, { action: "update-failed", detail: { from, to, phase: run.phase }, ...UPDATER });
    } else return;
    writeJsonAtomic(join(this.options.stateDir, RUNS_FILE), { version: 1, lastRecordedRun: run.runId });
  }

  // ---- asking ------------------------------------------------------------------------------------------------------------

  describe(): UpdateRunSummary {
    const beat = this.agentBeat();
    const read = this.journal();
    const journal: Journal | null = read.ok ? read.value : null;
    const run = journal?.run ?? null;
    return {
      enabled: this.enabled,
      agent: beat && { ...beat, alive: ageMs(beat.at, this.ctx.now()) < HEARTBEAT_FRESH_MS, compatible: beat.protocol === UPDATE_PROTOCOL && beat.composeRevision === COMPOSE_REVISION },
      run: run && { runId: run.runId, phase: run.phase, from: run.from, to: run.to, step: run.step, error: run.error, startedAt: run.startedAt, updatedAt: run.updatedAt },
      rejected: journal?.rejected ? { runId: journal.rejected.runId, reason: journal.rejected.reason, at: journal.rejected.at } : null,
      pending: this.pendingRequest(journal),
      needsConfirmation: run?.phase === "failed",
      updaterMissing: run !== null && isActive(run.phase) && !(beat && ageMs(beat.at, this.ctx.now()) < HEARTBEAT_FRESH_MS),
    };
  }

  private pendingRequest(journal: Journal | null): UpdateRunSummary["pending"] {
    const { requested } = this;
    // The file is the request: when the volume was emptied, nothing waits for the updater any more.
    if (requested === null || this.ctx.now() - requested.at >= REQUEST_PICKUP_MS || !existsSync(join(this.options.requestDir, REQUEST_FILE))) return null;
    if (journal !== null && (journal.run?.runId === requested.runId || isHandled(journal, requested.runId))) return null;
    return { runId: requested.runId, version: requested.version, requestedAt: new Date(requested.at).toISOString() };
  }

  /** The updater's heartbeat must be fresh and of a protocol and compose file this server knows. */
  private requireUpdater(): void {
    const beat = this.agentBeat();
    if (beat === null || ageMs(beat.at, this.ctx.now()) >= HEARTBEAT_FRESH_MS) {
      throw refused(409, "UPDATER_MISSING", "Der Updater läuft nicht (kein aktueller Herzschlag). Ohne ihn lässt sich nichts aktualisieren: Das Profil selbst-update der Compose-Datei starten.");
    }
    if (beat.protocol !== UPDATE_PROTOCOL) throw refused(409, "UPDATER_MISMATCH", `Der Updater spricht das Protokoll ${beat.protocol}, dieser Server ${UPDATE_PROTOCOL}.`);
    if (beat.composeRevision !== COMPOSE_REVISION) {
      throw refused(409, "COMPOSE_OUTDATED", `Die Compose-Datei hat die Revision ${beat.composeRevision}, gebraucht wird ${COMPOSE_REVISION}: die Compose-Datei des Releases einsetzen.`);
    }
  }

  private requirePossible(): Journal {
    const { ctx } = this;
    if (!this.enabled || this.update === null) throw refused(409, "SELF_UPDATE_OFF", "Im Begleitbetrieb aktualisiert sich der Server nicht selbst.");
    if (ctx.setup.state !== "done") throw refused(409, "SETUP_OPEN", "Die Einrichtung ist noch nicht abgeschlossen. Danach lässt sich der Server aktualisieren.");
    if (ctx.backupUpload?.busy || ctx.backups?.restoring) throw refused(409, "IMPORT_BUSY", "Ein Backup wird gerade hochgeladen, eingespielt oder wiederhergestellt. Danach lässt sich der Server aktualisieren.");
    if (ctx.maintenance.active || this.preparing) throw refused(409, "UPDATE_RUNNING", "Der Server ist schon für ein Update vorbereitet oder wartet auf dessen Abschluss.");
    this.requireUpdater();
    const read = this.journal();
    if (!read.ok) throw refused(409, "JOURNAL_UNREADABLE", `Das Journal des Updaters ist nicht zu lesen: ${read.reason}`);
    const journal = read.value ?? { version: 1, run: null, runs: [], rejected: null };
    if (this.pendingRequest(journal) !== null) throw refused(409, "UPDATE_RUNNING", "Ein Update ist schon angefordert: Der Updater nimmt es in wenigen Sekunden auf.");
    return journal;
  }

  /** What has to hold for a request to be written; asked at the start and again after everything that was awaited. */
  private admit(confirmFailed: boolean): string | null {
    const journal = this.requirePossible();
    const failed = journal.run?.phase === "failed" ? journal.run.runId : null;
    const may = mayStartRun(journal, confirmFailed ? failed : null, this.ctx.now());
    if (!may.ok) throw refused(409, "UPDATE_BLOCKED", may.reason);
    return failed;
  }

  /** Asks the updater for the update to `version`; the updater checks everything once more and runs it. */
  install(request: InstallRequest): Promise<InstallAccepted> {
    const turn = this.installs.then(() => this.requestInstall(request));
    this.installs = turn.catch(() => undefined);
    return turn;
  }

  private async requestInstall({ version, doer, confirmFailed = false, feed: given }: InstallRequest): Promise<InstallAccepted> {
    const { ctx } = this;
    this.admit(confirmFailed);
    const feed = given ?? (await this.options.feed.latest());
    if (feed === null) throw refused(409, "FEED_UNAVAILABLE", this.options.feed.unavailableReason());
    const accepted = acceptFeed({ json: feed.json, signature: feed.signature, runningVersion: this.version, composeRevision: COMPOSE_REVISION, trust: this.options.trust ?? builtInTrust(), requestedVersion: version });
    if (!accepted.ok) throw refused(409, "UPDATE_REJECTED", accepted.reason);
    await this.update!.checkRoom();
    // The journal, the heartbeat and the maintenance can have changed while the feed and the room were awaited.
    const failed = this.admit(confirmFailed);

    const runId = randomBytes(16).toString("hex");
    const { requestDir } = this.options;
    // The request comes last: the updater acts on it, and finds the feed it names complete.
    writeFileAtomic(join(requestDir, FEED_FILE), feed.json);
    writeFileAtomic(join(requestDir, SIGNATURE_FILE), feed.signature);
    writeJsonAtomic(join(requestDir, REQUEST_FILE), { protocol: UPDATE_PROTOCOL, runId, version: accepted.value.version, feedSha256: sha256(feed.json), confirmFailed: confirmFailed ? failed : null });
    this.requested = { runId, version: accepted.value.version, at: ctx.now() };
    recordEvent(ctx, { action: "update-requested", detail: { from: this.version, to: accepted.value.version }, ...doer });
    return { runId, from: this.version, to: accepted.value.version };
  }
}
