import { untrack } from "svelte";
import type { Resource } from "./api";
import { call, CommandError, connection } from "./connection.svelte";

type Snapshot<T> = { data: T; fetchedAt: number };

/** Errors after which the app's Rust part has dropped the copy (`read` in `reads.rs`). */
const FORGETTING_ERRORS = ["not_found", "device_locked", "unauthorized"];
type Answer<T> = Snapshot<T> & { error: { code: string; message: string } | null };

/**
 * One resource of the server as the app shows it: the copy on the phone at once, then the server's
 * answer. Offline the copy stays, with its age and the reason it could not be renewed.
 */
export class Reading<T> {
  data = $state<T | null>(null);
  /** When the shown data came from the server (Unix seconds). */
  fetchedAt = $state<number | null>(null);
  /** Why the shown data is not fresh, or why there is none. */
  error = $state<unknown>(null);
  loading = $state(false);

  constructor(private readonly resource: Resource) {}

  async load() {
    this.loading = true;
    try {
      if (this.data === null) {
        const copy = await call<Snapshot<T> | null>("cached_reading", { resource: this.resource });
        if (copy) this.show(copy);
      }
      const answer = await call<Answer<T>>("read", { resource: this.resource });
      this.show(answer);
      this.error = answer.error && new CommandError(answer.error.code, answer.error.message);
    } catch (error) {
      this.error = error;
      // Gone on the phone as well: a record the server no longer has, or everything the phone read
      // once the server locked it or no longer knows it.
      if (error instanceof CommandError && FORGETTING_ERRORS.includes(error.code)) {
        this.data = null;
        this.fetchedAt = null;
      }
    } finally {
      this.loading = false;
    }
  }

  private show(snapshot: Snapshot<T>) {
    this.data = snapshot.data;
    this.fetchedAt = snapshot.fetchedAt;
  }
}

/** Loads the reading `current` names whenever the phone is paired, and again when it changes. */
export function loadWhilePaired(current: () => Reading<unknown>) {
  $effect(() => {
    const reading = current();
    if (connection.info) untrack(() => void reading.load());
  });
}
