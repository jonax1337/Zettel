import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeZettelHost } from "./testing/fake-host";
import { HostProcess, migrateDatabase } from "./zettel-host";

let dir: string;
let running: HostProcess | null;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-host-"));
  running = null;
});

afterEach(async () => {
  await running?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("HostProcess", () => {
  it("answers a host command", async () => {
    running = HostProcess.start(fakeZettelHost(), dir);

    await expect(running.call("get_documents_root")).resolves.toBe(join(dir, "documents"));
  });

  it("rejects a failed command with zettel-host's message", async () => {
    running = HostProcess.start(fakeZettelHost(), dir);

    await expect(running.call("no_such_command")).rejects.toThrow("Unbekannter Host-Befehl: no_such_command");
  });

  it("rejects the waiting and every later call when zettel-host exits", async () => {
    running = HostProcess.start(fakeZettelHost(), dir);

    await expect(running.call("exit_now")).rejects.toThrow("zettel-host wurde beendet (Code 3).");
    await expect(running.call("get_documents_root")).rejects.toThrow("zettel-host wurde beendet (Code 3).");
  });

  it("names a missing executable", () => {
    const missing = join(dir, "zettel-host");

    expect(() => HostProcess.start({ command: missing }, dir)).toThrow(`zettel-host nicht gefunden: ${missing}.`);
  });
});

describe("migrateDatabase", () => {
  it("names a missing executable", async () => {
    const missing = join(dir, "zettel-host");

    await expect(migrateDatabase({ command: missing }, join(dir, "zettel.db"))).rejects.toThrow(
      `zettel-host nicht gefunden: ${missing}.`,
    );
  });
});
