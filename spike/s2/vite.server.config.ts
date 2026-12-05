import { defineConfig } from "vite";
import { resolve } from "node:path";
import { coreWrappers } from "./vite-plugin-core";

const root = resolve(import.meta.dirname, "../..");
const shim = resolve(import.meta.dirname, "client-shim.ts");

export default defineConfig({
  root,
  resolve: { alias: { $lib: resolve(root, "src/lib") } },
  plugins: [
    coreWrappers("server"),
    {
      name: "swap-db-client",
      enforce: "pre",
      async resolveId(source, importer, options) {
        if (!importer || !/(^|\/)client(\.ts)?$/.test(source)) return null;
        const r = await this.resolve(source, importer, { ...options, skipSelf: true });
        return r && r.id.endsWith("/src/lib/db/client.ts") ? shim : null;
      },
    },
  ],
  build: {
    ssr: resolve(import.meta.dirname, "server.ts"),
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { output: { entryFileNames: "server.mjs" } },
  },
  ssr: { noExternal: true },
});
