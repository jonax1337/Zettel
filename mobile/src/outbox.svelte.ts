import { nowUnix } from "$lib/utils/date";
import { errorMessage } from "$lib/utils/error-message";
import type { Op } from "./api";
import { call } from "./connection.svelte";

/** How a run of `send_outbox` ended (`SendReport` in `outbox.rs`). */
type SendReport = { sent: number; rejected: number; error: { code: string; message: string } | null; busy: boolean };

/** Seconds until the next try after one, two, … failed runs; the last value repeats. */
export const RETRY_DELAYS_SECONDS = [5, 15, 30, 60, 120, 300];

export function retryDelaySeconds(failedRuns: number): number {
  return RETRY_DELAYS_SECONDS[Math.min(Math.max(failedRuns, 1), RETRY_DELAYS_SECONDS.length) - 1];
}

/** Waiting, being sent or refused: what still needs the server or the user. */
export const isUnfinished = (op: Op) => op.state !== "sent";

/**
 * Whether the user may change or discard it: refused (the server recorded nothing), or waiting and
 * never sent. One that went out without a clear answer may be on the server already.
 */
export const isChangeable = (op: Op) => op.state === "rejected" || (op.state === "waiting" && !op.attempted);

/** Whether the user may drop it: anything not being sent right now. One that did arrive shows under Heute. */
export const isDiscardable = (op: Op) => op.state === "waiting" || op.state === "rejected";

/** An id for a new operation, in the server's form (32 hex digits); also outside a secure context. */
export function newOpId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Pause before asking again when another run was still busy and may have missed the newest. */
const BUSY_RETRY_MS = 1000;

/** Waiting or left "sending" by a run that failed to record its outcome: the next run sends it. */
const goesOutAgain = (op: Op) => op.state === "waiting" || op.state === "sending";

/** The notice for files the app found unreadable and set aside (`damaged_files`). */
export function damagedNotice(names: string[]): string | null {
  const what = [
    names.some((name) => name.startsWith("outbox.")) && "der Ausgangskorb",
    names.some((name) => name.startsWith("phone-timer.")) && "der Timer dieses Telefons",
  ].filter(Boolean);
  if (what.length === 0) return null;
  const listed = what.join(" und ");
  const subject = listed[0].toUpperCase() + listed.slice(1);
  const verb = what.length > 1 ? "waren" : "war";
  return `${subject} ${verb} beschädigt und ließ sich nicht lesen. Was darin wartete, ist verloren; bitte neu erfassen.`;
}

/**
 * The outbox as the app shows it. The app's Rust part keeps and sends it; this side decides when:
 * after each new operation, when the app comes to the foreground, when the network returns, and
 * after a failed run with a growing pause.
 */
class Outbox {
  ops = $state<Op[]>([]);
  /** Files set aside as unreadable, until the user has read the notice. */
  damaged = $state<string[]>([]);
  /** Why the last run stopped early while operations wait. */
  lastError = $state<string | null>(null);
  /** Unix seconds of the next automatic try, while one is planned. */
  retryAt = $state<number | null>(null);
  readonly unfinished = $derived(this.ops.filter(isUnfinished));
  private sentListeners = new Set<() => void>();
  private failedRuns = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private active = false;

  /** Runs `listener` after each run that sent something, so a page can read again; returns what stops it. */
  onSent(listener: () => void): () => void {
    this.sentListeners.add(listener);
    return () => {
      this.sentListeners.delete(listener);
    };
  }

  /** Starts sending for a paired phone; returns what stops it again. */
  start(): () => void {
    this.active = true;
    const sendNow = () => void this.send();
    const onVisible = () => {
      if (document.visibilityState === "visible") sendNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", sendNow);
    sendNow();
    return () => {
      this.active = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", sendNow);
      this.planRetry(null);
      this.ops = [];
      this.damaged = [];
      this.lastError = null;
      this.failedRuns = 0;
    };
  }

  async load() {
    // In turn: reading the outbox may set an unreadable file aside, which the notice then names.
    this.ops = await call<Op[]>("outbox");
    this.damaged = await call<string[]>("damaged_files");
  }

  /** Reads again without sending; a failure shows like that of a run. */
  async reload() {
    try {
      await this.load();
    } catch (error) {
      this.lastError = errorMessage(error);
    }
  }

  async dismissDamaged() {
    await call("drop_damaged_files");
    this.damaged = [];
  }

  async send() {
    if (!this.active) return;
    this.planRetry(null);
    let report: SendReport;
    try {
      report = await call<SendReport>("send_outbox");
    } catch (error) {
      report = { sent: 0, rejected: 0, error: { code: "", message: errorMessage(error) }, busy: false };
    }
    // Unpaired meanwhile: the outbox is gone, and so is the reason this run stopped.
    if (!this.active) return;
    // Unread, the outbox may hold what waits: a failed read is tried again like a failed run.
    let unread = false;
    try {
      await this.load();
    } catch (error) {
      unread = true;
      report.error ??= { code: "", message: errorMessage(error) };
    }
    if (report.busy) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => void this.send(), BUSY_RETRY_MS);
      return;
    }
    if (report.error && (unread || this.ops.some(goesOutAgain))) {
      this.failedRuns += 1;
      this.lastError = report.error.message;
      this.planRetry(retryDelaySeconds(this.failedRuns));
    } else {
      this.failedRuns = 0;
      this.lastError = null;
    }
    if (report.sent > 0) for (const listener of this.sentListeners) listener();
  }

  /** After a new or changed operation: shows it and sends at once. */
  async changed() {
    this.failedRuns = 0;
    await this.load();
    void this.send();
  }

  async discard(opId: string) {
    await call("discard_op", { opId });
    await this.load();
  }

  private planRetry(delaySeconds: number | null) {
    clearTimeout(this.retryTimer);
    this.retryAt = null;
    if (delaySeconds === null || !this.active) return;
    this.retryAt = nowUnix() + delaySeconds;
    this.retryTimer = setTimeout(() => void this.send(), delaySeconds * 1000);
  }
}

export const outbox = new Outbox();
