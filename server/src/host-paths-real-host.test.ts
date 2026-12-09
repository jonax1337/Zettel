/**
 * \`zettel-host\` checks the paths of a request itself (plan 5.13, \`src-tauri/host/src/path_rules.rs\`), whatever the
 * server checked before: these requests go to the real \`zettel-host\` straight, past \`core-host.ts\`, as a server
 * whose check let a path through would send them. The rules one by one are tested in Rust; here the process as the
 * server runs it.
 *
 * \`ZETTEL_HOST\` names the executable (\`cargo build -p zettel-host\`). Without it the tests are skipped, except in
 * CI, where a missing one fails: a wiring that rotted must not look like a pass.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostProcess, type HostLauncher } from "./zettel-host";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
}

const outside = /liegt nicht im Datenbestand des Servers/;

describe.skipIf(!HOST)("the real zettel-host, asked past the server's check", () => {
  let data: string;
  let host: HostProcess;
  const at = (...parts: string[]) => join(data, ...parts);
  const file = (...parts: string[]) => {
    const path = at(...parts);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "%PDF-1.7");
    return path;
  };

  beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), "zettel-host-paths-"));
    for (const folder of ["documents", "cache", "state"]) mkdirSync(at(folder));
    host = HostProcess.start(launcher, data);
  });

  afterEach(async () => {
    await host.stop();
    rmSync(data, { recursive: true, force: true });
  });

  it("reads nothing a device names outside the documents and the cache", async () => {
    await expect(host.call("import_expense_pdf", { srcPath: file("state", "devices.json"), vendorSlug: null })).rejects.toThrow(outside);
    await expect(host.call("add_to_inbox", { paths: [file("zettel.db")] })).rejects.toThrow(outside);

    expect(existsSync(at("documents", "Eingangsrechnungen"))).toBe(false);
    expect(existsSync(at("documents", "Eingang"))).toBe(false);
  });

  it("writes nothing there either, a document refused before any sidecar starts", async () => {
    const tokens = at("state", "devices.json");

    await expect(host.call("generate_invoice", { payload: { invoice: {}, outputPath: tokens } })).rejects.toThrow(outside);
    await expect(
      host.call("bundle_backup", { snapshotPath: at("cache", "kopie.db"), targetZip: at("state", "b.zip"), invoiceCount: null, dbSchemaVersion: 1, password: null }),
    ).rejects.toThrow(outside);

    expect(existsSync(tokens)).toBe(false);
    expect(existsSync(at("state", "b.zip"))).toBe(false);
  });

  it("writes a year archive only to the archives folder and keeps a device's hands off the backups", async () => {
    const backup = file("documents", "Backups", "auto-2026-12-07.zip");

    await expect(host.call("write_year_archive", { target: at("documents", "Jahresarchiv.zip"), texts: [], files: [] })).rejects.toThrow(/Archiv-Ordner/);
    await expect(host.call("archive_pdf_version", { path: backup, previous: null })).rejects.toThrow(/nur neue Backups anlegen/);
  });

  it("follows a link out of the documents to where it leads", async (context) => {
    file("draussen", "geheim.pdf");
    try {
      symlinkSync(at("draussen"), at("documents", "Verweis"), "junction");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EPERM") context.skip();
      throw e;
    }

    await expect(host.call("extract_text_pdf", { pdfPath: at("documents", "Verweis", "geheim.pdf") })).rejects.toThrow(outside);
  });

  it.runIf(process.platform === "win32")("reads no data stream of a file inside", async () => {
    const receipt = file("documents", "Eingang", "beleg.pdf");

    await expect(host.call("inbox_contains", { path: `${receipt}:geheim` })).rejects.toThrow(outside);
  });

  it("takes the phones' uploads from the server alone, and a device's upload for what the user picked", async () => {
    const photo = file("state", "uploads", "id", "foto.jpg");
    const uploaded = file("cache", "uploads", "id", "beleg.pdf");

    await expect(host.call("add_to_inbox", { paths: [photo] })).rejects.toThrow(outside);
    expect(await host.call("add_to_inbox", { paths: [photo] }, "server")).toEqual([at("documents", "Eingang", "foto.jpg")]);
    expect(await host.call("inbox_contains", { path: uploaded })).toBe(false);
    await expect(host.call("stage_restore", { sourceZip: uploaded, sections: null, password: null })).rejects.toThrow(/hochgeladene Datei/);
  });
});
