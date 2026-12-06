import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { resolveFile, sourceImports } from "$lib/testing/imports";
import { browserGlobalUses, classifyExports, createProjectProgram, localExportsUsingSeams, nodeGlobalUses } from "./exports";
import { CORE_MODULES, CORE_SEAMS, NOT_CORE } from "./manifest";

const SOURCES = import.meta.glob<string>(["/src/**/*.{ts,svelte}", "!/src/**/*.test.ts", "!/src/**/*.d.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const FILES = new Set(Object.keys(SOURCES));

const fileOf = (module: string) => resolveFile(`/src/lib/${module}`, FILES);
const moduleOf = (file: string) => file.replace(/^\/src\/lib\//, "").replace(/\.ts$/, "");

const CORE_FILES = new Set(CORE_MODULES.map((m) => fileOf(m)).filter((f): f is string => f !== null));
const SEAM_FILES = new Set(CORE_SEAMS.map((m) => fileOf(m)!));

/** Wiring that may import the seams without being core: the Tauri side of the driver and the data source. */
const SEAM_INFRASTRUCTURE = new Set([
  "/src/lib/db/driver-tauri.ts",
  "/src/lib/db/data-source.ts",
  "/src/lib/db/use-data-source.ts",
]);

/** Parts of the app the core must never load: they exist only in the window or on the device. */
const FORBIDDEN_FOR_CORE = [
  /^\/src\/routes\//,
  /^\/src\/lib\/(components|ui|device)\//,
  /^\/src\/App\.svelte$/,
  /\.svelte$/,
  /\.svelte\.ts$/,
  /^@tauri-apps\//,
  /^svelte(\/|$)/,
  /^svelte-spa-router/,
  /^bits-ui/,
];

/** Runtime imports of a file, resolved to files below /src where possible. */
function runtimeImports(file: string): string[] {
  return sourceImports(file, SOURCES[file])
    .filter((entry) => !entry.typeOnly)
    .map((entry) => resolveFile(entry.resolved, FILES) ?? entry.resolved);
}

/** Everything the core loads at runtime, with one importer each; the seams are where it stops. */
function coreClosure(): Map<string, string> {
  const reachedFrom = new Map<string, string>();
  const queue = [...CORE_FILES];
  for (const file of queue) reachedFrom.set(file, "(core)");
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (SEAM_FILES.has(file) || !FILES.has(file)) continue;
    for (const imported of runtimeImports(file)) {
      if (reachedFrom.has(imported)) continue;
      reachedFrom.set(imported, file);
      if (FILES.has(imported)) queue.push(imported);
    }
  }
  return reachedFrom;
}

const ROOT = ts.sys.getCurrentDirectory();
const LIB_FILES = [...FILES].filter((f) => f.startsWith("/src/lib/") && f.endsWith(".ts"));
let program: ts.Program | null = null;
function typed(): ts.Program {
  program ??= createProjectProgram(LIB_FILES.map((f) => ROOT + f));
  return program;
}

describe("core manifest", () => {
  it("lists existing modules, sorted and without duplicates", () => {
    expect(CORE_MODULES.filter((m) => fileOf(m) === null)).toEqual([]);
    expect([...CORE_MODULES]).toEqual([...new Set(CORE_MODULES)].sort());
    expect(Object.keys(NOT_CORE).filter((m) => fileOf(m) === null)).toEqual([]);
    expect(Object.keys(NOT_CORE).filter((m) => (CORE_MODULES as readonly string[]).includes(m))).toEqual([]);
  });

  it("contains every module that reaches the database or the host", () => {
    const missing = [...FILES]
      .filter((file) => !CORE_FILES.has(file) && !SEAM_FILES.has(file) && !SEAM_INFRASTRUCTURE.has(file))
      .filter((file) => runtimeImports(file).some((imported) => SEAM_FILES.has(imported)));
    expect(missing).toEqual([]);
  });

  it("loads nothing of the interface or the device, directly or through a helper", () => {
    const offenders = [...coreClosure()]
      .filter(([file]) => FORBIDDEN_FOR_CORE.some((pattern) => pattern.test(file)))
      .map(([file, importer]) => `${importer} -> ${file}`);
    expect(offenders).toEqual([]);
  });

  it("uses no browser globals, directly or through a helper", () => {
    const files = [...coreClosure().keys()].filter((f) => f.endsWith(".ts") && FILES.has(f) && !SEAM_FILES.has(f));
    const uses = files.flatMap((f) => browserGlobalUses(typed(), ROOT + f));
    expect(uses.map((u) => `${u.file.slice(ROOT.length)}:${u.line} ${u.name}`)).toEqual([]);
  }, 60_000);

  it("has every module that combines core calls asynchronously in the list or in NOT_CORE", () => {
    const candidates = LIB_FILES.filter(
      (f) =>
        !CORE_FILES.has(f) &&
        !SEAM_FILES.has(f) &&
        !SEAM_INFRASTRUCTURE.has(f) &&
        !/^\/src\/lib\/(components|ui|device|testing|core)\//.test(f) &&
        !(moduleOf(f) in NOT_CORE),
    );
    const unplaced = candidates
      .filter((f) => runtimeImports(f).some((imported) => CORE_FILES.has(imported)))
      .filter((f) => {
        const { sent, internal } = classifyExports(typed(), ROOT + f);
        return sent.length + internal.length > 0;
      })
      .map(moduleOf);
    expect(unplaced).toEqual([]);
  }, 60_000);

  it("keeps synchronous exports used outside the core away from the database and the host", () => {
    const seams = [...SEAM_FILES].map((f) => ROOT + f);
    const outside = [...FILES].filter((f) => !CORE_FILES.has(f) && !SEAM_FILES.has(f));
    const offenders = [...CORE_FILES].flatMap((coreFile) => {
      const importers = outside.filter((f) => runtimeImports(f).includes(coreFile));
      return localExportsUsingSeams(typed(), ROOT + coreFile, seams)
        .filter((name) => importers.some((f) => new RegExp(`\\b${name}\\b`).test(SOURCES[f])))
        .map((name) => `${moduleOf(coreFile)}.${name}`);
    });
    expect(offenders).toEqual([]);
  }, 60_000);

  it("keeps exports that cannot cross the wire inside the core", () => {
    const outside = [...FILES].filter((f) => !CORE_FILES.has(f) && !SEAM_FILES.has(f));
    const offenders = [...CORE_FILES].flatMap((coreFile) => {
      const importers = outside.filter((f) => runtimeImports(f).includes(coreFile));
      return classifyExports(typed(), ROOT + coreFile)
        .internal.filter((name) => importers.some((f) => new RegExp(`\\b${name}\\b`).test(SOURCES[f])))
        .map((name) => `${moduleOf(coreFile)}.${name}`);
    });
    expect(offenders).toEqual([]);
  }, 60_000);

  it("finds a synchronous export that reaches the database", () => {
    const seams = [...SEAM_FILES].map((f) => ROOT + f);
    // Used only inside the core, so the test above lets it pass; the detection itself must see it.
    expect(localExportsUsingSeams(typed(), `${ROOT}/src/lib/sidecar/render-document.ts`, seams)).toEqual(["storePdfPath"]);
    expect(localExportsUsingSeams(typed(), `${ROOT}/src/lib/db/doc-queries.ts`, seams)).toEqual([]);
  }, 60_000);
});

/** Everything the window loads at runtime, from `src/main.ts` on, with one importer each. */
function windowClosure(): Map<string, string> {
  const reachedFrom = new Map<string, string>([["/src/main.ts", "(entry)"]]);
  const queue = ["/src/main.ts"];
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const imported of runtimeImports(file)) {
      if (reachedFrom.has(imported)) continue;
      reachedFrom.set(imported, file);
      if (FILES.has(imported)) queue.push(imported);
    }
  }
  return reachedFrom;
}

const NODE_MODULES = new Set(builtinModules);
const isNodeModule = (specifier: string) => specifier.startsWith("node:") || NODE_MODULES.has(specifier.split("/")[0]);

/** Node globals in the script of a component; components are not in the TypeScript program. */
const NODE_GLOBAL_IN_SCRIPT = /\b(?:process\s*\.|Buffer\s*\.|__dirname\b|__filename\b|require\s*\()/;
const componentScripts = (source: string) =>
  [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");

describe("the window", () => {
  it("loads no Node module, directly or through a helper", () => {
    const offenders = [...windowClosure()].filter(([file]) => isNodeModule(file)).map(([file, importer]) => `${importer} -> ${file}`);
    expect(offenders).toEqual([]);
  });

  it("uses no Node globals in its TypeScript", () => {
    const files = [...windowClosure().keys()].filter((f) => f.endsWith(".ts") && FILES.has(f));
    const program = createProjectProgram(files.map((f) => ROOT + f));
    const uses = files.flatMap((f) => nodeGlobalUses(program, ROOT + f));
    expect(uses.map((u) => `${u.file.slice(ROOT.length)}:${u.line} ${u.name}`)).toEqual([]);
  }, 60_000);

  it("uses no Node globals in its components", () => {
    const components = [...windowClosure().keys()].filter((f) => f.endsWith(".svelte") && FILES.has(f));
    expect(components.length).toBeGreaterThan(50);
    expect(components.filter((f) => NODE_GLOBAL_IN_SCRIPT.test(componentScripts(SOURCES[f])))).toEqual([]);
  });

  it("would see Node where it is used (control)", () => {
    const dir = mkdtempSync(join(tmpdir(), "zettel-node-globals-"));
    const file = join(dir, "uses-node.ts").replaceAll("\\", "/");
    writeFileSync(file, 'export const cwd = () => process.cwd();\nexport const bytes = Buffer.from("x");\nexport const local = (process: number, o: { require: number }) => process + o.require;\n');
    try {
      expect(nodeGlobalUses(createProjectProgram([file]), file).map((u) => `${u.line} ${u.name}`)).toEqual(["1 process", "2 Buffer"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(isNodeModule("node:fs") && isNodeModule("path") && !isNodeModule("svelte")).toBe(true);
    expect(NODE_GLOBAL_IN_SCRIPT.test(componentScripts('<script lang="ts">const dir = process.cwd();</script>'))).toBe(true);
    expect(NODE_GLOBAL_IN_SCRIPT.test(componentScripts("<script>let processing = true;</script><p>process.</p>"))).toBe(false);
  }, 60_000);
});

describe("what a wrapper sends", () => {
  it("is decided by the type, not the spelling", () => {
    const invoices = classifyExports(typed(), `${ROOT}/src/lib/db/invoices.ts`);
    // An alias of an async function and an arrow function without `async` are sent like any other.
    expect(invoices.sent).toEqual(expect.arrayContaining(["markSent", "issueInvoice", "getInvoiceYears"]));
    expect(invoices.internal).toEqual([]);
    const money = classifyExports(typed(), `${ROOT}/src/lib/utils/money.ts`);
    expect(money.sent).toEqual([]);
    expect(money.local.length).toBeGreaterThan(0);
  }, 60_000);

  it("keeps a function with a function among its parameters or in its result out of it", () => {
    const internal = (module: string) => classifyExports(typed(), `${ROOT}/src/lib/${module}.ts`).internal;
    // A callback parameter, a `revert` in the result, a function deep inside the result.
    expect(internal("db/doc-queries")).toEqual(["writeLineItems"]);
    expect(internal("db/recurring-expenses")).toEqual(["generateExpenseDatedAt"]);
    expect(internal("reports/ustva")).toEqual(["loadVatFigures"]);
    expect(internal("sidecar/render-document")).toEqual(["renderDocumentPdf"]);
    // A Map in the result travels; its methods do not count.
    expect(classifyExports(typed(), `${ROOT}/src/lib/db/annual-filings.ts`).sent).toContain("latestAnnualFilings");
  }, 60_000);

  it("leaves type exports out", () => {
    const { sent, local } = classifyExports(typed(), `${ROOT}/src/lib/db/client.ts`);
    expect([...sent, ...local]).not.toContain("QueryResult");
    expect(sent).toEqual(expect.arrayContaining(["select", "execute", "insert"]));
  }, 60_000);
});
