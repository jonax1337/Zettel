/**
 * Files of this computer for a connected app (plan 5.7). A host command takes the path of a file on the
 * machine where the data lives; connected that is the server, and the path of a file the user picked
 * here means nothing there. So the place that picks the file (`pickFiles`, or a drop on the window)
 * passes it through `pathForCore` before it goes to a core function: locally the path stays as it is,
 * connected Rust sends the content to the server (`core_upload.rs`) and the core gets the path of the copy.
 *
 * The webview never names a path to send: the file dialog is opened by Rust and a drop is registered by
 * Rust (`picked_files.rs`), each file gets a handle, and `upload_to_server` takes only a handle, once.
 * A webview that was taken over cannot make the app send a file the user did not pick. Rust opens the
 * dialog also while the app keeps its data itself: a paired app reads the text of a file of this
 * computer only when it was picked there (`ocr.rs`).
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

/** A file the user picked here: its path (to show, and for the core while the app keeps its data itself) and the handle to send it with; a drop on an app that is not paired has none. */
export type PickedFile = { path: string; handle: string | null };

/** What Rust gives out for a file the user picked or dropped. */
export type PickedByRust = { handle: string; path: string; name: string };

export type FileFilter = { name: string; extensions: string[] };
export type PickOptions = { title?: string; multiple?: boolean; filters?: FileFilter[] };

/** The files the user chooses in the file dialog (none when the dialog is closed). */
export async function pickFiles({ title, multiple = false, filters = [] }: PickOptions = {}): Promise<PickedFile[]> {
  const picked = await device.call("pick_files", { title: title ?? null, filters, multiple });
  return picked.map(({ handle, path }) => ({ path, handle }));
}

/** The one file the user chooses in the file dialog, or null. */
export async function pickFile(options: Omit<PickOptions, "multiple"> = {}): Promise<PickedFile | null> {
  return (await pickFiles({ ...options, multiple: false }))[0] ?? null;
}

/** Runs before a file is sent; throws while the link to the server is not usable (plan 5.9: nothing leaves the app then). */
let linkGate: (() => Promise<void>) | null = null;
export function useUploadGate(next: (() => Promise<void>) | null): void {
  linkGate = next;
}

/** Resolves when a file may go to the server; throws the reason while the link is not usable. */
export async function linkUsable(): Promise<void> {
  await linkGate?.();
}

/**
 * The logo the settings keep for `picked`: a copy Zettel holds in `Logo/` below the documents, on the server when
 * connected, so the sidecar reads no file elsewhere for it.
 */
export async function keptLogo(picked: PickedFile): Promise<string> {
  if (isConnected()) return pathForCore(picked, "logo");
  return device.call("import_logo", { srcPath: picked.path });
}

/**
 * After a save of the settings: deletes the logo they named before, when the save replaced it and Zettel made it
 * in `Logo/` (Rust decides that by the path's text, `remove_replaced_logo`). Only that one: another logo there may
 * be the one of a machine that syncs the documents folder with data of its own. Connected the server keeps its logos.
 */
export async function removeReplacedLogo(before: string | null, after: string | null): Promise<void> {
  if (!before || before === after || isConnected()) return;
  await device.call("remove_replaced_logo", { replaced: before });
}

/** The path the core takes for the file: its own path, or connected the one of its copy on the server. */
export async function pathForCore(file: PickedFile, purpose: UploadPurpose): Promise<string> {
  if (!isConnected()) return file.path;
  if (!file.handle) throw new Error("Diese Datei wurde nicht für den Server gewählt; bitte noch einmal wählen.");
  await linkUsable();
  return (await device.call("upload_to_server", { handle: file.handle, purpose })).path;
}

/** Files one after the other, as picked: each is read into memory whole, and the server takes them in order. */
export async function pathsForCore(files: PickedFile[], purpose: UploadPurpose): Promise<string[]> {
  const forCore: string[] = [];
  for (const file of files) forCore.push(await pathForCore(file, purpose));
  return forCore;
}
