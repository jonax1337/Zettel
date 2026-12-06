import type { CallQueue, NodeDatabase } from "$lib/db/driver-node";
import { error, HttpError } from "./reply";

/** A 503 whose message is the German text also where only the message travels (a core call's result). */
class Unavailable extends HttpError {
  constructor(code: "RESTORING" | "UNAVAILABLE", message: string) {
    super(error(503, code, message));
    this.message = message;
  }
}

export const RESTORING_MESSAGE = "Der Server stellt gerade ein Backup wieder her. Bitte in einer Minute noch einmal versuchen.";
const UNAVAILABLE_MESSAGE = "Die Datenbank des Servers ist gerade nicht geöffnet. Der Server muss neu gestartet werden.";

/**
 * The server's database as the rest of the server holds it: one connection that can be closed and
 * opened again (a restore replaces the file), and the call queue in front of it.
 *
 * `core` is the queue the API uses. While a replacement runs it refuses each new call with 503
 * `RESTORING` (a phone's outbox sends again later), and a call that was accepted before runs to its end
 * first, so no call is ever served from a file that is being replaced. `connection` follows whichever
 * connection is open, for the db layer's driver.
 */
export class ServerDatabase {
  private db: NodeDatabase | null = null;
  private queue: CallQueue | null = null;
  private isReplacing = false;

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
    if (this.isReplacing) throw new Unavailable("RESTORING", RESTORING_MESSAGE);
    if (queue === null) throw new Unavailable("UNAVAILABLE", UNAVAILABLE_MESSAGE);
    this.isReplacing = true;
    try {
      return await queue.exclusive(async () => {
        try {
          return await work();
        } finally {
          if (this.db === null) this.connect();
        }
      });
    } finally {
      this.isReplacing = false;
    }
  }

  private through<T>(lane: keyof CallQueue, call: () => Promise<T>): Promise<T> {
    if (this.isReplacing) return Promise.reject(new Unavailable("RESTORING", RESTORING_MESSAGE));
    if (this.queue === null) return Promise.reject(new Unavailable("UNAVAILABLE", UNAVAILABLE_MESSAGE));
    return this.queue[lane](call);
  }
}
