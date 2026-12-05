import { resolve } from "node:path";
import { defineConfig, type InlineConfig } from "vite";
import { coreHostSwap } from "./core-host-swap.ts";

const here = import.meta.dirname;
const repoRoot = resolve(here, "..");

export const BUNDLE_NAME = "zettel-server.cjs";

/**
 * The server as one CommonJS file with the core of `src/lib` inside (`ssr.noExternal`), for Node and
 * later as a single executable (3.7). Only Node's own modules stay outside.
 */
export function serverBuildConfig(outDir = resolve(here, "dist")): InlineConfig {
  return {
    configFile: false,
    root: repoRoot,
    logLevel: "warn",
    resolve: { alias: { $lib: resolve(repoRoot, "src/lib") } },
    plugins: [coreHostSwap(repoRoot)],
    build: {
      ssr: resolve(here, "src/main.ts"),
      outDir,
      emptyOutDir: true,
      target: "node24",
      rolldownOptions: { output: { format: "cjs", entryFileNames: BUNDLE_NAME, codeSplitting: false } },
    },
    ssr: { noExternal: true },
  };
}

export default defineConfig(serverBuildConfig());
