import type { FileHandle } from "node:fs/promises";

/**
 * A file opened for streaming; `size` is what its handle reported, and what is sent. `afterSent` runs
 * once every byte has gone out and been flushed, or when the client stopped taking the bytes (the
 * transfer idled out), since then nobody will ask for it again; a response that fails or ends short
 * on the server's side does not run it.
 */
export type ReplyFile = { handle: FileHandle; size: number; afterSent?: () => Promise<void> };

/**
 * What a handler answers: status, JSON body and extra headers; with `text` that text goes out instead of the body
 * (a page: its headers name the type), with `bytes` those bytes (an asset), with `file` the file's bytes.
 */
export type Reply = { status: number; body: unknown; headers?: Record<string, string>; text?: string; bytes?: Buffer; file?: ReplyFile };

export const error = (status: number, code: string, message: string, headers?: Record<string, string>): Reply => ({
  status,
  body: { error: { code, message } },
  headers,
});

/** A reply decided while reading the request (body too large, not JSON, a bad parameter). */
export class HttpError extends Error {
  constructor(readonly reply: Reply) {
    super(`HTTP ${reply.status}`);
  }
}

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

export const BUSY_MESSAGE = "Die Datenbank ist gerade belegt. Bitte gleich noch einmal versuchen.";

/**
 * Another process held the file longer than the busy timeout (in companion mode the desktop app):
 * nothing was written, and a phone's outbox can send again.
 */
export function isDatabaseBusy(e: unknown): boolean {
  const errcode = (e as { errcode?: unknown } | null)?.errcode;
  return e instanceof Error && "code" in e && e.code === "ERR_SQLITE_ERROR" && (errcode === SQLITE_BUSY || errcode === SQLITE_LOCKED);
}
