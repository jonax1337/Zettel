import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** What the server keeps in its data directory (plan: "Datenverzeichnis des Servers"). */
export type DataDir = {
  root: string;
  database: string;
  documents: string;
  state: string;
  /** Certificate and key of the TLS mode; zettel-host creates the folder with them. */
  tls: string;
  /** Receipts from phones until zettel-host has copied them into the Eingang folder. */
  uploads: string;
  cache: string;
  /** Where a connected desktop app's Jahresarchiv is written: the one folder of the cache a device may name as a target. */
  archives: string;
  /** Files of a connected desktop app, below `cache/` so that remote host calls reach them and no backup does. */
  desktopUploads: string;
  /** What an update leaves for a way back: raw copies of the database and `state/` (`update-snapshot.ts`). Created when it is needed. */
  updateSnapshots: string;
};

/** Companion mode: the desktop app's database and documents folder instead of the server's own. */
export type DesktopFiles = { database: string; documents: string };

export function dataDirAt(root: string): DataDir {
  return {
    root,
    database: join(root, "zettel.db"),
    documents: join(root, "documents"),
    state: join(root, "state"),
    tls: join(root, "state", "tls"),
    uploads: join(root, "state", "uploads"),
    cache: join(root, "cache"),
    archives: join(root, "cache", "archives"),
    desktopUploads: join(root, "cache", "uploads"),
    updateSnapshots: join(root, "update-snapshots"),
  };
}

/** A tool of Windows by full path: a `whoami` of Git or MSYS may come first on the PATH. */
const windowsTool = (name: string) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", name);

let userSid: string | undefined;

/** SID of the user the server runs as (`whoami /user` prints `"name","S-1-5-…"`). */
function currentUserSid(): string {
  if (userSid === undefined) {
    const line = execFileSync(windowsTool("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }).trim();
    userSid = line.slice(line.lastIndexOf(",") + 1).replaceAll('"', "");
  }
  return userSid;
}

/**
 * On Windows the mode of mkdirSync is ignored and a folder inherits its parent's permissions; this
 * gives a new folder exactly the server's user and SYSTEM, both inherited by everything inside.
 */
function restrictToUser(path: string): void {
  if (process.platform !== "win32") return;
  const grant = (sid: string) => ["/grant:r", `*${sid}:(OI)(CI)F`];
  execFileSync(windowsTool("icacls.exe"), [path, "/inheritance:r", ...grant(currentUserSid()), ...grant("S-1-5-18")], { stdio: "ignore" });
}

/** A folder private to the server's user, like `state/`: it may hold what `state/` holds. Left alone where it exists. */
export function makePrivateDir(path: string): void {
  if (existsSync(path)) return;
  mkdirSync(path, { mode: 0o700 });
  restrictToUser(path);
}

/**
 * Creates the data directory and its folders where missing. New folders are private to the server's
 * user (mode 0700, on Windows an ACL with the user and SYSTEM): the database and the documents live
 * here. Existing folders keep their permissions, except `state/`: it holds the device tokens, the
 * admin key and the TLS key and belongs to the server alone, so it is made private on every start.
 * In companion mode database and documents are the desktop app's, and the data directory holds only
 * `state/` and `cache/` (with `archives/`).
 */
export function prepareDataDir(root: string, desktop?: DesktopFiles): DataDir {
  const dir = { ...dataDirAt(root), ...desktop };
  const newRoot = !existsSync(dir.root);
  if (newRoot) {
    mkdirSync(dir.root, { recursive: true, mode: 0o700 });
    restrictToUser(dir.root);
  }
  // Inside a folder restricted above they inherit its permissions; inside an existing one they need their own.
  for (const path of desktop ? [dir.state, dir.cache, dir.archives] : [dir.documents, dir.state, dir.cache, dir.archives]) {
    if (existsSync(path)) continue;
    mkdirSync(path, { mode: 0o700 });
    if (!newRoot && path !== dir.state) restrictToUser(path);
  }
  if (process.platform === "win32") restrictToUser(dir.state);
  else chmodSync(dir.state, 0o700);
  return dir;
}
