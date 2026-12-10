import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import { startServer, type RunningServer, type ServerOptions } from "../server";
import { adminHttp, PUBLIC_URL } from "./admin-http";
import { apiClient } from "./api-client";
import { fakeZettelHost } from "./fake-host";
import { TEST_PASSWORD_PARAMS, TEST_WEB } from "./web-fixture";

export const T0 = Date.UTC(2026, 11, 8, 12);

/** No test reaches GitHub: a search for updates that a test did not give a network of its own fails here, as an offline server would. */
const NO_NETWORK: typeof fetch = async () => {
  throw new TypeError("fetch failed");
};

export type Harness = {
  root: string;
  dataDir: string;
  server: RunningServer;
  logged: string[];
  clock: number;
  password: string;
};

/** Starts a server for the tests of the enclosing describe and stops it after them; `prepare` may lay out the data directory first. */
export function useServer(options: Partial<ServerOptions> = {}, { reset = true, prepare }: { reset?: boolean; prepare?: (dataDir: string) => void } = {}) {
  const h = { clock: T0, password: "", logged: [] as string[] } as Harness;
  const stateDir = () => join(h.dataDir, "state");
  const http = adminHttp(() => h.server);
  const api = apiClient(() => h.server, stateDir);

  beforeAll(async () => {
    h.root = mkdtempSync(join(tmpdir(), "zettel-admin-http-"));
    h.dataDir = join(h.root, "daten");
    prepare?.(h.dataDir);
    h.server = await startServer({
      dataDir: h.dataDir,
      port: 0,
      adminPort: 0,
      transport: { kind: "proxy" },
      publicUrl: PUBLIC_URL,
      zettelHost: fakeZettelHost(),
      log: (line) => h.logged.push(line),
      now: () => h.clock,
      web: TEST_WEB,
      passwordParams: TEST_PASSWORD_PARAMS,
      updates: { fetch: NO_NETWORK },
      ...options,
    });
    if (reset) h.password = await resetPassword();
  });

  afterAll(async () => {
    await h.server.close();
    rmSync(h.root, { recursive: true, force: true });
  });

  /** The password the control channel makes: the way a server that never had one gets it. */
  async function resetPassword(): Promise<string> {
    const reply = await api.admin("POST", "/api/admin-password/reset", {});
    expect(reply.status).toBe(200);
    h.password = reply.body.password;
    return h.password;
  }

  const eventsFile = () => JSON.parse(readFileSync(join(stateDir(), "admin-events.json"), "utf8")).events as { action: string; detail: Record<string, unknown>; via: string; address: string }[];
  const actions = () => eventsFile().map((event) => event.action);
  /** An address of its own, so that what one test fails does not count against the next. */
  let counter = 0;
  const freshAddress = () => `10.${Math.floor(++counter / 250)}.${counter % 250}.7`;
  const signIn = (from = freshAddress()) => http.login(h.password, from);

  return { h, ...api, ...http, resetPassword, eventsFile, actions, freshAddress, signIn, stateDir };
}
