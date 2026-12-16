import { isUpdateActive } from "./admin-state";
import type { UpdateRun } from "../contract";

const KEY = "zettel-admin-update-running";

/** Whether this tab saw a run going the last time it looked: what a sign-out that follows a restart can then say. Session storage, so it goes with the tab. */
export function rememberUpdate(running: boolean): void {
  try {
    if (running) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage that is blocked (a private window, a policy) costs only the hint on the login; the page works without it.
  }
}

export function updateWasRunning(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export const noteUpdateRun = (run: UpdateRun | null): void => rememberUpdate(isUpdateActive(run));
