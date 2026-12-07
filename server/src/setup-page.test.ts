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
async function runPage({ hash, stored, origin = "https://server.test", server }: { hash: string; stored?: string; origin?: string; server: (method: string, path: string, headers: Record<string, string>, body: unknown) => Reply }) {
  const elements = new Map<string, Record<string, any>>();
  const element = (id: string) => {
    if (!elements.has(id)) {
      const listeners: Record<string, (event: { preventDefault(): void }) => unknown> = {};
      elements.set(id, { textContent: "", value: "", hidden: true, disabled: false, className: "", files: [], listeners, addEventListener: (type: string, handler: () => unknown) => (listeners[type] = handler), select() {} });
    }
    return elements.get(id)!;
  };
  const storage = new Map<string, string>(stored === undefined ? [] : [["zettel-setup-session", stored]]);
  const events: string[] = [];
  const requests: { method: string; path: string; headers: Record<string, string>; body: unknown }[] = [];
  const context = {
    document: { getElementById: element },
    location: { hash, pathname: "/setup", origin },
    history: { replaceState: (_state: unknown, _title: string, url: string) => events.push(`replaceState ${url}`) },
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    fetch: async (path: string, init: { method: string; headers: Record<string, string>; body?: unknown }) => {
      events.push(`fetch ${init.method} ${path}`);
      requests.push({ method: init.method, path, headers: init.headers, body: init.body });
      const { status, body } = server(init.method, path, init.headers, init.body);
      return { ok: status < 300, status, json: async () => body };
    },
    URLSearchParams,
    encodeURIComponent,
  };
  runInNewContext(SETUP_JS, context);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  /** What a user does at an element: its handler runs, and the page gets time to finish what it started. */
  const fire = async (id: string, type: string) => {
    await element(id).listeners[type]({ preventDefault() {} });
    await settle();
  };
  return { status: element("status").textContent as string, setupShown: !element("setup").hidden, closedShown: !element("closed").hidden, stored: storage.get("zettel-setup-session"), events, requests, element, fire };
}

const GIGABYTE = 1024 ** 3;
const INFO = { name: "Büro", address: null, publicUrl: null, fingerprint: "ab".repeat(32), setupLink: { import: true, address: true }, backupMaxBytes: 8 * GIGABYTE, backupFreeBytes: 40 * GIGABYTE, backupFitsBytes: 8 * GIGABYTE };
const error = (status: number, code: string, removed?: boolean): Reply => ({ status, body: { error: { code, message: "Meldung des Servers", ...(removed === undefined ? {} : { removed }) } } });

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

describe("the address of the setup page", () => {
  const open = (origin: string, info: unknown = INFO) => runPage({ hash: "", stored: "KEY", origin, server: () => ({ status: 200, body: info }) });

  it.each(["https://localhost:8420", "https://127.0.0.1:8420", "https://127.0.1.1:8420", "https://[::1]:8420", "https://zettel.localhost"])(
    "warns that %s reaches only this machine, and proposes it all the same",
    async (origin) => {
      const page = await open(origin);

      expect(page.element("address").value).toBe(origin);
      expect(page.element("address-warning").hidden).toBe(false);
      expect(page.element("address-warning").textContent).toContain("nie localhost");
    },
  );

  it.each(["https://192.168.1.10:8420", "https://zettel.example.de", "https://localhost.example.de:8420", "https://127.example.de"])("does not warn about %s", async (origin) => {
    const page = await open(origin);

    expect(page.element("address-warning").hidden).toBe(true);
  });

  it("takes the warning away once the field holds an address of the network, and brings it back", async () => {
    const page = await open("https://localhost:8420");

    page.element("address").value = "https://192.168.1.10:8420";
    await page.fire("address", "input");
    expect(page.element("address-warning").hidden).toBe(true);

    page.element("address").value = " http://127.0.0.1:8420/ ";
    await page.fire("address", "input");
    expect(page.element("address-warning").hidden).toBe(false);
  });

  it("does not warn where the address cannot be changed here", async () => {
    const page = await open("https://server.test", { ...INFO, address: "https://127.0.0.1:8420", setupLink: { import: false, address: false } });

    expect(page.element("address").disabled).toBe(true);
    expect(page.element("address-warning").hidden).toBe(true);
  });
});

/** A file the user picked: its size and its text, of which the page reads the first bytes. */
const pickedFile = (content: string, size = content.length) => ({ size, slice: (from: number, to: number) => ({ text: async () => content.slice(from, to) }) });

describe("the backup section of the setup page", () => {
  const UPLOADED = { name: "import-2026-12-07_12-00-00.zip", size: 5 };
  const REPORT_TEXT = "Wiederhergestellt: import-2026-12-07_12-00-00.zip\nIntegritätsprüfung: ohne Befund (0 Siegel, 0 versiegelte Rechnungen).";

  /** The page on an open setup, with the backup calls answered by `backup`; `file` is what the user picked. */
  async function pageWithFile(file: ReturnType<typeof pickedFile>, backup: (path: string) => Reply, info: unknown = INFO) {
    const page = await runPage({ hash: "", stored: "KEY", server: (_method, path) => (path === "/api/setup" ? { status: 200, body: info } : backup(path)) });
    page.element("backup-file").files = [file];
    await page.fire("backup-file", "change");
    return page;
  }

  const importing = (path: string): Reply =>
    path === "/api/setup/backup" ? { status: 201, body: UPLOADED } : { status: 200, body: { text: REPORT_TEXT } };
  const bodyOf = (request: { body: unknown }) => JSON.parse(request.body as string);

  it("is shown with the limit and tells that a restart gives no link after the import", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004"), importing);

    expect(page.element("backup-form").hidden).toBe(false);
    expect(page.element("backup-hint").textContent).toContain("bis zu 8 GB");
    expect(page.element("backup-hint").textContent).toContain("Nach einem Neustart gibt es keinen Einrichtungslink mehr");
  });

  it("is replaced by the way to restore from the server's terminal once a device is paired", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004"), importing, { ...INFO, setupLink: { import: false, address: false } });

    expect(page.element("backup-form").hidden).toBe(true);
    expect(page.element("backup-hint").textContent).toContain("zettel-server restore");
  });

  it("uploads the file as it is with the session, restores it by the name the server gave, and shows the report as text", async () => {
    const file = pickedFile("PK\u0003\u0004 ein Backup");
    const page = await pageWithFile(file, importing);

    await page.fire("backup-form", "submit");

    const [, upload, restore] = page.requests;
    expect(upload).toMatchObject({ method: "POST", path: "/api/setup/backup", headers: { "content-type": "application/zip", "x-zettel-setup-session": "KEY" }, body: file });
    expect(restore).toMatchObject({ method: "POST", path: "/api/setup/restore", headers: { "x-zettel-setup-session": "KEY" } });
    expect(bodyOf(restore)).toEqual({ name: UPLOADED.name, password: null });
    expect(page.element("backup-report")).toMatchObject({ textContent: REPORT_TEXT, hidden: false });
    expect(page.element("status").textContent).toContain("Koppele jetzt unten die Geräte");
    expect(page.element("status").textContent).toContain("Nach einem Neustart des Servers gibt es keinen Einrichtungslink mehr");
    expect(page.element("status").textContent).toContain("zettel-server pair --role desktop");
    expect(page.element("setup").hidden).toBe(false);
    expect(page.element("closed").hidden).toBe(true);
    expect(page.element("backup-button").disabled).toBe(false);
  });

  it("asks for the password of an encrypted backup and sends it with the restore", async () => {
    const page = await pageWithFile(pickedFile("ZETTEL-ENC-1 und der Rest"), importing);
    expect(page.element("backup-password-field").hidden).toBe(false);
    expect(page.element("backup-password").required).toBe(true);
    page.element("backup-password").value = "geheim";

    await page.fire("backup-form", "submit");

    expect(bodyOf(page.requests.at(-1)!)).toEqual({ name: UPLOADED.name, password: "geheim" });
  });

  it("asks for no password for a plain backup", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004 ein Backup"), importing);

    expect(page.element("backup-password-field").hidden).toBe(true);
    expect(page.element("backup-password").required).toBe(false);
  });

  it("says that the server deleted a refused backup, so that it is uploaded anew", async () => {
    const page = await pageWithFile(pickedFile("ZETTEL-ENC-1"), (path) =>
      path === "/api/setup/backup" ? { status: 201, body: UPLOADED } : error(422, "BACKUP_REJECTED", true),
    );

    await page.fire("backup-form", "submit");

    expect(page.element("status").textContent).toBe("Meldung des Servers Der Server hat das hochgeladene Backup gelöscht; für einen neuen Versuch lädst du es noch einmal hoch.");
    expect(page.element("backup-report").hidden).toBe(true);
    expect(page.element("backup-button").disabled).toBe(false);
  });

  it("does not say it of a failure that left the file, whatever its status", async () => {
    for (const status of [409, 422, 500]) {
      const page = await pageWithFile(pickedFile("PK\u0003\u0004"), (path) => (path === "/api/setup/backup" ? { status: 201, body: UPLOADED } : error(status, "ANY", false)));

      await page.fire("backup-form", "submit");

      expect(page.element("status").textContent, String(status)).toBe("Meldung des Servers");
    }
  });

  it("says it of a failure the server answers with a deleted file, also one that is no 422 or 500", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004"), (path) => (path === "/api/setup/backup" ? { status: 201, body: UPLOADED } : error(409, "SETUP_LOCKED", true)));

    await page.fire("backup-form", "submit");

    expect(page.element("status").textContent).toContain("Der Server hat das hochgeladene Backup gelöscht");
  });

  it("sends nothing for a file over the limit", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004", 8 * GIGABYTE + 1), importing);

    await page.fire("backup-form", "submit");

    expect(page.requests.map((r) => r.path)).toEqual(["/api/setup"]);
    expect(page.element("status").textContent).toContain("größer als die erlaubten 8 GB");
  });

  it("sends nothing for a file that is no backup, whatever its name", async () => {
    const page = await pageWithFile(pickedFile("%PDF-1.7 ein Beleg"), importing);

    await page.fire("backup-form", "submit");

    expect(page.requests.map((r) => r.path)).toEqual(["/api/setup"]);
    expect(page.element("status").textContent).toContain("Das ist kein Zettel-Backup");
  });

  it("sends nothing for a file the server's free space does not take, and says what is free", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004", 3 * GIGABYTE), importing, { ...INFO, backupFreeBytes: 6.5 * GIGABYTE, backupFitsBytes: 2.75 * GIGABYTE });

    await page.fire("backup-form", "submit");

    expect(page.requests.map((r) => r.path)).toEqual(["/api/setup"]);
    expect(page.element("status").textContent).toBe("Auf dem Server ist zu wenig Platz: Für 3 GB braucht er das Doppelte plus 1 GB frei, er hat 6.5 GB.");
  });

  it("explains an upload that ends without an answer instead of showing the browser's own text", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004"), () => {
      throw new TypeError("Failed to fetch");
    });

    await page.fire("backup-form", "submit");

    expect(page.element("status").textContent).toContain("Die Verbindung brach beim Hochladen ab");
    expect(page.element("status").textContent).not.toContain("Failed to fetch");
    expect(page.element("backup-form").hidden).toBe(false);
  });

  it("names the lock when an upload ends without an answer because a device was paired meanwhile, and takes the form away", async () => {
    let paired = false;
    const page = await runPage({
      hash: "",
      stored: "KEY",
      server: (_method, path) => {
        if (path === "/api/setup") return { status: 200, body: paired ? { ...INFO, setupLink: { import: false, address: false } } : INFO };
        paired = true;
        throw new TypeError("Failed to fetch");
      },
    });
    page.element("backup-file").files = [pickedFile("PK\u0003\u0004")];
    await page.fire("backup-file", "change");

    await page.fire("backup-form", "submit");

    expect(page.element("status").textContent).toContain("Ein Gerät ist schon gekoppelt");
    expect(page.element("backup-form").hidden).toBe(true);
  });

  it("shows the setup as finished when the server has closed it meanwhile", async () => {
    const page = await pageWithFile(pickedFile("PK\u0003\u0004"), () => error(404, "NOT_FOUND"));

    await page.fire("backup-form", "submit");

    expect(page.element("closed").hidden).toBe(false);
    expect(page.element("setup").hidden).toBe(true);
  });
});
