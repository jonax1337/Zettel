/**
 * The maintenance mode of an update (`docs/server-updates.md`, 3): while it is on, every route of the device API answers
 * 503 `UPDATING` (see `dispatch` in `http.ts`). It lives in the HTTP layer because uploads and file transfers bypass the
 * core call queue, which `ServerDatabase.retire` holds. In memory only: a restart is the end of it.
 *
 * There are two reasons for it. The server is *preparing*: held for the update, its database closed, waiting to be replaced
 * (a health check calls that unhealthy). Or it is *unconfirmed*: the new version, started by the updater, which keeps devices
 * out until the updater says `done`, because a rollback would orphan what they did meanwhile; its database is open and it is healthy.
 */
export class Maintenance {
  private updating = false;
  private unconfirmed = false;
  private running = 0;
  private readonly idle = new Set<() => void>();

  /** Devices are kept out, for either reason. */
  get active(): boolean {
    return this.updating || this.unconfirmed;
  }

  /** Held for an update: the server is about to be replaced, and says so to its health check. */
  get preparing(): boolean {
    return this.updating;
  }

  enter(): void {
    this.updating = true;
  }

  leave(): void {
    this.updating = false;
  }

  /** The new version waits for the updater's word (`done`) before it serves devices. */
  holdUntilConfirmed(): void {
    this.unconfirmed = true;
  }

  confirm(): void {
    this.unconfirmed = false;
  }

  get awaitsConfirmation(): boolean {
    return this.unconfirmed;
  }

  /** Runs a request of a device, which counts as running until it has answered. */
  async track<T>(request: () => Promise<T> | T): Promise<T> {
    this.running += 1;
    try {
      return await request();
    } finally {
      this.running -= 1;
      if (this.running === 0) for (const done of [...this.idle]) done();
    }
  }

  /** True once no request of a device is running any more; false when some still are after `timeoutMs`. */
  drained(timeoutMs: number): Promise<boolean> {
    if (this.running === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const finish = (drained: boolean) => {
        clearTimeout(timer);
        this.idle.delete(onIdle);
        resolve(drained);
      };
      const onIdle = () => finish(true);
      const timer = setTimeout(() => finish(false), timeoutMs);
      this.idle.add(onIdle);
    });
  }
}
