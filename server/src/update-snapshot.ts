/**
 * The way back of an update (`docs/server-updates.md`, 3): before the server is replaced it copies its database and `state/`
 * raw into `<data>/update-snapshots/pre-<version>/`, and `zettel-server update-rollback`, run by the old image while no
 * server runs, puts them back. `documents/` is never part of it: the backup before the update covers it, and a rollback must
 * not take away what was filed since. The snapshot holds the TLS key, the tokens and the password hash of `state/`, so the
 * folder is as private as `state/` is.
 */
import { randomBytes } from "node:crypto";
import { closeSync, copyFileSync, cpSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { backupTimestamp } from "$lib/utils/backup";
import { adminAccessFile } from "./admin";
import { syncDirectory, writeJsonAtomic } from "./atomic-file";
import { makePrivateDir, type DataDir } from "./data-dir";

/** The files that make up the database; `zettel.db.bak` of a restore is not one of them. */
export const DATABASE_FILES = ["zettel.db", "zettel.db-wal", "zettel.db-shm", "zettel.db-journal"] as const;

const STATE_FOLDER = "state";
const MANIFEST = "snapshot.json";
const ROLLBACK_MARKER = "rollback.json";
const SNAPSHOT_PREFIX = "pre-";
const STALE_PREFIX = "stale-";
const TEMPORARY_PREFIX = ".tmp-";

export type SnapshotManifest = { version: 1; from: string; to: string; createdAt: string };

/** The folders an update works in, as far as the snapshot is concerned. */
export type SnapshotDirs = Pick<DataDir, "root" | "state" | "updateSnapshots">;

export const snapshotName = (from: string) => `${SNAPSHOT_PREFIX}${from}`;

/** What `state/` keeps only for the process that runs: its admin key (new at every start) and half-written files. */
const isRestorable = (state: string, path: string) => path !== adminAccessFile(state) && !path.endsWith(".tmp");

function syncFile(path: string): void {
  const fd = openSync(path, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Flushes a file, or a folder with everything below it and the entries of each folder: a copy made by `cpSync` is on the disk afterwards. */
function syncTree(path: string): void {
  if (!statSync(path).isDirectory()) return syncFile(path);
  for (const entry of readdirSync(path)) syncTree(join(path, entry));
  syncDirectory(path);
}

/** A copy that is on the disk, not only in its cache, when the call returns. */
function copyDurably(source: string, target: string): void {
  copyFileSync(source, target);
  syncFile(target);
}

function copyDatabaseFiles(from: string, to: string): void {
  for (const name of DATABASE_FILES) if (existsSync(join(from, name))) copyFileSync(join(from, name), join(to, name));
}

function copyState(state: string, to: string): void {
  cpSync(state, to, { recursive: true, filter: (path) => isRestorable(state, path) });
}

/**
 * Copies the database (closed, its WAL checkpointed) and `state/` into a new `pre-<from>` folder, in a temporary one
 * that takes its name only when it is complete; an older snapshot is replaced. Returns the folder.
 */
export function takeSnapshot(dirs: SnapshotDirs, manifest: Omit<SnapshotManifest, "version" | "createdAt">, now: Date): string {
  const { root, state, updateSnapshots } = dirs;
  makePrivateDir(updateSnapshots);
  for (const entry of readdirSync(updateSnapshots)) {
    if (entry.startsWith(TEMPORARY_PREFIX)) rmSync(join(updateSnapshots, entry), { recursive: true, force: true });
  }
  const temporary = join(updateSnapshots, `${TEMPORARY_PREFIX}${randomBytes(6).toString("hex")}`);
  mkdirSync(temporary, { mode: 0o700 });
  try {
    copyDatabaseFiles(root, temporary);
    copyState(state, join(temporary, STATE_FOLDER));
    writeJsonAtomic(join(temporary, MANIFEST), { version: 1, ...manifest, createdAt: now.toISOString() } satisfies SnapshotManifest);
    syncTree(temporary);
  } catch (e) {
    rmSync(temporary, { recursive: true, force: true });
    throw e;
  }
  for (const entry of readdirSync(updateSnapshots)) {
    if (entry.startsWith(SNAPSHOT_PREFIX)) rmSync(join(updateSnapshots, entry), { recursive: true, force: true });
  }
  const snapshot = join(updateSnapshots, snapshotName(manifest.from));
  renameSync(temporary, snapshot);
  syncDirectory(updateSnapshots);
  return snapshot;
}

/**
 * A server that starts normally has no use for the snapshot of its own version: it was taken for an update that did not
 * happen (the old container was started again) or that was rolled back, and a later `update-rollback` must not jump back to
 * data that is out of date. The folder is renamed to `stale-pre-<version>-<time>` instead of removed, and only the newest of
 * these is kept. Returns the new folder, or null when there was no snapshot.
 */
export function retireSnapshot(dirs: SnapshotDirs, version: string, now: Date): string | null {
  const { updateSnapshots } = dirs;
  const snapshot = join(updateSnapshots, snapshotName(version));
  if (!existsSync(snapshot)) return null;
  for (const entry of readdirSync(updateSnapshots)) {
    if (entry.startsWith(STALE_PREFIX)) rmSync(join(updateSnapshots, entry), { recursive: true, force: true });
  }
  const stale = join(updateSnapshots, `${STALE_PREFIX}${snapshotName(version)}-${backupTimestamp(now)}`);
  renameSync(snapshot, stale);
  syncDirectory(updateSnapshots);
  return stale;
}

function readManifest(snapshot: string): SnapshotManifest | null {
  try {
    const manifest = JSON.parse(readFileSync(join(snapshot, MANIFEST), "utf8")) as Partial<SnapshotManifest>;
    return manifest?.version === 1 && typeof manifest.from === "string" ? (manifest as SnapshotManifest) : null;
  } catch {
    return null;
  }
}

export type RollbackReport = {
  /** The snapshot that was put back, and the version it was taken at. */
  snapshot: string;
  from: string;
  /** Where the data of the failed update went, so that nothing is lost. */
  failed: string;
};

/** What `zettel-server update-rollback` prints. */
export const formatRollback = ({ from, snapshot, failed }: RollbackReport) =>
  [`Zurückgerollt auf Version ${from}: Datenbank und state/ stammen aus ${snapshot}.`, `Was das gescheiterte Update hinterlassen hat, liegt in ${failed}.`].join("\n");

/** Progress of a rollback, in `update-snapshots/rollback.json`: what a second run needs to carry on where the first stopped. */
type RollbackMarker = { failed: string; moved: boolean };

const markerFile = (updateSnapshots: string) => join(updateSnapshots, ROLLBACK_MARKER);

function readMarker(updateSnapshots: string): RollbackMarker | null {
  try {
    const marker = JSON.parse(readFileSync(markerFile(updateSnapshots), "utf8")) as Partial<RollbackMarker>;
    return typeof marker?.failed === "string" && /^failed-[\w-]+$/.test(marker.failed) ? { failed: marker.failed, moved: marker.moved === true } : null;
  } catch {
    return null;
  }
}

/** The snapshot of exactly this version: the image that rolls back is the one that took it, and no other one may. */
function snapshotOf(version: string, updateSnapshots: string): string {
  const snapshot = join(updateSnapshots, snapshotName(version));
  if (readManifest(snapshot)?.from !== version || !existsSync(join(snapshot, "zettel.db")) || !existsSync(join(snapshot, STATE_FOLDER))) {
    const found = existsSync(updateSnapshots) ? readdirSync(updateSnapshots).filter((name) => name.startsWith(SNAPSHOT_PREFIX)) : [];
    throw new Error(
      `Es gibt keinen vollständigen Snapshot der Version ${version} (${updateSnapshots}); vorhanden: ${found.length === 0 ? "keiner" : found.join(", ")}. Zurückrollen geht nur mit dem Image der Version, die ihn angelegt hat.`,
    );
  }
  return snapshot;
}

/** A new folder for what the failed update left, `failed-<time>`, or the one a first run of this rollback made. */
function failedFolder(updateSnapshots: string, now: Date): RollbackMarker {
  const earlier = readMarker(updateSnapshots);
  if (earlier) return earlier;
  const base = `failed-${backupTimestamp(now)}`;
  let name = base;
  for (let counter = 2; existsSync(join(updateSnapshots, name)); counter += 1) name = `${base}-${counter}`;
  const marker = { failed: name, moved: false };
  writeJsonAtomic(markerFile(updateSnapshots), marker);
  return marker;
}

/** Puts `item` of the snapshot in place, unless it is there: a copy next to it that is renamed, so that it appears whole or not at all. */
function restoreItem(snapshot: string, root: string, item: string): void {
  const source = join(snapshot, item);
  const target = join(root, item);
  if (!existsSync(source) || existsSync(target)) return;
  const copy = `${target}.restoring`;
  rmSync(copy, { recursive: true, force: true });
  if (item === STATE_FOLDER) {
    cpSync(source, copy, { recursive: true });
    syncTree(copy);
  } else copyDurably(source, copy);
  renameSync(copy, target);
  syncDirectory(root);
}

/**
 * Puts the snapshot of `version` back while no server runs: the database files and `state/` as they are now go to
 * `update-snapshots/failed-<time>/`, the snapshot is copied in their place (it stays, for another try). Never touches
 * `documents/`. A run that was interrupted is finished by running it again: `rollback.json` remembers where the
 * failed data went and whether it is there, so nothing already put back is moved away a second time.
 */
export function rollbackUpdate(dirs: SnapshotDirs, version: string, now: Date): RollbackReport {
  const { root, updateSnapshots } = dirs;
  const snapshot = snapshotOf(version, updateSnapshots);
  const marker = failedFolder(updateSnapshots, now);
  const failed = join(updateSnapshots, marker.failed);
  const items = [...DATABASE_FILES, STATE_FOLDER];
  if (!marker.moved) {
    mkdirSync(failed, { recursive: true, mode: 0o700 });
    for (const item of items) if (existsSync(join(root, item))) renameSync(join(root, item), join(failed, item));
    syncDirectory(failed);
    syncDirectory(root);
    writeJsonAtomic(markerFile(updateSnapshots), { ...marker, moved: true } satisfies RollbackMarker);
  }
  for (const item of items) restoreItem(snapshot, root, item);
  rmSync(markerFile(updateSnapshots), { force: true });
  return { snapshot, from: version, failed };
}
