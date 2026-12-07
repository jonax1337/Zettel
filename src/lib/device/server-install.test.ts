import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  SERVER_SETUP_UNSUPPORTED,
  checkServerFolder,
  installServer,
  isUnsupportedSystem,
  listSetupAdapters,
  readServerSetupState,
  removeServer,
  suggestedServerFolder,
} from "./server-install";

afterEach(() => invoke.mockReset());

describe("the setup commands", () => {
  it("call the Rust commands with the arguments Rust names", async () => {
    invoke.mockResolvedValue(null);

    await listSetupAdapters();
    await suggestedServerFolder();
    await checkServerFolder("D:\\Zettel Server");
    await readServerSetupState();
    await installServer("D:\\Zettel Server", 8420);
    await removeServer();

    expect(invoke.mock.calls).toEqual([
      ["server_setup_adapters"],
      ["server_setup_default_folder"],
      ["server_setup_check_folder", { path: "D:\\Zettel Server" }],
      ["server_setup_state"],
      ["server_setup_install", { dataDir: "D:\\Zettel Server", port: 8420 }],
      ["server_setup_remove"],
    ]);
  });
});

describe("isUnsupportedSystem", () => {
  it("recognizes the answer of the commands outside Windows, as a string or an error", () => {
    expect(isUnsupportedSystem(SERVER_SETUP_UNSUPPORTED)).toBe(true);
    expect(isUnsupportedSystem(new Error(SERVER_SETUP_UNSUPPORTED))).toBe(true);
  });

  it("does not take another failure for it", () => {
    expect(isUnsupportedSystem("Der Ordner ist nicht leer.")).toBe(false);
  });
});
