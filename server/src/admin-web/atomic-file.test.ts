import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeJsonAtomic } from "./atomic-file";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-atomic-"));
  file = join(dir, "state.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("writeJsonAtomic", () => {
  it("replaces the file as a whole and leaves no temporary file", () => {
    writeJsonAtomic(file, { version: 1, value: "old" });
    writeJsonAtomic(file, { version: 1, value: "new" });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, value: "new" });
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", () => {
    writeJsonAtomic(file, { version: 1 });

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
