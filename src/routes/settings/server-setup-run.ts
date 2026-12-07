/**
 * The actions of the assistant that are more than one command: the order matters and a failure must stop the
 * rest. The decisions are in `server-setup-state.ts`; the component only calls these and shows what they say.
 */
import { setConnectionMode } from "$lib/device/connection-mode";
import { relaunchOrTakeBack, type FailedRelaunch } from "$lib/device/relaunch";
import { changeServerSetup, readServerSetup, restoreServerFromFile } from "$lib/device/server-admin";
import type { ServerRestoreReport, ServerSetupInfo } from "$lib/device/server-setup";
import { writeSafetyBackup } from "$lib/utils/backup";
import { errorMessage } from "$lib/utils/error-message";
import { canTakeOverData, takeOverUnavailableReason, type DataContext } from "./server-setup-state";

/** The backup of this PC's data that the takeover writes first is named after this: `server-move-<time>.zip`. */
const TAKEOVER_BACKUP_PREFIX = "server-move";

export type TakenOver = { backupPath: string; report: ServerRestoreReport };

/**
 * Takes this PC's data over into the server: first a backup into the app's backup folder (that file is the safety copy
 * and stays), then that very file, by its path, is restored into the server. A backup that fails stops before the
 * server is touched. The sandbox and a connected app have nothing of their own to take over.
 */
export async function takeOverData(context: DataContext): Promise<TakenOver> {
  if (!canTakeOverData(context)) {
    throw new Error(takeOverUnavailableReason(context) ?? "Die Daten lassen sich hier nicht übernehmen.");
  }
  const backupPath = await writeSafetyBackup(TAKEOVER_BACKUP_PREFIX);
  return { backupPath, report: await restoreServerFromFile(backupPath, null) };
}

/** How often the freshly started server is asked, and how long between two asks. */
export const SERVER_WAIT = { attempts: 30, delayMs: 1000 } as const;

type Wait = {
  read?: () => Promise<ServerSetupInfo>;
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The server's setup once it answers. The task starts it right after the elevated step, which takes a few seconds. */
export async function waitForServer({
  read = readServerSetup,
  attempts = SERVER_WAIT.attempts,
  delayMs = SERVER_WAIT.delayMs,
  sleep = pause,
}: Wait = {}): Promise<ServerSetupInfo> {
  let last: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await read();
    } catch (e) {
      last = e;
      if (attempt < attempts) await sleep(delayMs);
    }
  }
  throw new Error(`Der Server antwortet noch nicht: ${errorMessage(last)}`);
}

/**
 * After the elevated step: waits for the server, then gives it the address chosen before the step (the admin API
 * needs the running server). An address that is already stored stays as it is.
 */
export async function settleNewServer(address: string | null, wait: Wait = {}): Promise<ServerSetupInfo> {
  const info = await waitForServer(wait);
  return address === null || info.address === address ? info : changeServerSetup({ address });
}

/**
 * Makes "connected" the mode of the next start and restarts. When the restart fails the choice is taken back, so no
 * later start applies what the user saw fail.
 */
export async function connectAndRestart(): Promise<FailedRelaunch | null> {
  await setConnectionMode("connected");
  return relaunchOrTakeBack(() => setConnectionMode("local"));
}
