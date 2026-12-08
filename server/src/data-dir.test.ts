import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeOldDataDir, prepareDataDir } from "./data-dir";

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

  /** An old data directory: it takes the grant for everyone from the folder above, as one below the root of a drive does. */
  const oldDataDir = (name: string): string => {
    icacls(parent, "/grant", "*S-1-1-0:(OI)(CI)M");
    const root = join(parent, name);
    mkdirSync(root);
    expect(accessEntries(root).some((e) => e.includes("(I)"))).toBe(true);
    return root;
  };

  it.skipIf(process.platform !== "win32")("warns about an existing data directory that is a link and leaves what it leads to alone", () => {
    icacls(parent, "/grant", "*S-1-1-0:(OI)(CI)M");
    const target = join(parent, "ziel");
    mkdirSync(target);
    const link = join(parent, "verknuepfung");
    execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/c", "mklink", "/J", link, target], { stdio: "ignore" });
    const before = accessEntries(target);
    expect(before.some((e) => e.includes("(I)")), "control: the target takes the grant of the folder above").toBe(true);
    const warnings: string[] = [];

    const dir = prepareDataDir(link, undefined, (line) => warnings.push(line));

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Warnung: .*Verknüpfung.*ändert seine Rechte nicht.*Einrichtung in der App lehnt Verknüpfungen ab/);
    expect(warnings[0]).toContain(link);
    expect(accessEntries(target)).toEqual(before);
    // The server starts: what it adds inside gets its own restriction, and state/ is made private as always.
    expect(accessEntries(dir.state).some((e) => e.includes("(I)"))).toBe(false);
    rmSync(link, { recursive: false, force: true });
  });

  it.skipIf(process.platform !== "win32")("warns and starts when the data directory of an older setup cannot be closed", () => {
    // The user holds only "Modify" (no WRITE_DAC) and "owner rights" take the owner's implicit right away: what a
    // data directory of another account looks like to this one. An elevated runner changes anything, so this runs on a PC.
    const above = join(parent, "oben");
    mkdirSync(above);
    icacls(above, "/inheritance:r", "/grant:r", `${userInfo().username}:(OI)(CI)M`, "*S-1-5-18:(OI)(CI)F");
    const root = join(above, "daten");
    mkdirSync(root);
    icacls(root, "/grant", "*S-1-3-4:(RX)");
    expect(accessEntries(root).some((e) => e.includes("(I)")), "control: it takes its rights from the folder above").toBe(true);
    const warnings: string[] = [];

    const dir = prepareDataDir(root, undefined, (line) => warnings.push(line));

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Warnung: .*nicht auf den Server-Benutzer, das System und die Administratoren beschränken/);
    expect(warnings[0]).toContain(root);
    expect(statSync(dir.state).isDirectory()).toBe(true);
  });

  it.skipIf(process.platform !== "win32")("says nothing when an existing data directory closes as it should", () => {
    const root = oldDataDir("aenderbar");
    writeFileSync(join(root, "zettel.db"), "x");
    const warnings: string[] = [];

    prepareDataDir(root, undefined, (line) => warnings.push(line));

    expect(warnings).toEqual([]);
  });

  it.skipIf(process.platform !== "win32")("names the links below an existing data directory without following them", () => {
    const root = oldDataDir("mit-verknuepfung");
    writeFileSync(join(root, "zettel.db"), "x");
    const target = join(parent, "ziel");
    mkdirSync(target);
    writeFileSync(join(target, "geheim.txt"), "x");
    const link = join(root, "verknuepfung");
    execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/c", "mklink", "/J", link, target], { stdio: "ignore" });
    const before = [accessEntries(target), accessEntries(join(target, "geheim.txt"))];
    expect(before[0].some((e) => e.includes("(I)")), "control: the target takes the grant of the folder above").toBe(true);
    const warnings: string[] = [];

    closeOldDataDir(root, (line) => warnings.push(line));
    const withOwners: string[] = [];
    closeOldDataDir(root, (line) => withOwners.push(line), ["S-1-5-18"]);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Warnung: Im Datenordner .* liegen Verknüpfungen \(1, zum Beispiel .*verknuepfung\)\. Der Server folgt ihnen nicht/);
    expect(warnings[0]).not.toContain("gehören");
    // The links and the owners are told in one warning.
    expect(withOwners).toHaveLength(1);
    expect(withOwners[0]).toMatch(/gehören .* Außerdem liegen Verknüpfungen/);
    expect([accessEntries(target), accessEntries(join(target, "geheim.txt"))]).toEqual(before);
    rmSync(link, { recursive: false, force: true });
  });

  it.skipIf(process.platform !== "win32")("names what an existing data directory holds that another account owns", () => {
    const root = oldDataDir("fremde-dateien");
    mkdirSync(join(root, "documents"));
    writeFileSync(join(root, "documents", "Beleg Ärger.pdf"), "x");
    const warnings: string[] = [];

    // Only SYSTEM counts here, so what this account made is "foreign" (on an elevated runner the Administrators own it).
    closeOldDataDir(root, (line) => warnings.push(line), ["S-1-5-18"]);

    const named = warnings.join("\n");
    expect(named).toMatch(/Warnung: Im Datenordner .* gehören 2 Dateien oder Ordner einem anderen Konto/);
    expect(named).toContain("Beleg Ärger.pdf");
  });
});
