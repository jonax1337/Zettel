/**
 * The auto-backup as the app starts it: the core decides and writes the backup, this computer
 * remembers the last failure in `localStorage` until a backup succeeds again, so the settings can
 * point at it.
 */
import { maybeRunAutoBackup, type AutoBackupOutcome } from "$lib/utils/auto-backup";
import { nowUnix } from "$lib/utils/date";

const LAST_FAILURE_KEY = "zettel.autoBackup.lastFailure";

/** Sandbox data is disposable, and a connected app's data lives on the server, which backs it up itself. */
export function backsUpLocally(sandbox: boolean, connected: boolean): boolean {
  return !sandbox && !connected;
}

export type AutoBackupFailure = { at: number; message: string };

export async function runAutoBackup(): Promise<AutoBackupOutcome> {
  const outcome = await maybeRunAutoBackup();
  if (outcome.status === "failed") rememberFailure(outcome.message);
  else if (outcome.status === "ran") forgetFailure();
  return outcome;
}

/** The last failed auto-backup on this device, until one succeeds again. */
export function lastAutoBackupFailure(): AutoBackupFailure | null {
  try {
    const stored = localStorage.getItem(LAST_FAILURE_KEY);
    return stored ? (JSON.parse(stored) as AutoBackupFailure) : null;
  } catch {
    return null;
  }
}

function rememberFailure(message: string): void {
  try {
    localStorage.setItem(LAST_FAILURE_KEY, JSON.stringify({ at: nowUnix(), message }));
  } catch {
    // Without storage the failure is still reported by the caller's toast.
  }
}

function forgetFailure(): void {
  try {
    localStorage.removeItem(LAST_FAILURE_KEY);
  } catch {
    // Nothing remembered when storage is blocked.
  }
}
