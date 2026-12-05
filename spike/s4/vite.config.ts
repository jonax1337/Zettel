// Spike S4: bundle the server entry with src/lib/db into one CommonJS file for a Node SEA.
import { defineConfig } from "vite";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const shim = resolve(import.meta.dirname, "host-shim.ts").replaceAll("\\", "/");

export default defineConfig({
  root,
  resolve: { alias: { $lib: resolve(root, "src/lib") } },
  plugins: [
    {
      name: "swap-host",
      enforce: "pre",
      async resolveId(source, importer, options) {
        if (!importer || !/(^|\/)host(\.ts)?$/.test(source)) return null;
        const r = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (r && r.id.endsWith("/src/lib/host.ts")) return shim;
        return null;
      },
    },
  ],
  build: {
    ssr: resolve(import.meta.dirname, "main.ts"),
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { output: { format: "cjs", entryFileNames: "server.cjs", inlineDynamicImports: true } },
  },
  ssr: { noExternal: true },
});
