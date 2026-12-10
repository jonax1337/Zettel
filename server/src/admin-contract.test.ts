import { beforeAll, describe, expect, it } from "vitest";
import type {
  AdminState, AutoBackup, BackupInfo, DeviceInfo, ErrorBody, EventRow, IssuedCode, LastCheck, Overview, RestoreReport, SetupDescription, SetupInfo, SetupSession, Storage, UpdateFeed, UpdateStatus,
} from "../web/src/contract";
import { useServer } from "./testing/admin-server";
import { backupWith } from "./testing/backup-fixture";
import { SETUP_TEST_PASSWORD } from "./testing/setup-client";
import type { Session } from "./testing/admin-http";
import { github, published, release, signer, STABLE } from "./testing/update-feed";

/**
 * The answers of the real routes against the types of the web client (server/web/src/contract.ts): every field the
 * client reads is there and no field is there that the type does not name. A `Record<keyof T, true>` makes the compiler
 * hold the list complete, so a field added to a type without the list fails the build of this file, and one added to an
 * answer without the type fails the test.
 */

const keysOf = <T>(shape: Record<keyof T, true>): string[] => Object.keys(shape).sort();
const sorted = (value: object) => Object.keys(value).sort();

const DEVICE = keysOf<DeviceInfo>({ id: true, name: true, role: true, platform: true, created: true, lastSeen: true, locked: true });
const BACKUP = keysOf<BackupInfo>({ name: true, kind: true, size: true, modified: true });
const ISSUED = keysOf<IssuedCode>({ code: true, role: true, expiresAt: true, address: true, fingerprint: true, link: true, qrSvg: true });
const DESCRIPTION = keysOf<SetupDescription>({ name: true, address: true, effectiveAddress: true, addressOverridden: true, state: true, setupLink: true });
const SETUP_INFO = keysOf<SetupInfo>({ ...(Object.fromEntries(DESCRIPTION.map((key) => [key, true])) as Record<keyof SetupDescription, true>), publicUrl: true, fingerprint: true, backupMaxBytes: true, backupFitsBytes: true, backupFreeBytes: true, adminPasswordSet: true, pairedDevices: true, updateCheck: true });
const OVERVIEW = keysOf<Overview>({
  name: true, version: true, startedAt: true, effectiveAddress: true, address: true, addressOverridden: true, fingerprint: true, transport: true, companion: true,
  setupState: true, devices: true, storage: true, lastBackup: true, autoBackup: true, update: true,
});
const STORAGE = keysOf<Storage>({ database: true, documents: true, backups: true, free: true });
const AUTO_BACKUP = keysOf<AutoBackup>({ enabled: true, intervalDays: true });
const UPDATES = keysOf<UpdateStatus>({ installed: true, check: true, channel: true, lastCheck: true, latest: true, available: true });
const FEED = keysOf<UpdateFeed>({ version: true, image: true, digest: true, composeRevision: true, minSelfUpdateFrom: true, notes: true, pubDate: true });
const LAST_CHECK = keysOf<LastCheck>({ at: true, ok: true, error: true });
const EVENT = keysOf<EventRow>({ at: true, action: true, detail: true, address: true, via: true });
const RESTORE = keysOf<RestoreReport>({ restored: true, kept: true, safetyBackup: true, schema: true, warnings: true, text: true });
const SESSION = keysOf<SetupSession>({ sessionKey: true, expiresAt: true });
const ERROR_FIELDS = ["code", "message"];
// The codes the page tells apart (server/web/src/api.ts; backend-contract.test.ts pins the same three literals there).
const NOT_FOUND_CODE = "NOT_FOUND";
const PASSWORD_MISSING_CODE = "ADMIN_PASSWORD_MISSING";
const LOGIN_FAILED_CODE = "LOGIN_FAILED";

const link = (logged: string[]) => /#token=([\w-]+)/.exec(logged.find((line) => line.includes("#token="))!)![1];

describe("what the pages read of the administration's answers", () => {
  const s = useServer();
  let session: Session;
  let deviceId: string;
  beforeAll(async () => {
    session = await s.signIn();
    deviceId = (await s.pairDevice("phone", "Handy")).id;
  });
  const get = (path: string) => s.call("GET", path, { session });

  it("has the state a visitor and a signed-in browser get", async () => {
    expect(sorted((await s.call("GET", "/api/admin/state")).body)).toEqual(["passwordSet", "signedIn"]);
    expect(sorted((await get("/api/admin/state")).body)).toEqual(["csrf", "passwordSet", "signedIn"].sort());
    const typed: AdminState = (await get("/api/admin/state")).body as AdminState;
    expect(typeof typed.csrf).toBe("string");
  });

  it("answers the login, the logout and the password change with 204 and no body", async () => {
    const own = await s.signIn();
    const answers = [
      await s.call("PUT", "/api/admin/password", { session: own, body: { current: s.h.password, next: "ein anderes langes Passwort" } }),
    ];
    s.h.password = "ein anderes langes Passwort";
    const again = await s.signIn();
    answers.push(await s.call("POST", "/api/admin/logout", { session: again, body: {} }), await s.call("POST", "/api/admin/sessions/revoke", { session: await s.signIn(), body: {} }));
    for (const answer of answers) expect([answer.status, answer.text, answer.headers["content-type"]]).toEqual([204, "", undefined]);
    session = await s.signIn();
  });

  it("has the overview with exactly the fields of the type", async () => {
    const { body } = await get("/api/admin/overview");

    expect(sorted(body)).toEqual(OVERVIEW);
    expect(sorted(body.devices)).toEqual(["desktop", "locked", "phone"]);
    expect(sorted(body.storage)).toEqual(STORAGE);
    expect(sorted(body.autoBackup)).toEqual(AUTO_BACKUP);
    expect(["tls", "proxy"]).toContain(body.transport);
    expect(body.lastBackup).toBeNull();
    expect(typeof body.storage.free).toBe("number");
  });

  it("has the devices in {devices} and a renamed or locked one in {device}", async () => {
    const list = await get("/api/admin/devices");
    expect(sorted(list.body)).toEqual(["devices"]);
    for (const device of list.body.devices) expect(sorted(device)).toEqual(DEVICE);
    for (const [method, path, body] of [["PATCH", `/api/admin/devices/${deviceId}`, { name: "Neu" }], ["POST", `/api/admin/devices/${deviceId}/lock`, {}], ["POST", `/api/admin/devices/${deviceId}/unlock`, {}]] as const) {
      const answer = await s.call(method, path, { session, body });
      expect([answer.status, sorted(answer.body)], path).toEqual([200, ["device"]]);
      expect(sorted(answer.body.device)).toEqual(DEVICE);
    }
  });

  it("has the code with exactly the fields of the type", async () => {
    const answer = await s.call("POST", "/api/admin/codes", { session, body: { role: "desktop" } });

    expect([answer.status, sorted(answer.body)]).toEqual([201, ISSUED]);
  });

  it("has the setup as the description of the type, for the read and the change", async () => {
    expect(sorted((await get("/api/admin/setup")).body)).toEqual(DESCRIPTION);
    expect(sorted((await s.call("PUT", "/api/admin/setup", { session, body: { name: "Anderer Name" } })).body)).toEqual(DESCRIPTION);
  });

  it("has the backups in {backups}, a new one in {backup}, an upload as {name, size} and the restore as the report of the type", async () => {
    const made = await s.call("POST", "/api/admin/backups", { session, body: {} });
    expect([made.status, sorted(made.body), sorted(made.body.backup)]).toEqual([201, ["backup"], BACKUP]);
    const list = await get("/api/admin/backups");
    expect(sorted(list.body)).toEqual(["backups"]);
    for (const backup of list.body.backups) expect(sorted(backup)).toEqual(BACKUP);
    expect(sorted((await get("/api/admin/overview")).body.lastBackup)).toEqual(BACKUP);

    const file = await backupWith(s.h.root, "Contract GmbH");
    const sent = s.begin("POST", "/api/admin/backups/upload", session, { "content-type": "application/zip", "content-length": String(file.length) });
    sent.req.end(file);
    const uploaded = await sent.answer;
    expect([uploaded.status, sorted(uploaded.body)]).toEqual([201, ["name", "size"]]);
    const restored = await s.call("POST", "/api/admin/restore", { session, body: { name: uploaded.body.name, password: null, adminPassword: s.h.password } });
    expect(restored.status, restored.text).toBe(200);
    // The report also carries what the host found (`integrity`), which the page does not read: the type names the rest.
    for (const key of RESTORE) expect(restored.body, key).toHaveProperty(key);
  });

  it("has the events in {events}, every row with the fields of the type and a detail without secrets", async () => {
    const answer = await get("/api/admin/events?limit=50");

    expect(sorted(answer.body)).toEqual(["events"]);
    expect(answer.body.events.length).toBeGreaterThan(0);
    for (const row of answer.body.events) expect(sorted(row)).toEqual(EVENT);
  });

  it("refuses with {error: {code, message}}, the server's own 404 with NOT_FOUND, and a wrong password with LOGIN_FAILED", async () => {
    const answers = [
      await s.call("GET", "/api/admin/nothing", { session }),
      await s.call("GET", "/api/nothing"),
      await s.call("GET", "/admin/nothing"),
      await s.call("GET", "/api/admin/backups/gibt-es-nicht.zip/download", { session }),
    ];
    for (const answer of answers) {
      expect([answer.status, sorted(answer.body), sorted(answer.body.error)], answer.text).toEqual([404, ["error"], ERROR_FIELDS]);
      expect(answer.body.error.code).toBe(NOT_FOUND_CODE);
    }
    const wrong = await s.call("POST", "/api/admin/restore", { session, body: { name: "x.zip", adminPassword: "falsch" } });
    expect([wrong.status, wrong.body.error.code, wrong.body.error.removed]).toEqual([401, LOGIN_FAILED_CODE, false]);
    const failedLogin = await s.call("POST", "/api/admin/login", { body: { password: "falsch" }, from: s.freshAddress() });
    expect([failedLogin.status, sorted(failedLogin.body.error), failedLogin.body.error.code]).toEqual([401, ERROR_FIELDS, LOGIN_FAILED_CODE]);
    const wrongCurrent = await s.call("PUT", "/api/admin/password", { session, body: { current: "falsch", next: "noch ein langes Passwort" } });
    expect([wrongCurrent.status, wrongCurrent.body.error.code]).toEqual([401, LOGIN_FAILED_CODE]);
    const body: ErrorBody = wrong.body as ErrorBody;
    expect(typeof body.error.message).toBe("string");
  });
});

describe("what the page of the updates reads of the answers", () => {
  // A release far ahead of whatever version the server has, so that the test does not depend on it.
  const files = published(STABLE, release("99.0.0"));
  const network = github(files);
  const s = useServer({ updates: { fetch: network.fetch, publicKey: signer.publicKey } });

  it("has the status with exactly the fields of the type, for the read, the change and the check, and the overview's note of an update", async () => {
    const session = await s.signIn();
    const read = await s.call("GET", "/api/admin/updates", { session });
    expect([read.status, sorted(read.body)]).toEqual([200, UPDATES]);
    expect(read.body).toMatchObject({ check: false, lastCheck: null, latest: null, available: false });
    expect((await s.call("GET", "/api/admin/overview", { session })).body.update).toBeNull();

    const changed = await s.call("PUT", "/api/admin/updates/settings", { session, body: { check: true, channel: "stable" } });
    expect([changed.status, sorted(changed.body)]).toEqual([200, UPDATES]);
    const checked = await s.call("POST", "/api/admin/updates/check", { session, body: {} });
    expect([checked.status, sorted(checked.body), sorted(checked.body.latest), sorted(checked.body.lastCheck)]).toEqual([200, UPDATES, FEED, LAST_CHECK.filter((key) => key !== "error")]);
    expect(checked.body.available).toBe(true);
    expect((await s.call("GET", "/api/admin/overview", { session })).body.update).toEqual({ available: true, version: "99.0.0" });

    delete files[STABLE];
    s.h.clock += 60_000;
    const failed = await s.call("POST", "/api/admin/updates/check", { session, body: {} });
    expect([failed.status, sorted(failed.body.lastCheck), failed.body.lastCheck.ok]).toEqual([200, LAST_CHECK, false]);
    expect(sorted(failed.body.latest)).toEqual(FEED);
  });
});

describe("what the setup page reads of the setup's answers", () => {
  const s = useServer({}, { reset: false });

  it("has the session, the info, the code and the end of the setup as the types say, and a missing password as ADMIN_PASSWORD_MISSING", async () => {
    const token = link(s.h.logged);
    const exchanged = await s.call("POST", "/api/setup/session", { body: {}, headers: { "x-zettel-setup": token }, origin: null });
    expect([exchanged.status, sorted(exchanged.body)]).toEqual([201, SESSION]);
    const headers = { "x-zettel-setup-session": exchanged.body.sessionKey as string };
    const call = (method: string, path: string, body?: unknown) => s.call(method, path, { headers, body, origin: null });

    const early = await call("PUT", "/api/setup", { name: "Zu früh" });
    expect([early.status, early.body.error.code, sorted(early.body.error)]).toEqual([409, PASSWORD_MISSING_CODE, ERROR_FIELDS]);
    expect(sorted((await call("GET", "/api/setup")).body)).toEqual(SETUP_INFO);
    expect((await call("GET", "/api/setup")).body.adminPasswordSet).toBe(false);
    const set = await call("PUT", "/api/setup/password", { password: SETUP_TEST_PASSWORD });
    expect([set.status, set.text]).toEqual([204, ""]);
    expect((await call("GET", "/api/setup")).body.adminPasswordSet).toBe(true);
    expect(sorted((await call("PUT", "/api/setup", { name: "Contract-Server" })).body)).toEqual(SETUP_INFO);
    expect(sorted((await call("POST", "/api/setup/codes", { role: "phone" })).body)).toEqual(ISSUED);
    const done = await call("POST", "/api/setup/done", {});
    expect([done.status, sorted(done.body)]).toEqual([200, SETUP_INFO]);
    expect((await call("GET", "/api/setup")).body.error.code).toBe(NOT_FOUND_CODE);
  });
});
