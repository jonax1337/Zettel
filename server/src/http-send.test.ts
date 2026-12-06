import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { send } from "./http";
import type { ReplyFile } from "./reply";

let server: Server | undefined;
let dir: string | undefined;

afterEach(() => {
  server?.close();
  server?.closeAllConnections();
  if (dir) rmSync(dir, { recursive: true, force: true });
  server = dir = undefined;
});

/** Serves `content` as a file the handle reported as `size` bytes long and returns the URL. */
async function serveFile(content: string, size: number, afterSent?: ReplyFile["afterSent"], idleMs?: number, handleOf?: (real: FileHandle) => FileHandle): Promise<string> {
  dir = mkdtempSync(join(tmpdir(), "zettel-send-"));
  const path = join(dir, "datei.bin");
  writeFileSync(path, content);
  server = createServer(async (_req, res) => {
    const handle = await open(path, "r");
    send(res, { status: 200, body: null, file: { handle: handleOf?.(handle) ?? handle, size, afterSent } }, idleMs);
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return `http://127.0.0.1:${port}/`;
}

describe("sending a file", () => {
  it("sends the bytes the handle reported and then runs afterSent", async () => {
    const afterSent = vi.fn(async () => {});
    const url = await serveFile("0123456789", 10, afterSent);

    const res = await fetch(url);

    expect(await res.text()).toBe("0123456789");
    await vi.waitFor(() => expect(afterSent).toHaveBeenCalledTimes(1));
  });

  it("sends an empty file and runs afterSent for it too", async () => {
    const afterSent = vi.fn(async () => {});
    const url = await serveFile("", 0, afterSent);

    const res = await fetch(url);

    expect([res.status, (await res.arrayBuffer()).byteLength]).toEqual([200, 0]);
    await vi.waitFor(() => expect(afterSent).toHaveBeenCalledTimes(1));
  });

  it("breaks the connection when the handle of an empty file cannot be closed", async () => {
    const afterSent = vi.fn(async () => {});
    const url = await serveFile("", 0, afterSent, undefined, (real) => ({ close: () => real.close().then(() => Promise.reject(new Error("EIO"))) }) as FileHandle);

    const failed = await fetch(url).then((res) => res.arrayBuffer()).then(() => false, () => true);

    expect(failed).toBe(true);
    expect(afterSent).not.toHaveBeenCalled();
  });

  it("cuts a transfer whose client stops reading, and runs afterSent, so that nothing is held for good", async () => {
    const afterSent = vi.fn(async () => {});
    // Far more than the buffers on the way to a client that never reads can hold.
    const url = await serveFile("x".repeat(64 * 1024 * 1024), 64 * 1024 * 1024, afterSent, 200);
    const { port } = new URL(url);

    const socket = connect(Number(port), "127.0.0.1");
    socket.pause();
    socket.write("GET / HTTP/1.1\r\nhost: localhost\r\n\r\n");
    const closed = new Promise((resolve) => socket.once("close", resolve));

    await vi.waitFor(() => expect(afterSent).toHaveBeenCalledTimes(1), { timeout: 5000 });
    socket.resume();
    await closed;
  });

  it("breaks the connection when the file turned out shorter than promised, and does not run afterSent", async () => {
    const afterSent = vi.fn(async () => {});
    // The handle reported 10 bytes, but the file lost its tail meanwhile.
    const url = await serveFile("01234", 10, afterSent);

    const failed = await fetch(url).then((res) => res.arrayBuffer()).then(() => false, () => true);

    expect(failed).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(afterSent).not.toHaveBeenCalled();
  });
});
