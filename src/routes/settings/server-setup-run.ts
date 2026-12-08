/**
 * The actions of the assistant that are more than one command: the order matters and a failure must stop the
 * rest. The decisions are in `server-setup-state.ts`; the component only calls these and shows what they say.
 */
import { nextConnectionMode, setConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
import { coreServerAddress } from "$lib/device/core-server";
import { readSandboxFlag } from "$lib/device/data-set";
import { relaunchOrTakeBack, type FailedRelaunch } from "$lib/device/relaunch";
import { changeServerSetup, readServerSetup, restoreServerFromFile } from "$lib/device/server-admin";
import { readServerSetupState } from "$lib/device/server-install";
import type { ServerRestoreReport, ServerSetupInfo, SetupState } from "$lib/device/server-setup";
import { writeSafetyBackup } from "$lib/utils/backup";
import { errorMessage } from "$lib/utils/error-message";
import { canTakeOverData, takeOverUnavailableReason, type DataContext } from "./server-setup-state";

/** Everything the assistant reads from the PC before it decides where to go on. */
export type SetupFacts = {
  install: SetupState;
  /** `null` while the server does not answer, or when no setup file says where its key is. */
  server: ServerSetupInfo | null;
  /** This app's pairing from the key store, `null` when it has none. */
  pairedAddress: string | null;
  nextMode: ConnectionMode;
  /** `null` when the flag could not be read: the sandbox is then not ruled out, and the data are not taken over. */
  sandbox: boolean | null;
};

export async function readSetupFacts(): Promise<SetupFacts> {
  const install = await readServerSetupState();
  const [server, pairedAddress, nextMode, sandbox] = await Promise.all([
    // The admin API needs the file of the setup, which names where the server's key is.
    install.setup === null ? null : readServerSetup().catch(() => null),
    coreServerAddress(),
    nextConnectionMode(),
    readSandboxFlag().catch(() => null),
  ]);
  return { install, server, pairedAddress, nextMode, sandbox };
}

/** The backup of this PC's data that the takeover writes first is named after this: `server-move-<time>.zip`. */
const TAKEOVER_BACKUP_PREFIX = "server-move";

/** The server's answer to a second restore while one runs (409 `RESTORING`, `server/src/backups.ts`); Rust passes only its text on. */
export const RESTORE_RUNNING_MESSAGE = "Es läuft schon eine Wiederherstellung.";

/** A restore of the server is running already: that of an earlier takeover this app lost track of. */
export class RestoreRunningError extends Error {
  constructor() {
    super(RESTORE_RUNNING_MESSAGE);
    this.name = "RestoreRunningError";
  }
}

export type TakenOver = { backupPath: string; report: ServerRestoreReport };

let running: Promise<TakenOver> | null = null;

/**
 * Takes this PC's data over into the server: first a backup into the app's backup folder (that file is the safety copy
 * and stays), then that very file, by its path, is restored into the server. A backup that fails stops before the
 * server is touched. The sandbox and a connected app have nothing of their own to take over.
 */
export function takeOverData(context: DataContext): Promise<TakenOver> {
  // Leaving the assistant and coming back must not start a second takeover while the first one runs.
  running ??= takeOver(context).finally(() => {
    running = null;
  });
  return running;
}

/** The takeover that is under way, if any: a step that is opened again picks it up instead of offering a new one. */
export const takeOverUnderway = (): Promise<TakenOver> | null => running;

async function takeOver(context: DataContext): Promise<TakenOver> {
  if (!canTakeOverData(context)) {
    throw new Error(takeOverUnavailableReason(context) ?? "Die Daten lassen sich hier nicht übernehmen.");
  }
  const backupPath = await writeSafetyBackup(TAKEOVER_BACKUP_PREFIX);
  try {
    return { backupPath, report: await restoreServerFromFile(backupPath, null) };
  } catch (e) {
    throw errorMessage(e) === RESTORE_RUNNING_MESSAGE ? new RestoreRunningError() : e;
  }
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

/** How often the server is asked whether a running restore is through, and how long between two asks. */
export const RESTORE_WAIT = { attempts: 180, delayMs: 5000 } as const;

/**
 * Waits until the restore that runs on the server is through: its setup is `done` then (a restore ends the setup). A
 * server that does not answer meanwhile is asked again, as it is replaced while the restore runs.
 */
export async function waitForRestore({
  read = readServerSetup,
  attempts = RESTORE_WAIT.attempts,
  delayMs = RESTORE_WAIT.delayMs,
  sleep = pause,
}: Wait = {}): Promise<ServerSetupInfo> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const info = await read().catch(() => null);
    if (info?.state === "done") return info;
    if (attempt < attempts) await sleep(delayMs);
  }
  throw new Error("Die Wiederherstellung auf dem Server dauert noch. Öffne den Assistenten später noch einmal.");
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
 * Makes "connected" the mode of the next start and restarts. When the restart fails the choice is taken back to the
 * mode the next start had before (`previousMode`), so no later start applies what the user saw fail.
 */
export async function connectAndRestart(previousMode: ConnectionMode): Promise<FailedRelaunch | null> {
  await setConnectionMode("connected");
  return relaunchOrTakeBack(() => setConnectionMode(previousMode));
}
