import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_ACTIONS, AdminEventLog, type AdminEvent, type EventDetail, eventLogLine, MAX_EVENTS } from "./events";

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

    const event = log.record({ action: "device-locked", detail: { name: "Pixel", role: "phone" }, address: "192.168.1.20", via: "web" }, T0);

    expect(event).toEqual({ at: "2026-12-08T12:00:00.000Z", action: "device-locked", detail: { name: "Pixel", role: "phone" }, address: "192.168.1.20", via: "web" });
    expect(stored()).toEqual({ version: 1, events: [event] });
    expect(AdminEventLog.open(file).list()).toEqual([event]);
  });

  it("gives an event without detail an empty one", () => expect(login(AdminEventLog.open(file)).detail).toEqual({}));

  it("lists the newest first and honours the limit", () => {
    const log = AdminEventLog.open(file);
    for (let i = 0; i < 5; i++) log.record({ action: "login", detail: { n: i }, address: "a", via: "web" }, T0 + i);

    expect(log.list().map((e) => e.detail.n)).toEqual([4, 3, 2, 1, 0]);
    expect(log.list(2).map((e) => e.detail.n)).toEqual([4, 3]);
    expect(log.list(0)).toEqual([]);
    expect(log.list(-3)).toEqual([]);
    expect(log.list(99)).toHaveLength(5);
  });

  it("keeps the last 200 events, in memory and in the file", () => {
    expect(MAX_EVENTS).toBe(200);
    const log = AdminEventLog.open(file);
    for (let i = 0; i < 199; i++) log.record({ action: "login", detail: { n: i }, address: "a", via: "web" }, T0 + i);
    expect(stored().events).toHaveLength(199);
    log.record({ action: "login", detail: { n: 199 }, address: "a", via: "web" }, T0 + 199);
    expect(stored().events).toHaveLength(200);
    expect(stored().events[0].detail.n).toBe(0);

    log.record({ action: "login", detail: { n: 200 }, address: "a", via: "web" }, T0 + 200);
    log.record({ action: "login", detail: { n: 201 }, address: "a", via: "web" }, T0 + 201);

    expect(stored().events).toHaveLength(200);
    expect(stored().events[0].detail.n).toBe(2);
    expect(stored().events.at(-1).detail.n).toBe(201);
    expect(log.list()).toHaveLength(200);
    expect(AdminEventLog.open(file).list()[0].detail.n).toBe(201);
  });

  it.skipIf(process.platform === "win32")("keeps the file readable by the server's user only", () => {
    login(AdminEventLog.open(file));

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("leaves no temporary file", () => {
    login(AdminEventLog.open(file));

    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  describe("the guard against secrets", () => {
    it.each(["password", "adminPassword", "newPassword", "Passwort", "token", "setupToken", "cookie", "Cookie", "csrf", "csrfToken", "secret", "sessionId", "session"])(
      "refuses a field named %s and writes nothing",
      (name) => {
        const log = AdminEventLog.open(file);

        expect(() => log.record({ action: "password-changed", detail: { [name]: "hunter2-secret-value" }, address: "a", via: "web" }, T0)).toThrow(name);

        expect(existsSync(file)).toBe(false);
        expect(log.list()).toEqual([]);
      },
    );

    it("accepts the fields the actions need", () => {
      const log = AdminEventLog.open(file);

      const details: EventDetail[] = [{ name: "Pixel" }, { role: "desktop" }, { count: 3 }, { result: "ok" }, { file: "zettel-2026.zip" }, { fields: "name,address" }];
      for (const detail of details) {
        log.record({ action: "setup-changed", detail, address: "a", via: "web" }, T0);
      }

      expect(log.list()).toHaveLength(6);
    });

    it("leaves no secret in the file after a mix of events and refused attempts", () => {
      const secrets = ["hunter2-password", "cookie-value-xyz", "csrf-token-abc", "A".repeat(43)];
      const log = AdminEventLog.open(file);
      login(log);
      log.record({ action: "password-reset", address: "cli", via: "cli" }, T0);
      for (const [name, secret] of [["password", secrets[0]], ["cookie", secrets[1]], ["csrf", secrets[2]], ["sessionId", secrets[3]]]) {
        expect(() => log.record({ action: "login", detail: { [name]: secret }, address: "a", via: "web" }, T0)).toThrow();
      }

      const text = readFileSync(file, "utf8");

      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/password"|token|cookie"|csrf/i);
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

    it("cuts a long address", () => expect(login(AdminEventLog.open(file), T0).address.length).toBeLessThanOrEqual(64));
  });

  describe("a file that cannot be read", () => {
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

  it.each(ADMIN_ACTIONS)("has one German line for %s without line breaks", (action) => {
    const line = eventLogLine(event({ action, detail: { name: "Pixel", role: "phone", result: "ok" } }));

    expect(line).toMatch(/^Verwaltung: .+\.$/);
    expect(line).not.toMatch(/[\r\n]/);
  });
});
