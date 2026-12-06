import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  openPath: vi.fn<(path: string) => Promise<void>>(async () => {}),
  revealItemInDir: vi.fn<(path: string) => Promise<void>>(async () => {}),
  known: vi.fn<() => Promise<ConnectionView>>(),
  requestFailed: vi.fn<() => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("$lib/device/connection-watch.svelte", () => ({ connectionWatch: { known: mocks.known, requestFailed: mocks.requestFailed } }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: mocks.openPath, revealItemInDir: mocks.revealItemInDir, openUrl: vi.fn() }));

import { useCoreTransport } from "$lib/core/transport";
import { NOTHING_SENT, type ConnectionView } from "./connection-state";
import { discardServerFiles, openPreviewPdf, openStoredFile, pathOnThisComputer, revealFileOnThisComputer, revealStoredFile, writeExport } from "./download";

const SOURCES = import.meta.glob<string>(["../../**/*.ts", "../../**/*.svelte", "!../../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Modules (paths from the repository root) that may call the system's opener on a path: this one and the opener itself. */
const MAY_OPEN_PATHS = ["src/lib/device/download.ts", "src/lib/device/opener.ts"];
const THIS_FOLDER = "src/lib/device";
const OPENER_MODULES = ["src/lib/device/opener", "@tauri-apps/plugin-opener"];
const PATH_FUNCTIONS = ["openPath", "revealItemInDir"];

function normalize(path: string): string {
  const kept: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "..") kept.pop();
    else if (segment !== "" && segment !== ".") kept.push(segment);
  }
  return kept.join("/");
}

/** What a module specifier names, as a path from the repository root without extension, or the package name. */
function resolveSpecifier(from: string, specifier: string): string {
  const path = specifier.startsWith("$lib/") ? `src/lib/${specifier.slice(5)}` : specifier.startsWith(".") ? `${from.slice(0, from.lastIndexOf("/"))}/${specifier}` : specifier;
  return normalize(path).replace(/\.(ts|js|svelte)$/, "");
}

/** Whether `source` (the file `from`) takes the opener's path functions: named, as a namespace, re-exported or loaded dynamically. */
export function usesOpenerOnPaths(from: string, source: string): boolean {
  const statics = [...source.matchAll(/\b(?:import|export)\b([^;'"]*?)\bfrom\s*["']([^"']+)["']/g)].map(([, clause, specifier]) => ({ clause, specifier }));
  const bare = [...source.matchAll(/\bimport\s*["']([^"']+)["']/g), ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map(([, specifier]) => ({ clause: "*", specifier }));
  return [...statics, ...bare].some(
    ({ clause, specifier }) =>
      OPENER_MODULES.includes(resolveSpecifier(from, specifier)) && (clause.includes("*") || PATH_FUNCTIONS.some((name) => new RegExp(`\\b${name}\\b`).test(clause))),
  );
}

const SERVER_PDF = "/srv/zettel/documents/Rechnungen/RE-2026-0001.pdf";
const COPY = "C:\\cache\\server-files\\1\\RE-2026-0001.pdf";

const commandsInvoked = () => mocks.invoke.mock.calls.map(([command]) => command);

const CONNECTED: ConnectionView = { state: "connected", info: { address: "https://zettel.example.test", name: null, version: null, timeZone: null, deviceId: null } };

beforeEach(() => {
  mocks.known.mockReset();
  mocks.known.mockResolvedValue(CONNECTED);
  mocks.requestFailed.mockReset();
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

  it("has the watch ask the server why when a request fails, and passes the error on", async () => {
    connect();
    mocks.invoke.mockRejectedValueOnce("Der Zettel Server ist nicht erreichbar.");

    await expect(openStoredFile(SERVER_PDF)).rejects.toBe("Der Zettel Server ist nicht erreichbar.");
    expect(mocks.requestFailed).toHaveBeenCalledTimes(1);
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

describe("connected, while the link to the server is not usable", () => {
  const PROBLEMS: ConnectionView[] = [
    { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." },
    { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." },
    { state: "unpaired", message: "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln." },
    { state: "refused", message: "Der Zettel Server hat mit Fehler 404 geantwortet." },
  ];
  const ASKS: [string, () => Promise<unknown>][] = [
    ["opening a file", () => openStoredFile(SERVER_PDF)],
    ["showing a file", () => revealStoredFile(SERVER_PDF)],
    ["handing a file to the mail program", () => pathOnThisComputer(SERVER_PDF)],
    ["a preview", () => openPreviewPdf("/srv/zettel/cache/pdf-preview/Vorschau-Rechnung-1.pdf")],
    ["saving an export", () => writeExport("D:\\a.zip", "a.zip", async () => undefined)],
  ];

  it.each(PROBLEMS.flatMap((problem) => ASKS.map(([name, ask]) => [problem, name, ask] as const)))(
    "does not ask the server while the link is %j: %s",
    async (problem, _name, ask) => {
      connect();
      mocks.known.mockResolvedValue(problem);

      await expect(ask()).rejects.toThrow(`${NOTHING_SENT} ${"message" in problem ? problem.message : ""}`);

      expect(commandsInvoked()).toEqual([]);
    },
  );

  it("does not ask the watch about a request it never sent", async () => {
    connect();
    mocks.known.mockResolvedValue(PROBLEMS[0]);

    await expect(openStoredFile(SERVER_PDF)).rejects.toThrow(NOTHING_SENT);

    expect(mocks.requestFailed).not.toHaveBeenCalled();
  });

  it("waits for the first answer of the link before it asks", async () => {
    connect();
    let answer!: (view: ConnectionView) => void;
    mocks.known.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const opened = openStoredFile(SERVER_PDF);
    await Promise.resolve();
    expect(commandsInvoked()).toEqual([]);
    answer(CONNECTED);
    await opened;

    expect(commandsInvoked()).toEqual(["open_server_file"]);
  });

  it("still handles what is already on this computer", async () => {
    connect();
    mocks.known.mockResolvedValue(PROBLEMS[0]);

    await revealFileOnThisComputer(COPY);
    await discardServerFiles();

    expect(commandsInvoked()).toEqual(["reveal_download", "discard_server_files"]);
  });
});

describe("a stored file", () => {
  it("is opened and shown only through this module, so that a connected app never hands the system a path of the server", () => {
    const offenders = Object.entries(SOURCES)
      .map(([key, source]) => [normalize(`${THIS_FOLDER}/${key}`), source] as const)
      .filter(([path, source]) => usesOpenerOnPaths(path, source) && !MAY_OPEN_PATHS.includes(path))
      .map(([path]) => path);

    expect(offenders).toEqual([]);
  });

  it("recognizes every way a module can take the opener's path functions", () => {
    const from = "src/routes/invoice/Datei.svelte";
    for (const source of [
      `import { openPath } from "$lib/device/opener";`,
      `import { openUrl, revealItemInDir as show } from "../../lib/device/opener";`,
      `import {\n  openUrl,\n  openPath,\n} from "@tauri-apps/plugin-opener";`,
      `import * as opener from "$lib/device/opener";`,
      `import * as opener from "$lib/device/opener.ts";`,
      `export { openPath } from "$lib/device/opener";`,
      `export * from "@tauri-apps/plugin-opener";`,
      `const { openPath } = await import("$lib/device/opener");`,
      `import "@tauri-apps/plugin-opener";`,
    ]) {
      expect(usesOpenerOnPaths(from, source), source).toBe(true);
    }
    expect(usesOpenerOnPaths("src/lib/device/save-file.ts", `import { revealItemInDir } from "./opener";`)).toBe(true);
    for (const source of [
      `import { openUrl } from "$lib/device/opener";`,
      `import { openPath } from "$lib/device/download";`,
      `import { openPath } from "./opener";`,
      `const text = "openPath";`,
    ]) {
      expect(usesOpenerOnPaths(from, source), source).toBe(false);
    }
  });
});

describe("discardServerFiles", () => {
  it("asks the app to remove what it downloaded", async () => {
    await discardServerFiles();

    expect(mocks.invoke.mock.calls).toEqual([["discard_server_files"]]);
  });
});
