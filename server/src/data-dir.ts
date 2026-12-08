import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Log } from "./log";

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

/** The most entries below an old data directory that are looked at for a foreign owner. */
const OWNER_SCAN_LIMIT = 50_000;
/** The most foreign-owned entries a warning names. */
const OWNER_NAMES_SHOWN = 5;

/** What lies below a folder: its files and folders (up to the limit), and the links among them, which are not followed. */
type Below = { entries: string[]; links: string[] };

function entriesBelow(root: string): Below {
  const below: Below = { entries: [], links: [] };
  const pending = [root];
  while (pending.length > 0 && below.entries.length < OWNER_SCAN_LIMIT) {
    const folder = pending.pop() as string;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) {
        below.links.push(path);
        continue;
      }
      below.entries.push(path);
      if (entry.isDirectory()) pending.push(path);
    }
  }
  return below;
}

/**
 * The entries of `paths` whose owner is none of `trusted` (SIDs), read by Windows PowerShell: the paths go in as
 * base64 lines (so no code page matters) and the answer is their positions.
 */
function foreignOwned(paths: string[], trusted: string[]): string[] {
  if (paths.length === 0) return [];
  const sids = trusted.map((sid) => `'${sid}'`).join(",");
  const script = [
    `$trusted = @(${sids});`,
    "$i = 0;",
    "foreach ($line in ([Console]::In.ReadToEnd() -split '\\r?\\n')) {",
    "  if ($line) {",
    "    $path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line));",
    "    try { $owner = (Get-Item -LiteralPath $path -Force).GetAccessControl('Owner').GetOwner([Security.Principal.SecurityIdentifier]).Value } catch { $owner = '?' }",
    "    if ($trusted -notcontains $owner) { $i }",
    "  }",
    "  $i++",
    "}",
  ].join(" ");
  const answer = execFileSync(windowsTool("WindowsPowerShell\\v1.0\\powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], {
    input: paths.map((path) => Buffer.from(path, "utf8").toString("base64")).join("\n"),
    encoding: "utf8",
    windowsHide: true,
    timeout: 120_000,
  });
  return answer
    .split(/\r?\n/)
    .filter((line) => /^\d+$/.test(line))
    .map((line) => paths[Number(line)]);
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Closes an old data directory that takes its rights from the folder above (the user, SYSTEM and the
 * Administrators, nothing inherited) and says in `warn` what it cannot: a start must not fail for rights that
 * cannot be changed (the user may not own the folder), but the log must say that the folder is open. What
 * the folder holds that another account owns is named too: that account can change its rights. So are the
 * links below it (junctions and symbolic links): they are not followed, so what they lead to keeps its rights.
 */
export function closeOldDataDir(root: string, warn: Log, trusted = [currentUserSid(), ADMINISTRATORS_SID, SYSTEM_SID]): void {
  try {
    restrictToUser(root, ADMINISTRATORS_SID);
  } catch (error) {
    warn(
      `Warnung: Die Rechte des Datenordners ${root} lassen sich nicht auf den Server-Benutzer, das System und die Administratoren beschränken (${reasonOf(error)}). Der Server startet trotzdem. Bitte prüfe, wer Zugriff auf den Ordner hat.`,
    );
  }
  try {
    const below = entriesBelow(root);
    const foreign = foreignOwned(below.entries, trusted);
    const findings: string[] = [];
    if (foreign.length > 0) {
      findings.push(
        `gehören ${foreign.length} Dateien oder Ordner einem anderen Konto als dem Server-Benutzer, den Administratoren und dem System (zum Beispiel ${foreign.slice(0, OWNER_NAMES_SHOWN).join(", ")}). Dieses Konto kann ihre Rechte ändern. Bitte prüfe, wem sie gehören`,
      );
    }
    if (below.links.length > 0) {
      findings.push(
        `liegen Verknüpfungen (${below.links.length}, zum Beispiel ${below.links.slice(0, OWNER_NAMES_SHOWN).join(", ")}). Der Server folgt ihnen nicht, die Rechte ihrer Ziele hat er nicht geändert. Bitte prüfe, wohin sie zeigen`,
      );
    }
    if (findings.length > 0) warn(`Warnung: Im Datenordner ${root} ${findings.join(". Außerdem ")}.`);
  } catch (error) {
    warn(`Warnung: Wem die Dateien im Datenordner ${root} gehören, ließ sich nicht prüfen (${reasonOf(error)}).`);
  }
}

/**
 * Creates the data directory and its folders where missing. New folders are private to the server's
 * user (mode 0700, on Windows an ACL with the user and SYSTEM): the database and the documents live
 * here. Existing folders keep their permissions, except `state/`: it holds the device tokens, the
 * admin key and the TLS key and belongs to the server alone, so it is made private on every start. On
 * Windows the same goes for the data directory itself while it still takes rights from the folder above
 * (below the root of a drive that is "Modify" for every authenticated user), as a setup of an older
 * version left it: it gets the user, SYSTEM and the Administrators, as the desktop app's setup gives it
 * (`closeOldDataDir`: what cannot be done is a warning in `warn`, not a failed start). A data directory
 * that is itself a link keeps its rights on Windows, with a warning in `warn`: they would land on whatever the
 * link leads to, and whoever may change the link decides that (the setup of the desktop app refuses links).
 * In companion mode database and documents are the desktop app's, and the data directory holds only
 * `state/` and `cache/` (with `archives/`).
 */
export function prepareDataDir(root: string, desktop?: DesktopFiles, warn: Log = () => {}): DataDir {
  const dir = { ...dataDirAt(root), ...desktop };
  const newRoot = !existsSync(dir.root);
  if (newRoot) {
    mkdirSync(dir.root, { recursive: true, mode: 0o700 });
    restrictToUser(dir.root);
  } else if (process.platform === "win32") {
    if (lstatSync(dir.root).isSymbolicLink()) {
      warn(
        `Warnung: Der Datenordner ${dir.root} ist eine Verknüpfung (Junction oder symbolischer Link). Der Server ändert seine Rechte nicht, weil sie sonst den Ordner träfen, auf den sie zeigt, und wer die Verknüpfung ändern darf, bestimmt, wo der Server seine Daten ablegt. Die Einrichtung in der App lehnt Verknüpfungen ab. Bitte prüfe, wer auf den Ordner zugreifen darf, auf den sie zeigt.`,
      );
    } else if (inheritsRights(dir.root)) closeOldDataDir(dir.root, warn);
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
