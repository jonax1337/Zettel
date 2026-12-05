// Spike S2: what the generator makes of every module in src/lib/db.
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { analyze } from "./vite-plugin-core";
const dir = resolve(import.meta.dirname, "../../src/lib/db");
let wrapped = 0, sync = 0;
const syncList: string[] = [];
for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !["client.ts", "sqlite-test-db.ts", "schema.ts"].includes(f))) {
  const a = analyze(resolve(dir, f));
  wrapped += a.wrapped.length; sync += a.passthroughSync.length;
  if (a.passthroughSync.length) syncList.push(`${f}: ${a.passthroughSync.join(", ")}`);
}
console.log({ wrapped, sync });
console.log(syncList.join("\n"));
