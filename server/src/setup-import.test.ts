import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freeBytesOf, removeLeftoverUploads, requiredFreeBytes } from "./setup-import";

describe("the room an import needs", () => {
  it("is twice the upload plus 1 GB: the restore unpacks it beside the file", () => {
    expect(requiredFreeBytes(0)).toBe(1024 ** 3);
    expect(requiredFreeBytes(5 * 1024 ** 3)).toBe(11 * 1024 ** 3);
  });

  it("is measured on the volume of the folder it is asked about", async () => {
    expect(await freeBytesOf(tmpdir())).toBeGreaterThan(0);
  });
});

describe("the leftovers of an earlier run", () => {
  it("are none where there is no Backup folder yet", () => {
    const root = mkdtempSync(join(tmpdir(), "zettel-leftovers-"));
    try {
      expect(removeLeftoverUploads(join(root, "Backups"))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
