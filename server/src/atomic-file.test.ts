import { randomBytes } from "node:crypto";
import { existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFileAtomic, writeJsonAtomic } from "./atomic-file";

// The real functions, watched: the tests below assert how the file gets onto the disk.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    openSync: vi.fn(actual.openSync),
    renameSync: vi.fn(actual.renameSync),
    fsyncSync: vi.fn(actual.fsyncSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  };
});
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

let dir: string;
let file: string;

beforeEach(() => {
  vi.mocked(openSync).mockClear();
  vi.mocked(renameSync).mockClear();
  vi.mocked(fsyncSync).mockClear();
  vi.mocked(writeFileSync).mockClear();
  dir = mkdtempSync(join(tmpdir(), "zettel-atomic-"));
  file = join(dir, "state.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("writeJsonAtomic", () => {
  it("replaces the file as a whole and leaves no temporary file", () => {
    writeJsonAtomic(file, { version: 1, value: "old" });
    writeJsonAtomic(file, { version: 1, value: "new" });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, value: "new" });
    expect(readdirSync(dir)).toEqual(["state.json"]);
  });

  it("writes a new file next to the target and renames it over, never writing the target itself", () => {
    writeJsonAtomic(file, { version: 1 });

    const [temporary, target] = vi.mocked(renameSync).mock.calls[0] as [string, string];
    expect(target).toBe(file);
    expect(temporary).not.toBe(file);
    expect(temporary.startsWith(`${file}.`) && temporary.endsWith(".tmp")).toBe(true);
    expect(vi.mocked(openSync).mock.calls[0]).toEqual([temporary, "wx", 0o600]);
    expect(vi.mocked(writeFileSync)).not.toHaveBeenCalled();
  });

  it("takes a different temporary name every time", () => {
    writeJsonAtomic(file, { n: 1 });
    writeJsonAtomic(file, { n: 2 });

    const names = vi.mocked(renameSync).mock.calls.map(([temporary]) => temporary);
    expect(new Set(names).size).toBe(2);
  });

  it("flushes the file, and the directory where the platform has one to flush", () => {
    writeJsonAtomic(file, { version: 1 });

    expect(vi.mocked(fsyncSync)).toHaveBeenCalledTimes(process.platform === "win32" ? 1 : 2);
  });

  it("flushes the file before it renames it", () => {
    const order: string[] = [];
    vi.mocked(fsyncSync).mockImplementationOnce(() => void order.push("fsync"));
    vi.mocked(renameSync).mockImplementationOnce(() => void order.push("rename"));

    writeJsonAtomic(file, { version: 1 });

    expect(order.slice(0, 2)).toEqual(["fsync", "rename"]);
  });

  it("does not follow or overwrite a file that already has the temporary name", () => {
    const planted = `${file}.aabbccddeeff.tmp`;
    writeFileSync(planted, "planted");
    vi.mocked(randomBytes).mockReturnValueOnce(Buffer.from("aabbccddeeff", "hex") as never);

    expect(() => writeJsonAtomic(file, { version: 1 })).toThrow(/EEXIST/);

    expect(readFileSync(planted, "utf8")).toBe("planted");
    expect(existsSync(file)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("does not write through a link that has the temporary name", () => {
    const victim = join(dir, "victim.txt");
    writeFileSync(victim, "untouched");
    symlinkSync(victim, `${file}.aabbccddeeff.tmp`);
    vi.mocked(randomBytes).mockReturnValueOnce(Buffer.from("aabbccddeeff", "hex") as never);

    expect(() => writeJsonAtomic(file, { version: 1 })).toThrow(/EEXIST/);

    expect(readFileSync(victim, "utf8")).toBe("untouched");
  });

  it("leaves the old fixed temporary name alone", () => {
    writeFileSync(`${file}.tmp`, "old leftover");

    writeJsonAtomic(file, { version: 1 });

    expect(readFileSync(`${file}.tmp`, "utf8")).toBe("old leftover");
  });

  it("removes its temporary file when the rename fails and keeps the old content", () => {
    mkdirSync(file);

    expect(() => writeJsonAtomic(file, { version: 1 })).toThrow();

    expect(readdirSync(dir)).toEqual(["state.json"]);
    expect(statSync(file).isDirectory()).toBe(true);
  });

  it("leaves the target untouched when the directory is gone", () => {
    rmSync(dir, { recursive: true, force: true });

    expect(() => writeJsonAtomic(file, { version: 1 })).toThrow(/ENOENT/);
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", () => {
    writeJsonAtomic(file, { version: 1 });

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe("writeFileAtomic with an owner", () => {
  it("hands the new file to the owner on the open file, before it replaces the old one", () => {
    writeFileSync(file, "alt");
    const seen: { fd: number; uid: number; gid: number; target: string }[] = [];
    const chown = (fd: number, uid: number, gid: number) => seen.push({ fd, uid, gid, target: readFileSync(file, "utf8") });

    writeFileAtomic(file, "neu", 0o640, { owner: { uid: 1001, gid: 1002 }, chown });

    expect(seen).toEqual([{ fd: expect.any(Number), uid: 1001, gid: 1002, target: "alt" }]);
    expect(readFileSync(file, "utf8")).toBe("neu");
    expect(readdirSync(dir)).toEqual(["state.json"]);
  });

  it("leaves the file with the writing process when no owner is named", () => {
    const chown = vi.fn();

    writeFileAtomic(file, "neu", 0o600, { chown });

    expect(chown).not.toHaveBeenCalled();
  });

  it("keeps the old file and no temporary one when the owner cannot be set", () => {
    writeFileSync(file, "alt");

    expect(() =>
      writeFileAtomic(file, "neu", 0o600, {
        owner: { uid: 1, gid: 1 },
        chown: () => {
          throw new Error("EPERM");
        },
      }),
    ).toThrow("EPERM");

    expect(readFileSync(file, "utf8")).toBe("alt");
    expect(readdirSync(dir)).toEqual(["state.json"]);
  });
});
