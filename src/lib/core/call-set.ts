/**
 * Which core exports cross the wire (plan 5.1/5.2): those whose type marks them as sent
 * (`core/exports.ts`) and that a module outside the core imports. Only these get a wrapper in the app
 * (`core/wrappers.ts`) and an entry in the server's call table (`server/src/core-table.ts`); helpers
 * the core modules call among themselves stay off the wire. `LOCAL_ONLY_EXPORTS` names the few the app
 * keeps to itself. `call-set.test.ts` writes the result to `calls.json`, which both sides read.
 *
 * Runs in Node only; imports are relative and name the file, like `testing/transport.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { resolveSpecifier } from "../testing/imports.ts";
import { classifyExports, createProjectProgram } from "./exports.ts";
import { CORE_MODULES, LOCAL_ONLY_EXPORTS } from "./manifest.ts";

/**
 * Per core module the app wraps: `calls`, the exports that cross the wire, and `values`, its other
 * value exports, which the wrapper passes on as they are. Modules without calls or local-only exports
 * are left out; the app imports them unwrapped.
 */
export type CoreCallSet = Record<string, { calls: string[]; values: string[] }>;

const CORE = new Set<string>(CORE_MODULES);
const ALL = "*";
const SVELTE_SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script>/g;

/** The app's source files outside the core, as `/src/…` paths: no tests, no test tooling. */
function filesOutsideTheCore(repoRoot: string): string[] {
  return (readdirSync(resolve(repoRoot, "src"), { recursive: true }) as string[])
    .map((file) => `/src/${file.replaceAll("\\", "/")}`)
    .filter((path) => /\.(ts|svelte)$/.test(path) && !/\.test\.ts$/.test(path))
    .filter((path) => !path.startsWith("/src/lib/testing/") && !path.startsWith("/src/lib/core/"))
    .filter((path) => !CORE.has(path.replace(/^\/src\/lib\//, "").replace(/\.ts$/, "")));
}
/** The names each core module is imported with from outside the core; `*` for a namespace or dynamic import. */
function importedFromOutside(repoRoot: string): Map<string, Set<string>> {
  const imported = new Map<string, Set<string>>();
  const note = (path: string, specifier: string, names: string[]) => {
    const module = resolveSpecifier(path, specifier).replace(/^\/src\/lib\//, "");
    if (!CORE.has(module)) return;
    const set = imported.get(module) ?? new Set<string>();
    for (const name of names) set.add(name);
    imported.set(module, set);
  };
  for (const path of filesOutsideTheCore(repoRoot)) {
    const text = readFileSync(resolve(repoRoot, path.slice(1)), "utf8");
    const scripts = path.endsWith(".svelte") ? [...text.matchAll(SVELTE_SCRIPT)].map((m) => m[1]) : [text];
    for (const script of scripts) {
      const source = ts.createSourceFile(path, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
          if (!(clause?.isTypeOnly || (ts.isExportDeclaration(node) && node.isTypeOnly))) {
            const bindings = clause?.namedBindings ?? (ts.isExportDeclaration(node) ? node.exportClause : undefined);
            const names =
              bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
                ? bindings.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text)
                : bindings || ts.isExportDeclaration(node)
                  ? [ALL]
                  : [];
            note(path, node.moduleSpecifier.text, clause?.name ? [...names, "default"] : names);
          }
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) {
          note(path, node.arguments[0].text, [ALL]);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return imported;
}

export function coreCallSet(repoRoot: string): CoreCallSet {
  const moduleFile = (module: string) => resolve(repoRoot, "src/lib", `${module}.ts`);
  const program = createProjectProgram(CORE_MODULES.map(moduleFile));
  const imported = importedFromOutside(repoRoot);
  const set: CoreCallSet = {};
  for (const module of CORE_MODULES) {
    const wanted = imported.get(module) ?? new Set<string>();
    const exports = classifyExports(program, moduleFile(module));
    const localOnly = (name: string) => `${module}.${name}` in LOCAL_ONLY_EXPORTS;
    const calls = exports.sent.filter((name) => (wanted.has(ALL) || wanted.has(name)) && !localOnly(name));
    const values = [...exports.sent, ...exports.internal, ...exports.local].filter((name) => !calls.includes(name)).sort();
    if (calls.length > 0 || values.some(localOnly)) set[module] = { calls, values };
  }
  return set;
}
