import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

const here = import.meta.dirname;

/**
 * The icon of both pages as a data: URL in the page itself. A file under /assets would be an SVG, which the server does
 * not serve (a document of its own that could carry script); `img-src` of the pages allows data: for images.
 */
function inlineIcon(): Plugin {
  return {
    name: "zettel-inline-icon",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html.replace(/(<link rel="icon"[^>]*\shref=")([^"]+\.svg)(")/, (_all, before: string, path: string, after: string) => {
          const svg = readFileSync(resolve(here, path), "utf8");
          return `${before}data:image/svg+xml,${encodeURIComponent(svg)}${after}`;
        }),
    },
  };
}

/** The setup and administration pages of the Zettel Server: two entry pages on the desktop's UI kit (`src/lib`), built to static files that the server embeds. */
export default defineConfig({
  root: here,
  plugins: [svelte(), tailwindcss(), inlineIcon()],
  resolve: { alias: { $lib: resolve(here, "../../src/lib") } },
  build: {
    outDir: resolve(here, "dist"),
    emptyOutDir: true,
    // Every asset is a file of its own (the strict CSP of the pages allows no inline script or style, and data: only for
    // images), except the SVGs: the server serves scripts, styles and fonts as files and never an SVG, a document of its own
    // that could carry script, so the illustrations and the logo are data: URLs of the images they are.
    assetsInlineLimit: (file: string) => file.endsWith(".svg"),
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
