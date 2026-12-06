/**
 * Files of this computer for a connected app (plan 5.7). A host command takes the path of a file on the
 * machine where the data lives; connected that is the server, and the path of a file the user picked
 * here means nothing there. So the place that picks the file (dialog, drag and drop) passes it
 * through `pathForCore` before it goes to a core function: locally the path stays as it is, connected
 * Rust sends the content to the server (`core_upload.rs`) and the core gets the path of the copy.
 *
 * Only for what the user picks here. A path the core handed out (the Eingang folder's listing, a stored
 * PDF) is the server's already and never goes through this.
 */
import { isConnected } from "$lib/core/transport";
import { device } from "./commands";

/** What the file is for; the server decides by it what it takes (`PURPOSES` in `server/src/desktop-upload.ts`). */
export const UPLOAD_PURPOSES = ["document", "protocol", "statement", "logo"] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

/** The file on the server: its path there and the name it keeps. */
export type UploadedFile = { path: string; name: string };

/** The files picked here by the path the core was given for them: what only this computer can do with them (text recognition) uses the original. */
const pickedHere = new Map<string, string>();

/** The path the core takes for the file at `path`: the path itself, or connected the one of its copy on the server. */
export async function pathForCore(path: string, purpose: UploadPurpose): Promise<string> {
  if (!isConnected()) return path;
  const uploaded = await device.call("upload_to_server", { path, purpose });
  pickedHere.set(uploaded.path, path);
  return uploaded.path;
}

/** Files one after the other, as picked: each is read into memory whole, and the server takes them in order. */
export async function pathsForCore(paths: string[], purpose: UploadPurpose): Promise<string[]> {
  const forCore: string[] = [];
  for (const path of paths) forCore.push(await pathForCore(path, purpose));
  return forCore;
}

/** The file on this computer behind a path the core got from `pathForCore`; any other path is returned as it is. */
export const pickedFileOf = (corePath: string): string => pickedHere.get(corePath) ?? corePath;
