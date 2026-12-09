import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";
import { coreHostSwap } from "./server/core-host-swap.ts";
import { coreCallWrappers } from "./src/lib/core/wrappers.ts";

const host = process.env.TAURI_DEV_HOST;

/** Imports the core like the app and sends its calls to a server process of its own. */
const CONNECTED_TEST = "server/src/connected.test.ts";

/**
 * Four runs under Vitest: "unit" is every test of the app; "transport" runs the DB tests a second time
 * with each core call encoded and decoded like a call to the Zettel Server (src/lib/testing/transport.ts);
 * "server" tests `server/` with `$lib/host` swapped as in its bundle; "connected" runs
 * `connected.test.ts` behind the wrappers the app gets (src/lib/core/wrappers.ts).
 */
async function testProjects() {
  const { coreTransportWrappers, transportTestFiles } = await import("./src/lib/testing/transport.ts");
  const { configDefaults } = await import("vitest/config");
  return [
    { extends: true, test: { name: "unit", include: ["src/**/*.{test,spec}.ts", "mobile/src/**/*.{test,spec}.ts", "server/web/src/**/*.{test,spec}.ts"] } },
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
      test: {
        name: "server",
        include: ["server/src/**/*.test.ts"],
        exclude: [...configDefaults.exclude, CONNECTED_TEST],
        testTimeout: 30_000,
        hookTimeout: 30_000,
      },
    },
    {
      extends: true,
      plugins: [coreCallWrappers(import.meta.dirname)],
      // Builds and starts a server bundle first.
      test: { name: "connected", include: [CONNECTED_TEST], testTimeout: 30_000, hookTimeout: 120_000 },
    },
  ];
}

export default defineConfig(async () => ({
  // The core's wrappers only in the app; the tests import the core directly (projects above).
  plugins: [svelte(), tailwindcss(), ...(process.env.VITEST ? [] : [coreCallWrappers(import.meta.dirname)])],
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
