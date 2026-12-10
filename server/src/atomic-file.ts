import { randomBytes } from "node:crypto";
import { closeSync, fchownSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** Flushes the entries of a directory (a file renamed or created in it); Windows cannot open a directory, and NTFS needs no flush for it. */
export function syncDirectory(directory: string): void {
  if (process.platform === "win32") return;
  const fd = openSync(directory, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Owner only: what the server keeps in `state/`. A file another user has to read (the updater's journal) names a wider mode. */
const OWNER_ONLY = 0o600;

/** Who a file belongs to; a process that runs as root hands the file it replaces back to its owner. */
export type FileOwner = { uid: number; gid: number };

export type AtomicWriteOptions = {
  owner?: FileOwner;
  /** `fchownSync`; a test puts its own here. */
  chown?: (fd: number, uid: number, gid: number) => void;
};

/**
 * Writes `text` (or the bytes of a file) to `path` as a whole: a new temporary file next to it (unique name, created with "wx" so an existing file
 * or a link under that name is never followed, readable by the owner only unless `mode` says otherwise), flushed to disk,
 * then renamed over the target and the directory flushed. A crash leaves the old or the new file, never half of one.
 * The new file belongs to the writing process unless `owner` names another (set on the open file, before it replaces the old one): the
 * updater runs as root and must not turn a file of the administrator into one of root.
 */
export function writeFileAtomic(path: string, text: string | Uint8Array, mode = OWNER_ONLY, { owner, chown = fchownSync }: AtomicWriteOptions = {}): void {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(temporary, "wx", mode);
  try {
    try {
      writeSync(fd, typeof text === "string" ? Buffer.from(text, "utf8") : text);
      if (owner) chown(fd, owner.uid, owner.gid);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  syncDirectory(dirname(path));
}

/** `writeFileAtomic` for a value as JSON. */
export const writeJsonAtomic = (path: string, value: unknown, mode?: number): void => writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`, mode);
