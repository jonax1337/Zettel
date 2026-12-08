import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BackupService } from "./backups";
import { SetupStore } from "./setup";
import { BackupUpload, freeBytesOf, removeLeftoverUploads, requiredFreeBytes } from "./backup-upload";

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

describe("an upload during which the import gets locked", () => {
  // A device can no longer be paired while an upload runs (409 IMPORT_BUSY), so the second check is a guard that no
  // request reaches; it is tested where the lock can be moved by hand.
  it("is 409 at its end, and the file is gone", async () => {
    const root = mkdtempSync(join(tmpdir(), "zettel-locked-upload-"));
    const folder = join(root, "Backups");
    let open = true;
    const lock = { setup: SetupStore.create(join(root, "setup.json")), open: () => open };
    const imports = new BackupUpload({
      backups: {} as BackupService,
      folder,
      now: () => 0,
      log: () => {},
      freeBytes: async () => Number.MAX_SAFE_INTEGER,
      idleMs: 60_000,
    });
    const server = createServer(async (req, res) => {
      const reply = await imports.upload(req, () => {}, lock);
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as { port: number };
      const first = Buffer.from("PK\x03\x04 angefangen");
      const second = Buffer.from(" und zu Ende");
      const answer = await new Promise<{ status: number; body: { error: { code: string } } }>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, method: "POST", headers: { "content-length": String(first.length + second.length) } }, (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
        });
        req.on("error", reject);
        req.write(first);
        setTimeout(() => {
          open = false;
          req.end(second);
        }, 100);
      });

      expect(answer.status).toBe(409);
      expect(answer.body.error.code).toBe("SETUP_LOCKED");
      expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    }
  });
});
