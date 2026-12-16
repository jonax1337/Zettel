import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

/** What the updater reads of a file in the request volume: more is no request, and nothing it needs is this large. */
export const MAX_REQUEST_FILE_BYTES = 64 * 1024;

/**
 * How a file of a volume that another party writes is opened: never through a link (`O_NOFOLLOW`: a link there resolves in
 * the reader's file system, a root process would follow it anywhere) and never waiting on a pipe (`O_NONBLOCK`: a FIFO
 * under the name would hold the updater for good). A system without both flags (Windows, where the updater does not run) has
 * no safe way, so it refuses to read; the tests there name a plain flag themselves.
 */
export const SAFE_OPEN_FLAGS: number | null =
  constants.O_NOFOLLOW === undefined || constants.O_NONBLOCK === undefined ? null : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

export type FileRead = { kind: "missing" } | { kind: "refused"; reason: string } | { kind: "ok"; bytes: Buffer };

const FIXED_NAME = /^[\w.-]+$/;

/**
 * Reads the file `name` in the root of `directory`: only regular files, at most `maxBytes`, read through the descriptor that
 * was checked (so that nothing swapped in between counts). `name` is one of the fixed names of the protocol, never a value
 * that came from a file. Never throws for what a hostile volume can do; the answer says what was wrong.
 */
export function readFixedFile(directory: string, name: string, { flags = SAFE_OPEN_FLAGS, maxBytes = MAX_REQUEST_FILE_BYTES }: { flags?: number | null; maxBytes?: number } = {}): FileRead {
  if (!FIXED_NAME.test(name) || name === "." || name === "..") throw new Error(`${JSON.stringify(name)} ist kein fester Dateiname.`);
  if (flags === null) return { kind: "refused", reason: "Dieses System kann Dateien nicht sicher ohne Links öffnen (O_NOFOLLOW, O_NONBLOCK)." };
  const path = join(directory, name);
  let fd: number;
  try {
    fd = openSync(path, flags);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { kind: "missing" };
    if (code === "ELOOP") return { kind: "refused", reason: `${name} ist ein Link.` };
    return { kind: "refused", reason: `${name} lässt sich nicht öffnen (${code ?? "unbekannt"}).` };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { kind: "refused", reason: `${name} ist keine gewöhnliche Datei.` };
    if (stat.size > maxBytes) return { kind: "refused", reason: `${name} ist größer als ${maxBytes} Byte.` };
    // One byte more than allowed: a file that grows after the check is caught by the read.
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length <= maxBytes) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > maxBytes) return { kind: "refused", reason: `${name} ist größer als ${maxBytes} Byte.` };
    return { kind: "ok", bytes: buffer.subarray(0, length) };
  } catch (e) {
    return { kind: "refused", reason: `${name} lässt sich nicht lesen (${(e as NodeJS.ErrnoException).code ?? "unbekannt"}).` };
  } finally {
    closeSync(fd);
  }
}
