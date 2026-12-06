import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { coreCallSet, type CoreCallSet } from "./call-set";
import calls from "./calls.json";
import { LOCAL_ONLY_EXPORTS } from "./manifest";

const repoRoot = resolve(import.meta.dirname, "../../..");

describe("core call set", () => {
  it("lists the sent exports the app imports outside the core (update with `pnpm test -- -u call-set`)", async () => {
    await expect(`${JSON.stringify(coreCallSet(repoRoot), null, 2)}\n`).toMatchFileSnapshot("./calls.json");
  }, 120_000);

  it("sees imports from components and leaves out helpers, callbacks and what stays local", () => {
    const has = (module: string, name: string) => (calls as CoreCallSet)[module]?.calls.includes(name) ?? false;

    // Imported by routes and components, among them Svelte files.
    expect(has("db/invoices", "getInvoiceYears")).toBe(true);
    expect(has("db/queries", "listCustomers")).toBe(true);
    // Called only by core modules; listYears takes a table name into its SQL.
    expect(has("db/doc-queries", "listYears")).toBe(false);
    // Takes a callback, so it can never cross the wire.
    expect(has("sidecar/render-document", "renderDocument")).toBe(false);
    for (const local of Object.keys(LOCAL_ONLY_EXPORTS)) {
      const [module, name] = [local.slice(0, local.lastIndexOf(".")), local.slice(local.lastIndexOf(".") + 1)];
      expect(has(module, name), local).toBe(false);
    }
  });
});
