import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useCoreTransport } from "$lib/core/transport";
import { dataSetKey, isSandboxActive } from "./data-set";

afterEach(() => {
  useCoreTransport(null);
  invoke.mockReset();
});

describe("connected to a Zettel Server", () => {
  const connect = () => useCoreTransport(() => Promise.resolve([]));

  it("is on no sandbox, whatever this computer's flag says, and does not ask for it", async () => {
    invoke.mockResolvedValue(true);
    connect();

    await expect(isSandboxActive()).resolves.toBe(false);

    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps what it remembers per data set under the server, not under this computer's database", async () => {
    invoke.mockImplementation(async (command: string) => (command === "core_server_address" ? "https://zettel.example:8443/" : "sqlite:zettel.db"));
    connect();

    await expect(dataSetKey()).resolves.toBe("server:https://zettel.example:8443/");
  });

  it("keeps nothing when the pairing cannot be read", async () => {
    invoke.mockResolvedValue(null);
    connect();

    await expect(dataSetKey()).rejects.toThrow("mit keinem Zettel Server gekoppelt");
  });
});

describe("on this computer's own data", () => {
  it("keys the data set by the database the computer opens", async () => {
    invoke.mockResolvedValue("sqlite:zettel-sandbox.db");

    await expect(dataSetKey()).resolves.toBe("sqlite:zettel-sandbox.db");
    expect(invoke).toHaveBeenCalledWith("get_active_db_url");
  });

  it("reads the sandbox flag", async () => {
    invoke.mockResolvedValue(true);

    await expect(isSandboxActive()).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("is_sandbox");
  });
});
