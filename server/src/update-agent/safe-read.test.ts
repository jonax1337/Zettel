import { constants, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_REQUEST_FILE_BYTES, readFixedFile, SAFE_OPEN_FLAGS } from "./safe-read";

// Links and pipes only exist where the updater runs (Linux, in CI); the tests that need them skip where the system has none.
const hasSafeFlags = SAFE_OPEN_FLAGS !== null;
const PLAIN = { flags: SAFE_OPEN_FLAGS ?? constants.O_RDONLY };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-safe-read-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Makes a link, or says the system does not let this user (Windows without developer mode). */
function tryLink(make: () => void): boolean {
  try {
    make();
    return true;
  } catch {
    return false;
  }
}

describe("readFixedFile", () => {
  it("reads a regular file", () => {
    writeFileSync(join(dir, "request.json"), '{"a":1}');

    expect(readFixedFile(dir, "request.json", PLAIN)).toEqual({ kind: "ok", bytes: Buffer.from('{"a":1}') });
  });

  it("reads an empty file as nothing", () => {
    writeFileSync(join(dir, "request.json"), "");

    expect(readFixedFile(dir, "request.json", PLAIN)).toEqual({ kind: "ok", bytes: Buffer.alloc(0) });
  });

  it("says a file that is not there is missing", () => {
    expect(readFixedFile(dir, "request.json", PLAIN)).toEqual({ kind: "missing" });
  });

  it("takes a file of exactly the limit and refuses one byte more, by its size and by what is read", () => {
    writeFileSync(join(dir, "full.json"), Buffer.alloc(MAX_REQUEST_FILE_BYTES, "a"));
    writeFileSync(join(dir, "big.json"), Buffer.alloc(MAX_REQUEST_FILE_BYTES + 1, "a"));

    expect(readFixedFile(dir, "full.json", PLAIN)).toMatchObject({ kind: "ok" });
    expect(readFixedFile(dir, "big.json", PLAIN)).toMatchObject({ kind: "refused", reason: expect.stringContaining("größer als 65536 Byte") });
    expect(readFixedFile(dir, "full.json", { ...PLAIN, maxBytes: 10 })).toMatchObject({ kind: "refused" });
  });

  it("refuses a directory in the place of the file", () => {
    mkdirSync(join(dir, "request.json"));

    expect(readFixedFile(dir, "request.json", PLAIN)).toMatchObject({ kind: "refused" });
  });

  it("refuses to read at all where there is no way to open without links", () => {
    writeFileSync(join(dir, "request.json"), "{}");

    expect(readFixedFile(dir, "request.json", { flags: null })).toMatchObject({ kind: "refused", reason: expect.stringContaining("O_NOFOLLOW") });
  });

  it.each(["../request.json", "a/b.json", "", ".", "..", "request.json\u0000x", "a b"])("takes no name that is not one of the fixed ones: %j", (name) => {
    expect(() => readFixedFile(dir, name, PLAIN)).toThrow("kein fester Dateiname");
  });

  it.skipIf(!hasSafeFlags)("does not follow a link to a regular file", () => {
    writeFileSync(join(dir, "elsewhere.json"), "{}");
    if (!tryLink(() => symlinkSync(join(dir, "elsewhere.json"), join(dir, "request.json")))) return;

    expect(readFixedFile(dir, "request.json")).toMatchObject({ kind: "refused", reason: expect.stringContaining("ist ein Link") });
  });

  it.skipIf(!hasSafeFlags)("does not follow a link to a directory, a dangling one, or one to a link", () => {
    mkdirSync(join(dir, "folder"));
    if (!tryLink(() => symlinkSync(join(dir, "folder"), join(dir, "a.json")))) return;
    symlinkSync(join(dir, "nowhere"), join(dir, "b.json"));
    symlinkSync(join(dir, "a.json"), join(dir, "c.json"));

    for (const name of ["a.json", "b.json", "c.json"]) expect(readFixedFile(dir, name)).toMatchObject({ kind: "refused" });
  });

  it.skipIf(!hasSafeFlags)("does not follow a link that sits in a folder of the path, where the folder is the volume's own", () => {
    mkdirSync(join(dir, "real"));
    writeFileSync(join(dir, "real", "request.json"), "{}");
    if (!tryLink(() => symlinkSync(join(dir, "real"), join(dir, "linked")))) return;

    // The folder itself is the one the updater was given (a mount); a link under a fixed name is what it refuses.
    expect(readFixedFile(join(dir, "real"), "request.json")).toMatchObject({ kind: "ok" });
    expect(readFixedFile(dir, "linked")).toMatchObject({ kind: "refused" });
  });

  it.skipIf(!hasSafeFlags)("reads a hard link as the file it is: the name is in the volume, and its content is what counts", () => {
    writeFileSync(join(dir, "other.json"), "{}");
    if (!tryLink(() => linkSync(join(dir, "other.json"), join(dir, "request.json")))) return;

    expect(readFixedFile(dir, "request.json")).toMatchObject({ kind: "ok" });
  });

  it.skipIf(process.platform === "win32")("refuses a pipe under the name without waiting for anybody to write to it", () => {
    execFileSync("mkfifo", [join(dir, "request.json")]);

    const started = Date.now();
    const read = readFixedFile(dir, "request.json");

    expect(read).toMatchObject({ kind: "refused", reason: expect.stringContaining("keine gewöhnliche Datei") });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
