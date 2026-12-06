import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob<string>(["../../**/*.ts", "../../**/*.svelte", "!../../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const importsFrom = (source: string, name: string, module: string) =>
  new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*["']${module}["']`).test(source);

/** The webview's own file dialog: what it returns is a path the webview could have made up. */
const opensDialogItself = (source: string) => importsFrom(source, "open", "\\$lib/device/dialog");
/** A place where the user picks a file of this computer: a file dialog to open one, or a drop of files on the window. */
const picksFiles = (source: string) => opensDialogItself(source) || importsFrom(source, "pickFiles?", "\\$lib/device/upload") || /\blistenForFileDrop\b/.test(source);
const uploadsFiles = (source: string) => importsFrom(source, "paths?ForCore", "\\$lib/device/upload");

/**
 * The places that pick a file without sending it to the server, and why that is right. A place that
 * hands the file to a host command belongs in none of them: it uploads (`device/upload.ts`).
 */
const STAYS_ON_THIS_COMPUTER: Record<string, string> = {
  "../../routes/parts/entity/file-drop.ts": "the listener itself; its callers pick",
  "../../routes/parts/reports/EricSendDialog.svelte": "the ELSTER certificate and its PIN never leave this computer (ERiC runs here)",
  "../components/TenantSwitcher.svelte": "data sets of this computer; connected has none",
  "../../routes/settings/BackupSection.svelte": "restoring a backup file: moves to the server with 5.6",
};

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
