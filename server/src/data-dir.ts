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
  };
}

/** A tool of Windows by full path: a `whoami` of Git or MSYS may come first on the PATH. */
export const windowsTool = (name: string) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", name);

let userSid: string | undefined;

/** SID of the user the server runs as (`whoami /user` prints `"name","S-1-5-…"`). */
function currentUserSid(): string {
  if (userSid === undefined) {
    const line = execFileSync(windowsTool("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }).trim();
    userSid = line.slice(line.lastIndexOf(",") + 1).replaceAll('"', "");
  }
  return userSid;
}

const SYSTEM_SID = "S-1-5-18";
const ADMINISTRATORS_SID = "S-1-5-32-544";

/**
 * On Windows the mode of mkdirSync is ignored and a folder inherits its parent's permissions; this
 * gives a new folder exactly the server's user and SYSTEM (and `also`), all inherited by everything inside.
 */
function restrictToUser(path: string, ...also: string[]): void {
  if (process.platform !== "win32") return;
  const grant = (sid: string) => ["/grant:r", `*${sid}:(OI)(CI)F`];
  const sids = [currentUserSid(), SYSTEM_SID, ...also];
  execFileSync(windowsTool("icacls.exe"), [path, "/inheritance:r", ...sids.flatMap(grant)], { stdio: "ignore", windowsHide: true });
}

/** Whether a folder takes rights from the folder above it (icacls marks such entries `(I)`). */
function inheritsRights(path: string): boolean {
  const listing = execFileSync(windowsTool("icacls.exe"), [path], { encoding: "utf8", windowsHide: true });
  // The listing starts with the path, which may contain "(I)" itself.
  return listing.split(path).join("").includes("(I)");
}

/**
 * Creates the data directory and its folders where missing. New folders are private to the server's
 * user (mode 0700, on Windows an ACL with the user and SYSTEM): the database and the documents live
 * here. Existing folders keep their permissions, except `state/`: it holds the device tokens, the
 * admin key and the TLS key and belongs to the server alone, so it is made private on every start. On
 * Windows the same goes for the data directory itself while it still takes rights from the folder above
 * (below the root of a drive that is "Modify" for every authenticated user), as a setup of an older
 * version left it: it gets the user, SYSTEM and the Administrators, as the desktop app's setup gives it.
 * In companion mode database and documents are the desktop app's, and the data directory holds only
 * `state/` and `cache/` (with `archives/`).
 */
export function prepareDataDir(root: string, desktop?: DesktopFiles): DataDir {
  const dir = { ...dataDirAt(root), ...desktop };
  const newRoot = !existsSync(dir.root);
  if (newRoot) {
    mkdirSync(dir.root, { recursive: true, mode: 0o700 });
    restrictToUser(dir.root);
  } else if (process.platform === "win32" && inheritsRights(dir.root)) {
    restrictToUser(dir.root, ADMINISTRATORS_SID);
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
