import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  openPath: vi.fn<(path: string) => Promise<void>>(async () => {}),
  revealItemInDir: vi.fn<(path: string) => Promise<void>>(async () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: mocks.openPath, revealItemInDir: mocks.revealItemInDir, openUrl: vi.fn() }));

import { useCoreTransport } from "$lib/core/transport";
import { discardServerFiles, openPreviewPdf, openStoredFile, pathOnThisComputer, revealFileOnThisComputer, revealStoredFile, writeExport } from "./download";

const SOURCES = import.meta.glob<string>(["../../**/*.ts", "../../**/*.svelte", "!../../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Modules (glob keys, relative to this file) that may call the system's opener on a path: this one and the opener itself. */
const MAY_OPEN_PATHS = ["./download.ts", "./opener.ts"];

const SERVER_PDF = "/srv/zettel/documents/Rechnungen/RE-2026-0001.pdf";
const COPY = "C:\\cache\\server-files\\1\\RE-2026-0001.pdf";

const commandsInvoked = () => mocks.invoke.mock.calls.map(([command]) => command);

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "download_server_file" || command === "download_server_preview") return COPY;
    if (command === "export_target") return "/srv/zettel/cache/exports/archiv.zip";
    return null;
  });
  mocks.openPath.mockClear();
  mocks.revealItemInDir.mockClear();
});

afterEach(() => useCoreTransport(null));

const connect = () => useCoreTransport(async () => []);

describe("with the data on this computer", () => {
  it("opens and shows a stored file where the path says, and asks no server for anything", async () => {
    await openStoredFile("C:\\Zettel\\RE-1.pdf");
    await revealStoredFile("C:\\Zettel\\RE-1.pdf");

    expect(mocks.openPath).toHaveBeenCalledWith("C:\\Zettel\\RE-1.pdf");
    expect(mocks.revealItemInDir).toHaveBeenCalledWith("C:\\Zettel\\RE-1.pdf");
    expect(commandsInvoked()).toEqual([]);
  });

  it("shows a file at the path it was given", async () => {
    await revealFileOnThisComputer("C:\\Zettel\\RE-1.pdf");

    expect(mocks.revealItemInDir).toHaveBeenCalledWith("C:\\Zettel\\RE-1.pdf");
    expect(commandsInvoked()).toEqual([]);
  });

  it("gives the mail program the path it was given", async () => {
    expect(await pathOnThisComputer("C:\\Zettel\\RE-1.pdf")).toBe("C:\\Zettel\\RE-1.pdf");
    expect(commandsInvoked()).toEqual([]);
  });

  it("opens a preview straight from its path", async () => {
    await openPreviewPdf("C:\\cache\\pdf-preview\\Vorschau-Rechnung-1.pdf");

    expect(mocks.invoke.mock.calls).toEqual([["open_pdf_preview", { path: "C:\\cache\\pdf-preview\\Vorschau-Rechnung-1.pdf" }]]);
  });

  it("writes an export to the chosen path and reaches neither the host nor the server", async () => {
    const write = vi.fn(async (_path: string) => ({ written: 3 }));

    const result = await writeExport("D:\\Ablage\\archiv.zip", "archiv.zip", write);

    expect(result).toEqual({ written: 3 });
    expect(write.mock.calls).toEqual([["D:\\Ablage\\archiv.zip"]]);
    expect(commandsInvoked()).toEqual([]);
  });
});

describe("connected to a server", () => {
  it("opens a stored file from the server's copy in the cache, not by its path on the server", async () => {
    connect();

    await openStoredFile(SERVER_PDF);

    expect(mocks.invoke.mock.calls).toEqual([["open_server_file", { path: SERVER_PDF }]]);
    expect(mocks.openPath).not.toHaveBeenCalled();
  });

  it("shows the copy in the file manager", async () => {
    connect();

    await revealStoredFile(SERVER_PDF);

    expect(mocks.invoke.mock.calls).toEqual([["reveal_server_file", { path: SERVER_PDF }]]);
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();
  });

  it("shows a downloaded copy by the app's own command, which the opener plugin's scope does not replace", async () => {
    connect();

    await revealFileOnThisComputer(COPY);

    expect(mocks.invoke.mock.calls).toEqual([["reveal_download", { path: COPY }]]);
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();
  });

  it("hands the mail program the path of the downloaded copy", async () => {
    connect();

    expect(await pathOnThisComputer(SERVER_PDF)).toBe(COPY);
    expect(mocks.invoke.mock.calls).toEqual([["download_server_file", { path: SERVER_PDF }]]);
  });

  it("downloads a preview into the preview folder first, and the viewer opens that copy", async () => {
    connect();

    await openPreviewPdf("/srv/zettel/cache/pdf-preview/Vorschau-Rechnung-1.pdf");

    expect(mocks.invoke.mock.calls).toEqual([
      ["download_server_preview", { path: "/srv/zettel/cache/pdf-preview/Vorschau-Rechnung-1.pdf" }],
      ["open_pdf_preview", { path: COPY }],
    ]);
  });

  it("opens no viewer for a preview it could not download", async () => {
    connect();
    mocks.invoke.mockRejectedValueOnce("Der Zettel Server ist nicht erreichbar.");

    await expect(openPreviewPdf("/srv/x/Vorschau-Rechnung-1.pdf")).rejects.toBe("Der Zettel Server ist nicht erreichbar.");
    expect(commandsInvoked()).toEqual(["download_server_preview"]);
  });

  it("has the server write an export where it chooses and saves that file to the chosen path", async () => {
    connect();
    const write = vi.fn(async (_path: string) => ({ written: 3 }));

    const result = await writeExport("D:\\Ablage\\archiv.zip", "archiv.zip", write);

    expect(result).toEqual({ written: 3 });
    expect(write.mock.calls).toEqual([["/srv/zettel/cache/exports/archiv.zip"]]);
    expect(mocks.invoke.mock.calls).toEqual([
      ["export_target", { filename: "archiv.zip" }],
      ["save_server_file", { path: "/srv/zettel/cache/exports/archiv.zip", target: "D:\\Ablage\\archiv.zip" }],
    ]);
  });

  it("saves nothing where the export failed", async () => {
    connect();

    await expect(writeExport("D:\\a.zip", "a.zip", async () => Promise.reject(new Error("Archiv nicht geschrieben")))).rejects.toThrow("Archiv nicht geschrieben");
    expect(commandsInvoked()).toEqual(["export_target"]);
  });
});

describe("a stored file", () => {
  it("is opened and shown only through this module, so that a connected app never hands the system a path of the server", () => {
    const opener = /import\s*\{[^}]*\b(?:openPath|revealItemInDir)\b[^}]*\}\s*from\s*["'](?:\$lib\/device\/opener|\.\/opener|@tauri-apps\/plugin-opener)["']/;
    const offenders = Object.entries(SOURCES)
      .filter(([path, source]) => opener.test(source) && !MAY_OPEN_PATHS.includes(path))
      .map(([path]) => path);

    expect(offenders).toEqual([]);
  });
});

describe("discardServerFiles", () => {
  it("asks the app to remove what it downloaded", async () => {
    await discardServerFiles();

    expect(mocks.invoke.mock.calls).toEqual([["discard_server_files"]]);
  });
});
