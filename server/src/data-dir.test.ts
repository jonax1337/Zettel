import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareDataDir } from "./data-dir";

let parent: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "zettel-data-dir-"));
});

afterEach(() => rmSync(parent, { recursive: true, force: true }));

/** The access entries icacls lists for a path, one per line after the path itself. */
function accessEntries(path: string): string[] {
  const out = execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"), [path], { encoding: "utf8" });
  return out
    .split(/\r?\n/)
    .map((line) => line.replace(path, "").trim())
    .filter((line) => /:\(/.test(line));
}

describe("prepareDataDir", () => {
  it.skipIf(process.platform === "win32")("creates its folders for the server's user only", () => {
    const dir = prepareDataDir(join(parent, "daten"));

    for (const path of [dir.root, dir.documents, dir.state, dir.cache, dir.archives]) expect(statSync(path).mode & 0o777).toBe(0o700);
  });

  it.skipIf(process.platform !== "win32")("gives new folders on Windows only the server's user and SYSTEM", () => {
    const dir = prepareDataDir(join(parent, "daten"));

    const root = accessEntries(dir.root);
    expect(root).toHaveLength(2);
    expect(root.some((e) => e.toLowerCase().includes(userInfo().username.toLowerCase()))).toBe(true);
    expect(root.every((e) => !e.includes("(I)"))).toBe(true);
    // Inside it everything inherits exactly these two.
    expect(accessEntries(dir.state).map((e) => e.replace("(I)", ""))).toEqual(root);
  });

  it.skipIf(process.platform === "win32")("makes an existing state folder private again", () => {
    const state = join(parent, "daten", "state");
    mkdirSync(state, { recursive: true });
    chmodSync(state, 0o755);

    prepareDataDir(join(parent, "daten"));

    expect(statSync(state).mode & 0o777).toBe(0o700);
  });

  it.skipIf(process.platform !== "win32")("restricts an existing state folder on Windows on every start", () => {
    const state = join(parent, "daten", "state");
    mkdirSync(state, { recursive: true });
    expect(accessEntries(state).length).toBeGreaterThan(2);

    prepareDataDir(join(parent, "daten"));

    expect(accessEntries(state)).toHaveLength(2);
  });

  /** The system's icacls, by full path. */
  const icacls = (...args: string[]) => execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"), args, { stdio: "ignore" });

  it.skipIf(process.platform !== "win32")("closes an existing data directory that takes its rights from the folder above, on every start", () => {
    // What the root of a drive does: the folder above grants "Everyone" (S-1-1-0) to what is made in it.
    icacls(parent, "/grant", "*S-1-1-0:(OI)(CI)M");
    const root = join(parent, "vorhanden");
    mkdirSync(root);
    const before = accessEntries(root);
    expect(before.some((e) => e.includes("(I)")), before.join(" | ")).toBe(true);

    const dir = prepareDataDir(root);

    // The user, SYSTEM and the Administrators, nothing inherited (what else the system adds on its own varies).
    const closed = accessEntries(root);
    expect(closed.some((e) => e.includes("(I)")), closed.join(" | ")).toBe(false);
    expect(closed.some((e) => e.toLowerCase().includes(userInfo().username.toLowerCase())), closed.join(" | ")).toBe(true);
    // Folders it adds inside get their own restriction.
    expect(accessEntries(dir.state).some((e) => e.includes("(I)"))).toBe(false);
    // A directory that is closed already is left as it is.
    prepareDataDir(root);
    expect(accessEntries(root)).toEqual(closed);
  });

  it.skipIf(process.platform !== "win32")("leaves the rights of a data directory alone that is closed already", () => {
    const root = join(parent, "geschlossen");
    mkdirSync(root);
    icacls(root, "/inheritance:r", "/grant:r", `${userInfo().username}:(OI)(CI)F`);
    const before = accessEntries(root);
    expect(before.some((e) => e.includes("(I)"))).toBe(false);

    prepareDataDir(root);

    expect(accessEntries(root)).toEqual(before);
  });
});
