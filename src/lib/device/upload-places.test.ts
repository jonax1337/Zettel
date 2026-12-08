import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob<string>(["../../**/*.ts", "../../**/*.svelte", "!../../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The file dialog of the webview, however it is reached: its module or the plugin, by alias or relative path. */
const DIALOG_MODULE = String.raw`["'](?:\$lib/device/dialog|(?:\.{1,2}/)+(?:[\w-]+/)*dialog|@tauri-apps/plugin-dialog)["']`;
const OPEN_DIALOG = [
  String.raw`import\s*\{[^}]*\bopen\b[^}]*\}\s*from\s*${DIALOG_MODULE}`,
  String.raw`import\s*\*\s*as\s+\w+\s+from\s*${DIALOG_MODULE}`,
  String.raw`export\s*\{[^}]*\bopen\b[^}]*\}\s*from\s*${DIALOG_MODULE}`,
  String.raw`export\s*\*\s*from\s*${DIALOG_MODULE}`,
].map((pattern) => new RegExp(pattern));

const importsFrom = (source: string, name: string, module: string) =>
  new RegExp(String.raw`import\s*\{[^}]*\b${name}\b[^}]*\}\s*from\s*["']${module}["']`).test(source);

/** The webview's own file dialog: what it returns is a path the webview could have made up. */
const opensDialogItself = (source: string) => OPEN_DIALOG.some((pattern) => pattern.test(source));
/** A place where the user picks a file of this computer: a file dialog to open one, or a drop of files on the window. */
const picksFiles = (source: string) =>
  opensDialogItself(source) || importsFrom(source, "pickFiles?", "\\$lib/device/upload") || /\b(?:listenForFileDrop|onDragDropEvent)\b/.test(source);
/** `keptLogo` uploads the logo when connected, like `pathForCore`. */
const uploadsFiles = (source: string) => importsFrom(source, "(?:paths?ForCore|keptLogo)", "\\$lib/device/upload");

/**
 * The places that pick a file without sending it to the server, and why that is right. A place that
 * hands the file to a host command belongs in none of them: it uploads (`device/upload.ts`).
 */
const STAYS_ON_THIS_COMPUTER: Record<string, string> = {
  "./dialog.ts": "the dialog's own module",
  "../../routes/parts/entity/file-drop.ts": "the listener itself; its callers pick",
  "../../routes/parts/reports/EricSendDialog.svelte": "the ELSTER certificate and its PIN never leave this computer (ERiC runs here)",
  "../../routes/settings/BackupSection.svelte": "restoring a backup file: moves to the server with 5.6",
  "../../routes/settings/server-setup/FolderStep.svelte": "the data folder of the server on this PC, a folder and no file: Rust judges it (server_setup_check_folder) before anything is created there",
};

describe("how a place that picks a file is recognised", () => {
  it.each([
    'import { open } from "$lib/device/dialog";',
    'import { open as openDialog, save } from "$lib/device/dialog";',
    'import { open } from "./dialog";',
    'import { open } from "../device/dialog";',
    'import * as dialog from "$lib/device/dialog";',
    'import { open } from "@tauri-apps/plugin-dialog";',
    'export { open } from "$lib/device/dialog";',
    'export * from "./dialog";',
  ])("%s opens the dialog itself", (source) => {
    expect(opensDialogItself(source)).toBe(true);
  });

  it.each(['import { save } from "$lib/device/dialog";', 'import { open } from "$lib/device/upload";', 'import { openPath } from "@tauri-apps/plugin-opener";'])(
    "%s does not",
    (source) => {
      expect(opensDialogItself(source)).toBe(false);
    },
  );

  it("also sees a drop listened for through the webview", () => {
    expect(picksFiles("getCurrentWebview().onDragDropEvent(() => {})")).toBe(true);
  });
});

describe("files of this computer", () => {
  const places = Object.entries(SOURCES).filter(([, source]) => picksFiles(source));

  it("reach a core function only through a place that uploads them", () => {
    const notUploading = places.filter(([, source]) => !uploadsFiles(source)).map(([path]) => path);

    expect(notUploading.sort()).toEqual(Object.keys(STAYS_ON_THIS_COMPUTER).sort());
    expect(places.length - notUploading.length).toBeGreaterThanOrEqual(5);
  });

  it("are picked by Rust where they are sent: a place that uploads does not open the dialog itself", () => {
    const offenders = places.filter(([, source]) => uploadsFiles(source) && opensDialogItself(source)).map(([path]) => path);

    expect(offenders).toEqual([]);
  });
});
