import { describe, expect, it } from "vitest";
import { DEFAULT_ADMIN_PORT } from "./admin";
import { DEFAULT_LISTEN, DEFAULT_PORT, logFileOf, parseCommand, USAGE } from "./args";

describe("parseCommand", () => {
  it("serves HTTPS on all interfaces, port 8420 and the admin page on 8421 by default", () => {
    expect(parseCommand(["serve", "--data", "/srv/zettel"])).toEqual({
      command: "serve",
      dataDir: "/srv/zettel",
      port: DEFAULT_PORT,
      adminPort: DEFAULT_ADMIN_PORT,
      transport: { kind: "tls", listen: DEFAULT_LISTEN },
      publicUrl: undefined,
      zettelHost: undefined,
      desktop: undefined,
      autoBackup: true,
    });
    expect([DEFAULT_PORT, DEFAULT_ADMIN_PORT, DEFAULT_LISTEN]).toEqual([8420, 8421, "0.0.0.0"]);
  });

  it("takes address, ports, public address and the path of zettel-host", () => {
    const args = ["serve", "--data", "d", "--listen", "192.168.1.5", "--port", "9000", "--admin-port", "9001"];
    expect(parseCommand([...args, "--public-url", "https://zettel.lan", "--zettel-host", "/opt/zh"])).toEqual({
      command: "serve",
      dataDir: "d",
      port: 9000,
      adminPort: 9001,
      transport: { kind: "tls", listen: "192.168.1.5" },
      publicUrl: "https://zettel.lan",
      zettelHost: "/opt/zh",
      desktop: undefined,
      autoBackup: true,
    });
  });

  it("takes the folder of the bundled resources and a log file", () => {
    expect(parseCommand(["serve", "--data", "d", "--resources", "/app", "--log-file", "/d/state/server.log"])).toMatchObject({
      resources: "/app",
      logFile: "/d/state/server.log",
    });
    expect(parseCommand(["serve", "--data", "d"])).toMatchObject({ resources: undefined, logFile: undefined });
  });

  it("starts the task of a server-setup.json", () => {
    expect(parseCommand(["start", "--setup-file", "s.json"])).toEqual({ command: "start", setupFile: "s.json" });
    expect(() => parseCommand(["start"])).toThrow("start braucht --setup-file");
    expect(() => parseCommand(["start", "--data", "d"])).toThrow("start braucht --setup-file");
  });

  it("takes the desktop app's database and documents together, for companion mode", () => {
    expect(parseCommand(["serve", "--data", "d", "--db", "/app/zettel.db", "--documents", "/docs/Zettel"])).toMatchObject({
      desktop: { database: "/app/zettel.db", documents: "/docs/Zettel" },
    });
    for (const one of [["--db", "/app/zettel.db"], ["--documents", "/docs/Zettel"]]) {
      expect(() => parseCommand(["serve", "--data", "d", ...one])).toThrow("--db und --documents gehören zusammen");
    }
  });

  it("behind a proxy leaves the address to the server", () => {
    expect(parseCommand(["serve", "--data", "d", "--behind-proxy"])).toMatchObject({ transport: { kind: "proxy" } });
    expect(() => parseCommand(["serve", "--data", "d", "--behind-proxy", "--listen", "0.0.0.0"])).toThrow(
      "--listen und --behind-proxy schließen sich aus",
    );
  });

  it("pairs a phone unless told otherwise and opens the admin page", () => {
    expect(parseCommand(["pair", "--data", "d"])).toEqual({ command: "pair", dataDir: "d", role: "phone" });
    expect(parseCommand(["pair", "--data", "d", "--role", "desktop"])).toEqual({ command: "pair", dataDir: "d", role: "desktop" });
    expect(() => parseCommand(["pair", "--data", "d", "--role", "admin"])).toThrow("Unbekannte Rolle: admin");
    expect(parseCommand(["admin", "--data", "d"])).toEqual({ command: "admin", dataDir: "d" });
  });

  it("lists devices, or locks or unlocks one first", () => {
    expect(parseCommand(["devices", "--data", "d"])).toEqual({ command: "devices", dataDir: "d", lock: undefined });
    expect(parseCommand(["devices", "--data", "d", "--lock", "abc"])).toEqual({ command: "devices", dataDir: "d", lock: { id: "abc", locked: true } });
    expect(parseCommand(["devices", "--data", "d", "--unlock", "abc"])).toMatchObject({ lock: { id: "abc", locked: false } });
    expect(() => parseCommand(["devices", "--data", "d", "--lock", "a", "--unlock", "b"])).toThrow("--lock und --unlock schließen sich aus.");
  });

  it("keeps an automatic backup unless told not to", () => {
    expect(parseCommand(["serve", "--data", "d"])).toMatchObject({ autoBackup: true });
    expect(parseCommand(["serve", "--data", "d", "--no-auto-backup"])).toMatchObject({ autoBackup: false });
  });

  it("lists, makes and restores backups; a restore names its backup", () => {
    expect(parseCommand(["backups", "--data", "d"])).toEqual({ command: "backups", dataDir: "d" });
    expect(parseCommand(["backup", "--data", "d"])).toEqual({ command: "backup", dataDir: "d" });
    expect(parseCommand(["restore", "--data", "d", "--file", "auto-mon.zip"])).toEqual({ command: "restore", dataDir: "d", file: "auto-mon.zip" });
    expect(() => parseCommand(["restore", "--data", "d"])).toThrow("restore braucht --file");
  });

  it("stops the server of a data directory or of a server-setup.json, not both", () => {
    expect(parseCommand(["stop", "--data", "d"])).toEqual({ command: "stop", target: { dataDir: "d" } });
    expect(parseCommand(["stop", "--setup-file", "s.json"])).toEqual({ command: "stop", target: { setupFile: "s.json" } });
    expect(() => parseCommand(["stop", "--data", "d", "--setup-file", "s.json"])).toThrow("--data und --setup-file schließen sich aus.");
    expect(() => parseCommand(["stop"])).toThrow("stop braucht --data");
  });

  it("refuses a missing data directory, another command and an invalid port", () => {
    expect(() => parseCommand(["serve"])).toThrow(USAGE);
    expect(() => parseCommand(["launch", "--data", "d"])).toThrow(USAGE);
    expect(() => parseCommand(["serve", "--data", "d", "--port", "70000"])).toThrow("Ungültiger Port: 70000");
  });
});

describe("logFileOf", () => {
  it("finds the log file of serve, also in a command line that parseCommand rejects", () => {
    expect(logFileOf(["serve", "--data", "d", "--log-file", "/var/log/z.log"])).toBe("/var/log/z.log");
    expect(logFileOf(["serve", "--log-file=/var/log/z.log", "--unbekannt", "--port", "x"])).toBe("/var/log/z.log");
    expect(() => parseCommand(["serve", "--unbekannt", "--log-file", "/var/log/z.log"])).toThrow();
  });

  it("is none without the file, without its value and for any other command", () => {
    expect(logFileOf(["serve", "--data", "d"])).toBeUndefined();
    expect(logFileOf(["serve", "--data", "d", "--log-file"])).toBeUndefined();
    expect(logFileOf(["stop", "--data", "d", "--log-file", "z.log"])).toBeUndefined();
    expect(logFileOf([])).toBeUndefined();
  });
});
