import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { StorageSizes } from "./context";

/** How long the size of the documents counts as known: summing up a large folder is not worth doing on every look at the overview. */
export const DOCUMENTS_SIZE_TTL_MS = 5 * 60_000;
/** How long a look at the overview waits for a sum that is running before it shows the rest; small data sets are summed up well within it. */
const DOCUMENTS_SIZE_WAIT_MS = 250;

/** The bytes of the files under `folder`, links not followed, and without `skip`. */
export async function folderBytes(folder: string, skip: string): Promise<number> {
  if (folder === skip) return 0;
  let total = 0;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) total += await folderBytes(path, skip).catch(() => 0);
    else if (entry.isFile()) total += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  }
  return total;
}

export type StorageSources = {
  database: string;
  /** Where the documents are now; known only once the host answered, so it is asked each time. */
  documents: () => string;
  /** The Backup folder: counted apart, and not in the documents. */
  backupFolder: () => string;
  /** The backups' sizes; none where the server makes no backups. */
  backupBytes: () => number;
  freeBytes: () => Promise<number>;
  now: () => number;
};

/** What the overview shows of the storage (plan 3.2); the documents' size is summed in the background and cached. */
export function storageProbe(sources: StorageSources): () => Promise<StorageSizes> {
  let documents: { bytes: number | null; at: number } = { bytes: null, at: 0 };
  let running: Promise<void> | null = null;

  const refresh = () => {
    running = folderBytes(sources.documents(), sources.backupFolder())
      .then((bytes) => {
        documents = { bytes, at: sources.now() };
      })
      .catch(() => undefined)
      .finally(() => {
        running = null;
      });
    return running;
  };

  return async () => {
    if (running === null && (documents.bytes === null || sources.now() - documents.at >= DOCUMENTS_SIZE_TTL_MS)) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([refresh(), new Promise<void>((resolve) => (timer = setTimeout(resolve, DOCUMENTS_SIZE_WAIT_MS)))]);
      clearTimeout(timer);
    }
    return {
      database: existsSync(sources.database) ? statSync(sources.database).size : 0,
      documents: documents.bytes,
      backups: sources.backupBytes(),
      free: await sources.freeBytes(),
    };
  };
}
