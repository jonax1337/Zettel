import { resolve } from "node:path";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

const here = import.meta.dirname;

/** The setup and administration pages of the Zettel Server: two entry pages on the desktop's UI kit (`src/lib`), built to static files that the server embeds. */
export default defineConfig({
  root: here,
  plugins: [svelte(), tailwindcss()],
  resolve: { alias: { $lib: resolve(here, "../../src/lib") } },
  build: {
    outDir: resolve(here, "dist"),
    emptyOutDir: true,
    // Every asset is a file of its own: the strict CSP of the pages allows no inline script or style, and data: only for images.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: { input: { setup: resolve(here, "setup.html"), admin: resolve(here, "admin.html") } },
  },
  server: {
    port: 1440,
    strictPort: true,
    // A real server (`pnpm server:dev`) behind the dev server; `pnpm --filter zettel-server mock:web` serves the mock API instead.
    proxy: { "/api": { target: process.env.ZETTEL_WEB_API ?? "https://127.0.0.1:8420", secure: false } },
  },
});
