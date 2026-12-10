import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { defineConfig, type InlineConfig, type Plugin } from "vite";
import { coreHostSwap } from "./core-host-swap.ts";
import { RELEASE_REPOSITORY, type UpdateTrust } from "./src/update-agent/update-trust.ts";

const here = import.meta.dirname;
const repoRoot = resolve(here, "..");

export const BUNDLE_NAME = "zettel-server.cjs";

/** `required`: the server embeds the built web app and fails without it; `empty`: it embeds none (tests that never serve a page). */
export type WebMode = "required" | "empty";

const WEB_MODULE = "virtual:zettel-web";
const WEB_DIST = resolve(here, "web/dist");
/** The built pages and the route each is served on. */
const WEB_PAGES = { "setup.html": "/setup", "admin.html": "/admin" } as const;
const WEB_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
};

type WebAsset = { type: string; body: string; immutable: boolean };

/** Route to asset: the two pages and everything in `assets/`, whose names carry a content hash (so they never change). */
function readWebAssets(dist: string): Record<string, WebAsset> {
  if (!Object.keys(WEB_PAGES).every((page) => existsSync(resolve(dist, page)))) {
    throw new Error("Zuerst pnpm --filter zettel-server build:web");
  }
  const asset = (file: string, type: string, immutable: boolean): WebAsset => ({
    type,
    body: readFileSync(file).toString("base64"),
    immutable,
  });
  const map: Record<string, WebAsset> = {};
  for (const [page, route] of Object.entries(WEB_PAGES)) {
    map[route] = asset(resolve(dist, page), "text/html; charset=utf-8", false);
  }
  for (const name of readdirSync(resolve(dist, "assets")).sort()) {
    const type = WEB_TYPES[extname(name)];
    if (type === undefined) throw new Error(`Unbekannter Dateityp in web/dist/assets: ${name}`);
    map[`/assets/${name}`] = asset(resolve(dist, "assets", name), type, true);
  }
  return map;
}

/**
 * `virtual:zettel-web`: the setup and admin pages as one map, route to `{ type, body (base64), immutable }`, read from the
 * build of `server/web` when the module is loaded (so that a build that never imports it needs no web build).
 */
export function webAssets(mode: WebMode, dist = WEB_DIST): Plugin {
  const resolved = `\0${WEB_MODULE}`;
  return {
    name: "zettel-web-assets",
    resolveId: (id) => (id === WEB_MODULE ? resolved : undefined),
    load: (id) => (id === resolved ? `export default ${JSON.stringify(mode === "empty" ? {} : readWebAssets(dist))};` : undefined),
  };
}

/**
 * What a release trusts an update to be (`update-trust.ts`): the key of the app's updater, which signs the update feed too
 * (`plugins.updater.pubkey` of tauri.conf.json), and the repository of the image on GHCR.
 */
export function releaseUpdateTrust(): UpdateTrust {
  const config = JSON.parse(readFileSync(resolve(repoRoot, "src-tauri/tauri.conf.json"), "utf8")) as { plugins: { updater: { pubkey: string } } };
  return { publicKey: config.plugins.updater.pubkey, repository: RELEASE_REPOSITORY };
}

/**
 * The server as one CommonJS file with the core of `src/lib` inside (`ssr.noExternal`), for Node and
 * later as a single executable (3.7). Only Node's own modules stay outside. `trust` is what the self-update checks an update against;
 * left out it is the release's (`releaseUpdateTrust`). Only the end-to-end test of the self-update names another, and only through
 * `package.mjs`, which refuses that unless it is told this is a test build.
 */
export function serverBuildConfig(outDir = resolve(here, "dist"), { web, trust }: { web: WebMode; trust?: UpdateTrust } = { web: "required" }): InlineConfig {
  return {
    configFile: false,
    root: repoRoot,
    logLevel: "warn",
    resolve: { alias: { $lib: resolve(repoRoot, "src/lib") } },
    define: { __ZETTEL_UPDATE_TRUST__: JSON.stringify(JSON.stringify(trust ?? releaseUpdateTrust())) },
    plugins: [coreHostSwap(repoRoot), webAssets(web)],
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
