import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// Test-only imports of the server's own modules: the pages keep to what they define, and this fails when they drift.
import { checkCsrfHeader, CSRF_HEADER as SERVER_CSRF_HEADER, LOGIN_CSRF_VALUE as SERVER_LOGIN_CSRF_VALUE } from "../../src/admin-web/csrf";
import { ADMIN_ACTIONS, AdminEventLog, type AdminAction, type AdminEvent } from "../../src/admin-web/events";
import { CSRF_HEADER, createAdminApi, LOGIN_CSRF_VALUE } from "./api";
import { EVENT_ACTION_LABEL, eventActionLabel, eventDetailText } from "./admin/admin-state";
import type { EventAction, EventDetail, EventRow } from "./contract";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Compile-time: the web's action list and event row are the server's, exactly.
const sameActions: Same<EventAction, AdminAction> = true;
const sameRow: Same<EventRow, AdminEvent> = true;

const sentHeaders = async (call: (api: ReturnType<typeof createAdminApi>) => Promise<unknown>): Promise<Record<string, string>> => {
  let sent: Record<string, string> = {};
  const fetchFn = (async (_path: RequestInfo | URL, init?: RequestInit) => {
    sent = { ...(init?.headers as Record<string, string>) };
    return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  await call(createAdminApi(() => "session-token", () => {}, fetchFn));
  return sent;
};

describe("CSRF header", () => {
  it("is named as on the server", () => {
    expect(CSRF_HEADER).toBe(SERVER_CSRF_HEADER);
    expect(LOGIN_CSRF_VALUE).toBe(SERVER_LOGIN_CSRF_VALUE);
  });

  it("is accepted by the server's check at login", async () => {
    const headers = await sentHeaders((api) => api.login("secret"));
    expect(checkCsrfHeader(headers, { kind: "login" })).toBeNull();
  });

  it("is accepted by the server's check with the session's token elsewhere", async () => {
    const headers = await sentHeaders((api) => api.revokeSessions());
    expect(checkCsrfHeader(headers, { kind: "session", token: "session-token" })).toBeNull();
    expect(checkCsrfHeader(headers, { kind: "login" })).toBe("csrf-wrong");
  });
});

describe("protocol", () => {
  it("has a German text for exactly the server's actions", () => {
    expect(Object.keys(EVENT_ACTION_LABEL).sort()).toEqual([...ADMIN_ACTIONS].sort());
    for (const action of ADMIN_ACTIONS) {
      const label = eventActionLabel(action);
      expect(label, action).not.toBe("");
      expect(label, action).not.toBe(action);
    }
  });

  const directory = mkdtempSync(join(tmpdir(), "zettel-web-events-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  // What the page reads of each action's detail, with a value the server records for it.
  const READ: Record<AdminAction, { detail: EventDetail; text: string }> = {
    login: { detail: {}, text: "" },
    "login-failed": { detail: {}, text: "" },
    logout: { detail: {}, text: "" },
    "sessions-revoked": { detail: { count: 3 }, text: "3 Sitzungen" },
    "password-set": { detail: {}, text: "" },
    "password-changed": { detail: {}, text: "" },
    "password-reset": { detail: {}, text: "" },
    "device-renamed": { detail: { id: "d1", name: "Büro-PC" }, text: "„Büro-PC“" },
    "device-locked": { detail: { id: "d1", name: "Büro-PC" }, text: "„Büro-PC“" },
    "device-unlocked": { detail: { id: "d1", name: "Büro-PC" }, text: "„Büro-PC“" },
    "device-removed": { detail: { id: "d1", name: "Büro-PC" }, text: "„Büro-PC“" },
    "code-issued": { detail: { role: "phone" }, text: "Handy" },
    "setup-changed": { detail: { fields: "name,address" }, text: "Name, Adresse" },
    "setup-done": { detail: {}, text: "" },
    "backup-created": { detail: { name: "a.zip" }, text: "„a.zip“" },
    "backup-downloaded": { detail: { name: "a.zip" }, text: "„a.zip“" },
    "backup-uploaded": { detail: { name: "a.zip" }, text: "„a.zip“" },
    restore: { detail: { result: "ok", name: "a.zip" }, text: "Erfolgreich · „a.zip“" },
  };

  it.each(ADMIN_ACTIONS)("reads only fields the server records for %s", (action) => {
    const log = AdminEventLog.open(join(directory, `${action}.json`));
    const recorded = log.record({ action, detail: READ[action].detail, address: "192.168.1.20", via: "web" }, Date.now());
    expect(eventDetailText(recorded)).toBe(READ[action].text);
  });

  it("words a failed restore as failed", () => {
    expect(eventDetailText({ action: "restore", detail: { result: "error", name: "a.zip" } })).toBe("Fehlgeschlagen · „a.zip“");
  });

  it("types agree", () => expect([sameActions, sameRow]).toEqual([true, true]));
});
