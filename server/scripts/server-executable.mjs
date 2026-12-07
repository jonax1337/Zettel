// The Zettel Server as one executable: a Node single executable application with the bundle inside, a copy of the
// Node that is shipped (server/.node-version). Used by package.mjs for the archive and for the Windows installer.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inject } from "postject";
import { build } from "vite";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";
import { changeSubsystem, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI } from "./pe-subsystem.ts";

const serverDir = resolve(import.meta.dirname, "..");

export const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });

/** Throws unless this is the Node the server is meant to be built with: the executable is a copy of it. */
export function requireShippedNode() {
  const shippedNode = readFileSync(join(serverDir, ".node-version"), "utf8").trim();
  if (process.version !== `v${shippedNode}`) {
    throw new Error(`Gebaut wird mit Node ${shippedNode} (server/.node-version), nicht ${process.version}: die Datei ist eine Kopie dieses Node.`);
  }
}

/** signtool of the newest Windows SDK; null when none is installed. */
function signtool() {
  const kits = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";
  if (!existsSync(kits)) return null;
  const versions = readdirSync(kits).filter((d) => /^10\./.test(d)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return [...versions.reverse(), ""].map((v) => join(kits, v, "x64", "signtool.exe")).find(existsSync) ?? null;
}

/**
 * Builds the bundle and writes the executable to `target`, using `work` for what it needs on the way. `windowed`
 * (Windows only) gives it the subsystem of a Windows application, so that no console window opens when the Task
 * Scheduler or an installer hook starts it. It prints nothing to a console then, which is why `--log-file` exists; a
 * terminal user wants the console one (the archive), which is the default.
 */
export async function buildServerExecutable({ work, target, windowed = false }) {
  if (windowed && process.platform !== "win32") throw new Error("Ein Programm ohne Konsolenfenster gibt es nur unter Windows.");
  requireShippedNode();
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  await build(serverBuildConfig(join(work, "bundle")));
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
  // Node's own signature would no longer match after the injection (spike S4).
  if (process.platform === "darwin") run("codesign", ["--remove-signature", target]);
  if (process.platform === "win32") {
    const tool = signtool();
    if (tool) run(tool, ["remove", "/s", target]);
    else console.warn("signtool fehlt (Windows SDK): die Datei behält die nun ungültige Signatur von Node.");
  }
  await inject(target, "NODE_SEA_BLOB", readFileSync(blob), {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    machoSegmentName: process.platform === "darwin" ? "NODE_SEA" : undefined,
    overwrite: true,
  });
  if (windowed) changeSubsystem(target, SUBSYSTEM_WINDOWS_CUI, SUBSYSTEM_WINDOWS_GUI);
  // Apple silicon runs no unsigned code; an ad hoc signature until there is a Developer ID.
  if (process.platform === "darwin") run("codesign", ["--sign", "-", target]);
  rmSync(work, { recursive: true, force: true });
}
