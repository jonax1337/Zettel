import type { CallQueue, NodeDatabase } from "$lib/db/driver-node";
import { error, HttpError, type Reply } from "./reply";

type Halt = "RESTORING" | "UPDATING";

/** A 503 whose message is the German text also where only the message travels (a core call's result). */
class Unavailable extends HttpError {
  constructor(code: Halt | "UNAVAILABLE", message: string, headers?: Record<string, string>) {
    super(error(503, code, message, headers));
    this.message = message;
  }
}

export const RESTORING_MESSAGE = "Der Server stellt gerade ein Backup wieder her. Bitte in einer Minute noch einmal versuchen.";
const UPDATING_MESSAGE = "Der Server wird gerade aktualisiert. Bitte in einer Minute noch einmal versuchen.";
const UNAVAILABLE_MESSAGE = "Die Datenbank des Servers ist gerade nicht geöffnet. Der Server muss neu gestartet werden.";
/** What a client is told to wait: an update takes longer than a restore, and the server comes back as another version. */
const UPDATING_RETRY_SECONDS = 30;
const UPDATING_HEADERS = { "retry-after": String(UPDATING_RETRY_SECONDS) };

/** The 503 every device is answered while the server is prepared for an update. */
export const updatingReply = (): Reply => error(503, "UPDATING", UPDATING_MESSAGE, UPDATING_HEADERS);

/**
 * The server's database as the rest of the server holds it: one connection that can be closed and
 * opened again (a restore replaces the file), and the call queue in front of it.
 *
 * `core` is the queue the API uses. While a replacement runs it refuses each new call with 503
 * `RESTORING` (a phone's outbox sends again later), and a call that was accepted before runs to its end
 * first, so no call is ever served from a file that is being replaced. `connection` follows whichever
 * connection is open, for the db layer's driver. `retire` is the same hold for an update, which ends with
 * the database closed and the refusal (503 `UPDATING`) standing until the process is replaced.
 */
export class ServerDatabase {
  private db: NodeDatabase | null = null;
  private queue: CallQueue | null = null;
  private halted: Halt | null = null;

  constructor(
    private readonly open: () => NodeDatabase,
    private readonly queueFor: (db: NodeDatabase) => CallQueue,
  ) {}

  readonly core: CallQueue = {
    write: (call) => this.through("write", call),
    read: (call) => this.through("read", call),
    exclusive: (call) => this.through("exclusive", call),
  };

  readonly connection: Pick<NodeDatabase, "prepare"> = {
    prepare: (sql) => {
      if (this.db === null) throw new Error(UNAVAILABLE_MESSAGE);
      return this.db.prepare(sql);
    },
  };

  /** Whether a connection is open; false between the close and the opening again of a replacement, and for good after an update's. */
  get isOpen(): boolean {
    return this.db !== null;
  }

  /** The reason new calls are refused right now, if they are. */
  get halt(): Halt | null {
    return this.halted;
  }

  /** Opens the database; the first start and after a replacement. */
  connect(): NodeDatabase {
    this.db = this.open();
    this.queue = this.queueFor(this.db);
    return this.db;
  }

  /** Closes the connection; calls fail until `connect`. */
  disconnect(): void {
    this.db?.close();
    this.db = null;
    this.queue = null;
  }

  /**
   * Runs `work` once the calls accepted so far are done and before any other starts: new ones are
   * refused meanwhile. `work` may `disconnect` (to replace the file); if it did, the database is
   * opened again afterwards, whether `work` succeeded or not.
   */
  async replace<T>(work: () => Promise<T>): Promise<T> {
    const queue = this.queue;
    if (this.halted !== null) throw this.refusal(this.halted);
    if (queue === null) throw new Unavailable("UNAVAILABLE", UNAVAILABLE_MESSAGE);
    this.halted = "RESTORING";
    try {
      return await queue.exclusive(async () => {
        try {
          return await work();
        } finally {
          if (this.db === null) this.connect();
        }
      });
    } finally {
      this.halted = null;
    }
  }

  /**
   * Like `replace`, for the last thing a server does before another version takes its place: `work` runs once the
   * accepted calls are done, with every new one refused as `UPDATING`. When it succeeds the database stays as `work`
   * left it (closed, if it `disconnect`ed) and the refusal stands. When it fails the database is opened again
   * if `work` closed it, and the server goes on as before.
   */
  async retire<T>(work: () => Promise<T>): Promise<T> {
    const queue = this.queue;
    if (this.halted !== null) throw this.refusal(this.halted);
    if (queue === null) throw new Unavailable("UNAVAILABLE", UNAVAILABLE_MESSAGE);
    this.halted = "UPDATING";
    try {
      return await queue.exclusive(async () => {
        try {
          return await work();
        } catch (e) {
          if (this.db === null) this.connect();
          throw e;
        }
      });
    } catch (e) {
      this.halted = null;
      throw e;
    }
  }

  private refusal(halt: Halt): Unavailable {
    return halt === "RESTORING" ? new Unavailable("RESTORING", RESTORING_MESSAGE) : new Unavailable("UPDATING", UPDATING_MESSAGE, UPDATING_HEADERS);
  }

  private through<T>(lane: keyof CallQueue, call: () => Promise<T>): Promise<T> {
    if (this.halted !== null) return Promise.reject(this.refusal(this.halted));
    if (this.queue === null) return Promise.reject(new Unavailable("UNAVAILABLE", UNAVAILABLE_MESSAGE));
    return this.queue[lane](call);
  }
}
