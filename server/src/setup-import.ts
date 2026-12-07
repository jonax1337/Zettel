/**
 * The backup a new server is filled from over the setup link (plan 6.3), in two calls: `upload` stores the file in the
 * Backup folder, `restore` hands it to `BackupService.restore`. A restore replaces the whole data set and an upload
 * may be gigabytes, so both are strict: every refusal that can be decided from the headers is answered before a byte of
 * the body is read, the file grows under a `.part` name and is renamed only when the whole body has arrived, and the
 * server removes what did not become a restore.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { statfs } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { dirname, join } from "node:path";
import { backupTimestamp } from "$lib/utils/backup";
import { backupFolder, formatRestore, IMPORT_PREFIX, type BackupService } from "./backups";
import type { Log } from "./log";
import { receiveFile, sizeText, tooLarge, type HeadCheck } from "./mobile-write";
import { error, HttpError, type Reply } from "./reply";
import { SETUP_FILE, type SetupStore } from "./setup";

const GIGABYTE = 1024 ** 3;
/** Database and all documents of a data set; a larger file is refused before it is read. */
export const MAX_BACKUP_UPLOAD_BYTES = 8 * GIGABYTE;
/** What the volume must have left beyond twice the upload: the restore unpacks it next to the file. */
export const FREE_SPACE_RESERVE_BYTES = GIGABYTE;
/** An upload that moves no byte for this long is cut, like a file transfer in `http.ts` (`FILE_IDLE_TIMEOUT_MS`): the upload as a whole has no time limit. */
export const UPLOAD_IDLE_TIMEOUT_MS = 60_000;
/** An upload that is still arriving. */
const PART_SUFFIX = ".part";
/** An upload that arrived whole and waits for `restore`: no backup yet, neither listed nor readable as one, until the restore starts. */
const UPLOADED_SUFFIX = ".upload";
const ZIP_SIGNATURE = Buffer.from("PK\x03\x04", "latin1");
/** The magic of an encrypted backup (`crypto.rs`). */
const ENCRYPTED_SIGNATURE = Buffer.from("ZETTEL-ENC-1", "latin1");

export const requiredFreeBytes = (uploadBytes: number) => 2 * uploadBytes + FREE_SPACE_RESERVE_BYTES;

/** The largest upload that `free` bytes take (the inverse of `requiredFreeBytes`), at most the limit. */
const fittingUploadBytes = (free: number) => Math.min(MAX_BACKUP_UPLOAD_BYTES, Math.max(0, Math.floor((free - FREE_SPACE_RESERVE_BYTES) / 2)));

/** What the volume of a folder has free for this user. */
export type FreeBytes = (folder: string) => Promise<number>;

export const freeBytesOf: FreeBytes = async (folder) => {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
};

/** Answers without reading the body: the request is paused, and the connection closes after the answer. */
export function refuseUnread(req: IncomingMessage, reply: Reply): never {
  req.pause();
  throw new HttpError({ ...reply, headers: { ...reply.headers, connection: "close" } });
}

/** The size the request announces; a body of no known size, no size or too large is refused unread. */
function announcedSize(req: IncomingMessage): number {
  const header = req.headers["content-length"];
  if (header === undefined || !/^\d+$/.test(header)) refuseUnread(req, error(411, "LENGTH_REQUIRED", "Die Anfrage muss ihre Größe in Content-Length nennen."));
  const size = Number(header);
  if (size === 0) refuseUnread(req, error(400, "BAD_REQUEST", "Die Datei ist leer."));
  if (size > MAX_BACKUP_UPLOAD_BYTES) refuseUnread(req, tooLarge(MAX_BACKUP_UPLOAD_BYTES).reply);
  return size;
}

const isBackup = (head: Buffer) => [ZIP_SIGNATURE, ENCRYPTED_SIGNATURE].some((signature) => head.subarray(0, signature.length).equals(signature));

/** The first bytes of a backup, judged as they come: a file that is none is refused with the first chunk, not after its last byte. */
const BACKUP_SIGNATURE_CHECK: HeadCheck = {
  bytes: Math.max(ZIP_SIGNATURE.length, ENCRYPTED_SIGNATURE.length),
  refusal: (head) => (isBackup(head) ? null : new HttpError(error(415, "UNSUPPORTED_FILE", "Das ist kein Zettel-Backup: Erwartet wird die ZIP-Datei eines Backups, auch verschlüsselt."))),
};

/** `<stem>.zip`, or `<stem>-2.zip` and on while a file of that name lies in `folder`: an earlier import is never replaced. */
function freeName(folder: string, stem: string): string {
  let name = `${stem}.zip`;
  for (let n = 2; existsSync(join(folder, name)); n++) name = `${stem}-${n}.zip`;
  return name;
}

/** Deletes the uploads an earlier run left half received or never restored; returns their names. */
export function removeLeftoverUploads(folder: string): string[] {
  if (!existsSync(folder)) return [];
  const leftovers = readdirSync(folder).filter(
    (name) => name.startsWith(`${IMPORT_PREFIX}-`) && [PART_SUFFIX, UPLOADED_SUFFIX].some((suffix) => name.endsWith(`.zip${suffix}`)),
  );
  for (const name of leftovers) rmSync(join(folder, name), { force: true });
  return leftovers;
}

/** The reply of a failed restore with what the page cannot read from the status: `removed` says that the server deleted the uploaded file, so that the page asks for it anew. */
function saying(reply: Reply, { removed }: { removed: boolean }): Reply {
  const { error: failure } = reply.body as { error: object };
  return { ...reply, body: { error: { ...failure, removed } } };
}

/** The refusal once a device is paired: what the owner would set up was set up by then. */
export const lockedImport = (): Reply => error(409, "SETUP_LOCKED", "Ein Gerät ist schon gekoppelt: Ein Backup lässt sich hier nicht mehr einspielen, nur mit `zettel-server restore`.");

export type SetupImportDeps = {
  backups: BackupService;
  setup: SetupStore;
  folder: string;
  now: () => number;
  log: Log;
  freeBytes: FreeBytes;
  /** How long the body of an upload may stand still. */
  idleMs: number;
  /** Whether the setup link may still import: asked again after the body arrived and when the restore starts, since a device can be paired meanwhile. */
  importOpen: () => boolean;
};

export class SetupImport {
  /** The name of the uploaded backup that waits for `restore`; the next upload replaces it. */
  private stored: string | null = null;
  /** An upload or a restore is running: there is one at a time. */
  private inProgress = false;

  constructor(private readonly deps: SetupImportDeps) {}

  private path(name: string) {
    return join(this.deps.folder, name);
  }

  /** An upload or a restore is running. */
  get busy(): boolean {
    return this.inProgress;
  }

  /** Where the upload stored as `name` waits for the restore. */
  private waiting(name: string) {
    return this.path(`${name}${UPLOADED_SUFFIX}`);
  }

  /**
   * What the page checks before it sends a file: the space the volume of the Backup folder has for an upload, counting
   * the one that waits (the next upload deletes it first) and not creating the folder.
   */
  async room(): Promise<{ backupFreeBytes: number; backupFitsBytes: number }> {
    let probe = this.deps.folder;
    while (!existsSync(probe)) probe = dirname(probe);
    const waitingBytes = this.stored === null ? 0 : statSync(this.waiting(this.stored)).size;
    const free = (await this.deps.freeBytes(probe)) + waitingBytes;
    return { backupFreeBytes: free, backupFitsBytes: fittingUploadBytes(free) };
  }

  /**
   * `POST /api/setup/backup`: the file as body, stored as `import-<time>.zip.upload` and called `import-<time>.zip`.
   * `accepted` runs when every refusal that the headers allow is behind: the client may send the body now.
   */
  async upload(req: IncomingMessage, accepted: () => void): Promise<Reply> {
    const size = announcedSize(req);
    if (this.inProgress) refuseUnread(req, error(409, "IMPORT_BUSY", "Es läuft schon ein Upload oder Einspielen."));
    this.inProgress = true;
    try {
      // The new upload replaces the one that waited, which also gives its room back.
      if (this.stored !== null) rmSync(this.waiting(this.stored), { force: true });
      this.stored = null;
      mkdirSync(this.deps.folder, { recursive: true });
      const free = await this.deps.freeBytes(this.deps.folder);
      if (free < requiredFreeBytes(size)) {
        refuseUnread(
          req,
          error(
            507,
            "INSUFFICIENT_STORAGE",
            `Auf dem Server ist zu wenig Platz: Für ${sizeText(size)} braucht er ${sizeText(requiredFreeBytes(size))} frei (das Doppelte der Größe plus ${sizeText(FREE_SPACE_RESERVE_BYTES)}), er hat ${sizeText(free)}.`,
          ),
        );
      }
      accepted();
      return await this.receive(req);
    } finally {
      this.inProgress = false;
    }
  }

  private async receive(req: IncomingMessage): Promise<Reply> {
    const name = freeName(this.deps.folder, `${IMPORT_PREFIX}-${backupTimestamp(new Date(this.deps.now()))}`);
    const part = this.path(`${name}${PART_SUFFIX}`);
    // A cut connection ends the receive like a client that broke off: the part is deleted and the upload freed.
    req.setTimeout(this.deps.idleMs, () => req.destroy());
    try {
      const { size } = await receiveFile(req, part, MAX_BACKUP_UPLOAD_BYTES, BACKUP_SIGNATURE_CHECK);
      // A device may have been paired while the body arrived (a code issued before is good for ten minutes).
      if (!this.deps.importOpen()) return lockedImport();
      renameSync(part, this.waiting(name));
      this.stored = name;
      this.deps.log(`Backup über den Einrichtungslink hochgeladen: ${name} (${sizeText(size)}).`);
      return { status: 201, body: { name, size } };
    } finally {
      req.setTimeout(0);
      rmSync(part, { force: true });
    }
  }

  /**
   * `POST /api/setup/restore`: restores the backup that was uploaded as `name`, and nothing else (`BackupService` would take
   * any file of the Backup folder or any path). A backup that is refused or whose restore fails is removed, with the password
   * wrong too: nothing stays of it. The upload gets its `.zip` name only now, when the restore starts.
   */
  async restore(name: string, password: string | null): Promise<Reply> {
    if (this.inProgress) return error(409, "IMPORT_BUSY", "Es läuft schon ein Upload oder Einspielen.");
    if (!this.deps.importOpen()) return this.refuseLocked();
    if (name !== this.stored) return error(409, "NOT_UPLOADED", "Dieses Backup ist nicht hochgeladen worden. Zuerst die Datei hochladen.");
    this.inProgress = true;
    const importedBefore = this.deps.setup.imported;
    let replaced = false;
    let file = name;
    try {
      this.markImported();
      file = this.becomeBackup(name);
      const report = await this.deps.backups.restore(file, password, {
        ownsFile: true,
        // The file is no longer the one that waits: it is the source of the data now.
        onKept: () => {
          replaced = true;
          this.stored = null;
        },
      });
      return { status: 200, body: { ...report, text: formatRestore(report) } };
    } catch (e) {
      if (!replaced) {
        this.setImported(importedBefore);
        this.waitAgainOrForget(name, file);
      }
      throw e instanceof HttpError ? new HttpError(saying(e.reply, { removed: this.isGone(name, file) })) : e;
    } finally {
      this.inProgress = false;
    }
  }

  /** The uploaded file as a backup of the folder, under its own name unless one of that name appeared meanwhile (an earlier import is never replaced). */
  private becomeBackup(name: string): string {
    const file = existsSync(this.path(name)) ? freeName(this.deps.folder, name.slice(0, -".zip".length)) : name;
    renameSync(this.waiting(name), this.path(file));
    return file;
  }

  /** The lock came with a device that was paired after the upload: what waits is deleted, since nothing will restore it. */
  private refuseLocked(): Reply {
    const had = this.stored !== null;
    if (this.stored !== null) rmSync(this.waiting(this.stored), { force: true });
    this.stored = null;
    return saying(lockedImport(), { removed: had });
  }

  /** Neither the waiting upload nor the backup made of it exists any more. */
  private isGone(name: string, file: string): boolean {
    return !existsSync(this.waiting(name)) && !existsSync(this.path(file));
  }

  /** The restore replaced nothing: a file the service never touched waits again, and one it removed is forgotten. */
  private waitAgainOrForget(name: string, file: string): void {
    if (existsSync(this.path(file))) renameSync(this.path(file), this.waiting(name));
    if (!existsSync(this.waiting(name))) this.stored = null;
  }

  /**
   * Before anything is replaced, so that a crash in between leaves a server that gives no link either: an import is
   * not the setup of an empty server, and a link in the log would let whoever reads it replace the data again.
   */
  private markImported(): void {
    try {
      this.deps.setup.setImported(true);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.deps.log(`Das Backup wurde nicht eingespielt: ${SETUP_FILE} ließ sich nicht schreiben (${why}).`);
      throw new HttpError(error(500, "SETUP_WRITE_FAILED", `Der Zustand der Einrichtung ließ sich nicht schreiben (${why}). Das Backup wurde nicht eingespielt, die Daten sind unverändert.`));
    }
  }

  /** The restore did not replace the data: the flag goes back to what it was. A failed write is logged, the restore's own error stays. */
  private setImported(value: boolean): void {
    try {
      this.deps.setup.setImported(value);
    } catch (e) {
      this.deps.log(`${SETUP_FILE} ließ sich nicht zurücksetzen: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
