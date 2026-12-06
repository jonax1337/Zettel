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
 * Where uploads go: the transient ones, how much of them the server holds at most, and the folder the
 * logo stays in with what tells which logos the settings still use.
 */
export type DesktopUploads = {
  dir: string;
  maxBytes: number;
  /** The folders being received into, with the bytes each may still take (what its request announced). */
  inFlight: Map<string, number>;
  logoDir: string;
  logosInUse: () => string[];
};

/** What the uploads of all desktop apps may take together; a stolen token cannot fill the disk faster than they leave. */
export const UPLOADS_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** An upload nobody used within this long is deleted. */
export const UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_STEM_CHARACTERS = 100;
/** A file name is limited in bytes (255 on Linux), and a name of CJK text is three bytes a character. */
const MAX_STEM_BYTES = 200;
const MAX_REQUEST_NAME_LENGTH = 255;
const LOGO_HASH_LENGTH = 16;
const DEFAULT_STEM = "datei";
const LOGO_STEM = "Logo";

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

/** Deletes the uploads older than `UPLOAD_MAX_AGE_MS`; with `maxAgeMs` 0 all of them. */
export function sweepUploads(dir: string, nowMs: number, maxAgeMs = UPLOAD_MAX_AGE_MS): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
  for (const entry of entries) {
    const path = join(dir, entry);
    // An upload that another request just swept is gone, not an error.
    const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (modified !== undefined && nowMs - modified >= maxAgeMs) rmSync(path, { recursive: true, force: true });
  }
}

/**
 * Sweeps `dir` every `intervalMs`, so that an upload ends within an hour after its day even when
 * nobody uploads again; the timer does not keep the process alive. Returns what stops it.
 */
export function startUploadSweep(dir: string, now: () => number, log: Log, intervalMs = UPLOAD_SWEEP_INTERVAL_MS): () => void {
  const timer = setInterval(() => {
    try {
      sweepUploads(dir, now());
    } catch (e) {
      log(`Hochgeladene Dateien konnten nicht aufgeräumt werden: ${errorMessage(e)}`);
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** The size of all files below `dir`, leaving out its entries named in `skip`. */
function folderBytes(dir: string, skip: ReadonlySet<string> = new Set()): number {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw e;
  }
  return entries
    .filter((entry) => !skip.has(entry.name))
    .reduce((sum, entry) => sum + (entry.isDirectory() ? folderBytes(join(dir, entry.name)) : (statSync(join(dir, entry.name), { throwIfNoEntry: false })?.size ?? 0)), 0);
}

const GENERATED_LOGO = new RegExp(`^${LOGO_STEM}-[0-9a-f]+\\.`);

/** Deletes the logos this route made before, except `keep` and the ones the settings use: only the current logo stays. */
function removeOldLogos(logoDir: string, keep: string, inUse: string[]): void {
  const used = new Set([keep, ...inUse].map((path) => resolve(path)));
  for (const entry of readdirSync(logoDir)) {
    const path = join(logoDir, entry);
    if (GENERATED_LOGO.test(entry) && !used.has(resolve(path))) rmSync(path, { force: true });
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
    removeOldLogos(uploads.logoDir, logo, inUse);
    return stored(logo);
  }
  const file = join(dir, `${storedStem(name)}.${ext}`);
  renameSync(received, file);
  return stored(file);
}

/**
 * Takes the room for the file a request announces (25 MB when it announces none) before anything is
 * read, or refuses with 507: what lies in the folder, plus what the requests being received may still
 * write, plus this one must stay within the cap. Checked and entered in one go, so that requests
 * arriving together cannot each find room that is gone when all of them are written.
 */
function reserve(uploads: DesktopUploads, id: string, req: IncomingMessage): void {
  const announced = req.headers["content-length"] === undefined ? Number.NaN : Number(req.headers["content-length"]);
  const wanted = Number.isFinite(announced) ? Math.min(announced, MAX_RECEIPT_BYTES) : MAX_RECEIPT_BYTES;
  const reserved = [...uploads.inFlight.values()].reduce((sum, bytes) => sum + bytes, 0);
  if (folderBytes(uploads.dir, new Set(uploads.inFlight.keys())) + reserved + wanted > uploads.maxBytes) {
    throw new HttpError(error(507, "UPLOADS_FULL", "Der Speicher für hochgeladene Dateien ist voll. Er leert sich nach einem Tag; bitte später noch einmal versuchen.", { connection: "close" }));
  }
  uploads.inFlight.set(id, wanted);
}

export async function uploadDesktopFile(uploads: DesktopUploads, req: IncomingMessage, query: URLSearchParams, nowMs: number): Promise<Reply> {
  const purposeName = query.get("purpose") ?? "";
  const name = query.get("name") ?? "";
  if (!Object.hasOwn(PURPOSES, purposeName)) throw badRequest(`purpose muss eine von ${Object.keys(PURPOSES).join(", ")} sein.`);
  if (name === "" || name.length > MAX_REQUEST_NAME_LENGTH) throw badRequest(`name muss der Dateiname sein, höchstens ${MAX_REQUEST_NAME_LENGTH} Zeichen.`);
  const purpose = PURPOSES[purposeName];

  sweepUploads(uploads.dir, nowMs);
  const id = randomUUID();
  reserve(uploads, id, req);
  const dir = join(uploads.dir, id);
  let reply: Reply | undefined;
  try {
    mkdirSync(dir, { recursive: true });
    const received = join(dir, "upload");
    const { head, size } = await receiveFile(req, received);
    reply = size === 0 ? error(400, "BAD_REQUEST", "Die Datei ist leer.") : store(purpose, uploads, dir, received, head, name);
    return reply;
  } finally {
    // A rejected or failed upload goes at once; a stored one stays in its folder, the logo is a copy.
    if (reply?.status !== 201 || purpose.keep === "logo") rmSync(dir, { recursive: true, force: true });
    // What a stored upload took is on disk now and counts there.
    uploads.inFlight.delete(id);
  }
}
