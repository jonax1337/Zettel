import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer } from "./server";
import { fakeZettelHost } from "./testing/fake-host";

let dataDir: string;
const setupFile = () => join(dataDir, "state", "setup.json");

beforeEach(() => {
  dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-broken-")), "daten");
});

afterEach(() => rmSync(join(dataDir, ".."), { recursive: true, force: true }));

const start = (host = fakeZettelHost()) =>
  startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: "https://zettel.example.test", zettelHost: host, log: () => {} });

/** An existing directory (it has a devices.json), so that the start reads the file instead of writing it. */
function withSetupFile(content: string): void {
  mkdirSync(join(dataDir, "state"), { recursive: true });
  writeFileSync(join(dataDir, "state", "devices.json"), JSON.stringify({ version: 1, devices: [] }));
  writeFileSync(setupFile(), content);
}

describe("the order of the start", () => {
  it("writes setup.json of a new server before the migration, so that a failed start leaves it open", async () => {
    await expect(start(fakeZettelHost("fail"))).rejects.toThrow("Migration fehlgeschlagen");

    expect(JSON.parse(readFileSync(setupFile(), "utf8"))).toMatchObject({ state: "open" });
    expect(existsSync(join(dataDir, "zettel.db"))).toBe(false);
  });

  it("reads setup.json of an existing server before the migration, so that a corrupt one stops the start first", async () => {
    withSetupFile("{");

    await expect(start(fakeZettelHost("fail"))).rejects.toThrow("ist beschädigt");
  });
});

describe("a setup.json that is not what the server writes", () => {
  it.each([
    ["an empty file", "", "keine gültige JSON-Datei"],
    ["no JSON", "{", "keine gültige JSON-Datei"],
    ["a file with only a version", '{"version":1}', "name fehlt"],
    ["another state", '{"version":1,"name":"x","address":null,"state":"fertig"}', "state ist weder open noch done"],
    ["an imported that is no boolean", '{"version":1,"name":"x","address":null,"state":"open","imported":"ja"}', "imported ist weder true noch false"],
    ["an http address", '{"version":1,"name":"x","address":"http://192.168.1.10:8420","state":"done"}', "Adresse muss mit https:// beginnen"],
  ])("fails the start with the path and the way out for %s", async (_what, content, problem) => {
    withSetupFile(content);

    const failure = await start().then(
      async (server) => {
        await server.close();
        return null;
      },
      (e: Error) => e,
    );

    expect(failure?.message).toContain(setupFile());
    expect(failure?.message).toContain(problem);
    expect(failure?.message).toContain("Datei löschen, dann gilt der Server als eingerichtet.");
  });
});
