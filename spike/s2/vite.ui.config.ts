import { defineConfig, mergeConfig } from "vite";
import base from "../../vite.config";
import { coreWrappers } from "./vite-plugin-core";

export default defineConfig(async (env) =>
  mergeConfig(await (base as (e: typeof env) => Promise<object>)(env), {
    plugins: [coreWrappers("ui")],
    server: { port: 1430, strictPort: true, proxy: { "/rpc": "http://127.0.0.1:8787" } },
  }),
);
