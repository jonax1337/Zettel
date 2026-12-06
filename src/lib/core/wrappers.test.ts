import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { coreCallWrappers } from "./wrappers";

const base = resolve(import.meta.dirname, "../../..").replace(/\\/g, "/");
const plugin = coreCallWrappers(base);
const { filter, handler: resolveId } = plugin.resolveId as unknown as {
  filter: { id: RegExp };
  handler: (this: unknown, source: string, importer: string | undefined, options: object) => Promise<string | null>;
};
const { handler: load } = plugin.load as unknown as { handler: (id: string) => string };

const file = (module: string) => `${base}/src/lib/${module}.ts`;
/** Resolves `$lib/…` as Vite would. */
const context = { resolve: async (source: string) => ({ id: file(source.replace("$lib/", "")) }) };
const wrapperOf = (module: string, importer: string) => resolveId.call(context, `$lib/${module}`, importer, {});

describe("core call wrappers", () => {
  it("wrap a core module imported by the app", async () => {
    expect(await wrapperOf("db/queries", `${base}/src/routes/Customers.svelte`)).toBe(`\0zettel-core-call:${file("db/queries")}`);
    for (const importer of ["src/lib/db/invoice-rows.ts", "src/lib/x.svelte.ts", "src/lib/x.js", "src/routes/Customers.svelte?svelte&type=script"]) {
      expect(await wrapperOf("db/queries", `${base}/${importer}`), importer).toMatch(/^\0zettel-core-call:/);
    }
  });

  it("leave the imports of core modules, of the wrapper itself and of index.html alone", async () => {
    expect(await wrapperOf("db/queries", file("db/invoices"))).toBeNull();
    expect(await wrapperOf("db/queries", `\0zettel-core-call:${file("db/queries")}`)).toBeNull();
    // Vite resolves a module it loads by URL against index.html; wrapping that wrapped the module in itself.
    expect(await wrapperOf("db/queries", `${base}/index.html`)).toBeNull();
    expect(await wrapperOf("db/queries", `${base}/node_modules/.pnpm/x/index.js`)).toBeNull();
  });

  it("only see imports that can name a core module", () => {
    expect(filter.id.test("$lib/db/queries")).toBe(true);
    expect(filter.id.test("./queries.ts")).toBe(true);
    expect(filter.id.test("E:\\z30\\src\\lib/db/queries")).toBe(true);
    expect(filter.id.test("./queries-helper")).toBe(false);
    expect(filter.id.test("svelte/store")).toBe(false);
  });

  it("send the calls, keep the local-only exports here and pass the other values on", () => {
    const queries = load(`\0zettel-core-call:${file("db/queries")}`);
    const copy = load(`\0zettel-core-call:${file("db/database-copy")}`);

    expect(queries).toContain('export const listCustomers = connectable(real, "db/queries", "listCustomers");');
    expect(copy).toContain('export const writeDatabaseCopy = localOnly(real, "writeDatabaseCopy");');
  });
});
