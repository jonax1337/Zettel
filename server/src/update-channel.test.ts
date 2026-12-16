import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../package.json";
import { useServer } from "./testing/admin-server";
import { testSigner } from "./testing/minisign-signer";
import { TEST_OPEN_FLAGS } from "./testing/update-agent-fixture";
import { emptyJournal, writeJournal, type Journal, type Run } from "./update-agent/journal";
import { COMPOSE_REVISION, parseRequest, UPDATE_PROTOCOL } from "./update-agent/protocol";
import { REQUEST_PICKUP_MS } from "./update-channel";
import { RELEASE_REPOSITORY } from "./update-agent/update-trust";
import { github, published, release, signer as searchSigner, STABLE, type Files } from "./testing/update-feed";
import type { UpdateCheckOptions } from "./update-check";
import type { SignedFeed } from "./update-feed-source";

const GB = 1024 ** 3;
const TO = "0.99.0";
const DIGEST = `sha256:${"cd".repeat(32)}`;
const RUN_ID = "c".repeat(32);

const signer = testSigner();
const trust = { publicKey: signer.publicKey, repository: RELEASE_REPOSITORY };

function signedFeed(fields: Record<string, unknown> = {}): SignedFeed {
  const feed = { version: TO, image: RELEASE_REPOSITORY, digest: DIGEST, composeRevision: COMPOSE_REVISION, minSelfUpdateFrom: "0.31.0", notes: "Hinweis", pubDate: "2026-12-09T12:00:00.000Z", ...fields };
  const json = Buffer.from(JSON.stringify(feed));
  return { json, signature: signer.signFeed(json, { file: "server.json", version: String(feed.version) }) };
}

/** The volumes of the updater for one describe, and the server that starts on them. */
function useUpdaterVolumes(prepareVolumes: (dirs: { requestDir: string; statusDir: string }) => void = () => {}, search?: UpdateCheckOptions) {
  const root = mkdtempSync(join(tmpdir(), "zettel-channel-"));
  const requestDir = join(root, "request");
  const statusDir = join(root, "status");
  mkdirSync(requestDir);
  mkdirSync(statusDir);
  prepareVolumes({ requestDir, statusDir });
  const source = { feed: null as SignedFeed | null, during: null as (() => void) | null };
  const s = useServer({
    // With a search the feed comes from it, as in the running server; without, from the test.
    selfUpdate: { requestDir, statusDir, trust: { ...trust, publicKey: search?.publicKey ?? trust.publicKey }, pollMs: 3_600_000, openFlags: TEST_OPEN_FLAGS, ...(search ? {} : { feed: { latest: async () => (source.during?.(), source.feed), unavailableReason: () => "kein Feed" } }) },
    ...(search ? { updates: search } : {}),
    freeBytes: async () => 100 * GB,
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const run = (patch: Partial<Run> = {}): Run => ({
    runId: RUN_ID, phase: "done", from: version, to: TO, digest: DIGEST, reference: `${RELEASE_REPOSITORY}:${TO}@${DIGEST}`, previous: { version, digest: null }, step: null,
    startedAt: new Date(s.h.clock).toISOString(), updatedAt: new Date(s.h.clock).toISOString(), error: null, handoff: "none", ...patch,
  });
  const journal = (current: Run | null, extra: Partial<Journal> = {}) => writeJournal(statusDir, { ...emptyJournal(), run: current, runs: current ? [{ runId: current.runId, startedAt: current.startedAt }] : [], ...extra });
  const heartbeat = (patch: Record<string, unknown> = {}, ago = 0) =>
    writeFileSync(join(statusDir, "agent.json"), JSON.stringify({ protocol: UPDATE_PROTOCOL, composeRevision: COMPOSE_REVISION, version: "0.31.0", at: new Date(s.h.clock - ago).toISOString(), ...patch }));
  const clear = () => {
    for (const dir of [requestDir, statusDir]) for (const name of readdirSync(dir)) rmSync(join(dir, name), { force: true });
  };
  const events = () => s.eventsFile().filter((event) => event.action.startsWith("update"));
  return { s, source, requestDir, statusDir, run, journal, heartbeat, clear, events };
}

describe("a request for an update", () => {
  const v = useUpdaterVolumes();
  const { s } = v;
  const ask = (body: Record<string, unknown> = {}) => s.admin("POST", "/api/update/install", { version: TO, ...body });
  const sendFeed = (feed = signedFeed()) => ({ feedJson: feed.json.toString("utf8"), feedSignature: feed.signature });

  beforeEach(async () => {
    v.clear();
    v.source.feed = null;
    v.source.during = null;
    v.heartbeat();
    s.h.server.maintenance.leave();
    s.h.server.maintenance.confirm();
  });

  it("waits for the setup: a server that is still being set up is not updated", async () => {
    const refused = await ask(sendFeed());

    expect(refused).toMatchObject({ status: 409, body: { error: { code: "SETUP_OPEN" } } });
    expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
  });

  describe("with the setup done", () => {
    beforeEach(async () => {
      if (s.h.server.updates === undefined) throw new Error("no channel");
      if ((await s.admin("GET", "/api/devices")).body.devices.length === 0) await s.pairDevice("desktop");
    });

    it("writes the signed feed and then the request, which names it, and records who asked", async () => {
      const feed = signedFeed();

      const answer = await ask(sendFeed(feed));

      expect(answer).toMatchObject({ status: 202, body: { from: version, to: TO, runId: expect.stringMatching(/^[0-9a-f]{32}$/) } });
      expect(readFileSync(join(v.requestDir, "server.json"))).toEqual(feed.json);
      expect(readFileSync(join(v.requestDir, "server.json.sig"), "utf8")).toBe(feed.signature);
      const request = parseRequest(readFileSync(join(v.requestDir, "request.json")));
      expect(request).toMatchObject({ ok: true, value: { protocol: UPDATE_PROTOCOL, runId: answer.body.runId, version: TO, confirmFailed: null } });
      expect(v.events().at(-1)).toMatchObject({ action: "update-requested", detail: { from: version, to: TO }, via: "cli" });
      expect(readdirSync(v.requestDir).sort()).toEqual(["request.json", "server.json", "server.json.sig"]);
    });

    it("takes the feed from its source when the command line gives none", async () => {
      v.source.feed = signedFeed();

      expect((await ask()).status).toBe(202);
    });

    it("says there is no feed when there is none, in the words of its source", async () => {
      expect(await ask()).toMatchObject({ status: 409, body: { error: { code: "FEED_UNAVAILABLE", message: "kein Feed" } } });
    });

    it("looks at the journal again after it has waited for the feed: a run that began meanwhile stops the request", async () => {
      v.source.feed = signedFeed();
      v.source.during = () => v.journal(v.run({ phase: "verifying" }));

      expect(await ask()).toMatchObject({ status: 409, body: { error: { code: "UPDATE_BLOCKED" } } });
      expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
    });

    it.each([
      ["no heartbeat of the updater", () => rmSync(join(v.statusDir, "agent.json")), "UPDATER_MISSING"],
      ["a heartbeat older than two minutes", () => v.heartbeat({}, 121_000), "UPDATER_MISSING"],
      ["another protocol", () => v.heartbeat({ protocol: UPDATE_PROTOCOL + 1 }), "UPDATER_MISMATCH"],
      ["another compose file", () => v.heartbeat({ composeRevision: COMPOSE_REVISION - 1 }), "COMPOSE_OUTDATED"],
      ["a run that is going on", () => v.journal(v.run({ phase: "verifying" })), "UPDATE_BLOCKED"],
      ["a failed run that was not confirmed", () => v.journal(v.run({ phase: "failed" })), "UPDATE_BLOCKED"],
      ["three runs in 24 hours", () => v.journal(v.run(), { runs: ["a", "b", "d"].map((letter) => ({ runId: letter.repeat(32), startedAt: new Date(s.h.clock - 1000).toISOString() })) }), "UPDATE_BLOCKED"],
    ])("is refused for %s", async (_name, arrange, code) => {
      arrange();

      expect(await ask(sendFeed())).toMatchObject({ status: 409, body: { error: { code } } });
      expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
    });

    it("takes the confirmation of a failed run, and names that run in the request", async () => {
      v.journal(v.run({ phase: "failed" }));

      const answer = await ask({ ...sendFeed(), confirmFailed: true });

      expect(answer.status).toBe(202);
      expect(parseRequest(readFileSync(join(v.requestDir, "request.json")))).toMatchObject({ ok: true, value: { confirmFailed: RUN_ID } });
    });

    it("does not let a confirmation stand for a run that did not fail", async () => {
      v.journal(v.run({ phase: "done" }));

      await ask({ ...sendFeed(), confirmFailed: true });

      expect(parseRequest(readFileSync(join(v.requestDir, "request.json")))).toMatchObject({ ok: true, value: { confirmFailed: null } });
    });

    it.each([
      ["a signature of another key", () => ({ json: signedFeed().json, signature: testSigner().signFeed(signedFeed().json, { file: "server.json", version: TO }) })],
      ["a foreign repository", () => signedFeed({ image: "ghcr.io/evil/zettel-server" })],
      ["the version that runs", () => signedFeed({ version })],
      ["a downgrade", () => signedFeed({ version: "0.30.0" })],
      ["a server that is too old for it", () => signedFeed({ minSelfUpdateFrom: "0.40.0" })],
      ["another compose file", () => signedFeed({ composeRevision: 3 })],
    ])("checks the feed itself: %s", async (_name, make) => {
      const feed = make();

      const refused = await ask(sendFeed(feed));

      expect(refused).toMatchObject({ status: 409, body: { error: { code: "UPDATE_REJECTED" } } });
      expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
    });

    it("refuses another version than the one the feed offers", async () => {
      expect(await ask({ ...sendFeed(), version: "0.98.0" })).toMatchObject({ status: 409, body: { error: { code: "UPDATE_REJECTED", message: expect.stringContaining("nicht die angeforderte 0.98.0") } } });
    });

    it.each([undefined, "", "0.99", "../x", 99])("refuses the version %j as a bad request", async (to) => {
      expect(await s.admin("POST", "/api/update/install", { version: to })).toMatchObject({ status: 400, body: { error: { code: "BAD_REQUEST" } } });
    });

    it("wants the feed and its signature together", async () => {
      expect(await ask({ feedJson: "{}" })).toMatchObject({ status: 400 });
    });

    it("is refused while the server is held, or waits for the confirmation of a new version", async () => {
      s.h.server.maintenance.holdUntilConfirmed();

      expect(await ask(sendFeed())).toMatchObject({ status: 503, body: { error: { code: "UPDATING" } } });
    });

    it("is refused when the volume has no room for the backup and the copy", async () => {
      const channel = s.h.server.updates as unknown as { update: { checkRoom(): Promise<void> } };
      const spy = vi.spyOn(channel.update, "checkRoom").mockRejectedValueOnce(Object.assign(new Error("zu wenig"), {}));

      expect((await ask(sendFeed())).status).toBe(500);
      expect(spy).toHaveBeenCalled();
      expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
    });
  });
});

describe("the administration asking for an update", () => {
  const v = useUpdaterVolumes();
  const { s } = v;

  beforeEach(async () => {
    v.clear();
    v.heartbeat();
    v.source.feed = signedFeed();
    if ((await s.admin("GET", "/api/devices")).body.devices.length === 0) await s.pairDevice("desktop");
  });

  it("asks for the password again, as for a restore, and writes no request for a wrong one", async () => {
    const session = await s.signIn();

    const wrong = await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: "falsch" } });

    expect(wrong).toMatchObject({ status: 401, body: { error: { code: "LOGIN_FAILED" } } });
    expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
  });

  it("writes the request for the right password, and records the browser's address", async () => {
    const session = await s.signIn();

    const answer = await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password } });

    expect(answer).toMatchObject({ status: 202, body: { from: version, to: TO } });
    expect(v.events().at(-1)).toMatchObject({ action: "update-requested", via: "web", address: session.address });
  });

  it("needs a session, and a version and a password in the body", async () => {
    const session = await s.signIn();

    expect((await s.call("POST", "/api/admin/updates/install", { body: { version: TO, adminPassword: s.h.password } })).status).toBe(401);
    expect((await s.call("POST", "/api/admin/updates/install", { session, body: { adminPassword: s.h.password } })).status).toBe(400);
    expect((await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO } })).status).toBe(400);
    expect((await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password, confirmFailed: "ja" } })).status).toBe(400);
  });

  it("shows the updater and the run for the page", async () => {
    const session = await s.signIn();
    v.journal(v.run({ phase: "rolled-back", error: "unhealthy" }));

    const summary = await s.call("GET", "/api/admin/updates/run", { session });

    expect(summary).toMatchObject({
      status: 200,
      body: {
        enabled: true,
        agent: { protocol: UPDATE_PROTOCOL, composeRevision: COMPOSE_REVISION, alive: true, compatible: true },
        run: { runId: RUN_ID, phase: "rolled-back", from: version, to: TO, error: "unhealthy" },
        rejected: null,
        needsConfirmation: false,
      },
    });
  });

  it("lets one of two requests at the same time through: the other finds the first one waiting and does not replace it", async () => {
    const session = await s.signIn();
    const ask = () => s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password } });
    const requested = () => v.events().filter((event) => event.action === "update-requested").length;
    const before = requested();

    const answers = await Promise.all([ask(), ask()]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([202, 409]);
    const accepted = answers.find((answer) => answer.status === 202)!;
    expect(answers.find((answer) => answer.status === 409)!.body.error.code).toBe("UPDATE_RUNNING");
    expect(parseRequest(readFileSync(join(v.requestDir, "request.json")))).toMatchObject({ ok: true, value: { runId: accepted.body.runId } });
    expect(requested() - before).toBe(1);
  });

  it("shows the request as pending until the updater has started or refused it, or two minutes have passed", async () => {
    const session = await s.signIn();
    const summary = async () => (await s.call("GET", "/api/admin/updates/run", { session })).body;
    const accepted = (await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password } })).body;
    expect(await summary()).toMatchObject({ pending: { runId: accepted.runId, version: TO, requestedAt: new Date(s.h.clock).toISOString() } });

    v.journal(v.run({ runId: accepted.runId, phase: "requested", updatedAt: new Date(s.h.clock).toISOString() }));
    expect(await summary()).toMatchObject({ pending: null, run: { runId: accepted.runId } });

    v.journal(null, { rejected: { runId: accepted.runId, reason: "Im Projektordner liegt compose.override.yml.", at: new Date(s.h.clock).toISOString() } });
    expect(await summary()).toMatchObject({ pending: null, rejected: { runId: accepted.runId, reason: "Im Projektordner liegt compose.override.yml." } });

    v.journal(null);
    expect(await summary()).toMatchObject({ pending: { runId: accepted.runId } });
    s.h.clock += REQUEST_PICKUP_MS;
    v.heartbeat();
    expect(await summary()).toMatchObject({ pending: null });
    expect((await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password } })).status).toBe(202);
  });

  it("says the updater is gone when its heartbeat is old, and that a failed run needs the admin", async () => {
    const session = await s.signIn();
    v.heartbeat({}, 10 * 60_000);
    v.journal(v.run({ phase: "failed" }));

    const { body } = await s.call("GET", "/api/admin/updates/run", { session });

    expect(body).toMatchObject({ agent: { alive: false }, needsConfirmation: true });
  });

  it("says a run is incomplete when the updater stopped in the middle of it", async () => {
    const session = await s.signIn();
    v.heartbeat({}, 10 * 60_000);
    v.journal(v.run({ phase: "switching" }));

    const { body } = await s.call("GET", "/api/admin/updates/run", { session });

    expect(body).toMatchObject({ agent: { alive: false }, run: { phase: "switching" }, updaterMissing: true });
    v.heartbeat();
    expect((await s.call("GET", "/api/admin/updates/run", { session })).body).toMatchObject({ updaterMissing: false });
    v.journal(v.run({ phase: "done" }));
    v.heartbeat({}, 10 * 60_000);
    expect((await s.call("GET", "/api/admin/updates/run", { session })).body).toMatchObject({ updaterMissing: false });
  });

  it("shows no updater and no run for a server that has none", async () => {
    const session = await s.signIn();
    v.clear();

    expect((await s.call("GET", "/api/admin/updates/run", { session })).body).toMatchObject({ enabled: true, agent: null, run: null, rejected: null, needsConfirmation: false });
  });
});

describe("the administration installing the feed of the update search", () => {
  let files: Files = {};
  let asked = 0;
  const v = useUpdaterVolumes(undefined, {
    fetch: (input, init) => {
      asked++;
      return github(files).fetch(input, init);
    },
    publicKey: searchSigner.publicKey,
  });
  const { s } = v;
  const feed = release(TO, { image: RELEASE_REPOSITORY, composeRevision: COMPOSE_REVISION, minSelfUpdateFrom: "0.31.0" });
  const install = (session: Awaited<ReturnType<typeof s.signIn>>, extra: { csrf?: null } = {}) =>
    s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: s.h.password }, ...extra });
  // The stable channel, whatever version the server runs: its feed is the one the tests publish.
  const search = (session: Awaited<ReturnType<typeof s.signIn>>, check: boolean) => s.call("PUT", "/api/admin/updates/settings", { session, body: { check, channel: "stable" } });

  beforeEach(async () => {
    v.clear();
    v.heartbeat();
    files = published(STABLE, feed);
    asked = 0;
    if ((await s.admin("GET", "/api/devices")).body.devices.length === 0) await s.pairDevice("desktop");
  });

  it("answers 409 FEED_UNAVAILABLE and asks nobody while the search is off", async () => {
    const session = await s.signIn();
    await search(session, false);

    const refused = await install(session);

    expect(refused).toMatchObject({ status: 409, body: { error: { code: "FEED_UNAVAILABLE", message: expect.stringContaining("Die Suche nach neuen Versionen ist aus") } } });
    expect(asked).toBe(0);
    expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
  });

  it("answers 409 FEED_UNAVAILABLE when the search is on but GitHub has no feed", async () => {
    const session = await s.signIn();
    await search(session, true);
    files = {};

    const refused = await install(session);

    expect(refused).toMatchObject({ status: 409, body: { error: { code: "FEED_UNAVAILABLE", message: expect.stringContaining("Die Suche ist an") } } });
    expect(refused.body.error.message).toContain("Letzter Fehler: GitHub antwortete mit HTTP 404.");
  });

  it("hands the updater the bytes the search verified, and the password and the CSRF header are still asked", async () => {
    const session = await s.signIn();
    await search(session, true);
    await s.call("POST", "/api/admin/updates/check", { session, body: {} });

    expect((await install(session, { csrf: null })).body.error.code).toBe("CSRF_REJECTED");
    expect(existsSync(join(v.requestDir, "request.json"))).toBe(false);
    const wrong = await s.call("POST", "/api/admin/updates/install", { session, body: { version: TO, adminPassword: "falsch" } });
    expect(wrong.status).toBe(401);
    const accepted = await install(session);

    expect(accepted).toMatchObject({ status: 202, body: { from: version, to: TO } });
    expect(readFileSync(join(v.requestDir, "server.json"))).toEqual(feed.body);
    expect(readFileSync(join(v.requestDir, "server.json.sig"), "utf8")).toBe(feed.signature);
  });
});

describe("the answer to the updater while a run is draining", () => {
  const v = useUpdaterVolumes();
  const { s } = v;
  const status = () => JSON.parse(readFileSync(join(v.requestDir, "server-status.json"), "utf8"));
  const tick = () => s.h.server.updates.tick();
  const prepared = () => vi.waitFor(() => expect(existsSync(join(v.requestDir, "server-status.json"))).toBe(true));

  beforeEach(async () => {
    v.clear();
    if ((await s.admin("GET", "/api/devices")).body.devices.length === 0) await s.pairDevice("desktop");
  });

  it("prepares when the journal says draining for a run from this version, and says it is held, again and again while it is", async () => {
    v.journal(v.run({ phase: "draining" }));

    await tick();
    await prepared();

    expect(status()).toMatchObject({ runId: RUN_ID, held: true, from: version, error: null, snapshot: expect.stringContaining(`pre-${version}`), at: new Date(s.h.clock).toISOString() });
    expect(s.h.server.maintenance.preparing).toBe(true);
    expect((await s.admin("GET", "/api/update/status")).body).toMatchObject({ held: true, from: version, to: TO });
    s.h.clock += 4000;
    await tick();
    expect(status().at).toBe(new Date(s.h.clock).toISOString());
    // The request of the update is recorded once, by whoever asked: the preparation adds no second one.
    expect(v.events().filter((event) => event.action === "update-requested")).toEqual([]);
  });
});

describe("the answer when it cannot prepare", () => {
  const v = useUpdaterVolumes();
  const { s } = v;

  it("says why, and does not try again for the same run", async () => {
    await s.pairDevice("desktop");
    v.journal(v.run({ phase: "draining" }));
    const backups = s.h.server.backups!;
    const spy = vi.spyOn(backups, "writeUpdateBackup").mockRejectedValue(new Error("Platte voll"));

    await s.h.server.updates.tick();
    await vi.waitFor(() => expect(existsSync(join(v.requestDir, "server-status.json"))).toBe(true));
    const first = JSON.parse(readFileSync(join(v.requestDir, "server-status.json"), "utf8"));
    await s.h.server.updates.tick();
    await s.h.server.updates.tick();

    expect(first).toMatchObject({ runId: RUN_ID, held: false, error: expect.stringContaining("Platte voll") });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(s.h.server.maintenance.active).toBe(false);
    expect(v.events().map((event) => event.action)).toEqual(["update-failed"]);
  });
});

describe("a journal that is not for this server's drain", () => {
  const v = useUpdaterVolumes();
  const { s } = v;

  it.each([
    ["a run from another version", () => v.run({ phase: "draining", from: "0.1.0" })],
    ["a run that is not draining", () => v.run({ phase: "pulled" })],
  ])("is not answered: %s", async (_name, make) => {
    await s.pairDevice("desktop");
    v.journal(make());

    await s.h.server.updates.tick();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(existsSync(join(v.requestDir, "server-status.json"))).toBe(false);
    expect(s.h.server.maintenance.active).toBe(false);
  });

  it("is looked at with care when it is not a journal: the server keeps serving and says so once", async () => {
    writeFileSync(join(v.statusDir, "journal.json"), "{ kaputt");

    await s.h.server.updates.tick();
    await s.h.server.updates.tick();

    expect(s.h.logged.filter((line) => line.includes("Journal des Updaters ist nicht zu lesen"))).toHaveLength(1);
    expect(s.h.server.maintenance.active).toBe(false);
  });
});

describe("a new version that the updater has not confirmed", () => {
  const v = useUpdaterVolumes();
  const { s } = v;
  // The server of the new version starts with the journal already in place; the helper's own setup needs the administration open, so the lock is taken after it.
  beforeAll(() => {
    v.journal(unconfirmed("verifying"));
    s.h.server.updates.lockUnconfirmedRun();
  });
  function unconfirmed(phase: Run["phase"]): Run {
    return {
      runId: RUN_ID, phase, from: "0.30.0", to: version, digest: DIGEST, reference: `${RELEASE_REPOSITORY}:${version}@${DIGEST}`, previous: { version: "0.30.0", digest: null }, step: null,
      startedAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), error: null, handoff: "none",
    };
  }

  it("keeps devices out from the first request, with 503 UPDATING and Retry-After", async () => {
    const meta = await s.call("GET", "/api/v1/meta");
    const pair = await s.call("POST", "/api/v1/pair", { body: { code: "x" } });

    expect([meta.status, pair.status]).toEqual([503, 503]);
    expect(meta.body).toEqual({ error: { code: "UPDATING", message: expect.stringContaining("aktualisiert") } });
    expect(meta.headers["retry-after"]).toBe("30");
    expect(s.h.server.maintenance).toMatchObject({ active: true, awaitsConfirmation: true, preparing: false });
  });

  it("is healthy all the same: the updater waits for exactly that", async () => {
    expect(await s.admin("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
  });

  it("refuses what a rollback would take back: devices of the administration, a restore, a new update; the rest stays open", async () => {
    const session = await s.signIn();

    expect((await s.admin("POST", "/api/restore", { file: "x.zip" })).status).toBe(503);
    expect((await s.admin("POST", "/api/update/install", { version: TO })).status).toBe(503);
    expect((await s.admin("POST", "/api/admin-password/reset", {})).status).toBe(503);
    expect((await s.call("GET", "/api/admin/overview", { session })).status).toBe(200);
    expect((await s.admin("GET", "/api/backups")).status).toBe(200);
  });

  it("stays locked while the journal says switching, verifying, or rolling-back for this version", async () => {
    for (const phase of ["switching", "verifying", "rolling-back"] as const) {
      v.journal(unconfirmed(phase));
      await s.h.server.updates.tick();
      expect(s.h.server.maintenance.awaitsConfirmation, phase).toBe(true);
    }
  });

  it("stays locked when the updater has given up (failed) on this version, and opens when the journal speaks of another run", async () => {
    v.journal(unconfirmed("failed"));
    await s.h.server.updates.tick();
    expect(s.h.server.maintenance.awaitsConfirmation).toBe(true);
    expect((await s.call("GET", "/api/v1/meta")).status).toBe(503);

    v.journal({ ...unconfirmed("requested"), from: version, to: "0.99.0" });
    await s.h.server.updates.tick();
    expect(s.h.server.maintenance.awaitsConfirmation).toBe(false);

    v.journal(unconfirmed("verifying"));
    s.h.server.maintenance.holdUntilConfirmed();
  });

  it("opens when the updater writes done, records the update once, and prunes the update backups", async () => {
    const prune = vi.spyOn(s.h.server.backups!, "pruneUpdateBackups");
    v.journal(unconfirmed("done"));

    await s.h.server.updates.tick();
    await s.h.server.updates.tick();

    expect(s.h.server.maintenance.active).toBe(false);
    expect((await s.call("GET", "/api/v1/meta")).status).toBe(200);
    expect(v.events()).toEqual([expect.objectContaining({ action: "update-completed", detail: { from: "0.30.0", to: version }, via: "cli" })]);
    expect(prune).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(join(s.stateDir(), "update-runs.json"), "utf8"))).toEqual({ version: 1, lastRecordedRun: RUN_ID });
  });
});

describe("a server that starts after the updater has confirmed", () => {
  const v = useUpdaterVolumes(({ statusDir }) =>
    writeJournal(statusDir, { ...emptyJournal(), run: { ...base(), phase: "done" }, runs: [{ runId: RUN_ID, startedAt: new Date(0).toISOString() }] }),
  );
  function base(): Run {
    return {
      runId: RUN_ID, phase: "done", from: "0.30.0", to: version, digest: DIGEST, reference: `${RELEASE_REPOSITORY}:${version}@${DIGEST}`, previous: null, step: null,
      startedAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), error: null, handoff: "none",
    };
  }

  it("serves at once", async () => {
    expect((await v.s.call("GET", "/api/v1/meta")).status).toBe(200);
    expect(v.s.h.server.maintenance.active).toBe(false);
  });
});

describe("what the server records of a run that ended without it", () => {
  const v = useUpdaterVolumes();
  const { s } = v;

  it.each([
    ["rolled-back", { from: version, to: TO }, { action: "update-rolled-back", detail: { from: version, to: TO } }],
    ["aborted", { from: version, to: TO }, { action: "update-failed", detail: { from: version, to: TO, phase: "aborted" } }],
    ["failed", { from: version, to: TO }, { action: "update-failed", detail: { from: version, to: TO, phase: "failed" } }],
  ] as const)("records %s once, by the old server", async (phase, versions, expected) => {
    const before = v.events().length;
    v.journal(v.run({ phase, ...versions }));

    await s.h.server.updates.tick();
    await s.h.server.updates.tick();

    expect(v.events().slice(before).map(({ action, detail }) => ({ action, detail }))).toEqual([expected]);
    rmSync(join(s.stateDir(), "update-runs.json"), { force: true });
    s.h.server.maintenance.leave();
  });

  it("records nothing for a run of other versions, and nothing while a run is going", async () => {
    const before = v.events().length;
    v.journal(v.run({ phase: "done", from: "0.1.0", to: "0.2.0", runId: "e".repeat(32) }));
    await s.h.server.updates.tick();
    v.journal(v.run({ phase: "switching", runId: "f".repeat(32) }));
    await s.h.server.updates.tick();

    expect(v.events()).toHaveLength(before);
  });
});
