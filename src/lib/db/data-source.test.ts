import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load } }));

import { isConnected, useCoreTransport } from "$lib/core/transport";
import { select, setDbDriver } from "./client";
import { installDataSource } from "./data-source";

describe("installDataSource", () => {
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => {
    vi.unstubAllGlobals();
    useCoreTransport(null);
    setDbDriver(null);
    invoke.mockReset();
    listen.mockReset();
    load.mockReset();
  });

  it("connected, sends core calls through Rust and installs no database driver", async () => {
    installDataSource("connected");

    expect(isConnected()).toBe(true);
    await expect(select("SELECT 1")).rejects.toThrow("Keine Datenbank verbunden.");
    expect(load).not.toHaveBeenCalled();
  });

  it("connected, follows what other devices change on the server", async () => {
    listen.mockResolvedValue(() => {});

    installDataSource("connected");

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("watch_core_server"));
  });

  it("locally, runs the db layer on this computer's SQLite and installs no transport", async () => {
    invoke.mockResolvedValue("sqlite:zettel.db");
    load.mockResolvedValue({ select: vi.fn().mockResolvedValue([{ one: 1 }]) });

    installDataSource("local");

    expect(isConnected()).toBe(false);
    await expect(select("SELECT 1")).resolves.toEqual([{ one: 1 }]);
    expect(load).toHaveBeenCalledWith("sqlite:zettel.db");
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("watch_core_server");
  });
});
