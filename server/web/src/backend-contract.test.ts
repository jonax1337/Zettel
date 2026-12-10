import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// Test-only imports of the server's own modules: the pages keep to what they define, and this fails when they drift.
import { checkCsrfHeader, CSRF_HEADER as SERVER_CSRF_HEADER, LOGIN_CSRF_VALUE as SERVER_LOGIN_CSRF_VALUE } from "../../src/admin-web/csrf";
import { ADMIN_ACTIONS, AdminEventLog, type AdminAction, type AdminEvent } from "../../src/admin-web/events";
import { checkPasswordPolicy, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../../src/admin-web/password";
import { FREE_SPACE_RESERVE_BYTES, MAX_BACKUP_UPLOAD_BYTES, requiredFreeBytes } from "../../src/backup-upload";
import { ADMIN_API_HEADERS, ASSET_HEADERS, PAGE_HEADERS, CONTENT_SECURITY_POLICY } from "../../src/web-headers";
import * as dev from "../dev/headers.mjs";
import { CSRF_HEADER, createAdminApi, LOGIN_CSRF_VALUE, LOGIN_FAILED_CODE, NOT_FOUND_CODE, PASSWORD_MISSING_CODE, UPDATE_REJECTED_CODE } from "./api";
import { EVENT_ACTION_LABEL, eventActionLabel, eventDetailText } from "./admin/admin-state";
import type { EventAction, EventDetail, EventRow } from "./contract";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblems } from "./password-rules";
import { BACKUP_FREE_RESERVE_BYTES, BACKUP_MAX_BYTES, backupLimits } from "./setup/setup-flow";
import type { UpdateStatus as ServerUpdateStatus } from "../../src/update-check";
import { REQUEST_PICKUP_MS, type InstallAccepted as ServerInstallAccepted, type UpdateRunSummary as ServerUpdateRunSummary } from "../../src/update-channel";
import { PHASES } from "../../src/update-agent/journal";
import type { InstallAccepted, UpdateRunSummary, UpdateStatus } from "./contract";
import { PICKUP_TIMEOUT_MS, UPDATE_PHASE_LABEL } from "./admin/admin-state";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Compile-time: the web's action list and event row are the server's, exactly.
const sameActions: Same<EventAction, AdminAction> = true;
const sameRow: Same<EventRow, AdminEvent> = true;
const sameUpdateStatus: Same<UpdateStatus, ServerUpdateStatus> = true;
const sameRunSummary: Same<UpdateRunSummary, ServerUpdateRunSummary> = true;
const sameAccepted: Same<InstallAccepted, ServerInstallAccepted> = true;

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

describe("error codes", () => {
  // The answers carrying them are checked against the real routes in server/src/admin-contract.test.ts, which names the same three.
  it("are the ones the server answers with", () => {
    expect([NOT_FOUND_CODE, PASSWORD_MISSING_CODE, LOGIN_FAILED_CODE]).toEqual(["NOT_FOUND", "ADMIN_PASSWORD_MISSING", "LOGIN_FAILED"]);
  });
});

describe("the request of an update", () => {
  // The server keeps no second request while one waits this long; the page gives up on it at the same moment.
  it("waits as long for the updater on the page as on the server", () => {
    expect(PICKUP_TIMEOUT_MS).toBe(REQUEST_PICKUP_MS);
  });

  // update-channel.test.ts has the server answer a version the feed does not offer with this code.
  it("is refused with UPDATE_REJECTED when the feed does not offer the version", () => {
    expect(UPDATE_REJECTED_CODE).toBe("UPDATE_REJECTED");
  });
});

describe("backup limits", () => {
  it("are the server's", () => {
    expect(BACKUP_MAX_BYTES).toBe(MAX_BACKUP_UPLOAD_BYTES);
    expect(BACKUP_FREE_RESERVE_BYTES).toBe(FREE_SPACE_RESERVE_BYTES);
  });

  it.each([0, 3e9, 5 * 1024 ** 3, 20e9, 100 * 1024 ** 3])("fit exactly what the server's room check lets in at %d bytes free", (free) => {
    const { backupFitsBytes } = backupLimits(free);
    expect(backupFitsBytes === 0 || requiredFreeBytes(backupFitsBytes) <= free).toBe(true);
    if (backupFitsBytes < MAX_BACKUP_UPLOAD_BYTES) expect(requiredFreeBytes(backupFitsBytes + 1)).toBeGreaterThan(free);
  });
});

describe("password rules", () => {
  it("have the server's limits", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(PASSWORD_MIN_LENGTH);
    expect(MAX_PASSWORD_LENGTH).toBe(PASSWORD_MAX_LENGTH);
  });

  // The page refuses what the server would refuse (apart from the server's name, which the page does not check).
  it.each([
    ["too short", "kurz"],
    ["11 letters", "x".repeat(11)],
    ["12 letters", "x".repeat(12)],
    ["12 emoji", "😀".repeat(12)],
    ["11 letters with a combining accent", "e\u0301".repeat(11)],
    ["12 letters with a combining accent", "e\u0301".repeat(12)],
    ["the maximum", "x".repeat(256)],
    ["one more than the maximum", "x".repeat(257)],
    ["a lone surrogate", "x".repeat(12) + "\ud800"],
  ])("agree with the server on %s", (_what, password) => {
    expect(passwordProblems(password, password).password === undefined, password).toBe(checkPasswordPolicy(password, "Mein Server") === null);
  });
});

describe("dev server headers", () => {
  // The CSP spike and the screenshots run under these; the server sends the other copy.
  it("are the server's headers", () => {
    expect(dev.CSP).toBe(CONTENT_SECURITY_POLICY);
    expect({ ...dev.PAGE_HEADERS, "content-security-policy": dev.CSP }).toEqual(PAGE_HEADERS);
    expect(dev.ASSET_HEADERS).toEqual(ASSET_HEADERS);
    expect(dev.API_HEADERS).toEqual(ADMIN_API_HEADERS);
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
    "login-failed": { detail: { count: 5, since: "2026-12-08T09:05:00.000Z" }, text: "5 Versuche seit 10:05" },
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
    "update-requested": { detail: { from: "0.32.0", to: "0.33.0" }, text: "von 0.32.0 auf 0.33.0" },
    "update-completed": { detail: { from: "0.32.0", to: "0.33.0" }, text: "von 0.32.0 auf 0.33.0" },
    "update-rolled-back": { detail: { from: "0.32.0", to: "0.33.0" }, text: "von 0.32.0 auf 0.33.0" },
    "update-failed": { detail: { from: "0.32.0", to: "0.33.0", phase: "snapshot" }, text: "von 0.32.0 auf 0.33.0 · Phase snapshot" },
    "update-settings-changed": { detail: { fields: "check,channel" }, text: "Suche, Kanal" },
  };

  it.each(ADMIN_ACTIONS)("reads only fields the server records for %s", (action) => {
    const log = AdminEventLog.open(join(directory, `${action}.json`));
    const recorded = log.record({ action, detail: READ[action].detail, address: "192.168.1.20", via: "web" }, Date.now());
    expect(eventDetailText(recorded)).toBe(READ[action].text);
  });

  it("words a failed restore as failed", () => {
    expect(eventDetailText({ action: "restore", detail: { result: "error", name: "a.zip" } })).toBe("Fehlgeschlagen · „a.zip“");
  });

  it("types agree", () => expect([sameActions, sameRow, sameUpdateStatus, sameRunSummary, sameAccepted]).toEqual([true, true, true, true, true]));

  it("names every step the updater's journal can be in", () => expect(Object.keys(UPDATE_PHASE_LABEL).sort()).toEqual([...PHASES].sort()));
});
