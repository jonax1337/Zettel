// The Zettel Server as one executable: a Node single executable application with the bundle inside, a copy of the
// Node that is shipped (server/.node-version). Used by package.mjs for the container image, so Linux only.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inject } from "postject";
import { build } from "vite";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const serverDir = resolve(import.meta.dirname, "..");

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });

/** Throws unless this is the Node the server is meant to be built with: the executable is a copy of it. */
export function requireShippedNode() {
  const shippedNode = readFileSync(join(serverDir, ".node-version"), "utf8").trim();
  if (process.version !== `v${shippedNode}`) {
    throw new Error(`Gebaut wird mit Node ${shippedNode} (server/.node-version), nicht ${process.version}: die Datei ist eine Kopie dieses Node.`);
  }
}

/**
 * Builds the bundle and writes the executable to `target`, using `work` for what it needs on the way. `trust` (the key and the
 * repository an update is checked against) is the release's unless the end-to-end test of the self-update names its own.
 */
export async function buildServerExecutable({ work, target, trust }) {
  requireShippedNode();
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  await build(serverBuildConfig(join(work, "bundle"), { web: "required", trust }));
  const blob = join(work, "sea-prep.blob");
  const seaConfig = join(work, "sea-config.json");
  writeFileSync(
    seaConfig,
    JSON.stringify({ main: join(work, "bundle", BUNDLE_NAME), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }),
  );
  run(process.execPath, ["--experimental-sea-config", seaConfig]);

  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(process.execPath, target);
  chmodSync(target, 0o755);
  await inject(target, "NODE_SEA_BLOB", readFileSync(blob), {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    overwrite: true,
  });
  rmSync(work, { recursive: true, force: true });
}
