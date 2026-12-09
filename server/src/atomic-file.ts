import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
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

/**
 * Writes `value` as JSON to `path` as a whole: a new temporary file next to it (unique name, created with "wx" so an
 * existing file or a link under that name is never followed, readable by the owner only), flushed to disk, then renamed
 * over the target and the directory flushed. A crash leaves the old or the new file, never half of one.
 */
export function writeJsonAtomic(path: string, value: unknown): void {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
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
