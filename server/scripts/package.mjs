// node server/scripts/package.mjs --zettel-host <path> --sidecar <dir> [--out <dir>]
// The server as a release archive: one executable (Node single executable application with the
// bundle inside), zettel-host next to it, where the server looks for it, and the frozen Python
// sidecar (`sidecar/dist/zettel-sidecar`, built by sidecar/build.py) as the folder `sidecar/` beside
// zettel-host, where it looks for it. Runs with the Node that is shipped (server/.node-version);
// the executable is a copy of it.
//   Windows  zettel-server-<version>-windows-x86_64.zip
//   macOS    zettel-server-<version>-macos-arm64.tar.gz
//   Linux    zettel-server-<version>-linux-x86_64.tar.gz
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inject } from "postject";
import { build } from "vite";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const here = import.meta.dirname;
const serverDir = resolve(here, "..");
const { values } = parseArgs({ options: { "zettel-host": { type: "string" }, sidecar: { type: "string" }, out: { type: "string" } } });
if (!values["zettel-host"] || !values.sidecar) {
  throw new Error("Aufruf: node server/scripts/package.mjs --zettel-host <Pfad> --sidecar <sidecar/dist/zettel-sidecar> [--out <Verzeichnis>]");
}

const shippedNode = readFileSync(join(serverDir, ".node-version"), "utf8").trim();
if (process.version !== `v${shippedNode}`) {
  throw new Error(`Gebaut wird mit Node ${shippedNode} (server/.node-version), nicht ${process.version}: die Datei ist eine Kopie dieses Node.`);
}

const PLATFORMS = { win32: "windows", darwin: "macos", linux: "linux" };
const ARCHS = { x64: "x86_64", arm64: "arm64" };
const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);

// The PyInstaller folder as it is: on macOS and Linux it holds symbolic links that must stay links
// (relative ones, so that they still point into the copy).
const sidecarFolder = resolve(values.sidecar);
if (!existsSync(join(sidecarFolder, exe("zettel-sidecar")))) {
  throw new Error(`${sidecarFolder} enthält kein ${exe("zettel-sidecar")}: den Ordner sidecar/dist/zettel-sidecar angeben (python sidecar/build.py).`);
}

const { version } = JSON.parse(readFileSync(join(serverDir, "package.json"), "utf8"));
const name = `zettel-server-${version}-${PLATFORMS[process.platform]}-${ARCHS[process.arch]}`;
const out = resolve(values.out ?? join(serverDir, "release"));
const work = join(out, "work");
const stage = join(out, name);
rmSync(work, { recursive: true, force: true });
rmSync(stage, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(stage, { recursive: true });

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });

/** signtool of the newest Windows SDK; null when none is installed. */
function signtool() {
  const kits = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";
  if (!existsSync(kits)) return null;
  const versions = readdirSync(kits).filter((d) => /^10\./.test(d)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return [...versions.reverse(), ""].map((v) => join(kits, v, "x64", "signtool.exe")).find(existsSync) ?? null;
}

await build(serverBuildConfig(join(work, "bundle")));
const blob = join(work, "sea-prep.blob");
const seaConfig = join(work, "sea-config.json");
writeFileSync(
  seaConfig,
  JSON.stringify({ main: join(work, "bundle", BUNDLE_NAME), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }),
);
run(process.execPath, ["--experimental-sea-config", seaConfig]);

const server = join(stage, exe("zettel-server"));
copyFileSync(process.execPath, server);
chmodSync(server, 0o755);
// Node's own signature would no longer match after the injection (spike S4).
if (process.platform === "darwin") run("codesign", ["--remove-signature", server]);
if (process.platform === "win32") {
  const tool = signtool();
  if (tool) run(tool, ["remove", "/s", server]);
  else console.warn("signtool fehlt (Windows SDK): die Datei behält die nun ungültige Signatur von Node.");
}
await inject(server, "NODE_SEA_BLOB", readFileSync(blob), {
  sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  machoSegmentName: process.platform === "darwin" ? "NODE_SEA" : undefined,
  overwrite: true,
});
// Apple silicon runs no unsigned code; an ad hoc signature until there is a Developer ID.
if (process.platform === "darwin") run("codesign", ["--sign", "-", server]);

const zettelHost = join(stage, exe("zettel-host"));
copyFileSync(resolve(values["zettel-host"]), zettelHost);
chmodSync(zettelHost, 0o755);

cpSync(sidecarFolder, join(stage, "sidecar"), { recursive: true, verbatimSymlinks: true });
copyFileSync(join(here, "LIESMICH.txt"), join(stage, "LIESMICH.txt"));
copyFileSync(resolve(serverDir, "..", "LICENSE"), join(stage, "LICENSE"));

// bsdtar writes zip on Windows; a GNU tar from Git Bash earlier on the PATH does not.
const archive = join(out, process.platform === "win32" ? `${name}.zip` : `${name}.tar.gz`);
rmSync(archive, { force: true });
const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
run(tar, process.platform === "win32" ? ["-a", "-c", "-f", archive, "-C", out, name] : ["-c", "-z", "-f", archive, "-C", out, name]);
rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify({ archive, executable: server }));
