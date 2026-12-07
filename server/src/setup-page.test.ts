import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SETUP_SESSION_HEADER, SETUP_TOKEN_HEADER } from "./setup-link";
import { SETUP_CSS, SETUP_JS, SETUP_PAGE } from "./setup-page";

describe("the setup page", () => {
  it("runs under the strict policy of the admin page: no inline script or style, no handler in the markup", () => {
    expect(SETUP_PAGE).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(SETUP_PAGE).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
    expect(SETUP_PAGE).toContain('<script src="/setup.js" defer></script>');
    expect(SETUP_PAGE).toContain('<link rel="stylesheet" href="/setup.css">');
  });

  it("puts what the server says into the page as text, never as markup", () => {
    for (const markup of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) {
      expect(SETUP_JS, markup).not.toContain(markup);
    }
  });

  it("sends the token and the session key in the headers the server reads", () => {
    expect(SETUP_JS).toContain(`"${SETUP_TOKEN_HEADER}"`);
    expect(SETUP_JS).toContain(`"${SETUP_SESSION_HEADER}"`);
  });

  it("removes the fragment with the token from the address before its first request", () => {
    expect(SETUP_JS.indexOf("history.replaceState")).toBeGreaterThan(-1);
    expect(SETUP_JS.indexOf("history.replaceState")).toBeLessThan(SETUP_JS.indexOf("fetch("));
  });

  it("tells to compare the certificate with the log before confirming, not with the page", () => {
    expect(SETUP_JS).toContain("Vergleiche vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem im Protokoll des Servers");
    expect(SETUP_JS).toContain("Der Fingerabdruck hier ist nur eine spätere Kontrolle");
  });

  it("is styled with the admin page's sheet", () => {
    expect(SETUP_CSS).toContain("font: 15px/1.5 system-ui");
  });
});

type Reply = { status: number; body: unknown };

/** The page's script on a stand-in for the browser: what it asks the server, what it shows and what it keeps. */
async function runPage({ hash, stored, server }: { hash: string; stored?: string; server: (method: string, path: string, headers: Record<string, string>) => Reply }) {
  const elements = new Map<string, Record<string, any>>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, { textContent: "", value: "", hidden: true, disabled: false, className: "", addEventListener() {}, select() {} });
    return elements.get(id)!;
  };
  const storage = new Map<string, string>(stored === undefined ? [] : [["zettel-setup-session", stored]]);
  const events: string[] = [];
  const requests: { method: string; path: string; headers: Record<string, string> }[] = [];
  const context = {
    document: { getElementById: element },
    location: { hash, pathname: "/setup", origin: "https://server.test" },
    history: { replaceState: (_state: unknown, _title: string, url: string) => events.push(`replaceState ${url}`) },
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    fetch: async (path: string, init: { method: string; headers: Record<string, string> }) => {
      events.push(`fetch ${init.method} ${path}`);
      requests.push({ method: init.method, path, headers: init.headers });
      const { status, body } = server(init.method, path, init.headers);
      return { ok: status < 300, status, json: async () => body };
    },
    URLSearchParams,
    encodeURIComponent,
  };
  runInNewContext(SETUP_JS, context);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { status: element("status").textContent as string, setupShown: !element("setup").hidden, closedShown: !element("closed").hidden, stored: storage.get("zettel-setup-session"), events, requests };
}

const INFO = { name: "Büro", address: null, publicUrl: null, fingerprint: "ab".repeat(32), setupLink: { import: true, address: true } };
const error = (status: number, code: string): Reply => ({ status, body: { error: { code, message: "Meldung des Servers" } } });

describe("the setup page in a browser", () => {
  it("exchanges the token, keeps the session of its tab and loads the setup with it; the fragment is gone before the first request", async () => {
    const page = await runPage({
      hash: "#token=TOKEN",
      server: (method, path, headers) => {
        if (path === "/api/setup/session") return headers["x-zettel-setup"] === "TOKEN" ? { status: 201, body: { sessionKey: "KEY" } } : error(401, "SETUP_TOKEN_INVALID");
        return headers["x-zettel-setup-session"] === "KEY" ? { status: 200, body: INFO } : error(401, "SETUP_SESSION_INVALID");
      },
    });

    expect(page).toMatchObject({ status: "", setupShown: true, stored: "KEY" });
    expect(page.events).toEqual(["replaceState /setup", "fetch POST /api/setup/session", "fetch GET /api/setup"]);
  });

  it("carries on with the session of its tab after a reload, which has no fragment", async () => {
    const page = await runPage({ hash: "", stored: "KEY", server: () => ({ status: 200, body: INFO }) });

    expect(page).toMatchObject({ setupShown: true, stored: "KEY" });
    expect(page.requests.map((r) => r.path)).toEqual(["/api/setup"]);
  });

  it("does not fall back to an older session when the link was used: it says so, forgets the session and asks for nothing more", async () => {
    const page = await runPage({ hash: "#token=TOKEN", stored: "OLD", server: () => error(409, "SETUP_LINK_USED") });

    expect(page.status).toContain("Dieser Link wurde schon verwendet");
    expect(page).toMatchObject({ setupShown: false, stored: undefined });
    expect(page.requests.map((r) => r.path)).toEqual(["/api/setup/session"]);
  });

  it("says the same and forgets the session when the server does not know it any more", async () => {
    const page = await runPage({ hash: "", stored: "OLD", server: () => error(401, "SETUP_SESSION_INVALID") });

    expect(page.status).toContain("Dieser Link wurde schon verwendet");
    expect(page).toMatchObject({ setupShown: false, stored: undefined });
  });

  it("shows the setup as finished when the server has none", async () => {
    const page = await runPage({ hash: "", stored: "KEY", server: () => error(404, "NOT_FOUND") });

    expect(page).toMatchObject({ closedShown: true, setupShown: false, stored: undefined });
  });

  it("asks for the link when it has neither a token nor a session", async () => {
    const page = await runPage({ hash: "", server: () => error(404, "NOT_FOUND") });

    expect(page.status).toContain("Einrichtung im Browser");
    expect(page.requests).toEqual([]);
  });
});
