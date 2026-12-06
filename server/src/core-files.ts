/**
 * Files of the data set for a connected desktop app (plan 5.8): a PDF to look at, an attachment, a
 * ZIP the core wrote for an export (deleted once sent). The app names the file by the path the core
 * returned to it (`pdfPath`, a protocol, a version), but the path is only a reference: the server resolves it and
 * sends the file only when it lies in the documents or the cache, as it does for the paths in host
 * calls (`core-host.ts`). Nothing else leaves the machine, whatever the path says.
 */
import { open, rm } from "node:fs/promises";
import { extname } from "node:path";
import { badRequest } from "./api-values";
import { exportFolderOf, hostConnected, remoteFilePath } from "./core-host";
import { error, HttpError, type Reply } from "./reply";

/** The largest file the server sends; the app refuses a larger one as well (`core_download.rs`). */
export const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

/**
 * The kinds of file the server sends, by extension: what the app takes from a server
 * (`DOWNLOAD_EXTENSIONS` in `src-tauri/src/core_download.rs`; a test keeps the two lists equal). A
 * database copy in the cache or any other file the data set holds for itself is not among them.
 */
export const DOWNLOAD_EXTENSIONS = ["pdf", "xml", "zip", "png", "jpg", "jpeg", "tif", "tiff", "heic", "heif", "webp"];

const refuse = (status: number, code: string, message: string) => new HttpError(error(status, code, message));

/** Opens the file the request's `path` names, for `send` to stream; the handle is closed there. */
export async function coreFile(body: Record<string, unknown>): Promise<Reply> {
  const { path } = body;
  if (typeof path !== "string" || path === "") throw badRequest("path muss der Pfad einer Datei sein.");
  // Without the host the server does not know its folders: that is no verdict on the path.
  if (!hostConnected()) throw refuse(503, "HOST_UNAVAILABLE", "Der Server hat zettel-host nicht gestartet und kann keine Dateien liefern.");
  const real = remoteFilePath(path);
  if (real === null) throw refuse(403, "FORBIDDEN", `Der Pfad ${path} liegt nicht im Datenbestand des Servers.`);

  if (!DOWNLOAD_EXTENSIONS.includes(extname(real).slice(1).toLowerCase())) {
    throw refuse(403, "FORBIDDEN", "Diese Dateiart liefert der Server nicht.");
  }

  const handle = await open(real, "r").catch(() => null);
  if (handle === null) throw refuse(404, "NOT_FOUND", "Die Datei gibt es auf dem Server nicht.");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw refuse(404, "NOT_FOUND", "Das ist keine Datei.");
    if (stat.size > MAX_DOWNLOAD_BYTES) {
      throw refuse(413, "PAYLOAD_TOO_LARGE", `Die Datei ist größer als ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB und lässt sich nicht herunterladen.`);
    }
    // An export is a ZIP of the year's documents: it goes once the app has it (and at the latest with the next start).
    const folder = exportFolderOf(real);
    const afterSent = folder === null ? undefined : () => rm(folder, { recursive: true, force: true });
    return { status: 200, body: null, headers: { "content-type": "application/octet-stream" }, file: { handle, size: stat.size, afterSent } };
  } catch (e) {
    await handle.close();
    throw e;
  }
}
