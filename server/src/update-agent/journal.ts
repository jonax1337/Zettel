/**
 * The updater's journal, `/update/status/journal.json`: where an update run is, so that a restarted updater carries on and the
 * server (which reads it, read-only) knows what is going on. One file, one writer, replaced as a whole.
 */
import { join } from "node:path";
import { writeJsonAtomic } from "../atomic-file";
import { DAY_MS, isDigest, isRunId, JOURNAL_FILE, MAX_RUNS_PER_DAY, parseObject, type Result } from "./protocol";
import { readFixedFile } from "./safe-read";
import type { ImageChoice } from "./env-file";
import { isStrictVersion } from "./versions";

export const PHASES = ["requested", "pulled", "draining", "switching", "verifying", "done", "rolling-back", "rolled-back", "failed", "aborted"] as const;
export type Phase = (typeof PHASES)[number];
/** A run in one of these is still going on: the updater carries it on after a restart, and no other run may begin. */
export const ACTIVE_PHASES: readonly Phase[] = ["requested", "pulled", "draining", "switching", "verifying", "rolling-back"];
export const isActive = (phase: Phase): boolean => ACTIVE_PHASES.includes(phase);

/** How far a rollback has come; each step is done once and noted, because a repeated one would undo what the next one made. */
export const ROLLBACK_STEPS = ["stopped", "env", "data"] as const;
export type RollbackStep = (typeof ROLLBACK_STEPS)[number];

export type Handoff = "none" | "pending" | "started";

export type Run = {
  runId: string;
  phase: Phase;
  from: string;
  to: string;
  digest: string;
  /** The image as Compose is given it: `<repository>:<version>@<digest>`. */
  reference: string;
  /** The way back, written before `.env` is touched. */
  previous: ImageChoice | null;
  step: RollbackStep | null;
  startedAt: string;
  updatedAt: string;
  error: string | null;
  handoff: Handoff;
};

export type Journal = {
  version: 1;
  run: Run | null;
  /** The runs that began, newest last: the limit per day counts them, and a request that is among them is never run twice. */
  runs: { runId: string; startedAt: string }[];
  /** The last request that was turned away; it started no run and counts nowhere. */
  rejected: { runId: string; reason: string; at: string } | null;
};

export const emptyJournal = (): Journal => ({ version: 1, run: null, runs: [], rejected: null });

const MAX_REFERENCE = 300;
const REFERENCE = /^[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}$/;
const isTime = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));
const text = (value: unknown, max = 500): string | null => (typeof value === "string" ? value.slice(0, max) : null);

function parseChoice(value: unknown): ImageChoice | null | undefined {
  if (value === null) return null;
  const choice = value as Partial<ImageChoice> | undefined;
  if (!choice || !isStrictVersion(choice.version) || (choice.digest !== null && !isDigest(choice.digest))) return undefined;
  return { version: choice.version, digest: choice.digest };
}

function parseRun(value: unknown): Run | undefined {
  const run = value as Record<string, unknown> | undefined;
  if (!run || typeof run !== "object") return undefined;
  const previous = parseChoice(run.previous ?? null);
  const phase = PHASES.find((candidate) => candidate === run.phase);
  const step = run.step === null || run.step === undefined ? null : ROLLBACK_STEPS.find((candidate) => candidate === run.step);
  const handoff = (["none", "pending", "started"] as const).find((candidate) => candidate === run.handoff);
  if (!isRunId(run.runId) || !phase || !isStrictVersion(run.from) || !isStrictVersion(run.to) || !isDigest(run.digest)) return undefined;
  if (typeof run.reference !== "string" || run.reference.length > MAX_REFERENCE || !REFERENCE.test(run.reference)) return undefined;
  if (previous === undefined || step === undefined || !handoff || !isTime(run.startedAt) || !isTime(run.updatedAt)) return undefined;
  return { runId: run.runId, phase, from: run.from, to: run.to, digest: run.digest, reference: run.reference, previous, step, startedAt: run.startedAt, updatedAt: run.updatedAt, error: text(run.error), handoff };
}

/** The journal in a file's bytes; anything that is not one is refused whole, and the updater does not guess at half of it. */
export function parseJournal(bytes: Buffer): Result<Journal> {
  const parsed = parseObject(bytes, JOURNAL_FILE);
  if (!parsed.ok) return parsed;
  const { version, run, runs, rejected } = parsed.value;
  const bad = (what: string): Result<never> => ({ ok: false, reason: `${JOURNAL_FILE}: ${what} stimmt nicht.` });
  if (version !== 1) return bad("die Version");
  const parsedRun = run === null ? null : parseRun(run);
  if (parsedRun === undefined) return bad("der Lauf");
  if (!Array.isArray(runs) || runs.length > 100) return bad("die Liste der Läufe");
  const list: Journal["runs"] = [];
  for (const entry of runs as { runId?: unknown; startedAt?: unknown }[]) {
    if (!isRunId(entry?.runId) || !isTime(entry.startedAt)) return bad("die Liste der Läufe");
    list.push({ runId: entry.runId, startedAt: entry.startedAt });
  }
  const turnedAway = rejected as { runId?: unknown; reason?: unknown; at?: unknown } | null;
  if (turnedAway !== null && (!isRunId(turnedAway?.runId) || typeof turnedAway.reason !== "string" || !isTime(turnedAway.at))) return bad("die abgewiesene Anfrage");
  return {
    ok: true,
    value: { version: 1, run: parsedRun, runs: list, rejected: turnedAway === null ? null : { runId: turnedAway.runId as string, reason: text(turnedAway.reason)!, at: turnedAway.at as string } },
  };
}

/** The journal of `directory`; `null` when there is none yet. A file that cannot be used is a refusal, not an empty journal. */
export function readJournal(directory: string, flags?: number | null): Result<Journal | null> {
  const file = readFixedFile(directory, JOURNAL_FILE, { flags });
  if (file.kind === "missing") return { ok: true, value: null };
  if (file.kind === "refused") return { ok: false, reason: file.reason };
  return parseJournal(file.bytes);
}

/** World-readable: the server (another user) reads it; only the updater writes it. */
const JOURNAL_MODE = 0o644;
export const writeJournal = (directory: string, journal: Journal): void => writeJsonAtomic(join(directory, JOURNAL_FILE), journal, JOURNAL_MODE);

const startedWithin = (journal: Journal, now: number): number => journal.runs.filter(({ startedAt }) => now - Date.parse(startedAt) < DAY_MS).length;

/** Whether the server's request `runId` has been dealt with already: it began a run or was turned away. */
export const isHandled = (journal: Journal, runId: string): boolean => journal.runs.some((run) => run.runId === runId) || journal.rejected?.runId === runId;

/**
 * The rules a new run has to meet besides the signed feed: none going on, a failed one confirmed by the admin (the request names
 * its `runId`), and no more than `MAX_RUNS_PER_DAY` in 24 hours.
 */
export function mayStartRun(journal: Journal, confirmFailed: string | null, now: number): Result<null> {
  const { run } = journal;
  if (run && isActive(run.phase)) return { ok: false, reason: "Ein anderes Update läuft noch." };
  if (run?.phase === "failed" && confirmFailed !== run.runId) {
    return { ok: false, reason: `Das letzte Update (${run.to}) ist fehlgeschlagen und noch nicht bestätigt: erst den Zustand des Servers prüfen und das Fehlschlagen in der Verwaltung bestätigen.` };
  }
  if (startedWithin(journal, now) >= MAX_RUNS_PER_DAY) return { ok: false, reason: `Es gab schon ${MAX_RUNS_PER_DAY} Updates in den letzten 24 Stunden; das nächste geht später.` };
  return { ok: true, value: null };
}
