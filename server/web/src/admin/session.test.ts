import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "$lib/ui/toast.svelte";
import { COOKIE_NOT_KEPT, SIGNED_OUT_NOTICE, UPDATE_RESTART_NOTICE } from "./admin-state";
import { adminApi, session, signIn, signOut } from "./session.svelte";
import { rememberUpdate, updateWasRunning } from "./update-memory";

type Answer = { status: number; body?: unknown };
/** The server as the session sees it: an answer per "METHOD /path"; a missing one is a refused connection. */
function server(answers: Record<string, Answer>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${path}`;
    calls.push(key);
    const answer = answers[key];
    if (!answer) throw new TypeError("Failed to fetch");
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

const SIGNED_IN = { status: 200, body: { passwordSet: true, signedIn: true, csrf: "token-1" } };

beforeEach(() => {
  session.phase = "signed-out";
  session.csrf = null;
  session.notice = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A session storage that lives in a map, as the tab's would. */
function tabStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => items.set(key, value), removeItem: (key: string) => items.delete(key) });
}

describe("a session that is gone", () => {
  const LOST = { "GET /api/admin/overview": { status: 401, body: { error: { code: "UNAUTHORIZED", message: "Melde dich an." } } } };

  it("is an expired one, as far as the tab knows", async () => {
    tabStorage();
    server(LOST);
    await adminApi.overview().catch(() => undefined);
    expect(session).toMatchObject({ phase: "signed-out", notice: SIGNED_OUT_NOTICE });
  });

  it("says the server restarted for an update when the tab saw a run going", async () => {
    tabStorage();
    rememberUpdate(true);
    server(LOST);
    await adminApi.overview().catch(() => undefined);
    expect(session).toMatchObject({ phase: "signed-out", notice: UPDATE_RESTART_NOTICE });
  });

  it("is forgotten as a reason once the admin has signed in again", async () => {
    tabStorage();
    rememberUpdate(true);
    server({ "POST /api/admin/login": { status: 204 }, "GET /api/admin/state": SIGNED_IN });
    await signIn("secret");
    expect(updateWasRunning()).toBe(false);
  });

  it("works without a session storage the browser lets the page use", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } });
    expect(() => rememberUpdate(true)).not.toThrow();
    expect(updateWasRunning()).toBe(false);
  });
});

describe("signIn", () => {
  it("signs in and keeps the token", async () => {
    server({ "POST /api/admin/login": { status: 204 }, "GET /api/admin/state": SIGNED_IN });
    await signIn("secret");
    expect(session).toMatchObject({ phase: "signed-in", csrf: "token-1" });
  });

  it("shows the screen for a server without a password when the login says so", async () => {
    server({
      "POST /api/admin/login": { status: 409, body: { error: { code: "ADMIN_PASSWORD_MISSING", message: "Kein Passwort." } } },
      "GET /api/admin/state": { status: 200, body: { passwordSet: false, signedIn: false } },
    });
    await signIn("secret");
    expect(session.phase).toBe("no-password");
  });

  it("says so when the server accepted the login and the browser still has no session", async () => {
    server({ "POST /api/admin/login": { status: 204 }, "GET /api/admin/state": { status: 200, body: { passwordSet: true, signedIn: false } } });
    await expect(signIn("secret")).rejects.toThrow(COOKIE_NOT_KEPT);
    expect(session.phase).toBe("signed-out");
  });

  it("passes a wrong password on to the login field", async () => {
    server({ "POST /api/admin/login": { status: 401, body: { error: { code: "LOGIN_FAILED", message: "Falsch." } } } });
    await expect(signIn("nope")).rejects.toMatchObject({ code: "LOGIN_FAILED" });
  });
});

describe("signOut", () => {
  beforeEach(() => {
    session.phase = "signed-in";
    session.csrf = "token-1";
  });

  it("goes to the login once the server has ended the session", async () => {
    server({ "POST /api/admin/logout": { status: 204 } });
    await signOut();
    expect(session).toMatchObject({ phase: "signed-out", csrf: null });
  });

  it("stays signed in and says why when the server cannot be reached", async () => {
    server({});
    const error = vi.spyOn(toast, "error").mockImplementation(() => undefined as never);
    await signOut();
    expect(session.phase).toBe("signed-in");
    expect(error).toHaveBeenCalledWith("Abmelden hat nicht geklappt", expect.stringContaining("Die Sitzung läuft weiter."));
  });

  it("does not complain when the session was gone already", async () => {
    server({ "POST /api/admin/logout": { status: 401, body: { error: { code: "UNAUTHORIZED", message: "Melde dich an." } } } });
    const error = vi.spyOn(toast, "error").mockImplementation(() => undefined as never);
    await signOut();
    expect(session.phase).toBe("signed-out");
    expect(error).not.toHaveBeenCalled();
  });
});
