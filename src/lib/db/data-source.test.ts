import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());
const watch = vi.hoisted(() => ({ start: vi.fn(), known: vi.fn(), requestFailed: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load } }));
vi.mock("$lib/device/connection-watch.svelte", () => ({ connectionWatch: watch }));

import { isConnected, useCoreTransport } from "$lib/core/transport";
import { select, setDbDriver } from "./client";
import { installDataSource } from "./data-source";

describe("installDataSource", () => {
  afterEach(() => {
    useCoreTransport(null);
    setDbDriver(null);
    invoke.mockReset();
    load.mockReset();
    watch.start.mockReset();
    watch.known.mockReset();
    watch.requestFailed.mockReset();
  });

  it("connected, sends core calls through Rust and installs no database driver", async () => {
    installDataSource("connected");

    expect(isConnected()).toBe(true);
    await expect(select("SELECT 1")).rejects.toThrow("Keine Datenbank verbunden.");
    expect(load).not.toHaveBeenCalled();
  });

  it("connected, starts watching the link to the server", () => {
    installDataSource("connected");

    expect(watch.start).toHaveBeenCalledOnce();
  });

  it("locally, runs the db layer on this computer's SQLite, installs no transport and never asks a server", async () => {
    invoke.mockResolvedValue("sqlite:zettel.db");
    load.mockResolvedValue({ select: vi.fn().mockResolvedValue([{ one: 1 }]) });

    installDataSource("local");

    expect(isConnected()).toBe(false);
    await expect(select("SELECT 1")).resolves.toEqual([{ one: 1 }]);
    expect(load).toHaveBeenCalledWith("sqlite:zettel.db");
    expect(watch.start).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("core_server_state");
  });
});
