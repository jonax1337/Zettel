/**
 * Builds the app as `pnpm build` does and walks its module graph: no module outside the core may import
 * a core module with calls directly, past its wrapper. Such an import would run its calls locally in a
 * connected app, against no database or, worse, against a local one.
 */
import { resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin } from "vite";
import { describe, expect, it } from "vitest";
import calls from "./calls.json";
import { CORE_MODULES, LOCAL_ONLY_EXPORTS } from "./manifest";
import { coreCallWrappers } from "./wrappers";

const root = resolve(import.meta.dirname, "../../..");
const base = root.replace(/\\/g, "/");
const coreFiles = new Set(CORE_MODULES.map((m) => `${base}/src/lib/${m}.ts`));
const withCalls = new Set(
  [...Object.keys(calls), ...Object.keys(LOCAL_ONLY_EXPORTS).map((key) => key.slice(0, key.lastIndexOf(".")))].map((m) => `${base}/src/lib/${m}.ts`),
);

/** Every import of a core module with calls from a module that is neither core nor wrapper. */
async function importsPastTheWrappers(plugins: Plugin[]): Promise<string[]> {
  const found: string[] = [];
  const probe: Plugin = {
    name: "probe",
    buildEnd() {
      for (const id of this.getModuleIds()) {
        if (id.startsWith("\0zettel-core-call:") || coreFiles.has(id)) continue;
        for (const imported of this.getModuleInfo(id)?.importedIds ?? []) {
          if (withCalls.has(imported)) found.push(`${id} -> ${imported}`);
        }
      }
    },
  };
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    resolve: { alias: { $lib: resolve(root, "src/lib") } },
    plugins: [svelte(), tailwindcss(), ...plugins, probe],
    build: { write: false },
  });
  return found;
}

describe("the app build", () => {
  it("imports every core module with calls through its wrapper", async () => {
    expect(await importsPastTheWrappers([coreCallWrappers(root)])).toEqual([]);
  }, 120_000);

  it("would import them directly without the wrappers (control)", async () => {
    expect((await importsPastTheWrappers([])).length).toBeGreaterThan(100);
  }, 120_000);
});
