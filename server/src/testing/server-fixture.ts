import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach } from "vitest";
import { startServer, type RunningServer, type ServerOptions } from "../server";
import { apiClient } from "./api-client";
import { fakeZettelHost } from "./fake-host";

/**
 * A server behind a (pretend) proxy on a fresh data directory for each test, a paired phone and a
 * second connection to the server's database for seeding, as the desktop app or the CLI would have.
 * `options` replace the server's: another zettel-host, a clock.
 */
export function useServerWithPhone(seed: (db: DatabaseSync) => void = () => {}, options: Partial<ServerOptions> = {}) {
  const state = {} as { dataDir: string; server: RunningServer; db: DatabaseSync; token: string };
  const client = apiClient(() => state.server, () => join(state.dataDir, "state"));

  beforeEach(async () => {
    state.dataDir = join(mkdtempSync(join(tmpdir(), "zettel-mobile-")), "daten");
    state.server = await startServer({
      dataDir: state.dataDir,
      port: 0,
      adminPort: 0,
      transport: { kind: "proxy" },
      publicUrl: "https://zettel.example.test",
      zettelHost: fakeZettelHost(),
      log: () => {},
      ...options,
    });
    state.db = new DatabaseSync(join(state.dataDir, "zettel.db"));
    seed(state.db);
    state.token = (await client.pairDevice("phone")).token;
  });

  afterEach(async () => {
    state.db.close();
    await state.server.close();
    rmSync(join(state.dataDir, ".."), { recursive: true, force: true });
  });

  return {
    ...client,
    state,
    get: (path: string) => client.call("GET", path, { token: state.token }),
    post: (path: string, body: unknown) => client.call("POST", path, { token: state.token, body }),
  };
}
