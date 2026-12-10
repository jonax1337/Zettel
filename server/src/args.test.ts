import { describe, expect, it } from "vitest";
import { DEFAULT_ADMIN_PORT } from "./admin";
import { DEFAULT_LISTEN, DEFAULT_PORT, parseCommand, USAGE } from "./args";

describe("parseCommand", () => {
  it("serves HTTPS on all interfaces, port 8420 and the control channel on 8421 by default", () => {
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
      adminFromAnywhere: false,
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
      adminFromAnywhere: false,
    });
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

  it("pairs a phone unless told otherwise", () => {
    expect(parseCommand(["pair", "--data", "d"])).toEqual({ command: "pair", dataDir: "d", role: "phone" });
    expect(parseCommand(["pair", "--data", "d", "--role", "desktop"])).toEqual({ command: "pair", dataDir: "d", role: "desktop" });
    expect(() => parseCommand(["pair", "--data", "d", "--role", "admin"])).toThrow("Unbekannte Rolle: admin");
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

  it("lifts the address restriction of the administration only when told to", () => {
    expect(parseCommand(["serve", "--data", "d", "--admin-from-anywhere"])).toMatchObject({ adminFromAnywhere: true });
    expect(USAGE).toContain("--admin-from-anywhere");
  });

  it("sets the password of the administration for a data directory, and needs one", () => {
    expect(parseCommand(["admin-password", "--data", "d"])).toEqual({ command: "admin-password", dataDir: "d" });
    expect(() => parseCommand(["admin-password"])).toThrow(USAGE);
    expect(USAGE).toContain("zettel-server admin-password --data");
  });

  it("lists, makes and restores backups; a restore names its backup", () => {
    expect(parseCommand(["backups", "--data", "d"])).toEqual({ command: "backups", dataDir: "d" });
    expect(parseCommand(["backup", "--data", "d"])).toEqual({ command: "backup", dataDir: "d" });
    expect(parseCommand(["restore", "--data", "d", "--file", "auto-mon.zip"])).toEqual({ command: "restore", dataDir: "d", file: "auto-mon.zip" });
    expect(() => parseCommand(["restore", "--data", "d"])).toThrow("restore braucht --file");
  });

  it("prepares an update for a version, rolls it back and asks for the health, each with a data directory", () => {
    expect(parseCommand(["update-prepare", "--data", "d", "--to", "0.33.0"])).toEqual({ command: "update-prepare", dataDir: "d", to: "0.33.0" });
    expect(() => parseCommand(["update-prepare", "--data", "d"])).toThrow("update-prepare braucht --to");
    expect(parseCommand(["update-rollback", "--data", "d"])).toEqual({ command: "update-rollback", dataDir: "d" });
    expect(parseCommand(["health", "--data", "/data"])).toEqual({ command: "health", dataDir: "/data" });
    for (const command of ["update-prepare", "update-rollback", "health"]) {
      expect(() => parseCommand([command])).toThrow(USAGE);
      expect(USAGE).toContain(`zettel-server ${command} --data`);
    }
  });

  it("asks the control channel for an update and for the state of the run", () => {
    expect(parseCommand(["update", "--data", "d", "--to", "0.33.0"])).toMatchObject({ command: "update", dataDir: "d", to: "0.33.0" });
    expect(parseCommand(["update", "--data", "d", "--to", "0.33.0", "--feed", "server.json", "--confirm-failed"])).toMatchObject({ feed: "server.json", confirmFailed: true });
    expect(() => parseCommand(["update", "--data", "d"])).toThrow("update braucht --to");
    expect(parseCommand(["update-status", "--data", "d"])).toEqual({ command: "update-status", dataDir: "d" });
    for (const command of ["update", "update-status"]) expect(USAGE).toContain(`zettel-server ${command} --data`);
  });

  it("runs the updater without a data directory: it works on the project folder", () => {
    expect(parseCommand(["update-agent"])).toMatchObject({ command: "update-agent", project: "/projekt", handoff: false });
    expect(parseCommand(["update-agent", "--project", "/p"])).toMatchObject({ project: "/p" });
    expect(parseCommand(["update-agent", "handoff"])).toMatchObject({ handoff: true });
    expect(USAGE).toContain("zettel-server update-agent");
  });

  it("refuses a missing data directory, another command and an invalid port", () => {
    expect(() => parseCommand(["serve"])).toThrow(USAGE);
    expect(() => parseCommand(["launch", "--data", "d"])).toThrow(USAGE);
    expect(() => parseCommand(["serve", "--data", "d", "--port", "70000"])).toThrow("Ungültiger Port: 70000");
  });
});

describe("what only the Windows path used", () => {
  it("is gone from the commands and from the usage text", () => {
    for (const command of ["stop", "start", "admin"]) {
      expect(() => parseCommand([command, "--data", "d"])).toThrow(USAGE);
      expect(USAGE).not.toMatch(new RegExp(`zettel-server ${command}(?![-\\w])`));
    }
    const removedOptions = ["setup", "log"].map((kind) => `--${kind}-file`).concat("--resources");
    for (const option of removedOptions) {
      expect(() => parseCommand(["serve", "--data", "d", option, "x"])).toThrow(option);
      expect(USAGE).not.toContain(option);
    }
  });
});
