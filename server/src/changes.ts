/**
 * The change feed (plan 5.10): the server tells a connected desktop app which areas of the data set
 * other devices changed, so that it reloads what it shows of them (the overdue count, the receipts
 * "zu erfassen", open lists). An area is a topic of `$lib/core/change-topics`; no record and no value
 * leaves the server this way.
 *
 * The feed learns of a change where it happens: every write call of the core (desktop app and Mobile
 * API alike) through `publishWrites`, the Eingang folder, which is no table, from the calls and
 * uploads that change it, what `zettel-host` writes on a connection of its own (a partial restore)
 * from the call that runs it, and a restore by the admin or the automatic backup from `BackupService`.
 * The CLI and, in companion mode, the desktop app write to the file directly; the feed does not see those.
 */
import { randomBytes } from "node:crypto";
import { constants } from "node:sqlite";
import { CHANGE_TOPICS, type ChangeTopic } from "$lib/core/change-topics";
import type { CallQueue, NodeDatabase } from "$lib/db/driver-node";

/** How long a poll waits for a change: well below the 60 s after which nginx gives up on an answer by default. */
export const CHANGE_HOLD_MS = 25_000;

/**
 * The topic of each table; `null` for what no page shows by itself: the change log and the seals (written
 * along with what they record) and the operation ids of the phones. A table missing here stands for every
 * topic (`topicsOf`); `changes.test.ts` keeps the list complete.
 */
export const TABLE_TOPICS: Readonly<Record<string, ChangeTopic | null>> = {
  invoices: "invoices",
  invoice_items: "invoices",
  invoice_payments: "invoices",
  reminders: "invoices",
  recurring_invoices: "invoices",
  recurring_invoice_items: "invoices",
  offers: "offers",
  offer_items: "offers",
  customers: "customers",
  expenses: "expenses",
  expense_items: "expenses",
  expense_payments: "expenses",
  expense_discounts: "expenses",
  expense_categories: "expenses",
  vendors: "expenses",
  recurring_expenses: "expenses",
  recurring_expense_items: "expenses",
  assets: "expenses",
  flat_rates: "expenses",
  projects: "time",
  time_entries: "time",
  bank_accounts: "bank",
  bank_transactions: "bank",
  bank_statements: "bank",
  transactions: "transactions",
  vat_filings: "tax",
  annual_filings: "tax",
  zm_filings: "tax",
  kleinunternehmer_periods: "tax",
  catalog_items: "catalog",
  settings: "settings",
  audit_log: null,
  invoice_seals: null,
  client_ops: null,
};

/** SQLite's own tables (`sqlite_sequence` of AUTOINCREMENT) change along with a table of the data set. */
const isSqliteTable = (table: string) => table.startsWith("sqlite_");

/** The topics of the written tables; an unknown table may hold anything, so it stands for every topic. */
export function topicsOf(tables: Iterable<string>): Set<ChangeTopic> {
  const topics = new Set<ChangeTopic>();
  for (const table of tables) {
    if (isSqliteTable(table)) continue;
    if (!Object.hasOwn(TABLE_TOPICS, table)) return new Set(CHANGE_TOPICS);
    const topic = TABLE_TOPICS[table];
    if (topic) topics.add(topic);
  }
  return topics;
}

/** One answer to a poll: where the next poll starts, and what changed since the last. */
export type Changes = { cursor: string; topics: ChangeTopic[] };

/** Who waits: the device, and the signal that its connection is gone, which ends the wait. */
export type Poller = { device: string; gone: AbortSignal };

/**
 * Polls one device may hold waiting at a time; the app holds one. Beyond that a poll is answered at
 * once, so a device cannot pile up waiting requests.
 */
export const MAX_WAITING_PER_DEVICE = 8;

const CURSOR = /^([0-9a-f]+)\.(\d+)$/;

/**
 * Which topics changed when. Each change gets the next number, and the feed keeps only the number of
 * the last change per topic, so it never grows. A cursor is `<start>.<number>`: a cursor of another
 * start (the server restarted, or the app talks to another server) gets every topic, because what
 * changed in between is unknown.
 */
export class ChangeFeed {
  private readonly start = randomBytes(8).toString("hex");
  private count = 0;
  private readonly changedAt = new Map<ChangeTopic, number>();
  private readonly waiting = new Set<() => void>();
  private readonly waitingOf = new Map<string, number>();
  private released = false;

  publish(topics: Iterable<ChangeTopic>): void {
    const changed = [...topics];
    if (changed.length === 0) return;
    this.count += 1;
    for (const topic of changed) this.changedAt.set(topic, this.count);
    this.wake();
  }

  /**
   * The topics changed after `after`, waiting up to `holdMs` while there are none. Without a cursor only
   * the current one, to start from.
   */
  async next(after: string | null, holdMs: number, poller: Poller): Promise<Changes> {
    if (after === null) return this.answer([]);
    const since = this.position(after);
    if (since === null) return this.answer([...CHANGE_TOPICS]);
    if (this.changedSince(since).length === 0 && this.mayWait(poller.device)) await this.wait(holdMs, poller);
    return this.answer(this.changedSince(since));
  }

  /** Answers every waiting poll now, and every later one at once: the server is closing. */
  release(): void {
    this.released = true;
    this.wake();
  }

  /** Answers every waiting poll now, without closing the feed: a later poll waits as before. */
  interrupt(): void {
    this.wake();
  }

  private answer(topics: ChangeTopic[]): Changes {
    return { cursor: `${this.start}.${this.count}`, topics };
  }

  /** The number a cursor of this start stands for; null for any other. */
  private position(cursor: string): number | null {
    const [, start, count] = CURSOR.exec(cursor) ?? [];
    const position = Number(count);
    return start === this.start && Number.isSafeInteger(position) && position <= this.count ? position : null;
  }

  private changedSince(position: number): ChangeTopic[] {
    return CHANGE_TOPICS.filter((topic) => (this.changedAt.get(topic) ?? 0) > position);
  }

  private mayWait(device: string): boolean {
    return !this.released && (this.waitingOf.get(device) ?? 0) < MAX_WAITING_PER_DEVICE;
  }

  /** Until `holdMs` is up, a change is published, or the poller's connection is gone. */
  private wait(holdMs: number, { device, gone }: Poller): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        gone.removeEventListener("abort", done);
        this.waiting.delete(done);
        this.countWaiting(device, -1);
        resolve();
      };
      const timer = setTimeout(done, holdMs);
      gone.addEventListener("abort", done);
      this.waiting.add(done);
      this.countWaiting(device, +1);
      if (gone.aborted) done();
    });
  }

  private countWaiting(device: string, by: number): void {
    const count = (this.waitingOf.get(device) ?? 0) + by;
    if (count === 0) this.waitingOf.delete(device);
    else this.waitingOf.set(device, count);
  }

  private wake(): void {
    for (const done of [...this.waiting]) done();
  }
}

const WRITE_ACTIONS: ReadonlySet<number> = new Set([constants.SQLITE_INSERT, constants.SQLITE_UPDATE, constants.SQLITE_DELETE]);

function totalChanges(db: NodeDatabase): number {
  const [row] = db.prepare("SELECT total_changes() AS n").all() as { n: number }[];
  return row.n;
}

/**
 * The queue with each write call reported to `feed` once it is committed. The tables come from SQLite
 * while it prepares the call's statements (also those of triggers, and a write that returns rows through
 * `select`); they count only if the call changed a row. A call that only reads, or whose writes change
 * nothing, reports nothing: otherwise the reloads a report causes on other devices would report again.
 * `connection` is asked each time, for the connection the queue writes on right now.
 */
export function publishWrites(queue: CallQueue, connection: () => NodeDatabase, feed: ChangeFeed): CallQueue {
  return {
    ...queue,
    write: async (call) => {
      let written = null as Set<string> | null;
      const result = await queue.write(async () => {
        const db = connection();
        const tables = new Set<string>();
        const before = totalChanges(db);
        db.setAuthorizer((action, table) => {
          if (WRITE_ACTIONS.has(action) && table !== null) tables.add(table);
          return constants.SQLITE_OK;
        });
        try {
          const value = await call();
          if (totalChanges(db) > before) written = tables;
          return value;
        } finally {
          db.setAuthorizer(null);
        }
      });
      if (written) feed.publish(topicsOf(written));
      return result;
    },
  };
}
