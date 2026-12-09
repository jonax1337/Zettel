import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build, type InlineConfig } from "vite";
import { BUNDLE_NAME, serverBuildConfig, webAssets } from "../vite.config.ts";

/** Text that only `core-host.ts` contains: once in the bundle means one host, the server's. */
const CORE_HOST_TEXT = "zettel-host läuft nicht.";
const TAURI_CODE = /__TAURI|@tauri-apps/;

let outDir: string;

beforeEach(() => {
  outDir = mkdtempSync(join(tmpdir(), "zettel-server-bundle-"));
});

afterEach(() => {
  rmSync(outDir, { recursive: true, force: true });
});

async function bundle(config: InlineConfig): Promise<string> {
  await build(config);
  return readFileSync(join(outDir, BUNDLE_NAME), "utf8");
}

describe("server bundle", () => {
  it("holds one host, the one that talks to zettel-host, and no Tauri code", async () => {
    const code = await bundle(serverBuildConfig(outDir, { web: "empty" }));

    expect(code.split(CORE_HOST_TEXT).length - 1).toBe(1);
    expect(code).not.toMatch(TAURI_CODE);
  }, 60_000);

  it("carries the updater key and nothing else of tauri.conf.json, and no command line of the CI scripts", async () => {
    const config = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "tauri.conf.json"), "utf8"));
    const code = await bundle(serverBuildConfig(outDir, { web: "empty" }));

    expect(code).toContain(config.plugins.updater.pubkey);
    expect(code).not.toContain(config["$schema"]);
    expect(code).not.toContain("Aufruf: node .github/scripts");
  }, 60_000);

  it("would show the desktop host's Tauri code if the swap were missing (control)", async () => {
    // Without the host swap only; the web module is still resolved.
    const code = await bundle({ ...serverBuildConfig(outDir, { web: "empty" }), plugins: [webAssets("empty")] });

    expect(code).toMatch(TAURI_CODE);
  }, 60_000);
});
