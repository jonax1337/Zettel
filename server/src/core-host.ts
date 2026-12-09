/**
 * `$lib/host` in the server bundle (swapped in by `core-host-swap.ts`): the core's `host.call` goes
 * to the `zettel-host` process the server started, with the same command names and arguments as the
 * desktop app's Tauri commands.
 *
 * Unlike in the desktop app, a path in those arguments can come from another machine (a connected
 * desktop app, plan 5.1), so each must lie inside the folders the server gave out: the documents and
 * the cache, for the server's own calls also the uploads. Everything else (`/etc/…`, the database,
 * the device tokens in `state/`) is refused before `zettel-host` sees it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import type { host as desktopHost } from "$lib/host";
import { HOST_PATH_ORIGINS } from "$lib/host-path-origins";
import type { HostProcess } from "./zettel-host";

/** Arguments that name a file or folder of the server. `core-host.test.ts` checks the lists against `host-commands.json`. */
export const HOST_PATH_ARGS: ReadonlySet<string> = new Set(["archived", "path", "paths", "pdfPath", "previous", "snapshotPath", "sourceZip", "srcPath", "target", "targetZip", "xmlPath"]);
/**
 * Arguments that hold paths as the data set stored them: the Belege and filing protocols of a Jahresarchiv,
 * relative to the documents folder or absolute, where an absolute one may come from the machine the data set
 * was made on. They pass as long as their text is plain (`isStoredPath`), wherever they point: `zettel-host`
 * resolves a relative one against the documents folder and takes only a file whose real path lies below it,
 * listing every other as missing instead of reading it, as the desktop app does.
 */
export const HOST_STORED_PATH_ARGS: ReadonlySet<string> = new Set(["files"]);
/**
 * Commands whose output may only go to the archives folder (`cache/archives/`), with the argument that names
 * it: a device cannot replace a PDF preview or the file of another device in the cache, and the server's own
 * files do not move to where a caller points (5.8 gives them an export folder of their own).
 */
export const HOST_ARCHIVE_ARGS: ReadonlyMap<string, string> = new Map([["write_year_archive", "target"]]);
/**
 * The folder in the cache where `zettel-host` works on a validation (`WORK_ROOT_DIR` in `core/src/validator.rs`):
 * it holds the invoice XML of a customer for the length of a run and is no place a device may name.
 */
export const VALIDATOR_WORK_FOLDER = "zettel-validator";
/** Path arguments that may be left out: one outside the data set is dropped, not refused. */
export const HOST_OPTIONAL_PATH_ARGS: ReadonlySet<string> = new Set(["previous"]);
/** The server's backups folder, below the documents: devices may add to it, never change it (`keptOutOfBackups`). */
export const BACKUPS_DIR = "Backups";
/**
 * The path argument of a command that a device may point into the backups folder, and what for: the
 * backup a restore reads, a new backup under a name no file has yet.
 */
export const DEVICE_BACKUP_ARGS: Readonly<Record<string, { arg: string; use: "read" | "new" }>> = {
  stage_restore: { arg: "sourceZip", use: "read" },
  bundle_backup: { arg: "targetZip", use: "new" },
};
/** Arguments that name a file inside a folder `zettel-host` picks: a bare name. */
export const HOST_NAME_ARGS: ReadonlySet<string> = new Set(["filename"]);
/** Arguments without a path or file name. */
export const HOST_VALUE_ARGS: ReadonlySet<string> = new Set(["currency", "dbSchemaVersion", "form", "format", "id", "invoiceCount", "kind", "password", "sections", "text", "texts", "vendorSlug", "year"]);
/** The document a sidecar command renders. It holds paths of its own, checked by `checkedDocument`. */
export const HOST_DOCUMENT_ARGS: ReadonlySet<string> = new Set(["payload"]);

/** Sidecar commands that write the file their document names as `outputPath`. */
export const HOST_WRITING_DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["generate_invoice", "generate_offer", "generate_reminder", "generate_xrechnung"]);
/**
 * Sidecar commands that take a document and write nothing to a path of the caller: a preview goes
 * to a file `zettel-host` chooses, the sheet to none. Their `outputPath` is left out.
 */
export const HOST_READING_DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["generate_pdf_preview", "render_document_html"]);
/** The fields of a document that name a file; any other field whose name ends in a path-like word is refused. */
export const DOCUMENT_OUTPUT_PATH = "outputPath";
export const DOCUMENT_LOGO_PATH = "company.logoPath";
export const PATH_LIKE_ENDINGS = ["path", "pathname", "file", "filename", "dir", "directory", "folder", "uri", "url", "href", "src"];
/** Words that end like a path word and are none: a field named after them is no path. */
export const NOT_PATH_LIKE_ENDINGS = ["profile"];

/**
 * Whether a field name ends in a word that says path, file, folder or address, in any spelling a
 * reader of the document might accept: `logoPath`, `LOGO_PATH`, `logo-path`, `logopath`, `logoURL`,
 * `xml_file`, `logoPathname`; not `profile`.
 */
export const isPathLikeField = (name: string): boolean => {
  const lower = name.toLowerCase();
  return !NOT_PATH_LIKE_ENDINGS.some((ending) => lower.endsWith(ending)) && PATH_LIKE_ENDINGS.some((ending) => lower.endsWith(ending));
};

/** The folders of the server that host paths may lie in. */
export type HostFolders = {
  documents: string;
  uploads: string;
  cache: string;
  /** Where a device's Jahresarchiv goes (`cache/archives`). */
  archives: string;
  /** What a connected desktop app uploaded; below `cache`. */
  desktopUploads: string;
};
/**
 * The folder below the documents that holds the desktop app's other tenants when the documents are its default
 * ones (`TENANT_DOCUMENTS_SUBDIR` in `core/src/tenants.rs`): no path may lie in it.
 */
export const TENANTS_DIR = "Mandanten";
/** A folder paths may lie in, without the folders of it listed in `except` (nor those themselves). */
type Root = { given: string; real: string; except?: Root[] };

let connected: { process: HostProcess; own: Root[]; remote: Root[]; archives: Root[]; desktopUploads: Root; backups: string } | null = null;
const serverCall = new AsyncLocalStorage<true>();

/**
 * Runs `call` as the server's own: its host paths may also name the phones' uploads and change the
 * backups. Every call not marked so, a device's core call and a phone's request among them, goes as a device's.
 */
export const asServerCall = <T>(call: () => T): T => serverCall.run(true, call);

/**
 * The real path of an absolute, normalized `path`; for a file still to be written, through its
 * nearest existing ancestor. Throws for a link that points nowhere, which a write would follow.
 */
function realPath(path: string): string {
  try {
    lstatSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
  return realpathSync.native(path);
}

function root(path: string, except: string[] = []): Root {
  const given = resolve(path);
  return { given, real: realPath(given), except: except.map((folder) => root(folder)) };
}

/**
 * Connects the core to the server's `zettel-host` and the folders its paths may lie in; `null`
 * disconnects it on shutdown.
 */
export function useHostProcess(next: HostProcess | null, folders?: HostFolders): void {
  if (!next || !folders) {
    connected = null;
    return;
  }
  const documents = root(folders.documents, [join(folders.documents, TENANTS_DIR)]);
  const uploads = root(folders.uploads);
  const cache = root(folders.cache, [join(folders.cache, VALIDATOR_WORK_FOLDER)]);
  connected = {
    process: next,
    own: [documents, uploads, cache],
    remote: [documents, cache],
    archives: [root(folders.archives)],
    desktopUploads: root(folders.desktopUploads),
    backups: join(folders.documents, BACKUPS_DIR),
  };
}

const below = (parent: string, path: string) => {
  const rel = relative(parent, path);
  return rel !== "" && rel.split(sep)[0] !== ".." && !isAbsolute(rel);
};

/** A `.` or `..` segment: the text could name one folder and the file system, after a link, another. */
export const DOT_SEGMENT = /(^|[\\/])\.{1,2}([\\/]|$)/;
/** Device names of Win32, also with an extension (`nul.pdf`). */
export const WIN32_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])\s*(\..*)?$/i;

/**
 * Text that Win32 opens as something other than what Node checks: Node passes names as they are, Win32
 * trims a trailing dot or space (`Link.` opens `Link`), reads `name:stream` as a data stream and
 * `NUL` as a device, and resolves a path without drive letter (`\\server\share`, `\\?\…`, `\x`) in
 * its own way. Such a name never comes from the data set, whose files Zettel names itself.
 */
export function isWin32Ambiguous(path: string): boolean {
  if (!/^[a-z]:[\\/]/i.test(path) || path.includes(":", 2)) return true;
  return hasWin32Segment(path.slice(3));
}

const hasWin32Segment = (path: string) => path.split(/[\\/]/).some((segment) => /[. ]$/.test(segment) || WIN32_DEVICE.test(segment));

/** The real path of `path` when it lies inside one of the roots (a file still to be written included); null otherwise. */
function realPathInside(path: string, roots: Root[]): string | null {
  if (!isAbsolute(path) || DOT_SEGMENT.test(path) || (process.platform === "win32" && isWin32Ambiguous(path))) return null;
  // The text first: a path that names no folder of the data set never reaches the file system.
  const resolved = resolve(path);
  if (!roots.some((r) => below(r.given, resolved) || below(r.real, resolved))) return null;
  try {
    const real = realPath(resolved);
    return roots.some((r) => below(r.real, real) && !r.except?.some((folder) => isAtOrBelowOne(folder.real, real))) ? real : null;
  } catch {
    return null;
  }
}

const isInside = (path: string, roots: Root[]): boolean => realPathInside(path, roots) !== null;

/**
 * A stored path as the data set keeps it, absolute or relative, with plain text: no empty path, no `.` or
 * `..` segment, and on Windows no network share, device, stream or other name that Win32 opens as something
 * else. Where it points is not checked: `zettel-host` lists a file outside the documents folder as missing.
 */
function isStoredPath(path: string): boolean {
  if (path === "" || DOT_SEGMENT.test(path)) return false;
  return process.platform !== "win32" || isPlainStoredWin32(path);
}

/** A stored path that Win32 opens as it reads: an absolute one with drive letter and plain names, a relative one without drive, stream or such a name. */
export const isPlainStoredWin32 = (path: string): boolean =>
  win32.isAbsolute(path) ? !isWin32Ambiguous(path) : !path.includes(":") && !hasWin32Segment(path);

/** Whether nothing lies at `path` yet; anything but "not found" (no access, an I/O error) counts as taken. */
function isFree(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * A name for a file in a folder `zettel-host` picks (`is_bare_name` in `path_rules.rs`): no folder, drive or data
 * stream, no NUL, nothing Win32 trims (a dot or space at the end, so neither `.` nor `..`) and no device name,
 * on every system alike.
 */
export const isBareName = (name: string) => name !== "" && !/[\\/:\0]/.test(name) && !/[. ]$/.test(name) && !WIN32_DEVICE.test(name);

/** The message for an argument a caller may not pass; null when it is fine. */
export function refusedArgument(name: string, value: unknown, roots: Root[]): string | null {
  // An optional path is never refused; `checkedPayload` leaves it out when it lies outside.
  if (HOST_VALUE_ARGS.has(name) || HOST_DOCUMENT_ARGS.has(name) || HOST_OPTIONAL_PATH_ARGS.has(name) || value === null || value === undefined) return null;
  const allowed = HOST_PATH_ARGS.has(name) ? isInside : HOST_STORED_PATH_ARGS.has(name) ? isStoredPath : null;
  if (allowed) {
    const paths = Array.isArray(value) ? value : [value];
    const outside = paths.find((path) => typeof path !== "string" || !allowed(path, roots));
    return outside === undefined ? null : `Der Pfad ${String(outside)} liegt nicht im Datenbestand des Servers.`;
  }
  if (HOST_NAME_ARGS.has(name)) return typeof value === "string" && isBareName(value) ? null : `${String(value)} ist kein Dateiname.`;
  return `Unbekanntes Argument eines Host-Befehls: ${name}`;
}

/**
 * The payload with each optional path that is not inside the data set left out: `previous` of
 * `archive_pdf_version` is the PDF path a document stored, which may come from another machine;
 * without it the new version is archived all the same, only an old chain is not adopted.
 */
export function checkedPayload(payload: Record<string, unknown>, roots: Root[]): Record<string, unknown> {
  const optional = (name: string, value: unknown) => HOST_OPTIONAL_PATH_ARGS.has(name) && (typeof value !== "string" || !isInside(value, roots));
  return Object.fromEntries(Object.entries(payload).map(([name, value]) => [name, optional(name, value) ? null : value]));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Dotted names of the fields below `value` that are named like a path. */
function pathLikeFields(value: unknown, parent = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => pathLikeFields(item, parent));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([name, child]) => {
    const dotted = parent ? `${parent}.${name}` : name;
    return [...(isPathLikeField(name) ? [dotted] : []), ...pathLikeFields(child, dotted)];
  });
}

/**
 * The document of a sidecar command (`payload`) as the sidecar may read it. The sidecar writes the PDF
 * or XML to `outputPath` and reads the logo from `company.logoPath`, so:
 * - `outputPath` of a writing command must lie inside the data set, else the call is refused; of a
 *   command that writes nowhere of the caller's choosing it is left out;
 * - a logo outside the data set is left out, as the sidecar leaves out a logo it cannot read: the
 *   PDF comes without it (the path stored in the settings may be a path of another machine);
 * - `company` must be an object: the sidecar copies it into a dict, and a list of pairs would carry a
 *   `logoPath` that this check never saw;
 * - neither names a file in `uploads` (what a desktop app uploaded, when given): an output there is
 *   refused, a logo there is left out, since the logo is moved to `documents/Logo` on upload;
 * - any other field named like a path is refused, so a field the sidecar learns to read later does
 *   not pass unchecked (`core-host.test.ts` reads the sidecar's sources for such names).
 */
export function checkedDocument(command: string, document: unknown, roots: Root[], uploads: Root | null = null): Record<string, unknown> {
  if (!isRecord(document)) throw new Error(`Die Nutzdaten von ${command} müssen ein Objekt sein.`);
  const known = new Set([DOCUMENT_OUTPUT_PATH, DOCUMENT_LOGO_PATH]);
  const stray = pathLikeFields(document).find((field) => !known.has(field));
  if (stray !== undefined) throw new Error(`Unbekanntes Pfadfeld in den Nutzdaten von ${command}: ${stray}`);

  const { [DOCUMENT_OUTPUT_PATH]: outputPath, ...rest } = document;
  if (HOST_WRITING_DOCUMENT_COMMANDS.has(command)) {
    if (typeof outputPath !== "string" || !isInside(outputPath, roots) || (uploads && isAtOrBelow(outputPath, [uploads]))) {
      throw new Error(`Der Pfad ${String(outputPath)} liegt nicht im Datenbestand des Servers.`);
    }
    rest[DOCUMENT_OUTPUT_PATH] = outputPath;
  } else if (!HOST_READING_DOCUMENT_COMMANDS.has(command)) {
    throw new Error(`${command} ist kein Befehl mit Dokument-Nutzdaten.`);
  }
  const { company } = rest;
  if ("company" in rest && !isRecord(company)) throw new Error(`Die Firmendaten in den Nutzdaten von ${command} müssen ein Objekt sein.`);
  if (isRecord(company)) {
    const logo = company.logoPath;
    rest.company = { ...company, logoPath: typeof logo === "string" && isInside(logo, roots) && !(uploads && isAtOrBelow(logo, [uploads])) ? logo : null };
  }
  return rest;
}

/**
 * Whether a zone (`isAtOrBelow`, `except`) covers names without regard to case beyond Windows, where `relative`
 * already ignores it: on macOS, whose APFS ignores it by default, so that a zone misses no other spelling
 * (`ZONES_FOLD_CASE` in `path_rules.rs`). Roots do not fold: on a case-sensitive volume that would admit a sibling.
 */
const ZONES_FOLD_CASE = process.platform === "darwin";
const isAtOrBelowOne = (parent: string, path: string) => {
  const [zone, inside] = ZONES_FOLD_CASE ? [parent.toLowerCase(), path.toLowerCase()] : [parent, path];
  return relative(zone, inside) === "" || below(zone, inside);
};

/**
 * Whether `path` is one of `roots` or lies below one, decided on the resolved text and on the real
 * path: a link or junction from elsewhere into a root, another spelling (case, a trailing separator,
 * `..`) and a file not yet there (through its nearest existing ancestor) all count. What cannot be
 * resolved counts as inside: this check lets nothing through that it cannot place.
 */
export function isAtOrBelow(path: string, roots: Root[]): boolean {
  const resolved = resolve(path);
  try {
    const real = realPath(resolved);
    return roots.some((r) => isAtOrBelowOne(r.given, resolved) || isAtOrBelowOne(r.real, resolved) || isAtOrBelowOne(r.real, real));
  } catch {
    return true;
  }
}

/**
 * The message for a path argument that names a file an upload left in `cache/uploads` although its
 * origin is not `upload` (`HOST_PATH_ORIGINS`): an uploaded file is the user's choice for the
 * commands that read what was picked, and nothing else may be fed with it (a PDF that is also a ZIP
 * must never reach `stage_restore`). Null when the argument is fine.
 */
function refusedUploadedFile(command: string, name: string, value: unknown, uploads: Root): string | null {
  const origin = (HOST_PATH_ORIGINS as Record<string, Record<string, string> | undefined>)[command]?.[name];
  if (!HOST_PATH_ARGS.has(name) || origin === "upload") return null;
  const paths = Array.isArray(value) ? value : [value];
  // An optional path that is absent (null) names nothing; `checkedPayload` has left out one that lay outside.
  const uploaded = paths.find((path) => path != null && (typeof path !== "string" || isAtOrBelow(path, [uploads])));
  return uploaded === undefined ? null : `Der Pfad ${String(uploaded)} ist eine hochgeladene Datei; ${command} nimmt sie nicht als ${name}.`;
}

/**
 * The arguments of a host command as `zettel-host` may get them: optional paths left out when they
 * lie outside, every argument classified and checked (and, when `uploads` is given, none but an
 * `upload` argument naming an uploaded file), the output of a command in `HOST_ARCHIVE_ARGS` inside
 * `archives`, the document of a sidecar command cleaned.
 * Throws the refusal's message.
 */
export function checkedArguments(
  command: string,
  args: Record<string, unknown>,
  roots: Root[],
  uploads: Root | null = null,
  archives: Root[] = [],
): Record<string, unknown> {
  const payload = checkedPayload(args, roots);
  for (const [name, value] of Object.entries(payload)) {
    const refused = refusedArgument(name, value, roots) ?? (uploads && refusedUploadedFile(command, name, value, uploads));
    if (refused) throw new Error(refused);
  }
  const archiveArg = HOST_ARCHIVE_ARGS.get(command);
  if (archiveArg !== undefined && !(typeof payload[archiveArg] === "string" && isInside(payload[archiveArg], archives))) {
    throw new Error(`Der Pfad ${String(payload[archiveArg])} liegt nicht im Archiv-Ordner des Servers, wohin ${command} schreibt.`);
  }
  for (const name of HOST_DOCUMENT_ARGS) {
    if (name in payload) payload[name] = checkedDocument(command, payload[name], roots, uploads);
  }
  return payload;
}

/**
 * The arguments of a device's call with the server's backups folder kept out: a device may add a
 * backup but never replace, move or delete one. `stage_restore` may read a backup there and
 * `bundle_backup` write a new one, under a name no file has yet; an optional path or a logo there is
 * left out, as one outside the data set is; any other path there is refused. Throws the refusal's message.
 */
export function keptOutOfBackups(command: string, args: Record<string, unknown>, backups: Root[]): Record<string, unknown> {
  const inBackups = (value: unknown): value is string => typeof value === "string" && isAtOrBelow(value, backups);
  const allowed = (name: string, path: string) => DEVICE_BACKUP_ARGS[command]?.arg === name && (DEVICE_BACKUP_ARGS[command].use === "read" || isFree(path));
  const refusal = (path: string) => `Im Backup-Ordner des Servers darf ein Gerät nur neue Backups anlegen: ${path}`;
  const kept = { ...args };
  for (const [name, value] of Object.entries(args)) {
    if (HOST_OPTIONAL_PATH_ARGS.has(name)) {
      if (inBackups(value)) kept[name] = null;
    } else if (HOST_PATH_ARGS.has(name)) {
      const refused = (Array.isArray(value) ? value : [value]).find((path) => inBackups(path) && !allowed(name, path));
      if (refused !== undefined) throw new Error(refusal(refused));
    }
  }
  for (const name of HOST_DOCUMENT_ARGS) {
    const document = kept[name];
    if (!isRecord(document)) continue;
    const outputPath = document[DOCUMENT_OUTPUT_PATH];
    if (inBackups(outputPath)) throw new Error(refusal(outputPath));
    const { company } = document;
    if (isRecord(company) && inBackups(company.logoPath)) kept[name] = { ...document, company: { ...company, logoPath: null } };
  }
  return kept;
}

/** The folders `layoutProblem` keeps apart: what devices may name, and what is the server's alone. */
export type Layout = { documents: string; cache: string; state: string; database: string };

/**
 * Why the documents or the cache overlap the server's state or hold its database (`check_layout` in
 * `path_rules.rs`, which refuses such a layout as well); null when they lie apart. The roots admit by real
 * path, so with both apart no path inside them reaches the device tokens or the database.
 */
export function layoutProblem({ documents, cache, state, database }: Layout): string | null {
  for (const folder of [documents, cache, state]) {
    try {
      realPath(resolve(folder));
    } catch {
      return unresolvedFolder(resolve(folder));
    }
  }
  for (const open of [documents, cache]) {
    const overlap = [
      [state, open],
      [open, state],
      [database, open],
    ].find(([inner, outer]) => isAtOrBelow(inner, [root(outer)]));
    if (overlap) {
      const [inner, outer] = overlap.map((path) => resolve(path));
      return `Die Ordner des Servers überschneiden sich: ${inner} liegt in ${outer}. Dokumente und Cache müssen getrennt vom Ordner state und von der Datenbank des Servers liegen.`;
    }
  }
  return null;
}

/** The message for a folder of the server that does not resolve (`unresolved_folder` in `path_rules.rs`). */
const unresolvedFolder = (folder: string) => `Der Ordner ${folder} lässt sich nicht auflösen (ein Link ins Leere?).`;

/** The roots of a test, as `useHostProcess` builds them. */
export const rootsOf = (...paths: string[]): Root[] => paths.map((path) => root(path));

export const host: typeof desktopHost = {
  call(command, ...args) {
    if (!connected) return Promise.reject(new Error("zettel-host läuft nicht."));
    const own = serverCall.getStore() === true;
    try {
      const checked = checkedArguments(
        command,
        (args[0] ?? {}) as Record<string, unknown>,
        own ? connected.own : connected.remote,
        connected.desktopUploads,
        connected.archives,
      );
      // Resolved per call: the folder may appear (or be replaced) after the server started.
      const payload = own ? checked : keptOutOfBackups(command, checked, rootsOf(connected.backups));
      return connected.process.call(command, payload, own ? "server" : "device") as never;
    } catch (refusal) {
      return Promise.reject(refusal);
    }
  },
};

/**
 * The real path of a file a connected desktop app may read: inside the documents or the cache, like
 * its host paths, never the phones' uploads or the server's state. Null for any other path.
 */
export function remoteFilePath(path: string): string | null {
  return connected ? realPathInside(path, connected.remote) : null;
}

/** Whether the core is connected to a running `zettel-host` and so knows the folders of the data set. */
export const hostConnected = (): boolean => connected !== null;

/**
 * The folder of an export (`<cache>/archives/<folder>`: `export_target` of zettel-host, `core/src/files.rs`,
 * puts each export into a folder of its own in the one folder a device may name as a target) when `real`
 * is the file of one; null for any other file.
 */
export function exportFolderOf(real: string): string | null {
  return connected && dirname(dirname(real)) === connected.archives[0].real ? dirname(real) : null;
}

/** The host is the server's own machine, so its paths join as Node joins them. */
export const joinHostPath = (...paths: string[]): Promise<string> => Promise.resolve(join(...paths));
