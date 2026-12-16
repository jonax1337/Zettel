import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionView } from "./connection-state";

const mocks = vi.hoisted(() => ({
  known: vi.fn(),
  call: vi.fn(),
  downloadAndInstall: vi.fn(),
  relaunch: vi.fn(),
}));

vi.mock("./commands", () => ({ device: { call: mocks.call } }));
vi.mock("./connection-watch.svelte", () => ({ connectionWatch: { known: mocks.known, view: { state: "checking" } } }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({
  Update: class {
    version: string;
    body: string | null;
    downloadAndInstall = mocks.downloadAndInstall;
    constructor(metadata: { version: string; body: string | null }) {
      this.version = metadata.version;
      this.body = metadata.body;
    }
  },
}));

import { version as appVersion } from "../../../package.json";
import { checkForUpdate, currentUpdateTarget, isPrerelease, resolveUpdateChannel } from "./updater";

describe("isPrerelease", () => {
  it("detects release candidates and other pre-release tags", () => {
    expect(isPrerelease("0.23.0-rc.1")).toBe(true);
    expect(isPrerelease("1.0.0-beta")).toBe(true);
  });

  it("treats plain and build-metadata versions as stable", () => {
    expect(isPrerelease("0.23.0")).toBe(false);
    expect(isPrerelease("0.23.0+build-5")).toBe(false);
  });
});

describe("resolveUpdateChannel", () => {
  it("keeps an explicit choice regardless of the installed version", () => {
    expect(resolveUpdateChannel("stable", "0.23.0-rc.1")).toBe("stable");
    expect(resolveUpdateChannel("beta", "0.23.0")).toBe("beta");
  });

  it("defaults to stable on a stable install", () => {
    expect(resolveUpdateChannel(null, "0.23.0")).toBe("stable");
  });

  it("defaults to beta on a pre-release install", () => {
    expect(resolveUpdateChannel(null, "0.23.0-rc.1")).toBe("beta");
  });

  it("ignores unknown stored values", () => {
    expect(resolveUpdateChannel("nightly", "0.23.0")).toBe("stable");
  });
});

describe("checkForUpdate", () => {
  const found = (version: string) => ({ rid: 1, currentVersion: appVersion, version, body: "Notes", rawJson: {} });
  const channel = resolveUpdateChannel(null, appVersion);

  beforeEach(() => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    mocks.call.mockReset();
    mocks.downloadAndInstall.mockReset();
    mocks.relaunch.mockReset();
  });

  it("asks the configured channel's feed on a local app and installs what it finds", async () => {
    mocks.call.mockResolvedValue(found("9.9.9"));

    const result = await checkForUpdate({ kind: "feed" });

    expect(mocks.call).toHaveBeenCalledWith("check_for_update", { channel, version: null });
    expect(result).toMatchObject({ available: true, version: "9.9.9", notes: "Notes", notice: null });
    await (result as { install: () => Promise<void> }).install();
    expect(mocks.downloadAndInstall).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("pins the check to the server's version, and installs it", async () => {
    mocks.call.mockResolvedValue(found("9.9.9-rc.1"));

    const result = await checkForUpdate({ kind: "exact", version: "9.9.9-rc.1" });

    expect(mocks.call).toHaveBeenCalledWith("check_for_update", { channel, version: "9.9.9-rc.1" });
    expect(result).toMatchObject({ available: true, version: "9.9.9-rc.1", notice: null });
    expect((result as { install: unknown }).install).toBeTypeOf("function");
  });

  it("says that the server's version has no update yet when the feed has none", async () => {
    mocks.call.mockResolvedValue(null);

    const result = await checkForUpdate({ kind: "exact", version: "9.9.9-rc.1" });

    expect(result).toEqual({
      available: false,
      notice: "Der Zettel Server läuft mit v9.9.9-rc.1 (Vorabversion), dazu gibt es noch kein Update.",
    });
  });

  it("reports a newer feed version without a way to install it where the server holds the app at its version", async () => {
    mocks.call.mockResolvedValue(found("9.9.9"));

    const result = await checkForUpdate({ kind: "inform", reason: "Erst den Server aktualisieren." });

    expect(mocks.call).toHaveBeenCalledWith("check_for_update", { channel, version: null });
    expect(result).toMatchObject({ available: true, version: "9.9.9", install: null, notice: "Erst den Server aktualisieren." });
  });

  it("asks nothing where the app is held back, and gives the reason", async () => {
    const result = await checkForUpdate({ kind: "hold", reason: "Version des Servers unbekannt." });

    expect(mocks.call).not.toHaveBeenCalled();
    expect(result).toEqual({ available: false, notice: "Version des Servers unbekannt." });
  });

  it("finds nothing outside the desktop app", async () => {
    vi.stubGlobal("window", {});

    expect(await checkForUpdate({ kind: "feed" })).toEqual({ available: false, notice: null });
    expect(mocks.call).not.toHaveBeenCalled();
  });
});

describe("currentUpdateTarget", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.known.mockReset();
  });

  it("takes the feed on a local app without asking the connection", async () => {
    expect(await currentUpdateTarget()).toEqual({ kind: "feed" });
    expect(mocks.known).not.toHaveBeenCalled();
  });

  describe("when connected", () => {
    beforeEach(() => vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected"));

    it("waits for the server's first answer and decides by it", async () => {
      let answer!: (view: ConnectionView) => void;
      mocks.known.mockReturnValue(new Promise<ConnectionView>((resolve) => (answer = resolve)));
      const settled = vi.fn();

      const target = currentUpdateTarget().then((value) => (settled(), value));
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      answer({ state: "versionMismatch", message: "Andere Version", serverVersion: "99.0.0" });

      expect(await target).toEqual({ kind: "exact", version: "99.0.0" });
    });

    it("holds the app back where the server's version is not known", async () => {
      mocks.known.mockResolvedValue({ state: "unreachable", message: "Nicht erreichbar" });

      expect(await currentUpdateTarget()).toMatchObject({ kind: "hold" });
    });

    it("only informs where the server runs the app's own version", async () => {
      const info = { address: "https://zettel.example", name: "nas", version: appVersion, timeZone: null, deviceId: "d1" };
      mocks.known.mockResolvedValue({ state: "connected", info });

      expect(await currentUpdateTarget()).toMatchObject({ kind: "inform" });
    });
  });
});
