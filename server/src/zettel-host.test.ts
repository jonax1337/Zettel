import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("hands the folder of the resources to zettel-host, and none when there is none", async () => {
    running = HostProcess.start(fakeZettelHost(), dir, { resources: join(dir, "Programme", "Zettel") });
    await expect(running.call("get_resource_dir")).resolves.toBe(join(dir, "Programme", "Zettel"));
    await running.stop();

    running = HostProcess.start(fakeZettelHost(), dir);
    await expect(running.call("get_resource_dir")).resolves.toBeNull();
  });

  it("hands over the documents folder and the resources together", async () => {
    running = HostProcess.start(fakeZettelHost(), dir, { documents: join(dir, "Dokumente"), resources: join(dir, "Programm") });

    await expect(running.call("get_documents_root")).resolves.toBe(join(dir, "Dokumente"));
    await expect(running.call("get_resource_dir")).resolves.toBe(join(dir, "Programm"));
  });

  it("hands the error output of zettel-host to the log, line by line, when it is given one", async () => {
    const lines: string[] = [];
    running = HostProcess.start(fakeZettelHost(), dir, { stderr: (line) => lines.push(line) });

    await running.call("write_stderr", { text: "thread 'main' panicked" });

    await vi.waitFor(() => expect(lines).toEqual(["zettel-host: thread 'main' panicked"]));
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
