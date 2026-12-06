/**
 * The Vite plugin that puts `core/transport.ts` between the app and the core (plan 5.2). Every import
 * of a core module of `calls.json` from outside the core gets a wrapper module instead: it passes each
 * call (the server's call table holds the same) through `connectable`, each export of
 * `LOCAL_ONLY_EXPORTS` through `localOnly`, and re-exports the module's other values as they are.
 * The core modules keep calling each other directly; connected, they run on the server and not here.
 *
 * A core module may import a file outside the core that imports a core module again
 * (`db/invoices` → `db/invoice-rows.ts` → `db/doc-queries`), so a wrapper can run before its module
 * has finished. It therefore reads the module's functions at call time and re-exports the values by
 * name, which stays live; `export *` alone copies only the names present at that moment in Vitest's
 * module runner.
 *
 * Loaded by `vite.config.ts`; imports are relative and name the file, as in `testing/transport.ts`.
 */
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import type { CoreCallSet } from "./call-set.ts";
import { CORE_MODULES, LOCAL_ONLY_EXPORTS } from "./manifest.ts";

const WRAPPER = "\0zettel-core-call:";
/**
 * Importers whose imports get wrapped: the app's modules. Vite also resolves a module it loads by URL
 * against `index.html`; that is no import of the app, and wrapping it would wrap the core module itself.
 */
const SOURCE_FILE = /\.(ts|svelte)$/;

/** An import whose last segment names a core module file (`$lib/db/queries`, `./queries.ts`); only these get resolved. */
function coreSpecifier(modules: string[]): RegExp {
  const names = new Set(modules.map((m) => m.slice(m.lastIndexOf("/") + 1)));
  return new RegExp(`(?:^|/)(?:${[...names].join("|")})(?:\\.[jt]s)?$`);
}

/** The names of `LOCAL_ONLY_EXPORTS` that belong to `module`. */
const localOnlyNames = (module: string) =>
  Object.keys(LOCAL_ONLY_EXPORTS)
    .filter((key) => key.startsWith(`${module}.`))
    .map((key) => key.slice(module.length + 1));

export function coreCallWrappers(root: string): Plugin {
  const base = root.replace(/\\/g, "/");
  const calls = JSON.parse(readFileSync(`${base}/src/lib/core/calls.json`, "utf8")) as CoreCallSet;
  const fileOf = (module: string) => `${base}/src/lib/${module}.ts`;
  const coreFiles = new Set(CORE_MODULES.map(fileOf));
  const wrapped = new Map<string, string>(Object.keys(calls).map((m) => [fileOf(m), m]));
  const transport = JSON.stringify(`${base}/src/lib/core/transport.ts`);

  return {
    name: "zettel-core-calls",
    enforce: "pre",
    // Hook filters keep every other import inside Rolldown, without a call into this plugin.
    resolveId: {
      filter: { id: coreSpecifier([...wrapped.values()]) },
      async handler(source, importer, options) {
        const from = importer?.split("?")[0];
        if (!from || from.startsWith(WRAPPER) || !SOURCE_FILE.test(from) || coreFiles.has(from)) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (!resolved || resolved.id.includes("?") || !wrapped.has(resolved.id)) return null;
        return WRAPPER + resolved.id;
      },
    },
    load: {
      filter: { id: new RegExp(`^${WRAPPER}`) },
      handler(id) {
        const file = id.slice(WRAPPER.length);
        const module = wrapped.get(file)!;
        const real = JSON.stringify(file);
        const { calls: sent, values } = calls[module];
        const localOnly = localOnlyNames(module);
        const passedOn = values.filter((name) => !localOnly.includes(name));
        const call = (name: string) => `export const ${name} = connectable(real, ${JSON.stringify(module)}, ${JSON.stringify(name)});`;
        return [
          `import * as real from ${real};`,
          `import { connectable, localOnly } from ${transport};`,
          // Exports added since calls.json was written, until its test regenerates it.
          `export * from ${real};`,
          `export { ${passedOn.join(", ")} } from ${real};`,
          ...sent.map(call),
          ...localOnly.map((name) => `export const ${name} = localOnly(real, ${JSON.stringify(name)});`),
        ].join("\n");
      },
    },
  };
}
