/**
 * The path rules of the server, written out for `zettel-host`, which applies them again to what it opens
 * (`src-tauri/host/src/path_rules.rs`, plan 5.13): its tests hold its own table against
 * `host-path-rules.json` and read the texts of `host-path-text.json` as this file does, so a rule changed on
 * one side alone fails a test.
 */
import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import hostCommands from "$lib/host-commands.json";
import { HOST_PATH_ORIGINS } from "$lib/host-path-origins";
import {
  BACKUPS_DIR,
  DEVICE_BACKUP_ARGS,
  DOCUMENT_LOGO_PATH,
  DOCUMENT_OUTPUT_PATH,
  DOT_SEGMENT,
  HOST_ARCHIVE_ARGS,
  HOST_DOCUMENT_ARGS,
  HOST_NAME_ARGS,
  HOST_OPTIONAL_PATH_ARGS,
  HOST_PATH_ARGS,
  HOST_READING_DOCUMENT_COMMANDS,
  HOST_STORED_PATH_ARGS,
  HOST_VALUE_ARGS,
  HOST_WRITING_DOCUMENT_COMMANDS,
  isBareName,
  isPlainStoredWin32,
  isWin32Ambiguous,
  NOT_PATH_LIKE_ENDINGS,
  PATH_LIKE_ENDINGS,
  TENANTS_DIR,
  VALIDATOR_WORK_FOLDER,
  WIN32_DEVICE,
} from "./core-host";
import { dataDirAt } from "./data-dir";
import texts from "./host-path-text.json";

type ArgRule =
  | { kind: "value" | "name" | "stored" | "document" }
  | { kind: "path"; origin: string; optional: boolean; archive: boolean; deviceBackup: "read" | "new" | null };

function ruleOf(command: string, arg: string): ArgRule {
  if (HOST_VALUE_ARGS.has(arg)) return { kind: "value" };
  if (HOST_NAME_ARGS.has(arg)) return { kind: "name" };
  if (HOST_STORED_PATH_ARGS.has(arg)) return { kind: "stored" };
  if (HOST_DOCUMENT_ARGS.has(arg)) return { kind: "document" };
  if (!HOST_PATH_ARGS.has(arg)) throw new Error(`${command}.${arg} is not classified`);
  const origin = (HOST_PATH_ORIGINS as Record<string, Record<string, string> | undefined>)[command]?.[arg];
  if (origin === undefined) throw new Error(`${command}.${arg} has no origin`);
  const backup = DEVICE_BACKUP_ARGS[command];
  return {
    kind: "path",
    origin,
    optional: HOST_OPTIONAL_PATH_ARGS.has(arg),
    archive: HOST_ARCHIVE_ARGS.get(command) === arg,
    deviceBackup: backup?.arg === arg ? backup.use : null,
  };
}

/** A folder of the data directory as a path relative to it, with forward slashes. */
const below = (root: string, path: string) => relative(root, path).split(/[\\/]/).join("/");

describe("the path rules zettel-host applies again", () => {
  it("are written out in host-path-rules.json (update with `pnpm test -- -u host-path-rules`)", async () => {
    const dir = dataDirAt("/zettel");
    const fixture = {
      note: "Generated from the path rules of server/src/core-host.ts by host-path-rules.test.ts; zettel-host checks its own (src-tauri/host/src/path_rules.rs) against them.",
      folders: {
        documents: below(dir.root, dir.documents),
        cache: below(dir.root, dir.cache),
        uploads: below(dir.root, dir.uploads),
        desktopUploads: below(dir.root, dir.desktopUploads),
        archives: below(dir.root, dir.archives),
        validatorWork: below(dir.root, `${dir.cache}/${VALIDATOR_WORK_FOLDER}`),
        backups: below(dir.root, `${dir.documents}/${BACKUPS_DIR}`),
        state: below(dir.root, dir.state),
        database: below(dir.root, dir.database),
        tenants: below(dir.root, `${dir.documents}/${TENANTS_DIR}`),
      },
      documents: {
        outputPath: DOCUMENT_OUTPUT_PATH,
        logoPath: DOCUMENT_LOGO_PATH,
        writing: [...HOST_WRITING_DOCUMENT_COMMANDS],
        reading: [...HOST_READING_DOCUMENT_COMMANDS],
        pathLikeEndings: PATH_LIKE_ENDINGS,
        notPathLikeEndings: NOT_PATH_LIKE_ENDINGS,
      },
      commands: Object.fromEntries(hostCommands.commands.map(({ name, args }) => [name, Object.fromEntries(args.map((arg) => [arg, ruleOf(name, arg)]))])),
    };
    await expect(JSON.stringify(fixture, null, 2) + "\n").toMatchFileSnapshot("./host-path-rules.json");
  });

  it("read the texts of host-path-text.json as zettel-host reads them", () => {
    expect(texts.win32Ambiguous.filter((path) => !isWin32Ambiguous(path))).toEqual([]);
    expect(texts.win32Plain.filter((path) => isWin32Ambiguous(path))).toEqual([]);
    expect(texts.win32Devices.filter((name) => !WIN32_DEVICE.test(name))).toEqual([]);
    expect(texts.win32NotDevices.filter((name) => WIN32_DEVICE.test(name))).toEqual([]);
    expect(texts.dotSegments.filter((path) => !DOT_SEGMENT.test(path))).toEqual([]);
    expect(texts.noDotSegments.filter((path) => DOT_SEGMENT.test(path))).toEqual([]);
    expect(texts.storedWin32Plain.filter((path) => !isPlainStoredWin32(path))).toEqual([]);
    expect(texts.storedWin32Refused.filter((path) => isPlainStoredWin32(path))).toEqual([]);
    expect(texts.bareNames.filter((name) => !isBareName(name))).toEqual([]);
    expect(texts.notBareNames.filter((name) => isBareName(name))).toEqual([]);
  });
});
