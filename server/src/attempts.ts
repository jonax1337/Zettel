/** Failed pairings and tokens per client address before it is turned away for the rest of the window. */
export const MAX_FAILURES = 10;
export const FAILURE_WINDOW_MS = 15 * 60_000;
/** Bound of the table, so that many addresses cannot grow it without end. */
export const MAX_TRACKED_ADDRESSES = 10_000;

type Entry = { failures: number; since: number };

const secondsUntilEnd = (entry: Entry, now: number) => Math.ceil((entry.since + FAILURE_WINDOW_MS - now) / 1000);

/**
 * Counts failed attempts per client address within a fixed window.
 *
 * What happens to a new address when the table is full of addresses still inside their window: by default the oldest
 * entry is dropped, so that a legitimate client is never turned away for the sake of others. With `onFull: "refuse"`
 * no entry is dropped before its window is over, and the new address is turned away until one is: an attacker with
 * many addresses then cannot wash his own failures out of the table to try again (the administration's password).
 */
export class FailureLimiter {
  private readonly entries = new Map<string, Entry>();

  private readonly refuseWhenFull: boolean;
  private readonly capacity: number;

  constructor({ onFull = "evict-oldest", capacity = MAX_TRACKED_ADDRESSES }: { onFull?: "evict-oldest" | "refuse"; capacity?: number } = {}) {
    this.refuseWhenFull = onFull === "refuse";
    this.capacity = capacity;
  }

  /** Seconds until `address` may try again; 0 when it may now. */
  retryAfter(address: string, now: number): number {
    const entry = this.current(address, now);
    if (entry) return entry.failures < MAX_FAILURES ? 0 : secondsUntilEnd(entry, now);
    if (this.refuseWhenFull && !this.hasRoom(now)) return secondsUntilEnd(this.entries.values().next().value!, now);
    return 0;
  }

  fail(address: string, now: number): void {
    const entry = this.current(address, now);
    if (entry) {
      entry.failures++;
      return;
    }
    if (!this.hasRoom(now)) {
      if (this.refuseWhenFull) return; // `retryAfter` turned this address away before it could get here
      this.entries.delete(this.entries.keys().next().value!);
    }
    this.entries.set(address, { failures: 1, since: now });
  }

  /** Takes back one failure, for a reservation that turned out to be none (a right password, a login that was never judged). */
  forgive(address: string): void {
    const entry = this.entries.get(address);
    if (!entry) return;
    if (entry.failures <= 1) this.entries.delete(address);
    else entry.failures--;
  }

  /** Forgets every failure of every address: the reset of the administration's password is the way out of a lock. */
  clear(): void {
    this.entries.clear();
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

  /**
   * Whether a new address fits, after the expired entries are dropped. The table is in the order the entries began, so
   * the expired ones are its first.
   */
  private hasRoom(now: number): boolean {
    for (const [address, entry] of this.entries) {
      if (now - entry.since < FAILURE_WINDOW_MS) break;
      this.entries.delete(address);
    }
    return this.entries.size < this.capacity;
  }
}
