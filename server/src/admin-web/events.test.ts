import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAILURE_WINDOW_MS } from "../attempts";
import { ADMIN_ACTIONS, type AdminAction, AdminEventLog, type AdminEvent, type EventDetail, eventLogLine, MAX_EVENTS } from "./events";
import { StateFileReadError } from "./state-file";

const T0 = Date.UTC(2026, 11, 8, 12);
let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-admin-events-"));
  file = join(dir, "admin-events.json");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stored = () => JSON.parse(readFileSync(file, "utf8"));
const login = (log: AdminEventLog, at = T0) => log.record({ action: "login", address: "192.168.1.20", via: "web" }, at);

describe("AdminEventLog", () => {
  it("records an event in the shape of plan 3.10 and finds it after a reload", () => {
    const log = AdminEventLog.open(file);

    const event = log.record({ action: "device-locked", detail: { id: "d1", name: "Pixel" }, address: "192.168.1.20", via: "web" }, T0);

    expect(event).toEqual({ at: "2026-12-08T12:00:00.000Z", action: "device-locked", detail: { id: "d1", name: "Pixel" }, address: "192.168.1.20", via: "web" });
    expect(stored()).toEqual({ version: 1, events: [event] });
    expect(AdminEventLog.open(file).list()).toEqual([event]);
  });

  it("gives an event without detail an empty one", () => expect(login(AdminEventLog.open(file)).detail).toEqual({}));

  it("lists the newest first and honours the limit", () => {
    const log = AdminEventLog.open(file);
    for (let i = 0; i < 5; i++) log.record({ action: "sessions-revoked", detail: { count: i }, address: "a", via: "web" }, T0 + i);

    expect(log.list().map((e) => e.detail.count)).toEqual([4, 3, 2, 1, 0]);
    expect(log.list(2).map((e) => e.detail.count)).toEqual([4, 3]);
    expect(log.list(0)).toEqual([]);
    expect(log.list(-3)).toEqual([]);
    expect(log.list(99)).toHaveLength(5);
    expect(log.list(Infinity)).toHaveLength(5);
    expect(log.list(2.9).map((e) => e.detail.count)).toEqual([4, 3]);
  });

  it("lists nothing for a limit that is not a number", () => {
    const log = AdminEventLog.open(file);
    login(log);

    expect(log.list(NaN)).toEqual([]);
    expect(log.list(0.5)).toEqual([]);
  });

  it("does not keep an event in memory that it could not write", () => {
    const log = AdminEventLog.open(file);
    login(log);
    rmSync(dir, { recursive: true, force: true });

    expect(() => login(log, T0 + 1000)).toThrow();

    expect(log.list()).toHaveLength(1);
    expect(log.list()[0].at).toBe(new Date(T0).toISOString());
  });

  it("does not trim memory below the file when the write of the 201st event fails", () => {
    const log = AdminEventLog.open(file);
    for (let i = 0; i < MAX_EVENTS; i++) log.record({ action: "sessions-revoked", detail: { count: i }, address: "a", via: "web" }, T0 + i);
    rmSync(dir, { recursive: true, force: true });

    expect(() => login(log, T0 + 1000)).toThrow();

    expect(log.list()).toHaveLength(MAX_EVENTS);
    expect(log.list().at(-1)!.detail.count).toBe(0);
  });

  it("keeps the last 200 events, in memory and in the file", () => {
    expect(MAX_EVENTS).toBe(200);
    const log = AdminEventLog.open(file);
    for (let i = 0; i < 199; i++) log.record({ action: "sessions-revoked", detail: { count: i }, address: "a", via: "web" }, T0 + i);
    expect(stored().events).toHaveLength(199);
    log.record({ action: "sessions-revoked", detail: { count: 199 }, address: "a", via: "web" }, T0 + 199);
    expect(stored().events).toHaveLength(200);
    expect(stored().events[0].detail.count).toBe(0);

    log.record({ action: "sessions-revoked", detail: { count: 200 }, address: "a", via: "web" }, T0 + 200);
    log.record({ action: "sessions-revoked", detail: { count: 201 }, address: "a", via: "web" }, T0 + 201);

    expect(stored().events).toHaveLength(200);
    expect(stored().events[0].detail.count).toBe(2);
    expect(stored().events.at(-1).detail.count).toBe(201);
    expect(log.list()).toHaveLength(200);
    expect(AdminEventLog.open(file).list()[0].detail.count).toBe(201);
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", () => {
    login(AdminEventLog.open(file));

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("leaves no temporary file", () => {
    login(AdminEventLog.open(file));
    login(AdminEventLog.open(file));

    expect(readdirSync(dir)).toEqual(["admin-events.json"]);
  });

  describe("the failed logins", () => {
    const fail = (log: AdminEventLog, address: string, at = T0) => log.recordLoginFailure({ address, via: "web" }, at);

    it("are one entry per address, counting the further failures: 50 failures leave one entry with the count 50, the time of the last and the first as `since`", () => {
      const log = AdminEventLog.open(file);

      for (let i = 0; i < 50; i++) fail(log, "192.168.1.20", T0 + i);

      expect(log.list()).toEqual([
        { at: new Date(T0 + 49).toISOString(), action: "login-failed", detail: { count: 50, since: new Date(T0).toISOString() }, address: "192.168.1.20", via: "web" },
      ]);
      expect(AdminEventLog.open(file).list()).toEqual(log.list());
    });

    it("push no other event out of the log, however many there are", () => {
      const log = AdminEventLog.open(file);
      for (let i = 0; i < MAX_EVENTS - 1; i++) log.record({ action: "sessions-revoked", detail: { count: i }, address: "a", via: "web" }, T0 + i);

      for (let i = 0; i < 500; i++) fail(log, "192.168.1.20", T0 + 1000 + i);

      expect(log.list()).toHaveLength(MAX_EVENTS);
      expect(log.list().filter((event) => event.action === "sessions-revoked").map((event) => event.detail.count)).toEqual(Array.from({ length: MAX_EVENTS - 1 }, (_, i) => MAX_EVENTS - 2 - i));
    });

    it("count the addresses of one /64 together, and every other address on its own", () => {
      const log = AdminEventLog.open(file);

      fail(log, "fd00:1:2:3::1");
      fail(log, "fd00:1:2:3:ffff::9");
      fail(log, "fd00:1:2:4::1");
      fail(log, "192.168.1.21");

      expect(log.list().map((event) => [event.address, event.detail.count])).toEqual([["192.168.1.21", 1], ["fd00:1:2:4::1", 1], ["fd00:1:2:3::1", 2]]);
    });

    it("move to the top with the time of the latest failure, ahead of the events that came between", () => {
      const log = AdminEventLog.open(file);
      fail(log, "192.168.1.20", T0);
      log.record({ action: "login", address: "192.168.1.30", via: "web" }, T0 + 1000);

      fail(log, "192.168.1.20", T0 + 2000);

      expect(log.list().map((event) => [event.action, event.at])).toEqual([
        ["login-failed", new Date(T0 + 2000).toISOString()],
        ["login", new Date(T0 + 1000).toISOString()],
      ]);
      expect(log.list()[0].detail).toEqual({ count: 2, since: new Date(T0).toISOString() });
    });

    it("run the window from the first failure, not from the latest", () => {
      const log = AdminEventLog.open(file);
      for (let i = 0; i < 4; i++) fail(log, "192.168.1.20", T0 + i * (FAILURE_WINDOW_MS / 4));

      fail(log, "192.168.1.20", T0 + FAILURE_WINDOW_MS);

      expect(log.list().map((event) => event.detail.count)).toEqual([1, 4]);
    });

    it("start a new entry when the window of the first is over", () => {
      const log = AdminEventLog.open(file);
      fail(log, "192.168.1.20");

      fail(log, "192.168.1.20", T0 + FAILURE_WINDOW_MS - 1);
      fail(log, "192.168.1.20", T0 + FAILURE_WINDOW_MS);

      expect(log.list().map((event) => event.detail.count)).toEqual([1, 2]);
    });

    it("count one that an earlier version recorded without a count as one", () => {
      writeFileSync(file, JSON.stringify({ version: 1, events: [{ at: new Date(T0).toISOString(), action: "login-failed", detail: {}, address: "192.168.1.20", via: "web" }] }));
      const log = AdminEventLog.open(file);

      fail(log, "192.168.1.20", T0 + 1);

      expect(log.list().map((event) => event.detail.count)).toEqual([2]);
    });

    it("leave the memory as it was when the file cannot be written", () => {
      const log = AdminEventLog.open(file);
      fail(log, "192.168.1.20");
      rmSync(file);
      mkdirSync(file);

      expect(() => fail(log, "192.168.1.20", T0 + 1)).toThrow();
      expect(log.list().map((event) => event.detail.count)).toEqual([1]);
    });
  });

  describe("the fields an action may record", () => {
    const record = (log: AdminEventLog, action: AdminAction, detail: EventDetail) => log.record({ action, detail, address: "a", via: "web" }, T0);

    it.each<[AdminAction, EventDetail]>([
      ["sessions-revoked", { count: 3 }],
      ["device-renamed", { id: "d1", name: "Pixel" }],
      ["device-locked", { id: "d1", name: "Pixel" }],
      ["device-unlocked", { id: "d1", name: "Pixel" }],
      ["device-removed", { id: "d1", name: "Pixel" }],
      ["code-issued", { role: "phone" }],
      ["setup-changed", { fields: "name,address" }],
      ["backup-created", { name: "zettel-2026.zip" }],
      ["backup-downloaded", { name: "zettel-2026.zip" }],
      ["backup-uploaded", { name: "zettel-2026.zip" }],
      ["restore", { result: "ok", name: "zettel-2026.zip" }],
      ["login", {}],
      ["login-failed", { count: 3, since: new Date(T0).toISOString() }],
      ["logout", {}],
      ["password-set", {}],
      ["password-changed", {}],
      ["password-reset", {}],
      ["setup-done", {}],
    ])("takes the fields of %s", (action, detail) => {
      expect(record(AdminEventLog.open(file), action, detail).detail).toEqual(detail);
    });

    it("has a list for every action", () => {
      const log = AdminEventLog.open(file);

      for (const action of ADMIN_ACTIONS) expect(() => record(log, action, {})).not.toThrow();
    });

    it.each(["code", "link", "qrSvg", "key", "url", "password", "adminPassword", "token", "cookie", "csrf", "sessionId", "secret", "x"])(
      "refuses a field named %s on a pairing code, and writes nothing",
      (name) => {
        const log = AdminEventLog.open(file);

        expect(() => record(log, "code-issued", { role: "phone", [name]: "pairing-code-1234-5678" })).toThrow(`"code-issued" kein Feld "${name}"`);

        expect(existsSync(file)).toBe(false);
        expect(log.list()).toEqual([]);
      },
    );

    it("refuses a field of another action", () => {
      const log = AdminEventLog.open(file);

      expect(() => record(log, "code-issued", { name: "Pixel" })).toThrow("kein Feld");
      expect(() => record(log, "login", { count: 1 })).toThrow("kein Feld");
      expect(() => record(log, "restore", { id: "d1" })).toThrow("kein Feld");
    });

    it("is not thrown off by a name that the old deny list blocked", () => {
      expect(record(AdminEventLog.open(file), "sessions-revoked", { count: 2 }).detail).toEqual({ count: 2 });
    });

    it("leaves no secret in the file after a mix of events and refused attempts", () => {
      const secrets = ["hunter2-password", "cookie-value-xyz", "csrf-token-abc", "A".repeat(43), "pairing-code-1234", "https://zettel.example/pair#abc"];
      const log = AdminEventLog.open(file);
      login(log);
      log.record({ action: "password-reset", address: "cli", via: "cli" }, T0);
      const attempts: [AdminAction, string][] = [["login", "password"], ["login", "cookie"], ["login", "csrf"], ["login", "sessionId"], ["code-issued", "code"], ["code-issued", "link"]];
      attempts.forEach(([action, name], i) => expect(() => record(log, action, { [name]: secrets[i] })).toThrow());

      const text = readFileSync(file, "utf8");

      for (const secret of secrets) expect(text).not.toContain(secret);
    });
  });

  describe("text from outside", () => {
    it("strips control characters from the address and from text details, and cuts them", () => {
      const log = AdminEventLog.open(file);

      const event = log.record(
        { action: "device-renamed", detail: { name: `Pixel\nVerwaltung: Anmeldung von evil${"x".repeat(500)}` }, address: "1.2.3.4\r\nVerwaltung: Anmeldung von evil", via: "web" },
        T0,
      );

      expect(event.address).toBe("1.2.3.4Verwaltung: Anmeldung von evil");
      expect(String(event.detail.name)).not.toMatch(/[\r\n]/);
      expect(String(event.detail.name)).toHaveLength(200);
      expect(eventLogLine(event)).not.toMatch(/[\r\n]/);
    });

    it("cuts an address at 64 characters", () => {
      const event = AdminEventLog.open(file).record({ action: "login", address: "a".repeat(100), via: "web" }, T0);

      expect(event.address).toBe("a".repeat(64));
    });

    it("strips the Unicode line and paragraph separators too", () => {
      const event = AdminEventLog.open(file).record(
        { action: "device-renamed", detail: { name: "Pixel\u2028Verwaltung: Anmeldung von evil\u2029" }, address: "1.2.3.4\u2028x", via: "web" },
        T0,
      );

      expect(event.detail.name).toBe("PixelVerwaltung: Anmeldung von evil");
      expect(event.address).toBe("1.2.3.4x");
      expect(eventLogLine(event)).not.toMatch(/[\u2028\u2029\r\n]/);
    });
  });

  describe("an action it does not know", () => {
    // The file of a newer server, which a server rolled back to an older version opens: unknown actions inside a known file version are no breakage.
    const NEWER = { at: "2026-12-08T11:00:00.000Z", action: "update-paused", detail: { until: "morgen" }, address: "cli", via: "cli" };

    it("is read, listed, and kept when the log is written again", () => {
      writeFileSync(file, JSON.stringify({ version: 1, events: [NEWER] }));
      const log = AdminEventLog.open(file);

      login(log);

      expect(log.list().map((event) => event.action)).toEqual(["login", "update-paused"]);
      expect(stored().events[0]).toEqual(NEWER);
    });

    it("stays when the failed logins are counted again", () => {
      writeFileSync(file, JSON.stringify({ version: 1, events: [NEWER] }));
      const log = AdminEventLog.open(file);

      log.recordLoginFailure({ address: "192.168.1.20", via: "web" }, T0);
      log.recordLoginFailure({ address: "192.168.1.20", via: "web" }, T0 + 1);

      expect(log.list().map((event) => event.action)).toEqual(["login-failed", "update-paused"]);
    });
  });

  describe("a file that cannot be read", () => {
    it("is not a broken one: the error names the code and does not say to delete the file", () => {
      mkdirSync(file);

      expect(() => AdminEventLog.open(file)).toThrow(StateFileReadError);
      expect(() => AdminEventLog.open(file)).toThrow("EISDIR");
      expect(() => AdminEventLog.open(file)).not.toThrow(/löschen/);
    });

    it.each([
      ["not JSON", "{nope"],
      ["another version", JSON.stringify({ version: 2, events: [] })],
      ["no event list", JSON.stringify({ version: 1 })],
      ["null", "null"],
    ])("fails and names the way out for %s", (_name, content) => {
      writeFileSync(file, content);

      expect(() => AdminEventLog.open(file)).toThrow(file);
      expect(() => AdminEventLog.open(file)).toThrow("löschen");
    });
  });
});

describe("eventLogLine", () => {
  const event = (over: Partial<AdminEvent>): AdminEvent => ({ at: "2026-12-08T12:00:00.000Z", action: "login", detail: {}, address: "192.168.1.20", via: "web", ...over });

  it("words the lines of plan 3.10", () => {
    expect(eventLogLine(event({}))).toBe("Verwaltung: Anmeldung von 192.168.1.20.");
    expect(eventLogLine(event({ action: "login-failed", address: "203.0.113.7" }))).toBe("Verwaltung: Anmeldung fehlgeschlagen von 203.0.113.7.");
  });

  it("escapes quotes and backslashes in a device name, so it cannot end the quotation", () => {
    expect(eventLogLine(event({ action: "device-renamed", detail: { name: 'Pi"xel' } }))).toBe('Verwaltung: Gerät "Pi\\"xel" umbenannt von 192.168.1.20.');
    expect(eventLogLine(event({ action: "device-renamed", detail: { name: 'a\\" gesperrt von 1.1.1.1 \\' } }))).toBe(
      'Verwaltung: Gerät "a\\\\\\" gesperrt von 1.1.1.1 \\\\" umbenannt von 192.168.1.20.',
    );
  });

  it("names the device and the way it was changed", () => {
    expect(eventLogLine(event({ action: "device-locked", detail: { name: "Pixel" } }))).toBe('Verwaltung: Gerät "Pixel" gesperrt von 192.168.1.20.');
    expect(eventLogLine(event({ action: "device-removed" }))).toBe("Verwaltung: Gerät entfernt von 192.168.1.20.");
  });

  it("says the command line instead of an address for the CLI", () => {
    expect(eventLogLine(event({ action: "password-reset", via: "cli", address: "cli" }))).toBe("Verwaltung: Passwort zurückgesetzt über die Kommandozeile.");
  });

  it("names the role of a pairing code and the result of a restore", () => {
    expect(eventLogLine(event({ action: "code-issued", detail: { role: "phone" } }))).toBe("Verwaltung: Kopplungscode für phone erstellt von 192.168.1.20.");
    expect(eventLogLine(event({ action: "restore", detail: { result: "ok" } }))).toContain("abgeschlossen");
    expect(eventLogLine(event({ action: "restore", detail: { result: "error" } }))).toContain("fehlgeschlagen");
  });

  it("names the versions of an update, and the phase in which it failed", () => {
    const update = { from: "0.32.0", to: "0.33.0" };
    expect(eventLogLine(event({ action: "update-requested", detail: update, via: "cli", address: "cli" }))).toBe("Verwaltung: Update von 0.32.0 auf 0.33.0 angefordert über die Kommandozeile.");
    expect(eventLogLine(event({ action: "update-completed", detail: update }))).toBe("Verwaltung: Update von 0.32.0 auf 0.33.0 abgeschlossen von 192.168.1.20.");
    expect(eventLogLine(event({ action: "update-rolled-back", detail: update }))).toBe("Verwaltung: Update von 0.32.0 auf 0.33.0 zurückgerollt von 192.168.1.20.");
    expect(eventLogLine(event({ action: "update-failed", detail: { ...update, phase: "backup" }, via: "cli", address: "cli" }))).toBe(
      "Verwaltung: Update von 0.32.0 auf 0.33.0 fehlgeschlagen (Phase backup) über die Kommandozeile.",
    );
    expect(eventLogLine(event({ action: "update-failed" }))).toBe("Verwaltung: Update fehlgeschlagen von 192.168.1.20.");
  });

  it.each(ADMIN_ACTIONS)("has one German line for %s without line breaks", (action) => {
    const line = eventLogLine(event({ action, detail: { name: "Pixel", role: "phone", result: "ok", from: "0.32.0", to: "0.33.0", phase: "backup" } }));

    expect(line).toMatch(/^Verwaltung: .+\.$/);
    expect(line).not.toMatch(/[\r\n]/);
  });
});
