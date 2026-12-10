/**
 * The updater (`zettel-server update-agent`, the service `selbst-update`): turns a request of the server into an update of its
 * container, `docs/server-updates.md`, 3. It runs as root with the Docker socket and no network, so it trusts nothing: it reads
 * fixed files of the request volume (`safe-read.ts`), checks the signed feed itself (`feed.ts`) and writes only the journal, its
 * heartbeat and the two lines of `.env` it owns.
 *
 * Phases (`journal.ts`): requested, pulled, draining, switching, verifying, done; rolling-back, rolled-back, failed, aborted.
 * Every one can be done a second time: a restarted updater reads the journal and carries on where the run stood.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic, writeJsonAtomic, type AtomicWriteOptions, type FileOwner } from "../atomic-file";
import type { Docker } from "./docker";
import { rewriteEnv, type ImageChoice } from "./env-file";
import { acceptFeed } from "./feed";
import { emptyJournal, isActive, isHandled, mayStartRun, readJournal, writeJournal, type Journal, type Phase, type Run } from "./journal";
import {
  AGENT_FILE, ageMs, FEED_FILE, parseRequest, parseServerStatus, plain, REQUEST_FILE, SERVER_STATUS_FILE, SERVER_STATUS_FRESH_MS, SIGNATURE_FILE, UPDATE_PROTOCOL,
} from "./protocol";
import { readFixedFile } from "./safe-read";
import type { UpdateTrust } from "./update-trust";
import { compareVersions } from "./versions";

export type AgentTiming = {
  /** How often the updater looks for a request, and for the answer of the server while it waits. */
  pollMs: number;
  /** How long the server has to prepare (the backup of a large data set takes minutes) before the run is aborted. */
  drainWaitMs: number;
  /** How long a started server has to be seen healthy after `up --wait` came back. */
  verifyMs: number;
  /** The `--wait-timeout` of Compose for the new server: the migration of a large database comes first. */
  startWaitSeconds: number;
  /** The waits between the attempts of a step of the way back (a Docker that hiccups): one more attempt than there are waits, then the run is `failed`. */
  rollbackBackoffMs: number[];
};

export const DEFAULT_TIMING: AgentTiming = { pollMs: 5_000, drainWaitMs: 30 * 60_000, verifyMs: 60_000, startWaitSeconds: 900, rollbackBackoffMs: [5_000, 15_000] };

export type AgentDeps = {
  requestDir: string;
  statusDir: string;
  /** The project folder as this container sees it (`/projekt`). */
  projectDir: string;
  docker: Docker;
  trust: UpdateTrust;
  /** The version of the image this updater runs from. */
  ownVersion: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  newRunId: () => string;
  log: (line: string) => void;
  timing?: AgentTiming;
  /** How files of the request volume are opened (`SAFE_OPEN_FLAGS` unless a test says otherwise). */
  openFlags?: number | null;
  /** `fchownSync` unless a test says otherwise: `.env` keeps the owner it had. */
  chown?: AtomicWriteOptions["chown"];
};

/** The files Compose adds to `compose.yml` on its own; the updater names `compose.yml` and would leave them out. */
const OVERRIDE_FILES = ["compose.override.yml", "compose.override.yaml", "docker-compose.override.yml", "docker-compose.override.yaml"];
const COMPOSE_FILE_VARIABLE = /^\s*(?:export\s+)?COMPOSE_FILE\s*=/m;

const COMPOSE_REVISION_LINE = /^x-zettel-compose:\s*(\d+)\s*$/m;
const FALLBACK_ENV_MODE = 0o600;

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
/** The text of an error for the journal and the log: what Docker or a registry says is somebody else's text. */
const messageOf = (e: unknown): string => plain(e instanceof Error ? e.message : String(e)) ?? "";

export class UpdateAgent {
  private readonly timing: AgentTiming;

  constructor(private readonly deps: AgentDeps) {
    this.timing = deps.timing ?? DEFAULT_TIMING;
  }

  private get iso(): string {
    return new Date(this.deps.now()).toISOString();
  }

  private readRequestFile(name: string) {
    return readFixedFile(this.deps.requestDir, name, { flags: this.deps.openFlags });
  }

  /** The compose revision the project's file declares (0 when it has none): the heartbeat tells the server, and the feed is checked against it. */
  composeRevision(): number {
    try {
      const match = COMPOSE_REVISION_LINE.exec(readFileSync(join(this.deps.projectDir, "compose.yml"), "utf8"));
      return match ? Number(match[1]) : 0;
    } catch {
      return 0;
    }
  }

  /** What the server reads to know that an updater is there, and which one. */
  heartbeat(): void {
    writeJsonAtomic(join(this.deps.statusDir, AGENT_FILE), { protocol: UPDATE_PROTOCOL, composeRevision: this.composeRevision(), version: this.deps.ownVersion, at: this.iso }, 0o644);
  }

  /** One look: carry on the run the journal shows, hand over to a new updater, or take a request. */
  async tick(): Promise<void> {
    const read = readJournal(this.deps.statusDir, this.deps.openFlags);
    if (!read.ok) {
      this.deps.log(`Der Updater lässt die Finger vom Journal: ${read.reason}`);
      return;
    }
    const journal = read.value ?? emptyJournal();
    const { run } = journal;
    if (run && isActive(run.phase)) await this.carryOn(journal, true);
    else if (run?.phase === "done" && run.handoff === "pending") await this.handOver(journal);
    else if (run?.handoff === "started") this.save(journal, { handoff: "none" });
    else await this.takeRequest(journal);
  }

  // ---- the request -------------------------------------------------------------------------------------------------

  private async takeRequest(journal: Journal): Promise<void> {
    const request = this.readRequestFile(REQUEST_FILE);
    if (request.kind === "missing") return;
    if (request.kind === "refused") return this.deps.log(`Die Anfrage wird nicht gelesen: ${plain(request.reason)}`);
    const parsed = parseRequest(request.bytes);
    if (!parsed.ok) return this.deps.log(`Die Anfrage wird nicht gelesen: ${plain(parsed.reason)}`);
    const { runId, version, feedSha256, confirmFailed } = parsed.value;
    if (isHandled(journal, runId)) return;

    const feed = this.readRequestFile(FEED_FILE);
    const signature = this.readRequestFile(SIGNATURE_FILE);
    if (feed.kind === "missing" || signature.kind === "missing") return;
    if (feed.kind === "refused") return this.reject(journal, runId, feed.reason);
    if (signature.kind === "refused") return this.reject(journal, runId, signature.reason);
    // The server writes the feed first and the request last: files that do not belong together are one that is still being written.
    if (sha256(feed.bytes) !== feedSha256) return;

    const may = mayStartRun(journal, confirmFailed, this.deps.now());
    if (!may.ok) return this.reject(journal, runId, may.reason);
    let running: string;
    try {
      running = await this.deps.docker.runningVersion();
    } catch (e) {
      return this.reject(journal, runId, `Die laufende Version ist nicht zu bestimmen: ${messageOf(e)}`);
    }
    const accepted = acceptFeed({ json: feed.bytes, signature: signature.bytes.toString("utf8"), runningVersion: running, composeRevision: this.composeRevision(), trust: this.deps.trust, requestedVersion: version });
    if (!accepted.ok) return this.reject(journal, runId, accepted.reason);
    const problem = this.projectProblem();
    if (problem !== null) return this.reject(journal, runId, problem);

    const at = this.iso;
    const run: Run = {
      runId, phase: "requested", from: running, to: accepted.value.version, digest: accepted.value.digest, reference: accepted.value.reference,
      previous: null, step: null, startedAt: at, updatedAt: at, error: null, handoff: "none",
    };
    const started: Journal = { ...journal, run, runs: [...journal.runs, { runId, startedAt: at }].slice(-20) };
    writeJournal(this.deps.statusDir, started);
    this.deps.log(`Update ${running} auf ${run.to} beginnt (Lauf ${runId}).`);
    await this.carryOn(started, false);
  }

  private reject(journal: Journal, runId: string, reason: string): void {
    const text = plain(reason) ?? "";
    this.deps.log(`Update abgelehnt: ${text}`);
    writeJournal(this.deps.statusDir, { ...journal, rejected: { runId, reason: text, at: this.iso } });
  }

  /**
   * What in the project folder the updater would silently drop: it names `compose.yml` and `.env` itself, so an override file or a
   * `COMPOSE_FILE` in `.env` (which a `docker compose up` by hand honours) would be left out of the container it makes. Refused, with the reason.
   */
  private projectProblem(): string | null {
    const override = OVERRIDE_FILES.find((name) => existsSync(join(this.deps.projectDir, name)));
    if (override) {
      return `Im Projektordner liegt ${override}. Der Updater arbeitet nur mit compose.yml und würde ihren Inhalt weglassen: Übernimm ihn in die compose.yml oder entferne die Datei, dann geht das Update.`;
    }
    if (COMPOSE_FILE_VARIABLE.test(this.readEnv())) {
      return "Die .env setzt COMPOSE_FILE. Der Updater arbeitet nur mit compose.yml und würde die anderen Dateien weglassen: Nimm die Zeile aus der .env oder führe die Dateien in der compose.yml zusammen, dann geht das Update.";
    }
    return null;
  }

  // ---- the run ------------------------------------------------------------------------------------------------------

  /** Writes the run with `patch` and the time, and answers the journal as it is now. */
  private save(journal: Journal, patch: Partial<Run>): Journal {
    const next: Journal = { ...journal, run: { ...journal.run!, ...patch, updatedAt: this.iso } };
    writeJournal(this.deps.statusDir, next);
    return next;
  }

  private async carryOn(start: Journal, resumed: boolean): Promise<void> {
    let journal = start;
    let first = resumed;
    while (journal.run && isActive(journal.run.phase)) {
      const phase = journal.run.phase;
      try {
        journal = await this.step(journal, first);
      } catch (e) {
        journal = await this.fail(journal, phase, e);
      }
      first = false;
    }
    if (journal.run?.phase === "done" && journal.run.handoff === "pending") await this.handOver(journal);
  }

  private step(journal: Journal, resumed: boolean): Promise<Journal> {
    switch (journal.run!.phase) {
      case "requested":
        return this.pull(journal);
      case "pulled":
        return Promise.resolve(this.save(journal, { phase: "draining" }));
      case "draining":
        return this.waitForServer(journal, resumed);
      case "switching":
        return this.switchOver(journal);
      case "verifying":
        return this.verify(journal);
      case "rolling-back":
        return this.rollBack(journal);
      default:
        throw new Error(`Die Phase ${journal.run!.phase} ist abgeschlossen.`);
    }
  }

  /** Where a step that threw leads: before the server was touched the run ends, once it was held the server starts again, once it was switched the way back is taken. */
  private async fail(journal: Journal, phase: Phase, e: unknown): Promise<Journal> {
    const error = messageOf(e);
    this.deps.log(`Update in Phase ${phase} gescheitert: ${error}`);
    if (phase === "requested" || phase === "pulled") return this.save(journal, { phase: "aborted", error });
    if (phase === "draining") return this.abortHeldServer(journal, error);
    if (phase === "rolling-back") return this.save(journal, { phase: "failed", error: `Das Zurückrollen ist gescheitert: ${error}` });
    return this.save(journal, { phase: "rolling-back", step: null, error });
  }

  private async pull(journal: Journal): Promise<Journal> {
    const { reference, to } = journal.run!;
    await this.deps.docker.pull(reference);
    const found = await this.deps.docker.imageVersion(reference);
    if (found !== to) return this.save(journal, { phase: "aborted", error: `Das gezogene Image trägt die Version ${found === "" ? "(keine)" : plain(found)}, der Feed nennt ${to}.` });
    return this.save(journal, { phase: "pulled" });
  }

  /** Asks the server to prepare (through its journal watcher) and waits for its word that it is held. */
  private async waitForServer(journal: Journal, resumed: boolean): Promise<Journal> {
    const { run } = journal;
    if (resumed) return this.abortHeldServer(journal, "Der Updater wurde während der Vorbereitung neu gestartet.");
    const deadline = Date.parse(run!.updatedAt) + this.timing.drainWaitMs;
    for (;;) {
      const answer = this.readRequestFile(SERVER_STATUS_FILE);
      const status = answer.kind === "ok" ? parseServerStatus(answer.bytes) : null;
      if (status?.ok && status.value.runId === run!.runId) {
        if (status.value.error !== null) return this.abortHeldServer(journal, `Der Server hat das Update nicht vorbereitet: ${status.value.error}`);
        if (status.value.held) {
          if (ageMs(status.value.at, this.deps.now()) > SERVER_STATUS_FRESH_MS) return this.abortHeldServer(journal, "Der Server meldet sich nicht mehr: ein Neustart bricht die Vorbereitung ab.");
          return this.save(journal, { phase: "switching", previous: await this.wayBack(run!) });
        }
      }
      if (this.deps.now() > deadline) return this.abortHeldServer(journal, "Der Server hat das Update nicht rechtzeitig vorbereitet.");
      await this.deps.sleep(this.timing.pollMs);
    }
  }

  /** The abort path: a held server starts again (the hold lives in memory only), its snapshot goes stale. */
  private async abortHeldServer(journal: Journal, reason: string): Promise<Journal> {
    let error = reason;
    try {
      await this.deps.docker.restartServer();
    } catch (e) {
      error = `${reason} Der Server ließ sich nicht neu starten: ${messageOf(e)}`;
    }
    return this.save(journal, { phase: "aborted", error });
  }

  /**
   * What the server was before: the version it runs and the digest of the image it runs from, as the daemon knows it (what `.env` says may
   * be a tag that has moved since, or nothing; none when the image has no digest in the repository).
   */
  private async wayBack(run: Run): Promise<ImageChoice> {
    return { version: run.from, digest: await this.deps.docker.runningDigest(this.deps.trust.repository) };
  }

  private envPath = () => join(this.deps.projectDir, ".env");

  private readEnv(): string {
    try {
      return readFileSync(this.envPath(), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw e;
    }
  }

  /** Writes the version and the digest of the image into `.env`, whole and atomic, the file's mode and owner kept (the updater is root, the file is the administrator's). */
  private writeImage(choice: ImageChoice): void {
    let mode = FALLBACK_ENV_MODE;
    let owner: FileOwner | undefined;
    try {
      const { mode: bits, uid, gid } = statSync(this.envPath());
      mode = bits & 0o777;
      owner = { uid, gid };
    } catch {
      // No .env yet: the new one is private and the updater's.
    }
    writeFileAtomic(this.envPath(), rewriteEnv(this.readEnv(), choice), mode, { owner, chown: this.deps.chown });
  }

  private async switchOver(journal: Journal): Promise<Journal> {
    const { run } = journal;
    if (run!.previous === null) throw new Error("Im Journal fehlt der Weg zurück.");
    this.writeImage({ version: run!.to, digest: run!.digest });
    await this.deps.docker.up(this.timing.startWaitSeconds);
    return this.save(journal, { phase: "verifying" });
  }

  /** The new server runs, is healthy and is the version the feed named. */
  private async verify(journal: Journal): Promise<Journal> {
    const { to } = journal.run!;
    const deadline = this.deps.now() + this.timing.verifyMs;
    for (;;) {
      const state = await this.deps.docker.inspectServer();
      if (state.running && state.health === "healthy" && state.version === to) {
        this.deps.log(`Update auf ${to} abgeschlossen.`);
        // Only an updater that is older than the server it just installed is replaced: an equal or a newer one stays.
        return this.save(journal, { phase: "done", error: null, handoff: compareVersions(to, this.deps.ownVersion) > 0 ? "pending" : "none" });
      }
      if (this.deps.now() > deadline) {
        throw new Error(`Der neue Server ist nicht gesund in Version ${to} (läuft: ${state.running}, Zustand: ${state.health ?? "unbekannt"}, Version: ${state.version ?? "unbekannt"}).`);
      }
      await this.deps.sleep(this.timing.pollMs);
    }
  }

  /** The way back, step by step; each step noted in the journal, so that none is done twice. */
  private async rollBack(journal: Journal): Promise<Journal> {
    const { run } = journal;
    const { docker } = this.deps;
    if (run!.previous === null) throw new Error("Im Journal fehlt der Weg zurück.");
    if (run!.step === null) {
      await this.withRetries("Das Stoppen des Servers", () => docker.stop());
      return this.save(journal, { step: "stopped" });
    }
    if (run!.step === "stopped") {
      this.writeImage(run!.previous);
      return this.save(journal, { step: "env" });
    }
    if (run!.step === "env") {
      await this.withRetries("Das Zurückspielen der Daten", () => docker.rollbackData());
      return this.save(journal, { step: "data" });
    }
    await this.withRetries("Der Start des alten Servers", () => docker.up(this.timing.startWaitSeconds));
    this.deps.log(`Update auf ${run!.to} zurückgerollt: der Server läuft wieder in ${run!.previous.version}.`);
    return this.save(journal, { phase: "rolled-back" });
  }

  /** A step of the way back, tried again after each wait of `rollbackBackoffMs` before the run is given up: a Docker that hiccups once should not cost the server. */
  private async withRetries<T>(what: string, action: () => Promise<T>): Promise<T> {
    const waits = this.timing.rollbackBackoffMs;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await action();
      } catch (e) {
        if (attempt >= waits.length) throw e;
        this.deps.log(`${what} ist gescheitert (Versuch ${attempt + 1} von ${waits.length + 1}): ${messageOf(e)}. Neuer Versuch in ${waits[attempt] / 1000} s.`);
        await this.deps.sleep(waits[attempt]);
      }
    }
  }

  /** A new updater takes the place of this one: started from outside, because recreating oneself dies in the middle. */
  private async handOver(journal: Journal): Promise<void> {
    const started = this.save(journal, { handoff: "started" });
    try {
      await this.deps.docker.startHandoff();
    } catch (e) {
      this.deps.log(`Der Updater konnte sich nicht ablösen lassen: ${messageOf(e)}`);
      this.save(started, { handoff: "none" });
    }
  }
}
