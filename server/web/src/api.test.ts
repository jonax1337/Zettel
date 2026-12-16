import { describe, expect, it, vi } from "vitest";
import { ApiError, CSRF_HEADER, createAdminApi, createRequester, createSetupApi, LOGIN_CSRF_VALUE, NETWORK_ERROR_CODE, SETUP_SESSION_HEADER, SETUP_TOKEN_HEADER } from "./api";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function recorder(answer: () => Response | Promise<Response>) {
  const calls: { path: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ path: String(path), init: init ?? {} });
    return answer();
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

describe("createRequester", () => {
  it("sends JSON with the extra headers and parses the answer", async () => {
    const { calls, fetchFn } = recorder(() => json(200, { ok: 1 }));
    const request = createRequester(() => ({ a: "1" }), fetchFn);
    expect(await request("POST", "/x", { k: "v" }, { b: "2" })).toEqual({ ok: 1 });
    expect(calls[0].init.headers).toEqual({ "content-type": "application/json", a: "1", b: "2" });
    expect(calls[0].init.body).toBe('{"k":"v"}');
  });

  it("hands the signal of a call to fetch, so a call can be given up", async () => {
    const { calls, fetchFn } = recorder(() => json(200, {}));
    const signal = new AbortController().signal;

    await createRequester(() => ({}), fetchFn)("GET", "/x", undefined, undefined, signal);

    expect(calls[0].init.signal).toBe(signal);
  });

  it("answers undefined for 204 and sends no content type without a body", async () => {
    const { calls, fetchFn } = recorder(() => new Response(null, { status: 204 }));
    expect(await createRequester(() => ({}), fetchFn)("DELETE", "/x")).toBeUndefined();
    expect(calls[0].init.headers).toEqual({});
  });

  it("turns the server's refusal into an ApiError with code, text, wait and removal flag", async () => {
    const { fetchFn } = recorder(() => json(429, { error: { code: "TOO_MANY_ATTEMPTS", message: "Zu viele.", removed: true } }, { "retry-after": "30" }));
    const error = await createRequester(() => ({}), fetchFn)("POST", "/x", {}).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "TOO_MANY_ATTEMPTS", message: "Zu viele.", retryAfterSeconds: 30, removed: true });
  });

  it("names the status when the body is no JSON", async () => {
    const { fetchFn } = recorder(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const error = await createRequester(() => ({}), fetchFn)("GET", "/x").catch((e) => e);
    expect(error).toMatchObject({ status: 502, code: "HTTP", message: "Der Server antwortete mit 502.", retryAfterSeconds: null, removed: false });
  });

  it("reports an unreachable server with status 0", async () => {
    const fetchFn = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const error = await createRequester(() => ({}), fetchFn)("GET", "/x").catch((e) => e);
    expect(error).toMatchObject({ status: 0, code: NETWORK_ERROR_CODE });
  });
});

describe("createSetupApi", () => {
  it("exchanges the token in its own header and sends the session key afterwards", async () => {
    const { calls, fetchFn } = recorder(() => json(200, {}));
    const api = createSetupApi(() => "key", fetchFn);
    await api.exchangeToken("tok");
    await api.info();
    expect(calls[0].init.headers).toMatchObject({ [SETUP_TOKEN_HEADER]: "tok" });
    expect(calls[1].init.headers).toMatchObject({ [SETUP_SESSION_HEADER]: "key" });
  });

  it("sends no stale session key with the token", async () => {
    const { calls, fetchFn } = recorder(() => json(200, {}));
    await createSetupApi(() => "stale", fetchFn).exchangeToken("tok");
    expect(calls[0].init.headers).not.toHaveProperty(SETUP_SESSION_HEADER);
  });

  it("sends no session header while there is no key", async () => {
    const { calls, fetchFn } = recorder(() => json(200, {}));
    await createSetupApi(() => null, fetchFn).info();
    expect(calls[0].init.headers).not.toHaveProperty(SETUP_SESSION_HEADER);
  });
});

describe("createAdminApi", () => {
  const withRequest = (answer: () => Response, onSignedOut = vi.fn()) => {
    const { calls, fetchFn } = recorder(answer);
    const api = createAdminApi(() => "csrf-1", onSignedOut, fetchFn);
    return { api, calls, onSignedOut };
  };

  it("unwraps the list envelopes", async () => {
    expect((await withRequest(() => json(200, { devices: [{ id: "d1" }] })).api.devices())).toEqual([{ id: "d1" }]);
    expect((await withRequest(() => json(200, { backups: [{ name: "b.zip" }] })).api.backups())).toEqual([{ name: "b.zip" }]);
    expect((await withRequest(() => json(200, { events: [{ action: "login" }] })).api.events(50))).toEqual([{ action: "login" }]);
  });

  it("looks at the run with a deadline: a server that does not answer is given up on", async () => {
    const { api, calls } = withRequest(() => json(200, { run: null }));

    await api.updateRun();

    const { signal } = calls[0].init;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal!.aborted).toBe(false);
  });

  it("logs in with the fixed CSRF value, whatever token it holds", async () => {
    const { api, calls } = withRequest(() => new Response(null, { status: 204 }));
    await api.login("secret");
    expect(calls[0].init.headers).toMatchObject({ [CSRF_HEADER]: LOGIN_CSRF_VALUE });
  });

  it("sends the session's token with every other call", async () => {
    const { api, calls } = withRequest(() => json(200, {}));
    await api.overview();
    await api.revokeSessions();
    expect(calls.map((c) => (c.init.headers as Record<string, string>)[CSRF_HEADER])).toEqual(["csrf-1", "csrf-1"]);
  });

  it("asks for the number of events it shows", async () => {
    const { api, calls } = withRequest(() => json(200, { events: [] }));
    await api.events(200);
    expect(calls[0].path).toBe("/api/admin/events?limit=200");
  });

  it("encodes ids and names in paths", async () => {
    const { api, calls } = withRequest(() => json(200, { device: {} }));
    await api.lockDevice("a/b c");
    expect(calls[0].path).toBe("/api/admin/devices/a%2Fb%20c/lock");
    expect(api.downloadHref("x y.zip")).toBe("/api/admin/backups/x%20y.zip/download");
  });

  it("signs out on a 401 that is no wrong password", async () => {
    const { api, onSignedOut } = withRequest(() => json(401, { error: { code: "UNAUTHORIZED", message: "Melde dich an." } }));
    await expect(api.overview()).rejects.toBeInstanceOf(ApiError);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("keeps the session on a wrong password and on other refusals", async () => {
    const wrong = withRequest(() => json(401, { error: { code: "LOGIN_FAILED", message: "Falsch." } }));
    await expect(wrong.api.changePassword("a", "b")).rejects.toBeInstanceOf(ApiError);
    const other = withRequest(() => json(500, { error: { code: "INTERNAL", message: "Fehler." } }));
    await expect(other.api.overview()).rejects.toBeInstanceOf(ApiError);
    expect(wrong.onSignedOut).not.toHaveBeenCalled();
    expect(other.onSignedOut).not.toHaveBeenCalled();
  });

  it("signs out when an upload finds the session gone, and not at a wrong password", async () => {
    class FakeRequest {
      static status = 401;
      static code = "UNAUTHORIZED";
      status = 0;
      responseText = "";
      upload: Record<string, unknown> = {};
      onload: () => void = () => undefined;
      onerror: () => void = () => undefined;
      open() {}
      setRequestHeader() {}
      send() {
        this.status = FakeRequest.status;
        this.responseText = JSON.stringify({ error: { code: FakeRequest.code, message: "x" } });
        this.onload();
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    try {
      const { api, onSignedOut } = withRequest(() => json(200, {}));
      await expect(api.uploadBackup(new Blob(["x"]), () => undefined)).rejects.toMatchObject({ status: 401 });
      expect(onSignedOut).toHaveBeenCalledTimes(1);
      FakeRequest.code = "LOGIN_FAILED";
      await expect(api.uploadBackup(new Blob(["x"]), () => undefined)).rejects.toMatchObject({ code: "LOGIN_FAILED" });
      expect(onSignedOut).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not sign out at the login itself: a 401 there is the wrong password or a missing one", async () => {
    const { api, onSignedOut } = withRequest(() => json(401, { error: { code: "UNAUTHORIZED", message: "x" } }));
    await expect(api.login("p")).rejects.toBeInstanceOf(ApiError);
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
