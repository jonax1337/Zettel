/**
 * Files of the connected desktop app (plan 5.7): `POST /api/desktop/uploads?purpose=…&name=…` with the
 * file as body. A host command takes a path of the machine it runs on, and a path of the desktop's
 * computer means nothing here; so the app sends the content and the server stores it, checked, under a
 * path of its own, which the app then passes to the core call (`core-host.ts` takes it like any path
 * inside the data set). Nothing of the client's text becomes part of the path but a sanitised file name.
 *
 * What the file is for decides what it may be: the first bytes, not the name, say what it is, as with
 * the phones' receipts (`mobile-write.ts`). Uploads wait in `cache/uploads`, which no backup or
 * archive reads, until a host command has copied them into the documents or read them; the server
 * deletes them after a day and at start. The logo is the exception: the settings keep its path and
 * every PDF reads it, so it lies below the documents folder, under a name made from its content.
 */
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { basename, join, resolve } from "node:path";
import { errorMessage } from "$lib/utils/error-message";
import { badRequest } from "./api-values";
import { WIN32_DEVICE } from "./core-host";
import type { Log } from "./log";
import { MAX_RECEIPT_BYTES, RECEIPT_SIGNATURES, receiveFile, type FileSignature } from "./mobile-write";
import { error, HttpError, type Reply } from "./reply";

/**
 * Where uploads go: the transient ones, what they may take together, and the folder the logo stays
 * in with what tells which logos the settings still use.
 */
export type DesktopUploads = {
  dir: string;
  budget: UploadBudget;
  now: () => number;
  logoDir: string;
  logosInUse: () => string[];
};

/** What the uploads of all desktop apps may take together; a stolen token cannot fill the disk faster than they leave. */
export const UPLOADS_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** How many uploads there may be at once, however small: each is a folder and a file the sweep has to visit. */
export const UPLOADS_MAX_COUNT = 1000;
/** A file system hands out space in blocks: a 5-byte file takes this much, and so does its folder. */
export const UPLOAD_BLOCK_BYTES = 4096;

/** What an upload of `size` bytes counts against the cap: its folder and its file, each at least a block. */
export const uploadCost = (size: number) => UPLOAD_BLOCK_BYTES + Math.max(size, UPLOAD_BLOCK_BYTES);

/**
 * What the uploads take, kept in memory so that no request has to read the folder: the folders being
 * received into (with what their request announced) and those that are stored. A request reserves its
 * room and checks the cap in one step; the sweep (`sweepUploads`) is what brings the stored ones back
 * in line with the disk.
 */
export class UploadBudget {
  private readonly stored = new Map<string, number>();
  private readonly receiving = new Map<string, number>();
  private storedCost = 0;
  private receivingCost = 0;

  constructor(
    readonly maxBytes: number,
    readonly maxCount: number,
  ) {}

  /** Takes the room for an upload of up to `size` bytes under the name `id`, or says there is none. */
  reserve(id: string, size: number): boolean {
    const cost = uploadCost(size);
    if (this.stored.size + this.receiving.size >= this.maxCount || this.storedCost + this.receivingCost + cost > this.maxBytes) return false;
    this.receiving.set(id, cost);
    this.receivingCost += cost;
    return true;
  }

  /** The upload is over: it counts with what it holds (`size` bytes) or, with null, gives its room back. */
  settle(id: string, size: number | null): void {
    const reserved = this.receiving.get(id);
    if (reserved === undefined) return;
    this.receiving.delete(id);
    this.receivingCost -= reserved;
    if (size !== null) this.record(id, size);
  }

  /** Brings the stored uploads in line with the entries of `dir`: what is gone is dropped, what nobody reserved is counted. */
  sync(dir: string): void {
    const present = new Set(readUploadEntries(dir));
    for (const [id, cost] of this.stored) {
      if (present.has(id)) continue;
      this.stored.delete(id);
      this.storedCost -= cost;
    }
    for (const id of present) {
      if (!this.stored.has(id) && !this.receiving.has(id)) this.record(id, entryBytes(join(dir, id)));
    }
  }

  private record(id: string, size: number): void {
    const cost = uploadCost(size);
    this.stored.set(id, cost);
    this.storedCost += cost;
  }
}

/** An upload nobody used within this long is deleted. */
export const UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_STEM_CHARACTERS = 100;
/** A file name is limited in bytes (255 on Linux), and a name of CJK text is three bytes a character. */
const MAX_STEM_BYTES = 200;
const MAX_REQUEST_NAME_LENGTH = 255;
const LOGO_HASH_LENGTH = 16;
const DEFAULT_STEM = "datei";
const LOGO_STEM = "Logo";
/** A logo this young may belong to a device that is about to save its settings with it. */
const LOGO_GRACE_MS = 60 * 60 * 1000;

const byExtension = (...extensions: string[]) => RECEIPT_SIGNATURES.filter(({ ext }) => extensions.includes(ext));
/** Markup that starts with `<`, with or without declaration (an XRechnung or a CAMT file may omit it). */
const MARKUP = (ext: string): FileSignature => ({ ext, matches: (head) => /^\uFEFF?\s*</.test(head.toString("utf8")) });
/** Text without control characters other than tab and line breaks, as an MT940 statement is. */
const TEXT: FileSignature = { ext: "txt", matches: (head) => head.length > 0 && !head.some((byte) => (byte < 0x20 && ![0x09, 0x0a, 0x0d].includes(byte)) || byte === 0x7f) };

type Purpose = { types: FileSignature[]; keep?: "logo" };
/** What each purpose takes; whatever the host command behind it can read, as it can when picked locally. */
export const PURPOSES: Record<string, Purpose> = {
  // Receipts of expenses and Vorgänge, the Eingang folder, reading and checking a document.
  document: { types: [...byExtension("pdf", "jpg", "png", "webp", "heic", "tif"), MARKUP("xml")] },
  protocol: { types: byExtension("pdf") },
  statement: { types: [MARKUP("xml"), TEXT] },
  logo: { types: [...byExtension("png", "jpg"), MARKUP("svg")], keep: "logo" },
};

/** The code points joined up to the last one that still fits `maxBytes` of UTF-8. */
function cutToBytes(codePoints: string[], maxBytes: number): string {
  let bytes = 0;
  const kept: string[] = [];
  for (const codePoint of codePoints) {
    bytes += Buffer.byteLength(codePoint);
    if (bytes > maxBytes) break;
    kept.push(codePoint);
  }
  return kept.join("");
}

/** The text of the name that goes into the stored file name: no folder, no character a file system or `is_receipt` treats specially. */
export function storedStem(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_")
    .replace(/^[\s.~]+|[\s.]+$/g, "");
  const cut = cutToBytes([...stem].slice(0, MAX_STEM_CHARACTERS), MAX_STEM_BYTES).replace(/[\s.]+$/, "");
  if (cut === "") return DEFAULT_STEM;
  return WIN32_DEVICE.test(cut) ? `_${cut}` : cut;
}

/** `.sta` stays `.sta` for a statement; other text is `.txt`. */
function extensionOf(type: FileSignature, name: string): string {
  const given = /\.(sta|txt)$/i.exec(name)?.[1].toLowerCase();
  return type === TEXT && given ? given : type.ext;
}

/** How often the server looks for uploads that are too old (and at start). */
export const UPLOAD_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** The names in `dir`; none when it is not there. */
function readUploadEntries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/**
 * Deletes the uploads older than `UPLOAD_MAX_AGE_MS`; with `maxAgeMs` 0 all of them. Then the
 * budget, when given, counts what is left: it never reads the folder itself.
 */
export function sweepUploads(dir: string, nowMs: number, maxAgeMs = UPLOAD_MAX_AGE_MS, budget?: UploadBudget): void {
  for (const entry of readUploadEntries(dir)) {
    const path = join(dir, entry);
    // An upload that another request just swept is gone, not an error.
    const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (modified !== undefined && nowMs - modified >= maxAgeMs) rmSync(path, { recursive: true, force: true });
  }
  budget?.sync(dir);
}

/**
 * Sweeps `dir` every `intervalMs`, so that an upload ends within an hour after its day even when
 * nobody uploads again; the timer does not keep the process alive. Returns what stops it.
 */
export function startUploadSweep(dir: string, now: () => number, log: Log, intervalMs = UPLOAD_SWEEP_INTERVAL_MS, budget?: UploadBudget): () => void {
  const timer = setInterval(() => {
    try {
      sweepUploads(dir, now(), UPLOAD_MAX_AGE_MS, budget);
    } catch (e) {
      log(`Hochgeladene Dateien konnten nicht aufgeräumt werden: ${errorMessage(e)}`);
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** The size of the file at `path`, or of all files below it when it is a folder; 0 when it is gone. */
function entryBytes(path: string): number {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return stat?.size ?? 0;
  return readdirSync(path).reduce((sum, name) => sum + entryBytes(join(path, name)), 0);
}

const GENERATED_LOGO = new RegExp(`^${LOGO_STEM}-[0-9a-f]+\\.`);

/**
 * Deletes the logos this route made before, except `keep`, the ones the settings use and those
 * younger than `LOGO_GRACE_MS`: apart from those only the current logo stays.
 */
function removeOldLogos(logoDir: string, keep: string, inUse: string[], nowMs: number): void {
  const used = new Set([keep, ...inUse].map((path) => resolve(path)));
  for (const entry of readdirSync(logoDir)) {
    const path = join(logoDir, entry);
    if (!GENERATED_LOGO.test(entry) || used.has(resolve(path))) continue;
    const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (modified !== undefined && nowMs - modified >= LOGO_GRACE_MS) rmSync(path, { force: true });
  }
}

/** What the server keeps of an upload: the path, and the name under which it keeps it. */
const stored = (path: string): Reply => ({ status: 201, body: { path, name: basename(path) } });

/** Moves the received file to where its purpose keeps it; the reply says where, or why not. */
function store(purpose: Purpose, uploads: DesktopUploads, dir: string, received: string, head: Buffer, name: string): Reply {
  const type = purpose.types.find((signature) => signature.matches(head));
  if (!type) return error(415, "UNSUPPORTED_FILE", `Diese Datei ist hier nicht zulässig; erlaubt sind ${purpose.types.map(({ ext }) => ext).join(", ")}.`);
  const ext = extensionOf(type, name);
  if (purpose.keep === "logo") {
    const hash = createHash("sha256").update(readFileSync(received)).digest("hex").slice(0, LOGO_HASH_LENGTH);
    mkdirSync(uploads.logoDir, { recursive: true });
    const logo = join(uploads.logoDir, `${LOGO_STEM}-${hash}.${ext}`);
    const inUse = uploads.logosInUse();
    copyFileSync(received, logo);
    removeOldLogos(uploads.logoDir, logo, inUse, uploads.now());
    return stored(logo);
  }
  const file = join(dir, `${storedStem(name)}.${ext}`);
  renameSync(received, file);
  return stored(file);
}

/** The room an upload asks for: what its request announces, 25 MB when it announces none; refuses with 507 when the cap leaves none. */
function reserve(uploads: DesktopUploads, id: string, req: IncomingMessage): void {
  const announced = req.headers["content-length"] === undefined ? Number.NaN : Number(req.headers["content-length"]);
  const wanted = Number.isFinite(announced) ? Math.min(announced, MAX_RECEIPT_BYTES) : MAX_RECEIPT_BYTES;
  if (!uploads.budget.reserve(id, wanted)) {
    throw new HttpError(error(507, "UPLOADS_FULL", "Der Speicher für hochgeladene Dateien ist voll. Er leert sich nach einem Tag; bitte später noch einmal versuchen.", { connection: "close" }));
  }
}

export async function uploadDesktopFile(uploads: DesktopUploads, req: IncomingMessage, query: URLSearchParams): Promise<Reply> {
  const purposeName = query.get("purpose") ?? "";
  const name = query.get("name") ?? "";
  if (!Object.hasOwn(PURPOSES, purposeName)) throw badRequest(`purpose muss eine von ${Object.keys(PURPOSES).join(", ")} sein.`);
  if (name === "" || name.length > MAX_REQUEST_NAME_LENGTH) throw badRequest(`name muss der Dateiname sein, höchstens ${MAX_REQUEST_NAME_LENGTH} Zeichen.`);
  const purpose = PURPOSES[purposeName];

  const id = randomUUID();
  reserve(uploads, id, req);
  const dir = join(uploads.dir, id);
  let reply: Reply | undefined;
  let received = 0;
  try {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "upload");
    const { head, size } = await receiveFile(req, file, MAX_RECEIPT_BYTES);
    received = size;
    reply = size === 0 ? error(400, "BAD_REQUEST", "Die Datei ist leer.") : store(purpose, uploads, dir, file, head, name);
    return reply;
  } finally {
    // A rejected or failed upload goes at once; a stored one stays in its folder, the logo is a copy.
    const kept = reply?.status === 201 && purpose.keep !== "logo";
    if (!kept) rmSync(dir, { recursive: true, force: true });
    uploads.budget.settle(id, kept ? received : null);
  }
}
