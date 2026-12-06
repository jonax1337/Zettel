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

/** Pause before asking again when another run was still busy and may have missed the newest. */
const BUSY_RETRY_MS = 1000;

/**
 * The outbox as the app shows it. The app's Rust part keeps and sends it; this side decides when:
 * after each new operation, when the app comes to the foreground, when the network returns, and
 * after a failed run with a growing pause.
 */
class Outbox {
  ops = $state<Op[]>([]);
  /** Why the last run stopped early while operations wait. */
  lastError = $state<string | null>(null);
  /** Unix seconds of the next automatic try, while one is planned. */
  retryAt = $state<number | null>(null);
  readonly unfinished = $derived(this.ops.filter(isUnfinished));
  /** Runs after each run that sent something, so pages can read again. */
  onSent: (() => void) | null = null;
  private failedRuns = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private active = false;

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
      this.lastError = null;
      this.failedRuns = 0;
    };
  }

  async load() {
    this.ops = await call<Op[]>("outbox");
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
    await this.load();
    if (report.busy) {
      this.retryTimer = setTimeout(() => void this.send(), BUSY_RETRY_MS);
      return;
    }
    if (report.error && this.ops.some((op) => op.state === "waiting")) {
      this.failedRuns += 1;
      this.lastError = report.error.message;
      this.planRetry(retryDelaySeconds(this.failedRuns));
    } else {
      this.failedRuns = 0;
      this.lastError = null;
    }
    if (report.sent > 0) this.onSent?.();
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
