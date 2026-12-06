import { nowUnix, toIsoDate } from "$lib/utils/date";
import { errorMessage } from "$lib/utils/error-message";
import type { Op, PhoneTimer } from "./api";
import { call } from "./connection.svelte";
import { outbox } from "./outbox.svelte";

/** The timer started on this phone. Stopping it puts the finished entry into the outbox. */
class PhoneTimerState {
  timer = $state<PhoneTimer | null>(null);
  /** Why the timer could not be read. */
  loadError = $state<string | null>(null);

  async load() {
    try {
      this.timer = await call<PhoneTimer | null>("phone_timer");
      this.loadError = null;
    } catch (error) {
      this.loadError = errorMessage(error);
    }
  }

  async start(project: { id: number; name: string }, description: string) {
    this.timer = await call<PhoneTimer>("start_timer", {
      projectId: project.id,
      projectName: project.name,
      description: description.trim(),
    });
  }

  /** The days of start and end on this phone's calendar decide between clock range and duration. */
  async stop() {
    if (!this.timer) return;
    await call<Op>("stop_timer", { startedOn: toIsoDate(this.timer.startedAt), endedOn: toIsoDate(nowUnix()) });
    this.timer = null;
    await outbox.changed();
  }

  async discard() {
    await call("discard_timer");
    this.timer = null;
  }
}

export const phoneTimer = new PhoneTimerState();
