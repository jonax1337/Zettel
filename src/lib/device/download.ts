/**
 * Files of the data set on this computer, whoever holds the data (plan 5.8). The core names a file
 * by a path: locally that is a path here, connected it is a path on the Zettel Server, which means
 * nothing on this computer. Connected, the app asks the server for the content and puts it in its
 * own cache folder (Rust, `core_download.rs`), and opens it, shows it, attaches it to a mail or saves
 * it from there. Locally every function here is the plain operation on the path it got, and no
 * command of the server runs.
 */
import { isConnected } from "$lib/core/transport";
import { exportPath } from "$lib/documents";
import { device } from "./commands";
import { blockedReason } from "./connection-state";
import { connectionWatch } from "./connection-watch.svelte";
import { openPath, revealItemInDir } from "./opener";

/**
 * Asks the server for a file only while the link is usable: like a core call, otherwise nothing is
 * sent and the error says why. A request that fails makes the watch ask the server why.
 */
export async function fromServer<T>(ask: () => Promise<T>): Promise<T> {
  const reason = blockedReason(await connectionWatch.known());
  if (reason) throw new Error(reason);
  try {
    return await ask();
  } catch (e) {
    connectionWatch.requestFailed();
    throw e;
  }
}

/** Opens a stored file (PDF, receipt, protocol) in the program the system has for it. */
export function openStoredFile(path: string): Promise<void> {
  return isConnected() ? fromServer(() => device.call("open_server_file", { path })) : openPath(path);
}

/** Shows a stored file in the file manager; connected, that is the copy in this app's cache folder. */
export function revealStoredFile(path: string): Promise<void> {
  return isConnected() ? fromServer(() => device.call("reveal_server_file", { path })) : revealItemInDir(path);
}

/** The path of a stored file on this computer, for a program that wants a file here (the mail program). */
export function pathOnThisComputer(path: string): Promise<string> {
  return isConnected() ? fromServer(() => device.call("download_server_file", { path })) : Promise.resolve(path);
}

/** Shows in the file manager a file at the path `pathOnThisComputer` returned; connected, only a download of this app. */
export function revealFileOnThisComputer(path: string): Promise<void> {
  return isConnected() ? device.call("reveal_download", { path }) : revealItemInDir(path);
}

/**
 * Opens a draft preview PDF in the system's PDF viewer. Connected, the preview is first fetched into
 * this app's preview folder, where the viewer's command takes it from: Rust opens nothing else.
 */
export async function openPreviewPdf(path: string): Promise<void> {
  const preview = isConnected() ? await fromServer(() => device.call("download_server_preview", { path })) : path;
  return device.call("open_pdf_preview", { path: preview });
}

/**
 * Lets `write` produce an export (a ZIP, written by the host to a path it is given) at `target`, the
 * path the user chose in the save dialog. Connected, the host writes it on the server instead, in a
 * place of its choosing named after `filename`, and the app saves what the server wrote to `target`.
 */
export async function writeExport<T>(target: string, filename: string, write: (path: string) => Promise<T>): Promise<T> {
  if (!isConnected()) return write(target);
  return fromServer(async () => {
    const onServer = await exportPath(filename);
    const result = await write(onServer);
    await device.call("save_server_file", { path: onServer, target });
    return result;
  });
}

/** Removes what this app downloaded, for example after the business data on the server was wiped. */
export function discardServerFiles(): Promise<void> {
  return device.call("discard_server_files");
}
