// Spike S1: bundle src/lib/db for plain Node, with client.ts swapped for the node driver.
import { defineConfig } from "vite";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const shim = resolve(import.meta.dirname, "client-shim.ts");

export default defineConfig({
  root,
  resolve: { alias: { $lib: resolve(root, "src/lib") } },
  plugins: [
    {
      name: "swap-db-client",
      enforce: "pre",
      async resolveId(source, importer, options) {
        if (!importer || !/(^|\/)client(\.ts)?$/.test(source)) return null;
        const r = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (r && r.id.endsWith("/src/lib/db/client.ts")) return shim;
        return null;
      },
    },
  ],
  build: {
    ssr: resolve(import.meta.dirname, "main.ts"),
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { output: { entryFileNames: "s1.mjs" } },
  },
  ssr: { noExternal: true },
});
