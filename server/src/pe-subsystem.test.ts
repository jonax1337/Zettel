import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeSubsystem, readSubsystem, subsystemOffset, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI } from "../scripts/pe-subsystem";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-pe-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const PE_OFFSET = 0x80;
const OPTIONAL_HEADER = PE_OFFSET + 4 + 20;

/** The start of a PE file: DOS header, PE signature, COFF header and the optional header up to the subsystem. */
function peFile({ magic = 0x10b, subsystem = SUBSYSTEM_WINDOWS_CUI, size = 1024 } = {}): Buffer {
  const file = Buffer.alloc(size, 0xab);
  file.writeUInt16LE(0x5a4d, 0);
  file.writeUInt32LE(PE_OFFSET, 0x3c);
  file.writeUInt32LE(0x00004550, PE_OFFSET);
  file.writeUInt16LE(magic, OPTIONAL_HEADER);
  file.writeUInt16LE(subsystem, OPTIONAL_HEADER + 68);
  return file;
}

function written(content: Buffer): string {
  const path = join(dir, "x.exe");
  writeFileSync(path, content);
  return path;
}

describe("subsystemOffset", () => {
  it.each([
    ["PE32", 0x10b],
    ["PE32+", 0x20b],
  ])("finds the field of a %s file", (_, magic) => {
    expect(subsystemOffset(peFile({ magic }))).toBe(OPTIONAL_HEADER + 68);
  });

  it.each([
    ["a file that is no executable", Buffer.from("hello world, no header at all.......................................................")],
    ["an empty file", Buffer.alloc(0)],
    ["a DOS header without PE signature", (() => { const f = peFile(); f.writeUInt32LE(0, PE_OFFSET); return f; })()],
    ["a header cut off before the subsystem", peFile().subarray(0, OPTIONAL_HEADER + 10)],
    ["an unknown optional header", peFile({ magic: 0x107 })],
  ])("refuses %s", (_, content) => {
    expect(() => subsystemOffset(content)).toThrow(/Keine ausführbare Windows-Datei|Unbekanntes PE-Format/);
  });
});

describe("changeSubsystem", () => {
  it("turns a console program into a Windows program and touches nothing else", () => {
    const before = peFile();
    const path = written(before);

    changeSubsystem(path, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI);

    expect(readSubsystem(path)).toBe(SUBSYSTEM_WINDOWS_GUI);
    const after = readFileSync(path);
    const field = OPTIONAL_HEADER + 68;
    expect(after.subarray(0, field)).toEqual(before.subarray(0, field));
    expect(after.subarray(field + 2)).toEqual(before.subarray(field + 2));
  });

  it("works on the file in place beyond the header, whatever follows", () => {
    const path = written(peFile({ size: 3 * 1024 * 1024 }));

    changeSubsystem(path, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI);

    expect(readSubsystem(path)).toBe(SUBSYSTEM_WINDOWS_GUI);
    expect(readFileSync(path)).toHaveLength(3 * 1024 * 1024);
  });

  it("refuses a file that is not what it is expected to be, and leaves it", () => {
    const path = written(peFile({ subsystem: SUBSYSTEM_WINDOWS_GUI }));

    expect(() => changeSubsystem(path, 9, SUBSYSTEM_WINDOWS_GUI)).toThrow("hat das Subsystem 2, erwartet wurde 9");
    expect(readSubsystem(path)).toBe(SUBSYSTEM_WINDOWS_GUI);
  });

  it("refuses a file that is no executable", () => {
    const path = written(Buffer.from("MZ but nothing else"));

    expect(() => changeSubsystem(path, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI)).toThrow("Keine ausführbare Windows-Datei");
  });

  // The executable the server is made from: the offsets above are those of a real PE file.
  it.runIf(process.platform === "win32")("reads Node itself as the console program it is", () => {
    expect(readSubsystem(process.execPath)).toBe(SUBSYSTEM_WINDOWS_CUI);
  });
});
