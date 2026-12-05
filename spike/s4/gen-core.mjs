// Writes core-modules.gen.ts: one static import per entry of CORE_MODULES.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const here = import.meta.dirname;
const manifest = readFileSync(resolve(here, "../../src/lib/core/manifest.ts"), "utf8");
const names = [...manifest.match(/CORE_MODULES = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const lines = names.map((n, i) => `import * as m${i} from "$lib/${n}";`);
lines.push(
  "export const CORE: Record<string, Record<string, unknown>> = {",
  ...names.map((n, i) => `  ${JSON.stringify(n)}: m${i},`),
  "};",
);
writeFileSync(resolve(here, "core-modules.gen.ts"), lines.join("\n") + "\n");
console.log(`core modules: ${names.length}`);
