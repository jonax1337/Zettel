/**
 * The Vite plugin that puts `core/transport.ts` between the app and the core (plan 5.2). Every import
 * of a core module with calls in `calls.json` from outside the core gets a wrapper module instead: it
 * re-exports the real module and passes each of those calls (the server's call table holds the same)
 * through `connectable` and each export of `LOCAL_ONLY_EXPORTS` through `localOnly`. The core modules
 * keep calling each other directly; connected, they run on the server and not here.
 *
 * Loaded by `vite.config.ts`; imports are relative and name the file, as in `testing/transport.ts`.
 */
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import type { CoreCallSet } from "./call-set.ts";
import { CORE_MODULES, LOCAL_ONLY_EXPORTS } from "./manifest.ts";

const WRAPPER = "\0zettel-core-call:";
/**
 * Importers that are no module of the app: Vite resolves a module it loads by URL against
 * `index.html` (wrapping that import would wrap a core module in itself), and packages never import
 * the core.
 */
const NOT_THE_APP = /\.html$|\/node_modules\//;

const moduleOf = (key: string) => key.slice(0, key.lastIndexOf("."));
const nameOf = (key: string) => key.slice(key.lastIndexOf(".") + 1);

/** An import whose last segment names one of `modules` (`$lib/db/queries`, `./queries.ts`); only these get resolved. */
function importOf(modules: string[]): RegExp {
  const names = new Set(modules.map((m) => m.slice(m.lastIndexOf("/") + 1)));
  return new RegExp(`(?:^|/)(?:${[...names].join("|")})(?:\\.[jt]s)?$`);
}

export function coreCallWrappers(root: string): Plugin {
  const base = root.replace(/\\/g, "/");
  const fileOf = (module: string) => `${base}/src/lib/${module}.ts`;
  const calls = JSON.parse(readFileSync(`${base}/src/lib/core/calls.json`, "utf8")) as CoreCallSet;
  const localOnly = Object.keys(LOCAL_ONLY_EXPORTS);
  const wrapped = new Map(Object.keys(calls).concat(localOnly.map(moduleOf)).map((m) => [fileOf(m), m]));
  const coreFiles = new Set(CORE_MODULES.map(fileOf));
  const transport = JSON.stringify(`${base}/src/lib/core/transport.ts`);

  return {
    name: "zettel-core-calls",
    enforce: "pre",
    // Hook filters keep every other import inside Rolldown, without a call into this plugin.
    resolveId: {
      filter: { id: importOf([...wrapped.values()]) },
      async handler(source, importer, options) {
        const from = importer?.split("?")[0];
        if (!from || from.startsWith(WRAPPER) || NOT_THE_APP.test(from) || coreFiles.has(from)) return null;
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
        const named = (name: string) => JSON.stringify(name);
        return [
          `import * as real from ${real};`,
          `import { connectable, localOnly } from ${transport};`,
          `export * from ${real};`,
          ...(calls[module] ?? []).map((name) => `export const ${name} = connectable(real, ${named(module)}, ${named(name)});`),
          ...localOnly
            .filter((key) => moduleOf(key) === module)
            .map((key) => `export const ${nameOf(key)} = localOnly(real, ${named(nameOf(key))});`),
        ].join("\n");
      },
    },
  };
}
