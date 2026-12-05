// Spike S2: generated wrappers for the core modules.
//
// "ui":   imports of a core module from the UI (routes, components) resolve to a generated
//         module with the same export names; async functions go through coreCall().
// "test": the same, for imports from *.test.ts files (tests run through the transport).
// "server": no wrapping; `virtual:core-table` exposes the call table built from the manifest.
//
// TypeScript keeps resolving the real file, so types are the real ones: nothing to generate.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import type { Plugin } from "vite";
import { CORE_MODULES } from "./manifest";

type Mode = "ui" | "test" | "server";

const root = resolve(import.meta.dirname, "../..");
const libDir = resolve(root, "src/lib");
const transport = resolve(import.meta.dirname, "transport.ts");
const WRAP = "\0core-wrap:";
const TABLE = "virtual:core-table";

const coreFile = (m: string) => resolve(libDir, `${m}.ts`);
const moduleOf = new Map(CORE_MODULES.map((m) => [coreFile(m), m]));

export type ExportInfo = { wrapped: string[]; passthroughSync: string[] };

/** Export names of a core module, split into async functions (wrapped) and everything else. */
export function analyze(file: string): ExportInfo {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const wrapped: string[] = [];
  const passthroughSync: string[] = [];
  const exported = (n: ts.Node) =>
    ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const isAsync = (n: ts.FunctionLikeDeclaration) =>
    (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ||
    (!!n.type && /^Promise</.test(n.type.getText(sf)));
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && exported(st) && st.name) {
      (isAsync(st) ? wrapped : passthroughSync).push(st.name.text);
    } else if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (ts.isIdentifier(d.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          (isAsync(init) ? wrapped : passthroughSync).push(d.name.text);
        }
      }
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly && st.exportClause && ts.isNamedExports(st.exportClause)) {
      // Re-exports pass through unchanged; a re-exported async function would bypass the
      // transport, so the spike reports them.
      for (const el of st.exportClause.elements) if (!el.isTypeOnly) passthroughSync.push(`${el.name.text} (re-export)`);
    }
  }
  return { wrapped, passthroughSync };
}

export function fingerprint(): string {
  const fns = CORE_MODULES.flatMap((m) => analyze(coreFile(m)).wrapped.map((f) => `${m}.${f}`)).sort();
  const schema = /CURRENT_DB_SCHEMA_VERSION\s*=\s*(\d+)/.exec(
    readFileSync(resolve(libDir, "utils/schema-version.ts"), "utf8"),
  )?.[1];
  const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
  return createHash("sha256").update(JSON.stringify({ fns, schema, version })).digest("hex").slice(0, 16);
}

const isUiImporter = (importer: string) =>
  importer.startsWith(resolve(root, "src/routes")) ||
  importer.startsWith(resolve(root, "src/lib/components")) ||
  importer.startsWith(resolve(root, "src/App.svelte")) ||
  importer.startsWith(resolve(root, "spike/s2/harness"));

export function coreWrappers(mode: Mode): Plugin {
  return {
    name: "zettel-core-wrappers",
    enforce: "pre",
    config: () => ({ define: { __CORE_FINGERPRINT__: JSON.stringify(fingerprint()) } }),
    async resolveId(source, importer, options) {
      if (source === TABLE) return "\0" + TABLE;
      if (!importer || mode === "server" || importer.startsWith(WRAP) || source.includes("?")) return null;
      const clean = importer.split("?")[0];
      const wants = mode === "ui" ? isUiImporter(clean) : /\.test\.ts$/.test(clean);
      if (!wants) return null;
      const r = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!r || !moduleOf.has(r.id.split("?")[0])) return null;
      return WRAP + r.id.split("?")[0];
    },
    load(id) {
      if (id === "\0" + TABLE) {
        const lines: string[] = [];
        const entries: string[] = [];
        CORE_MODULES.forEach((m, i) => {
          lines.push(`import * as m${i} from ${JSON.stringify(coreFile(m))};`);
          for (const f of analyze(coreFile(m)).wrapped) entries.push(`${JSON.stringify(`${m}.${f}`)}: m${i}.${f}`);
        });
        return `${lines.join("\n")}\nexport const TABLE = {${entries.join(",\n")}};\nexport const FINGERPRINT = __CORE_FINGERPRINT__;\n`;
      }
      if (!id.startsWith(WRAP)) return null;
      const file = id.slice(WRAP.length);
      const name = moduleOf.get(file)!;
      const { wrapped } = analyze(file);
      const real = JSON.stringify(file);
      return [
        `import * as real from ${real};`,
        `import { coreCall } from ${JSON.stringify(transport)};`,
        `export * from ${real};`,
        ...wrapped.map(
          (f) => `export const ${f} = (...args) => coreCall(${JSON.stringify(`${name}.${f}`)}, real.${f}, args);`,
        ),
      ].join("\n");
    },
  };
}
