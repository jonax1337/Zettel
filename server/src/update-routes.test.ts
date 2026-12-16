import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useServer } from "./testing/admin-server";
import { github, published, release, signer, STABLE, type Files } from "./testing/update-feed";

/** The routes of the search for newer releases, over HTTP: the administration's and the setup page's. */

// A release far ahead of whatever version the server has, so that the tests do not depend on it.
const NEWER = "99.0.0";
const MINUTE = 60_000;

describe("the update routes of the administration", () => {
  let files: Files = {};
  /** The network is what `files` holds at the time of the request; a test that takes the release away makes GitHub fail. */
  const fetchFake: typeof fetch = (input, init) => github(files).fetch(input, init);
  const s = useServer({ updates: { fetch: fetchFake, publicKey: signer.publicKey } });
  const updatesFile = () => JSON.parse(readFileSync(join(s.stateDir(), "updates.json"), "utf8"));
  const updateEvents = () => s.eventsFile().filter((event) => event.action === "update-settings-changed");

  it("start with the search off: nothing is asked, no update is announced", async () => {
    const session = await s.signIn();

    const status = await s.call("GET", "/api/admin/updates", { session });

    expect(status.body).toMatchObject({ check: false, lastCheck: null, latest: null, available: false });
    expect((await s.call("GET", "/api/admin/overview", { session })).body.update).toBeNull();
    expect(s.h.logged).toContain("Update-Suche: aus; der Server fragt nirgends nach neuen Versionen.");
  });

  it("refuse a check while the search is off", async () => {
    const answer = await s.call("POST", "/api/admin/updates/check", { session: await s.signIn(), body: {} });

    expect([answer.status, answer.body.error.code]).toEqual([409, "UPDATE_CHECK_OFF"]);
  });

  it("refuse settings that say nothing or something else, and record nothing", async () => {
    const session = await s.signIn();
    for (const body of [{}, { check: "ja" }, { channel: "nightly" }, { check: null }]) {
      const answer = await s.call("PUT", "/api/admin/updates/settings", { session, body });
      expect([answer.status, answer.body.error.code], JSON.stringify(body)).toEqual([400, "BAD_REQUEST"]);
    }
    expect(updateEvents()).toEqual([]);
  });

  it("switch the search on, write it to state/updates.json and record who did", async () => {
    const session = await s.signIn();

    const answer = await s.call("PUT", "/api/admin/updates/settings", { session, body: { check: true, channel: "stable" } });

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ check: true, channel: "stable" });
    expect(updatesFile()).toMatchObject({ version: 1, check: true, channel: "stable" });
    expect(updateEvents()).toEqual([{ at: expect.any(String), action: "update-settings-changed", detail: { fields: "check,channel" }, address: session.address, via: "web" }]);
    expect(s.h.logged).toContain("Verwaltung: Einstellungen der Update-Suche geändert von " + session.address + ".");
  });

  it("find a newer release, announce it in the overview and keep it in the file", async () => {
    const session = await s.signIn();
    files = published(STABLE, release(NEWER));

    const answer = await s.call("POST", "/api/admin/updates/check", { session, body: {} });

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ available: true, latest: { version: NEWER }, lastCheck: { ok: true } });
    expect((await s.call("GET", "/api/admin/overview", { session })).body.update).toEqual({ available: true, version: NEWER });
    expect(updatesFile().latest.version).toBe(NEWER);
  });

  it("refuse a change and a check without the CSRF header: 403, nothing changed, nothing asked", async () => {
    const session = await s.signIn();
    const before = updatesFile();
    files = published(STABLE, release(NEWER));

    const change = await s.call("PUT", "/api/admin/updates/settings", { session, body: { check: false }, csrf: null });
    const check = await s.call("POST", "/api/admin/updates/check", { session, body: {}, csrf: null });

    expect([change.status, change.body.error.code]).toEqual([403, "CSRF_REJECTED"]);
    expect([check.status, check.body.error.code]).toEqual([403, "CSRF_REJECTED"]);
    expect(updatesFile()).toEqual(before);
  });

  it("allow a check once a minute", async () => {
    const session = await s.signIn();

    const early = await s.call("POST", "/api/admin/updates/check", { session, body: {} });
    s.h.clock += MINUTE;
    const later = await s.call("POST", "/api/admin/updates/check", { session, body: {} });

    expect([early.status, early.body.error.code, early.headers["retry-after"]]).toEqual([429, "TOO_MANY_REQUESTS", expect.stringMatching(/^\d+$/)]);
    expect(later.status).toBe(200);
  });

  it("keep the last result when GitHub cannot be reached and say why", async () => {
    const session = await s.signIn();
    files = {};
    s.h.clock += MINUTE;

    const answer = await s.call("POST", "/api/admin/updates/check", { session, body: {} });

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ available: true, latest: { version: NEWER }, lastCheck: { ok: false, error: "GitHub antwortete mit HTTP 404." } });
  });

  it("drop the result when the search is switched off, and announce nothing", async () => {
    const session = await s.signIn();

    const answer = await s.call("PUT", "/api/admin/updates/settings", { session, body: { check: false } });

    expect(answer.body).toMatchObject({ check: false, latest: null, lastCheck: null, available: false });
    expect((await s.call("GET", "/api/admin/overview", { session })).body.update).toBeNull();
    expect(updateEvents().map((event) => event.detail.fields)).toEqual(["check,channel", "check"]);
  });
});

describe("the question of the setup page", () => {
  const s = useServer({}, { reset: false });
  const link = () => /#token=([\w-]+)/.exec(s.h.logged.find((line) => line.includes("#token="))!)![1];

  it("is answered after the password, written to state/updates.json and recorded as made over the setup link", async () => {
    const exchanged = await s.call("POST", "/api/setup/session", { body: {}, headers: { "x-zettel-setup": link() }, origin: null });
    const headers = { "x-zettel-setup-session": exchanged.body.sessionKey as string };
    const call = (method: string, path: string, body?: unknown) => s.call(method, path, { headers, body, origin: null });

    expect((await call("PUT", "/api/setup/updates", { check: true })).body.error.code).toBe("ADMIN_PASSWORD_MISSING");
    expect((await call("PUT", "/api/setup/password", { password: "ein langes Passwort für Tests" })).status).toBe(204);
    expect((await call("GET", "/api/setup")).body.updateCheck).toBe(false);
    expect((await call("PUT", "/api/setup/updates", { check: "ja" })).body.error.code).toBe("BAD_REQUEST");

    const answer = await call("PUT", "/api/setup/updates", { check: true });

    expect([answer.status, answer.body.updateCheck]).toEqual([200, true]);
    expect((await call("GET", "/api/setup")).body.updateCheck).toBe(true);
    expect(JSON.parse(readFileSync(join(s.stateDir(), "updates.json"), "utf8"))).toMatchObject({ version: 1, check: true });
    expect(s.eventsFile().filter((event) => event.action === "update-settings-changed")).toEqual([
      expect.objectContaining({ detail: { fields: "check" }, via: "setup" }),
    ]);
  });
});
