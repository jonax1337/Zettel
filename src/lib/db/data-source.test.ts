import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const watch = vi.hoisted(() => ({ start: vi.fn(), known: vi.fn(), requestFailed: vi.fn(), onConnected: vi.fn(), report: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get } }));
vi.mock("$lib/device/connection-watch.svelte", () => ({ connectionWatch: watch }));

import { encode } from "$lib/core/codec";
import { connectable, isConnected, useCoreTransport } from "$lib/core/transport";
import { NOTHING_SENT } from "$lib/device/connection-state";
import { pathForCore, useUploadGate } from "$lib/device/upload";
import { select, setDbDriver } from "./client";
import { installDataSource } from "./data-source";

describe("installDataSource", () => {
  afterEach(() => {
    useCoreTransport(null);
    useUploadGate(null);
    setDbDriver(null);
    invoke.mockReset();
    listen.mockReset();
    get.mockReset();
    watch.start.mockReset();
    watch.known.mockReset();
    watch.requestFailed.mockReset();
    watch.onConnected.mockReset();
  });

  it("connected, sends core calls through Rust and installs no database driver", async () => {
    installDataSource("connected");

    expect(isConnected()).toBe(true);
    await expect(select("SELECT 1")).rejects.toThrow("Keine Datenbank verbunden.");
    expect(get).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("open_database");
  });

  it("connected, follows what other devices change on the server while the link is usable", async () => {
    listen.mockResolvedValue(() => {});

    installDataSource("connected");

    await vi.waitFor(() => expect(watch.onConnected).toHaveBeenCalledOnce());
  });

  describe("connected, with a wrapped core write", () => {
    const createCustomer = vi.fn();
    const write = connectable({ createCustomer }, "db/queries", "createCustomer");

    it("sends nothing while the device is locked, and the error says why", async () => {
      watch.known.mockResolvedValue({ state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." });
      installDataSource("connected");

      await expect(write({ name: "Acme" })).rejects.toThrow(`${NOTHING_SENT} Diese Desktop-App ist am Zettel Server gesperrt.`);

      expect(invoke).not.toHaveBeenCalledWith("core_calls", expect.anything());
      expect(createCustomer).not.toHaveBeenCalled();
    });

    it("sends the call to Rust once the link is usable", async () => {
      watch.known.mockResolvedValue({ state: "connected", info: { address: "https://zettel.example", name: null, version: null, timeZone: null, deviceId: null } });
      invoke.mockResolvedValue([{ ok: true, value: encode(7) }]);
      installDataSource("connected");

      await expect(write({ name: "Acme" })).resolves.toBe(7);

      expect(invoke).toHaveBeenCalledWith("core_calls", { calls: [expect.objectContaining({ module: "db/queries", name: "createCustomer" })] });
      expect(createCustomer).not.toHaveBeenCalled();
    });
  });

  it("connected, sends no file to the server either while the link is not usable", async () => {
    watch.known.mockResolvedValue({ state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." });
    installDataSource("connected");

    await expect(pathForCore({ path: "C:\\Scans\\a.pdf", handle: "h1" }, "document")).rejects.toThrow(`${NOTHING_SENT} Der Zettel Server ist nicht erreichbar.`);

    expect(invoke).not.toHaveBeenCalled();
  });

  it("connected, starts watching the link to the server", () => {
    installDataSource("connected");

    expect(watch.start).toHaveBeenCalledOnce();
  });

  it("locally, runs the db layer on the database Rust opened, installs no transport and never asks a server", async () => {
    invoke.mockResolvedValue("sqlite:zettel.db");
    get.mockReturnValue({ select: vi.fn().mockResolvedValue([{ one: 1 }]) });

    installDataSource("local");

    expect(isConnected()).toBe(false);
    await expect(select("SELECT 1")).resolves.toEqual([{ one: 1 }]);
    expect(invoke).toHaveBeenCalledWith("open_database");
    expect(get).toHaveBeenCalledWith("sqlite:zettel.db");
    expect(watch.start).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("core_server_state");
    expect(listen).not.toHaveBeenCalled();
  });
});
