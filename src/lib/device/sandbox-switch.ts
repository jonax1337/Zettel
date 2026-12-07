import { setSandbox } from "./data-set";
import { relaunchOrTakeBack, type FailedRelaunch } from "./relaunch";

export type SandboxSwitch =
  | { outcome: "restarting" }
  | { outcome: "not-set"; error: unknown }
  | { outcome: "restart-failed"; failed: FailedRelaunch };

/**
 * Sets the sandbox flag for the next start and restarts. While the outcome is `restarting` the process is
 * about to exit: the caller keeps its controls locked, or a take-back could write the flag while the new
 * process reads it. `current` is what this run works on, what a failed restart takes the choice back to.
 */
export async function switchSandboxAndRelaunch(next: boolean, current: boolean): Promise<SandboxSwitch> {
  try {
    await setSandbox(next);
  } catch (error) {
    return { outcome: "not-set", error };
  }
  const failed = await relaunchOrTakeBack(() => setSandbox(current));
  return failed ? { outcome: "restart-failed", failed } : { outcome: "restarting" };
}
