import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";
import { coreHostSwap } from "./server/core-host-swap.ts";

const host = process.env.TAURI_DEV_HOST;

/**
 * Three runs under Vitest: "unit" is every test of the app; "transport" runs the DB tests a second time
 * with each core call encoded and decoded like a call to the Zettel Server (src/lib/testing/transport.ts);
 * "server" tests `server/` with `$lib/host` swapped as in its bundle.
 */
async function testProjects() {
  const { coreTransportWrappers, transportTestFiles } = await import("./src/lib/testing/transport.ts");
  return [
    { extends: true, test: { name: "unit", include: ["src/**/*.{test,spec}.ts", "mobile/src/**/*.{test,spec}.ts"] } },
    {
      extends: true,
      plugins: [coreTransportWrappers(import.meta.dirname)],
      test: { name: "transport", include: transportTestFiles(import.meta.dirname), provide: { transport: true } },
    },
    {
      extends: true,
      plugins: [coreHostSwap(import.meta.dirname)],
      // Each test starts the server with real processes (node, zettel-host stand-in, every migration);
      // in the full parallel run that takes longer than Vitest's 5 s.
      test: { name: "server", include: ["server/src/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
    },
  ];
}

export default defineConfig(async () => ({
  plugins: [svelte(), tailwindcss()],
  resolve: {
    alias: {
      $lib: resolve(import.meta.dirname, "src/lib"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? { protocol: "ws", host, port: 1421 }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    projects: process.env.VITEST ? await testProjects() : undefined,
    environment: "node",
    globals: false,
    // The DST regression tests (date, skonto, follow-up) only bite in a zone with daylight saving.
    env: { TZ: "Europe/Berlin" },
  },
}));
