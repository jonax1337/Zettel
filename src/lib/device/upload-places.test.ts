import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob<string>(["../../**/*.ts", "../../**/*.svelte", "!../../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** A place where the user picks a file of this computer: a file dialog to open one, or a drop of files on the window. */
const picksFiles = (source: string) =>
  /import\s*\{[^}]*\bopen\b[^}]*\}\s*from\s*["']\$lib\/device\/dialog["']/.test(source) || /\blistenForFileDrop\b/.test(source);
const uploadsFiles = (source: string) => /import\s*\{[^}]*\bpaths?ForCore\b[^}]*\}\s*from\s*["']\$lib\/device\/upload["']/.test(source);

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
  it("reach a core function only through a place that uploads them", () => {
    const places = Object.entries(SOURCES).filter(([, source]) => picksFiles(source));
    const notUploading = places.filter(([, source]) => !uploadsFiles(source)).map(([path]) => path);

    expect(notUploading.sort()).toEqual(Object.keys(STAYS_ON_THIS_COMPUTER).sort());
    expect(places.length - notUploading.length).toBeGreaterThanOrEqual(5);
  });
});
