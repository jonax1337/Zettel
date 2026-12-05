/** Failed pairings and tokens per client address before it is turned away for the rest of the window. */
export const MAX_FAILURES = 10;
export const FAILURE_WINDOW_MS = 15 * 60_000;
/** Bound of the table, so that many addresses cannot grow it without end. */
export const MAX_TRACKED_ADDRESSES = 10_000;

type Entry = { failures: number; since: number };

/** Counts failed attempts per client address within a fixed window. */
export class FailureLimiter {
  private readonly entries = new Map<string, Entry>();

  /** Seconds until `address` may try again; 0 when it may now. */
  retryAfter(address: string, now: number): number {
    const entry = this.current(address, now);
    if (!entry || entry.failures < MAX_FAILURES) return 0;
    return Math.ceil((entry.since + FAILURE_WINDOW_MS - now) / 1000);
  }

  fail(address: string, now: number): void {
    const entry = this.current(address, now);
    if (entry) {
      entry.failures++;
      return;
    }
    if (this.entries.size >= MAX_TRACKED_ADDRESSES) this.makeRoom(now);
    this.entries.set(address, { failures: 1, since: now });
  }

  get tracked(): number {
    return this.entries.size;
  }

  private current(address: string, now: number): Entry | undefined {
    const entry = this.entries.get(address);
    if (entry && now - entry.since >= FAILURE_WINDOW_MS) {
      this.entries.delete(address);
      return undefined;
    }
    return entry;
  }

  /** Drops expired entries, and the oldest one if that frees nothing. */
  private makeRoom(now: number): void {
    for (const [address, entry] of this.entries) if (now - entry.since >= FAILURE_WINDOW_MS) this.entries.delete(address);
    if (this.entries.size >= MAX_TRACKED_ADDRESSES) this.entries.delete(this.entries.keys().next().value!);
  }
}
