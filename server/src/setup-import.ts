/**
 * The backup a new server is filled from over the setup link (plan 6.3), in two calls: `upload` stores the file in the
 * Backup folder, `restore` hands it to `BackupService.restore`. A restore replaces the whole data set and an upload
 * may be gigabytes, so both are strict: every refusal that can be decided from the headers is answered before a byte of
 * the body is read, the file grows under a `.part` name and is renamed only when the whole body has arrived, and the
 * server removes what did not become a restore.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { statfs } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { backupTimestamp } from "$lib/utils/backup";
import { backupFolder, formatRestore, IMPORT_PREFIX, type BackupService } from "./backups";
import type { Log } from "./log";
import { receiveFile, sizeText, tooLarge } from "./mobile-write";
import { error, HttpError, type Reply } from "./reply";
import { SETUP_FILE, type SetupStore } from "./setup";

const GIGABYTE = 1024 ** 3;
/** Database and all documents of a data set; a larger file is refused before it is read. */
export const MAX_BACKUP_UPLOAD_BYTES = 8 * GIGABYTE;
/** What the volume must have left beyond twice the upload: the restore unpacks it next to the file. */
export const FREE_SPACE_RESERVE_BYTES = GIGABYTE;
const PART_SUFFIX = ".part";
const ZIP_SIGNATURE = Buffer.from("PK\x03\x04", "latin1");
/** The magic of an encrypted backup (`crypto.rs`). */
const ENCRYPTED_SIGNATURE = Buffer.from("ZETTEL-ENC-1", "latin1");

export const requiredFreeBytes = (uploadBytes: number) => 2 * uploadBytes + FREE_SPACE_RESERVE_BYTES;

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

/** `<stem>.zip`, or `<stem>-2.zip` and on while a file of that name lies in `folder`: an earlier import is never replaced. */
function freeName(folder: string, stem: string): string {
  let name = `${stem}.zip`;
  for (let n = 2; existsSync(join(folder, name)); n++) name = `${stem}-${n}.zip`;
  return name;
}

/** Deletes the uploads an earlier run left half received; returns their names. */
export function removeLeftoverUploads(folder: string): string[] {
  if (!existsSync(folder)) return [];
  const leftovers = readdirSync(folder).filter((name) => name.startsWith(`${IMPORT_PREFIX}-`) && name.endsWith(`.zip${PART_SUFFIX}`));
  for (const name of leftovers) rmSync(join(folder, name), { force: true });
  return leftovers;
}

export type SetupImportDeps = { backups: BackupService; setup: SetupStore; folder: string; now: () => number; log: Log; freeBytes: FreeBytes };

export class SetupImport {
  /** The name of the uploaded backup that waits for `restore`; the next upload replaces it. */
  private stored: string | null = null;
  /** An upload or a restore is running: there is one at a time. */
  private busy = false;

  constructor(private readonly deps: SetupImportDeps) {}

  private path(name: string) {
    return join(this.deps.folder, name);
  }

  /** `POST /api/setup/backup`: the file as body, stored as `import-<time>.zip`. */
  async upload(req: IncomingMessage): Promise<Reply> {
    const size = announcedSize(req);
    if (this.busy) refuseUnread(req, error(409, "IMPORT_BUSY", "Es läuft schon ein Upload oder Einspielen."));
    this.busy = true;
    try {
      // The new upload replaces the one that waited, which also gives its room back.
      if (this.stored !== null) rmSync(this.path(this.stored), { force: true });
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
      return await this.receive(req);
    } finally {
      this.busy = false;
    }
  }

  private async receive(req: IncomingMessage): Promise<Reply> {
    const name = freeName(this.deps.folder, `${IMPORT_PREFIX}-${backupTimestamp(new Date(this.deps.now()))}`);
    const part = this.path(`${name}${PART_SUFFIX}`);
    try {
      const { head, size } = await receiveFile(req, part, MAX_BACKUP_UPLOAD_BYTES);
      if (!isBackup(head)) {
        return error(415, "UNSUPPORTED_FILE", "Das ist kein Zettel-Backup: Erwartet wird die ZIP-Datei eines Backups, auch verschlüsselt.");
      }
      renameSync(part, this.path(name));
      this.stored = name;
      this.deps.log(`Backup über den Einrichtungslink hochgeladen: ${name} (${sizeText(size)}).`);
      return { status: 201, body: { name, size } };
    } finally {
      rmSync(part, { force: true });
    }
  }

  /**
   * `POST /api/setup/restore`: restores the backup that was uploaded as `name`, and nothing else (`BackupService` would take
   * any file of the Backup folder or any path). A backup that is refused or whose restore fails is removed, with the password
   * wrong too: nothing stays of it.
   */
  async restore(name: string, password: string | null): Promise<Reply> {
    if (this.busy) return error(409, "IMPORT_BUSY", "Es läuft schon ein Upload oder Einspielen.");
    if (name !== this.stored) return error(409, "NOT_UPLOADED", "Dieses Backup ist nicht hochgeladen worden. Zuerst die Datei hochladen.");
    this.busy = true;
    const importedBefore = this.deps.setup.imported;
    let replaced = false;
    try {
      this.markImported();
      const report = await this.deps.backups.restore(name, password, {
        ownsFile: true,
        // The file is no longer the one that waits: it is the source of the data now.
        onKept: () => {
          replaced = true;
          this.stored = null;
        },
      });
      return { status: 200, body: { ...report, text: formatRestore(report) } };
    } catch (e) {
      // The service removed the file unless the data set came from it (`onKept`) or the restore never started.
      if (!existsSync(this.path(name))) this.stored = null;
      if (!replaced) this.setImported(importedBefore);
      throw e;
    } finally {
      this.busy = false;
    }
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
