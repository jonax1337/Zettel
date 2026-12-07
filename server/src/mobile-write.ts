/**
 * The writing half of the Mobile API v1 (docs/server-und-mobile.md, "Mobile-API v1", "Genau-einmal"):
 * operations from the phone's outbox (`POST /api/v1/ops`) and receipts (`POST /api/v1/receipts`).
 * Each carries an `opId` made on the phone. The server records it in `client_ops` in the same
 * transaction as the operation and answers a repetition with the stored result, so an outbox that
 * sends again after a lost answer creates nothing twice. A rejected operation (the core's German
 * message) records nothing and comes back as 409; the phone keeps it until the user changes it.
 */
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, renameSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { basename, join } from "node:path";
import { finished } from "node:stream";
import { findClientOp, recordClientOp, type ClientOp } from "$lib/db/client-ops";
import type { CallQueue } from "$lib/db/driver-node";
import {
  createTimeEntry,
  deleteTimeEntry,
  getRunningTimer,
  getTimeEntriesByIds,
  stopTimer,
  updateTimeEntry,
  type TimeEntryInput,
} from "$lib/db/time-entries";
import { addToInbox, removeInboxFile } from "$lib/inbox";
import type { TimeEntryTiming } from "$lib/time/entry-timing";
import { nowUnix } from "$lib/utils/date";
import { badRequest, calendarDay, rowId, text, unixSeconds } from "./api-values";
import { asServerCall } from "./core-host";
import type { Device } from "./devices";
import { entryOut, ok } from "./mobile-read";
import { error, HttpError, type Reply } from "./reply";

const OP_ID = /^[\w-]{1,64}$/;
export const MAX_DESCRIPTION_LENGTH = 2000;
/** Photos come at most 2500 pixels on the longest edge; PDFs from a scanner app may be larger. */
export const MAX_RECEIPT_BYTES = 25 * 1024 * 1024;
export const RECEIPT_KIND = "receipt.upload";

type Payload = Record<string, unknown>;
/** Runs inside the transaction and throws the core's message when it is rejected. */
type Operation = () => Promise<unknown>;
type OpIdentity = Pick<ClientOp, "opId" | "kind" | "deviceId">;

function opIdOf(value: unknown): string {
  if (typeof value !== "string" || !OP_ID.test(value)) {
    throw badRequest("opId muss eine Kennung aus höchstens 64 Buchstaben, Ziffern, - und _ sein.");
  }
  return value;
}

function payloadOf(value: unknown): Payload {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw badRequest("payload muss ein JSON-Objekt sein.");
  return value as Payload;
}

/** `minutes`, or `startedAt` and `endedAt`; neither keeps the stored timing of an edited entry. */
function timingOf(payload: Payload, required: boolean): TimeEntryTiming {
  const hasMinutes = payload.minutes !== undefined;
  const hasRange = payload.startedAt !== undefined || payload.endedAt !== undefined;
  if (hasMinutes && hasRange) throw badRequest("Entweder minutes oder startedAt und endedAt angeben.");
  if (hasMinutes) {
    if (!Number.isSafeInteger(payload.minutes)) throw badRequest("minutes muss eine ganze Zahl sein.");
    return { mode: "duration", durationMinutes: payload.minutes as number };
  }
  if (hasRange) return { mode: "range", startedAt: unixSeconds(payload.startedAt, "startedAt"), endedAt: unixSeconds(payload.endedAt, "endedAt") };
  if (required) throw badRequest("Ein neuer Eintrag braucht minutes oder startedAt und endedAt.");
  return { mode: "keep" };
}

function entryInput(payload: Payload, timingRequired: boolean): TimeEntryInput {
  return {
    projectId: rowId(payload.projectId, "projectId"),
    entryDate: calendarDay(payload.date, "date"),
    description: text(payload.description ?? "", "description", MAX_DESCRIPTION_LENGTH),
    timing: timingOf(payload, timingRequired),
  };
}

async function entryById(id: number) {
  const [entry] = await getTimeEntriesByIds([id]);
  return entryOut(entry);
}

/** The kinds of v1, each checking its payload and returning what applies it. */
const OPERATIONS: Record<string, (payload: Payload) => Operation> = {
  "time.create": (payload) => {
    const input = entryInput(payload, true);
    return async () => ({ entry: await entryById(await createTimeEntry(input)) });
  },
  "time.update": (payload) => {
    const id = rowId(payload.id, "id");
    const input = entryInput(payload, false);
    return async () => {
      await updateTimeEntry(id, input);
      return { entry: await entryById(id) };
    };
  },
  "time.delete": (payload) => {
    const id = rowId(payload.id, "id");
    return async () => {
      await deleteTimeEntry(id);
      return { id };
    };
  },
  // The id of the timer the phone shows, so a stale screen cannot stop a timer started since.
  "timer.stop": (payload) => {
    const id = rowId(payload.id, "id");
    return async () => {
      if ((await getRunningTimer())?.id !== id) throw new Error("Dieser Timer läuft nicht mehr.");
      return { entry: entryOut(await stopTimer()) };
    };
  },
};

export const OP_KINDS = Object.keys(OPERATIONS);

/** Whether the reply is that of an operation applied now, not a repetition or a refusal. */
export const isApplied = (reply: Reply): boolean => (reply.body as { status?: unknown }).status === "applied";

function repeated(stored: ClientOp, op: OpIdentity): Reply {
  if (stored.deviceId !== op.deviceId || stored.kind !== op.kind) {
    return error(409, "OP_ID_REUSED", "Diese Vorgangskennung gehört zu einem anderen Vorgang.");
  }
  return ok({ status: "duplicate", result: JSON.parse(stored.result) });
}

/**
 * The core rejects with a plain Error and a German message (archived project, billed entry). SQLite's
 * own errors carry a `code`, programming errors are other classes: both stay a 500.
 */
function rejected(e: unknown): Reply {
  if (!(e instanceof Error) || Object.getPrototypeOf(e) !== Error.prototype || "code" in e) throw e;
  return error(409, "REJECTED", e.message);
}

/** Applies the operation and records it in one transaction, unless the same opId was applied before. */
async function exactlyOnce(core: CallQueue, op: OpIdentity, apply: Operation): Promise<Reply> {
  try {
    return await core.write(async () => {
      const stored = await findClientOp(op.opId);
      if (stored) return repeated(stored, op);
      const result = await apply();
      await recordClientOp({ ...op, result: JSON.stringify(result), appliedAt: nowUnix() });
      return ok({ status: "applied", result });
    });
  } catch (e) {
    return rejected(e);
  }
}

export function applyOp(core: CallQueue, device: Device, body: Payload): Promise<Reply> {
  const opId = opIdOf(body.opId);
  const kind = body.kind;
  if (typeof kind !== "string" || !Object.hasOwn(OPERATIONS, kind)) throw badRequest(`kind muss eine von ${OP_KINDS.join(", ")} sein.`);
  // The payload is checked after the lookup, so a repetition of an applied operation is answered as
  // such even when its payload no longer passes (a stricter check after an update of the server).
  const operationOf = OPERATIONS[kind];
  return exactlyOnce(core, { opId, kind, deviceId: device.id }, () => operationOf(payloadOf(body.payload))());
}

/** Where uploads wait until zettel-host copied them, and the opIds being uploaded right now. */
export type ReceiptUploads = { dir: string; inFlight: Set<string> };

/** A kind of file, recognized by its first bytes; the extension follows from it. */
export type FileSignature = { ext: string; matches: (head: Buffer) => boolean };

/** What the server takes as a receipt, recognized by its first bytes; the extension follows from it. */
export const RECEIPT_SIGNATURES: FileSignature[] = [
  { ext: "pdf", matches: (h) => h.subarray(0, 5).toString("latin1") === "%PDF-" },
  { ext: "jpg", matches: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
  { ext: "png", matches: (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: "webp", matches: (h) => h.subarray(0, 4).toString("latin1") === "RIFF" && h.subarray(8, 12).toString("latin1") === "WEBP" },
  {
    ext: "heic",
    matches: (h) => h.subarray(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(h.subarray(8, 12).toString("latin1")),
  },
  { ext: "tif", matches: (h) => ["II*\0", "MM\0*"].includes(h.subarray(0, 4).toString("latin1")) },
  { ext: "xml", matches: (h) => /^(\uFEFF)?<\?xml/.test(h.subarray(0, 8).toString("utf8")) },
];
const SIGNATURE_BYTES = 16;

const MEGABYTE = 1024 * 1024;
const GIGABYTE = 1024 * MEGABYTE;

/** A size as the 413, the log and the page name it: kilobytes up to a megabyte, megabytes up to a gigabyte, then gigabytes with one decimal. */
export const sizeText = (bytes: number) =>
  bytes >= GIGABYTE ? `${+(bytes / GIGABYTE).toFixed(1)} GB` : bytes >= MEGABYTE ? `${Math.round(bytes / MEGABYTE)} MB` : `${Math.round(bytes / 1024)} KB`;

export const tooLarge = (limit: number, headers?: Record<string, string>) =>
  new HttpError(error(413, "PAYLOAD_TOO_LARGE", `Die Datei darf höchstens ${sizeText(limit)} groß sein.`, headers));

/** Judges the first `bytes` of a body (or all of a shorter one) as soon as they are in: a refusal ends the receive before more is written. */
export type HeadCheck = { bytes: number; refusal: (head: Buffer) => HttpError | null };

/**
 * Streams the body into `file`, at most `limit` bytes; returns its first bytes. A body announced
 * as too large is not read (the connection closes after the 413). One that only turns out too large
 * while streaming is read to its end and dropped, so that the client, still sending, gets the 413
 * instead of a reset connection.
 */
export function receiveFile(req: IncomingMessage, file: string, limit: number, headCheck?: HeadCheck): Promise<{ head: Buffer; size: number }> {
  if (Number(req.headers["content-length"] ?? 0) > limit) {
    req.pause();
    return Promise.reject(tooLarge(limit, { connection: "close" }));
  }
  // Broken off while the server looked the opId up: no further event would come.
  if (req.destroyed) return Promise.reject(new Error("aborted"));
  return new Promise((resolve, reject) => {
    const out = createWriteStream(file);
    let size = 0;
    let head = Buffer.alloc(0);
    let judged = headCheck === undefined;
    const fail = (e: unknown) => {
      req.off("data", onData);
      req.pause();
      // The file is closed before the caller learns of it: one that is still open cannot be deleted everywhere (Windows).
      if (out.closed) reject(e);
      else {
        out.once("close", () => reject(e));
        out.destroy();
      }
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        if (!out.destroyed) out.destroy();
        return;
      }
      if (head.length < SIGNATURE_BYTES) head = Buffer.concat([head, chunk]).subarray(0, SIGNATURE_BYTES);
      if (!judged && head.length >= headCheck!.bytes) {
        judged = true;
        const refusal = headCheck!.refusal(head);
        // Nothing of the rest is written, or read: the connection ends with the answer.
        if (refusal) return fail(refusal);
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once("drain", () => req.resume());
      }
    };
    req.on("data", onData);
    req.once("end", () => {
      if (size > limit) return reject(tooLarge(limit));
      const refusal = judged ? null : headCheck!.refusal(head);
      if (refusal) return fail(refusal);
      out.end();
      // Settles with the stream's error too: a last write that failed (a full disk) is no receipt.
      finished(out, (e) => (e ? fail(e) : resolve({ head, size })));
    });
    // Also a phone that loses its connection mid-upload (Node reports "aborted"); the opId is freed.
    req.once("error", fail);
    req.once("close", () => {
      if (!req.complete) fail(new Error("aborted"));
    });
    out.once("error", fail);
  });
}

/** Reads a body to its end and drops it; false when the client broke off or it exceeds MAX_RECEIPT_BYTES. */
export function drain(req: IncomingMessage): Promise<boolean> {
  if (req.destroyed) return Promise.resolve(false);
  return new Promise((resolve) => {
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RECEIPT_BYTES) {
        req.pause();
        resolve(false);
      }
    });
    req.once("end", () => resolve(true));
    req.once("close", () => resolve(req.complete));
    req.once("error", () => resolve(false));
  });
}

/** "Handy 2026-12-06 14-32-05": the time the photo was taken, on the server's clock and zone. */
function receiptName(capturedAt: number, ext: string): string {
  const d = new Date(capturedAt * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `Handy ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}.${ext}`;
}

/**
 * `POST /api/v1/receipts?opId=…&capturedAt=…` with the file as body. The server names the file and
 * puts it into the Eingang folder through zettel-host, where the desktop app shows it as "zu erfassen".
 */
export async function uploadReceipt(core: CallQueue, uploads: ReceiptUploads, device: Device, req: IncomingMessage, query: URLSearchParams): Promise<Reply> {
  const opId = opIdOf(query.get("opId"));
  const capturedAt = query.has("capturedAt") ? unixSeconds(Number(query.get("capturedAt")), "capturedAt") : nowUnix();
  const op = { opId, kind: RECEIPT_KIND, deviceId: device.id };
  // Claimed before the lookup: an upload of the same opId that ends in between has recorded it by then.
  if (uploads.inFlight.has(opId)) return error(409, "IN_PROGRESS", "Dieser Beleg wird gerade schon hochgeladen.", { connection: "close" });
  uploads.inFlight.add(opId);
  const dir = join(uploads.dir, randomUUID());
  try {
    const stored = await core.read(() => findClientOp(opId));
    if (stored) {
      // Read to its end first: a phone still sending would see its connection reset instead of the
      // answer, and send the receipt again and again. A body too large is not read (the connection closes).
      const read = Number(req.headers["content-length"] ?? 0) <= MAX_RECEIPT_BYTES && (await drain(req));
      return read ? repeated(stored, op) : { ...repeated(stored, op), headers: { connection: "close" } };
    }
    mkdirSync(dir, { recursive: true });
    const received = join(dir, "upload");
    const { head, size } = await receiveFile(req, received, MAX_RECEIPT_BYTES);
    if (size === 0) return error(400, "BAD_REQUEST", "Der Beleg ist leer.");
    const type = RECEIPT_SIGNATURES.find((signature) => signature.matches(head));
    if (!type) return error(415, "UNSUPPORTED_FILE", "Als Beleg gehen PDF, JPEG, PNG, HEIC, WebP, TIFF und E-Rechnungen (XML).");
    const named = join(dir, receiptName(capturedAt, type.ext));
    renameSync(received, named);
    // The server's own call: a phone's upload waits in state/uploads, which no device may name.
    const [copied] = await asServerCall(() => addToInbox([named]));
    if (!copied) throw new Error(`zettel-host hat ${named} nicht in den Eingangsordner übernommen.`);
    // The copy stays only with its record: a phone that gets 503 BUSY sends again, and that must not
    // find the first copy next to its own.
    let kept = false;
    try {
      const reply = await exactlyOnce(core, op, async () => ({ name: basename(copied) }));
      kept = isApplied(reply);
      return reply;
    } finally {
      if (!kept) await removeInboxFile(copied);
    }
  } finally {
    uploads.inFlight.delete(opId);
    rmSync(dir, { recursive: true, force: true });
  }
}
