// pnpm server:dev [-- --data <dir> --port <n>]
// Builds zettel-host (debug) and the server bundle, then runs the server on server/.data (or --data).
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const here = import.meta.dirname;
const repoRoot = resolve(here, "../..");
const zettelHost = join(repoRoot, "src-tauri/target/debug", process.platform === "win32" ? "zettel-host.exe" : "zettel-host");

const cargo = spawnSync("cargo", ["build", "-p", "zettel-host", "--manifest-path", join(repoRoot, "src-tauri/Cargo.toml")], {
  stdio: "inherit",
});
if (cargo.status !== 0) process.exit(cargo.status ?? 1);

const outDir = resolve(here, "../dist");
// The pages come from `pnpm --filter zettel-server build:web`; without that build the server runs without them.
const hasWeb = existsSync(join(here, "../web/dist"));
if (!hasWeb) console.log("server/web/dist fehlt: Der Server läuft ohne Einrichtungs- und Verwaltungsseiten (pnpm --filter zettel-server build:web).");
await build(serverBuildConfig(outDir, { web: hasWeb ? "required" : "empty" }));

// Later flags win, so --data and --port given to server:dev replace these defaults. A leading "--"
// comes from `pnpm server:dev -- …`.
const extra = process.argv.slice(2);
if (extra[0] === "--") extra.shift();
const args = ["serve", "--data", resolve(here, "../.data"), "--zettel-host", zettelHost, ...extra];
const server = spawn(process.execPath, [join(outDir, BUNDLE_NAME), ...args], { stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));
