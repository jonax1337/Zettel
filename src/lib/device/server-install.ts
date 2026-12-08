/**
 * The steps of setting up a Zettel Server on this PC (plan 6.5, Windows only): the adapters and their networks, the data
 * folder, the one elevated step, the state, the removal. Rust runs them (`src-tauri/src/server_setup`); other systems answer
 * `SERVER_SETUP_UNSUPPORTED`. The server's own administration is `./server-admin`.
 */
import { errorMessage } from "$lib/utils/error-message";
import { device } from "./commands";
import type { FolderCheck, SetupAdapter, SetupState } from "./server-setup";

/** What every setup command answers outside Windows (`platform::UNSUPPORTED` in Rust). */
export const SERVER_SETUP_UNSUPPORTED = "Auf diesem System richtet Zettel den Server noch nicht ein.";

export function isUnsupportedSystem(error: unknown): boolean {
  return errorMessage(error) === SERVER_SETUP_UNSUPPORTED;
}

/** The adapters of this PC with their networks, the home network first. */
export function listSetupAdapters(): Promise<SetupAdapter[]> {
  return device.call("server_setup_adapters");
}

/** The folder the assistant suggests for the server's data. */
export function suggestedServerFolder(): Promise<string> {
  return device.call("server_setup_default_folder");
}

export function checkServerFolder(path: string): Promise<FolderCheck> {
  return device.call("server_setup_check_folder", { path });
}

/** What is set up on this PC: task, rule, network profile, whether the server runs. */
export function readServerSetupState(): Promise<SetupState> {
  return device.call("server_setup_state");
}

/** Sets the server up; Windows asks once for the permission of an administrator (the elevated step). */
export function installServer(dataDir: string, port: number): Promise<SetupState> {
  return device.call("server_setup_install", { dataDir, port });
}

/** Removes task, rule and the file of the setup; the data folder stays. */
export function removeServer(): Promise<SetupState> {
  return device.call("server_setup_remove");
}
