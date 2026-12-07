/** Restarts the app, e.g. so a staged restore or a DB switch takes effect. */
export async function relaunchApp(): Promise<void> {
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}

/** A restart that did not happen; `takenBack` when the choice it was to apply was undone. */
export type FailedRelaunch = { error: unknown; takenBack: boolean };

/**
 * Restarts so a choice for the next start (tenant, sandbox) takes effect. This run keeps the data set it
 * started with whatever happens; when the restart fails, `takeBack` undoes the choice, so no later start
 * applies what the user saw fail. Resolves null when the restart went ahead.
 */
export async function relaunchOrTakeBack(takeBack: () => Promise<unknown>): Promise<FailedRelaunch | null> {
  try {
    await relaunchApp();
    return null;
  } catch (error) {
    try {
      await takeBack();
      return { error, takenBack: true };
    } catch (undoError) {
      console.error("Taking back the choice for the next start failed", undoError);
      return { error, takenBack: false };
    }
  }
}
