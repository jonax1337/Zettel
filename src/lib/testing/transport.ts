/**
 * The second Vitest run, "through the transport" (package 1.6 in docs/server-und-mobile.md): the DB
 * tests run again, and every core function they call gets its arguments and its result encoded and
 * decoded with the wire format (`core/codec.ts`), as a call to the Zettel Server would. A parameter or
 * result that would not survive the wire fails the test.
 *
 * A Vite plugin replaces the import of a core module from a test file with a wrapper module: it
 * re-exports the real module and puts `callAcrossTheWire` in front of every export that is sent,
 * decided by type (`core/exports.ts`). The core modules keep calling each other directly, as they
 * will in the server.
 *
 * The run takes the tests that replace only the database (`vi.mock` of `db/client`): a test that
 * replaces a core module itself (`vi.mock("./queries")`) would put its fake behind the wrapper, where
 * it never takes effect (spike S2), so such tests stay in the first run.
 *
 * Loaded by `vite.config.ts` under Vitest only; imports are relative and name the file, because the config
 * loader knows neither the `$lib` alias nor imports without extension.
 */
import ts from "typescript";
import type { Plugin } from "vite";
import { classifyExports, createProjectProgram } from "../core/exports.ts";
import { CORE_MODULES } from "../core/manifest.ts";
import { resolveSpecifier, sourceImports } from "./imports.ts";

const WRAPPER = "\0zettel-core-transport:";
const TEST_FILE = /\.test\.ts$/;
const MOCK_PATTERN = /\bvi\.(?:mock|doMock)\(\s*["']([^"']+)["']/g;
const DB_CLIENT = "/src/lib/db/client";

const slashes = (path: string) => path.replace(/\\/g, "/");
const coreModuleIds = () => new Set(CORE_MODULES.map((m) => `/src/lib/${m}`));

/** What a test file replaces with `vi.mock`, and which core modules it imports, as `/src/…` ids without extension. */
export function testFileUse(path: string, source: string): { mocked: string[]; imported: string[] } {
  return {
    mocked: [...source.matchAll(MOCK_PATTERN)].map((match) => resolveSpecifier(path, match[1])),
    imported: sourceImports(path, source)
      .filter((entry) => !entry.typeOnly)
      .map((entry) => entry.resolved),
  };
}

/** Whether a test belongs in the run through the transport: it replaces the database and no core module, and calls the core. */
export function runsThroughTransport(path: string, source: string): boolean {
  const core = coreModuleIds();
  const { mocked, imported } = testFileUse(path, source);
  return mocked.includes(DB_CLIENT) && !mocked.some((id) => core.has(id)) && imported.some((id) => core.has(id));
}

/** The test files of the run through the transport, relative to `root` (the repository). */
export function transportTestFiles(root: string): string[] {
  const base = slashes(root);
  return ts.sys
    .readDirectory(`${base}/src`, [".ts"], undefined, ["**/*.test.ts"])
    .map(slashes)
    .map((file) => file.slice(base.length))
    .filter((path) => TEST_FILE.test(path) && runsThroughTransport(path, ts.sys.readFile(base + path) ?? ""))
    .sort()
    .map((path) => path.slice(1));
}

/** The plugin that puts the wrappers between the test files and the core modules. */
export function coreTransportWrappers(root: string): Plugin {
  const base = slashes(root);
  const coreFiles = new Map<string, string>(CORE_MODULES.map((m) => [`${base}/src/lib/${m}.ts`, m]));
  const callModule = `${base}/src/lib/testing/transport-call.ts`;
  let program: ts.Program | null = null;
  const sentExports = (file: string) => {
    program ??= createProjectProgram([...coreFiles.keys()]);
    return classifyExports(program, file).sent;
  };

  return {
    name: "zettel-core-transport",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || importer.startsWith(WRAPPER) || !TEST_FILE.test(importer.split("?")[0])) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.id.includes("?") || !coreFiles.has(resolved.id)) return null;
      return WRAPPER + resolved.id;
    },
    load(id) {
      if (!id.startsWith(WRAPPER)) return null;
      const file = id.slice(WRAPPER.length);
      const real = JSON.stringify(file);
      return [
        `import * as real from ${real};`,
        `import { sentAcrossTheWire } from ${JSON.stringify(callModule)};`,
        `export * from ${real};`,
        ...sentExports(file).map((name) => `export const ${name} = sentAcrossTheWire(real.${name});`),
      ].join("\n");
    },
  };
}
