// node server/scripts/package.mjs --zettel-host <path> --sidecar <dir> --validator <dir> --jre <dir> [--out <dir>]
// node server/scripts/package.mjs --zettel-host <path> --installer <dir>
// The server as a release archive: one executable (Node single executable application with the
// bundle inside), zettel-host next to it, where the server looks for it, and beside zettel-host, where
// it looks for them, the frozen Python sidecar (`sidecar/dist/zettel-sidecar`, built by
// sidecar/build.py) as `sidecar/`, the KoSIT validator (`tools/kosit-validator`,
// tools/download-validator.sh) as `kosit-validator/` and the jlink JRE that runs it (`tools/jre`,
// tools/build-jre.sh) as `jre/`, and `LICENSE.node` (the licence of the Node the executable is a copy of: the file of the Node
// installation, else the one of the node repository at that version with a pinned checksum). Runs with the Node that is shipped (server/.node-version); the
// executable is a copy of it.
//   Windows  zettel-server-<version>-windows-x86_64.zip
//   macOS    zettel-server-<version>-macos-arm64.tar.gz
//   Linux    zettel-server-<version>-linux-x86_64.tar.gz
// On Linux it also puts server/docker-compose.yml, with the version in place of its VERSION, beside the archive
// as zettel-server-<version>-docker-compose.yml: the file for the container image of that release.
// `--installer <dir>` (Windows) makes only what the installer of the desktop app puts under `server/` (plan 6.6):
// `zettel-server.exe` as a Windows application without a console window, `zettel-host.exe` and `LICENSE.node`. Sidecar, validator
// and JRE are the installer's own resources then, which the server is given with `--resources`.
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeNodeLicense } from "./node-license.ts";
import { buildServerExecutable, requireShippedNode, run } from "./server-executable.mjs";

const here = import.meta.dirname;
const serverDir = resolve(here, "..");
const { values } = parseArgs({
  options: { "zettel-host": { type: "string" }, sidecar: { type: "string" }, validator: { type: "string" }, jre: { type: "string" }, out: { type: "string" }, installer: { type: "string" } },
});
const USAGE =
  "Aufruf: node server/scripts/package.mjs --zettel-host <Pfad> --sidecar <sidecar/dist/zettel-sidecar> --validator <tools/kosit-validator> --jre <tools/jre> [--out <Verzeichnis>]\n" +
  "        node server/scripts/package.mjs --zettel-host <Pfad> --installer <Verzeichnis>   (nur Windows)";
if (!values["zettel-host"]) throw new Error(USAGE);
requireShippedNode();
/** The licence of the Node the executable is a copy of travels with it as `LICENSE.node`, in the archive and in the installer. */
const writeLicenseOfNode = (folder) => writeNodeLicense(folder, process.version.slice(1));

/** The two executables of the `server/` folder of the Windows installer, and nothing else. */
async function packageForInstaller(folder) {
  if (process.platform !== "win32") throw new Error("--installer gibt es nur unter Windows: nur der Windows-Installer bringt den Server mit.");
  const server = join(folder, "zettel-server.exe");
  const host = join(folder, "zettel-host.exe");
  await buildServerExecutable({ work: join(folder, "work"), target: server, windowed: true });
  copyFileSync(resolve(values["zettel-host"]), host);
  await writeLicenseOfNode(folder);
  console.log(JSON.stringify({ executable: server, host }));
}

if (values.installer !== undefined) {
  await packageForInstaller(resolve(values.installer));
  process.exit(0);
}
if (!values.sidecar || !values.validator || !values.jre) throw new Error(USAGE);

const EUPL_TEXT = "EUPL-1.2.txt";
const PLATFORMS = { win32: "windows", darwin: "macos", linux: "linux" };
const ARCHS = { x64: "x86_64", arm64: "arm64" };
const COMPOSE_IMAGE = "ghcr.io/jonax1337/zettel-server:VERSION";
const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);

/** The real folder of a --option (a link to it is followed), which must hold each of `markers`; `hint` says how to make it. */
function bundledFolder(option, markers, hint) {
  const given = resolve(values[option]);
  if (!existsSync(given)) throw new Error(`${given} gibt es nicht: ${hint}.`);
  const folder = realpathSync(given);
  const missing = markers.find((marker) => !existsSync(join(folder, marker)));
  if (missing) throw new Error(`${folder} enthält kein ${missing}: ${hint}.`);
  return folder;
}

// The PyInstaller folder as it is: on macOS and Linux it holds symbolic links that must stay links
// (relative ones, so that they still point into the copy).
const sidecarFolder = bundledFolder("sidecar", [exe("zettel-sidecar")], "den Ordner sidecar/dist/zettel-sidecar angeben (python sidecar/build.py)");
const validatorFolder = bundledFolder("validator", ["validator.jar", "scenarios.xml"], "den Ordner tools/kosit-validator angeben (tools/download-validator.sh)");
const jreFolder = bundledFolder("jre", [join("bin", exe("java"))], "den Ordner tools/jre angeben (tools/build-jre.sh)");

const { version } = JSON.parse(readFileSync(join(serverDir, "package.json"), "utf8"));
const name = `zettel-server-${version}-${PLATFORMS[process.platform]}-${ARCHS[process.arch]}`;
const out = resolve(values.out ?? join(serverDir, "release"));
const stage = join(out, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const server = join(stage, exe("zettel-server"));
await buildServerExecutable({ work: join(out, "work"), target: server });

const zettelHost = join(stage, exe("zettel-host"));
copyFileSync(resolve(values["zettel-host"]), zettelHost);
chmodSync(zettelHost, 0o755);

for (const [folder, name] of [[sidecarFolder, "sidecar"], [validatorFolder, "kosit-validator"], [jreFolder, "jre"]]) {
  cpSync(folder, join(stage, name), { recursive: true, verbatimSymlinks: true });
}
// The EN 16931 Schematron inside the validator configuration is EUPL-1.2 licensed; its text travels with it.
copyFileSync(resolve(serverDir, "..", "tools", "licenses", EUPL_TEXT), join(stage, "kosit-validator", EUPL_TEXT));
copyFileSync(join(here, "LIESMICH.txt"), join(stage, "LIESMICH.txt"));
await writeLicenseOfNode(stage);
copyFileSync(resolve(serverDir, "..", "LICENSE"), join(stage, "LICENSE"));
copyFileSync(resolve(serverDir, "..", "THIRD_PARTY_LICENSES.md"), join(stage, "THIRD_PARTY_LICENSES.md"));

// bsdtar writes zip on Windows; a GNU tar from Git Bash earlier on the PATH does not.
const archive = join(out, process.platform === "win32" ? `${name}.zip` : `${name}.tar.gz`);
rmSync(archive, { force: true });
const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
run(tar, process.platform === "win32" ? ["-a", "-c", "-f", archive, "-C", out, name] : ["-c", "-z", "-f", archive, "-C", out, name]);

let compose = null;
if (process.platform === "linux") {
  const template = readFileSync(join(serverDir, "docker-compose.yml"), "utf8");
  if (template.split(COMPOSE_IMAGE).length !== 2) throw new Error(`server/docker-compose.yml muss genau einmal ${COMPOSE_IMAGE} nennen.`);
  compose = join(out, `zettel-server-${version}-docker-compose.yml`);
  writeFileSync(compose, template.replace(COMPOSE_IMAGE, () => COMPOSE_IMAGE.replace("VERSION", version)));
}
console.log(JSON.stringify({ archive, executable: server, compose }));
