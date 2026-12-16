// node server/scripts/package.mjs --zettel-host <path> --sidecar <dir> --validator <dir> --jre <dir> [--out <dir>]
// The folder the container image is built from (server/Dockerfile), and the compose file of the release. The folder holds one
// executable (Node single executable application with the bundle inside), zettel-host next to it, where the server looks for
// it, and beside zettel-host, where it looks for them, the frozen Python sidecar (`sidecar/dist/zettel-sidecar`, built by
// sidecar/build.py) as `sidecar/`, the KoSIT validator (`tools/kosit-validator`, tools/download-validator.sh) as
// `kosit-validator/` and the jlink JRE that runs it (`tools/jre`, tools/build-jre.sh) as `jre/`, the `docker` client and the Compose plugin of the
// updater container (`docker-tools/`, pinned and checked by SHA-256, server/scripts/docker-tools.ts, with their licences in `docker-licenses/`), and `LICENSE.node` (the
// licence of the Node the executable is a copy of: the file of the Node installation, else the one of the node repository
// at that version with a pinned checksum), and the licences of the fonts the web interface embeds (Nunito and Nunito Sans,
// OFL-1.1, from src/assets/fonts). The web interface is built first (`pnpm --filter zettel-server build:web`): the
// executable embeds it and is not built without it. Runs with the Node that is shipped (server/.node-version); the executable is a
// copy of it.
// Linux only: the image is the one way the server is shipped. Output in --out (default server/release):
//   zettel-server-<version>-linux-x86_64/         the folder for `docker build -f server/Dockerfile`
//   zettel-server-<version>-docker-compose.yml    server/docker-compose.yml with the version in place of its VERSION
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeNodeLicense } from "./node-license.ts";
import { stageDockerTools } from "./docker-tools.ts";
import { buildServerExecutable, requireShippedNode } from "./server-executable.mjs";

const serverDir = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: { "zettel-host": { type: "string" }, sidecar: { type: "string" }, validator: { type: "string" }, jre: { type: "string" }, out: { type: "string" }, "update-trust": { type: "string" } },
});
const USAGE =
  "Aufruf: node server/scripts/package.mjs --zettel-host <Pfad> --sidecar <sidecar/dist/zettel-sidecar> --validator <tools/kosit-validator> --jre <tools/jre> [--out <Verzeichnis>]";
if (process.platform !== "linux") throw new Error("Das Image wird unter Linux gebaut.");
if (!values["zettel-host"] || !values.sidecar || !values.validator || !values.jre) throw new Error(USAGE);
requireShippedNode();

/**
 * The key and repository an update is checked against are the release's. Only the end-to-end test of the self-update (a local
 * registry, a throwaway key) names others, with `--update-trust <json file>` and `ZETTEL_TEST_TRUST=1`: the second is there so that
 * the option cannot be used by accident, and what is built with it is no release.
 */
function testTrust() {
  const file = values["update-trust"];
  if (file === undefined) return undefined;
  if (process.env.ZETTEL_TEST_TRUST !== "1") throw new Error("--update-trust baut kein Release: nur der End-to-End-Test des Selbst-Updates nutzt es, mit ZETTEL_TEST_TRUST=1.");
  const trust = JSON.parse(readFileSync(resolve(file), "utf8"));
  if (typeof trust?.publicKey !== "string" || typeof trust?.repository !== "string") throw new Error(`${file} braucht publicKey und repository.`);
  return { publicKey: trust.publicKey, repository: trust.repository };
}
const trust = testTrust();

const EUPL_TEXT = "EUPL-1.2.txt";
/** The licences of the fonts in the built pages (the pages carry the fonts as assets); they travel with the executable. */
const FONT_LICENSES = ["Nunito-OFL.txt", "NunitoSans-OFL.txt"];
const ARCHS = { x64: "x86_64", arm64: "arm64" };
/** The default of ZETTEL_VERSION in the compose file, where the version of the release is put in; it stands there once (an anchor serves both services). */
const COMPOSE_DEFAULT = "${ZETTEL_VERSION:-VERSION}";

/** The real folder of a --option (a link to it is followed), which must hold each of `markers`; `hint` says how to make it. */
function bundledFolder(option, markers, hint) {
  const given = resolve(values[option]);
  if (!existsSync(given)) throw new Error(`${given} gibt es nicht: ${hint}.`);
  const folder = realpathSync(given);
  const missing = markers.find((marker) => !existsSync(join(folder, marker)));
  if (missing) throw new Error(`${folder} enthält kein ${missing}: ${hint}.`);
  return folder;
}

// The PyInstaller folder as it is: it holds symbolic links that must stay links (relative ones, so that they
// still point into the copy).
const sidecarFolder = bundledFolder("sidecar", ["zettel-sidecar"], "den Ordner sidecar/dist/zettel-sidecar angeben (python sidecar/build.py)");
const validatorFolder = bundledFolder("validator", ["validator.jar", "scenarios.xml"], "den Ordner tools/kosit-validator angeben (tools/download-validator.sh)");
const jreFolder = bundledFolder("jre", [join("bin", "java")], "den Ordner tools/jre angeben (tools/build-jre.sh)");

const { version } = JSON.parse(readFileSync(join(serverDir, "package.json"), "utf8"));
const name = `zettel-server-${version}-linux-${ARCHS[process.arch]}`;
const out = resolve(values.out ?? join(serverDir, "release"));
const stage = join(out, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// The executable embeds the built pages (`virtual:zettel-web`); a stale or missing build is built here, not assumed.
execFileSync("pnpm", ["--filter", "zettel-server", "build:web"], { cwd: resolve(serverDir, ".."), stdio: "inherit" });

const server = join(stage, "zettel-server");
await buildServerExecutable({ work: join(out, "work"), target: server, trust });

const zettelHost = join(stage, "zettel-host");
copyFileSync(resolve(values["zettel-host"]), zettelHost);
chmodSync(zettelHost, 0o755);

for (const [folder, name] of [[sidecarFolder, "sidecar"], [validatorFolder, "kosit-validator"], [jreFolder, "jre"]]) {
  cpSync(folder, join(stage, name), { recursive: true, verbatimSymlinks: true });
}
// The EN 16931 Schematron inside the validator configuration is EUPL-1.2 licensed; its text travels with it.
copyFileSync(resolve(serverDir, "..", "tools", "licenses", EUPL_TEXT), join(stage, "kosit-validator", EUPL_TEXT));
await writeNodeLicense(stage, process.version.slice(1));
// The updater container runs the docker client and Compose of this folder (server/Dockerfile).
await stageDockerTools(stage, process.arch);
for (const licence of FONT_LICENSES) copyFileSync(resolve(serverDir, "..", "src", "assets", "fonts", licence), join(stage, licence));
copyFileSync(resolve(serverDir, "..", "LICENSE"), join(stage, "LICENSE"));
copyFileSync(resolve(serverDir, "..", "THIRD_PARTY_LICENSES.md"), join(stage, "THIRD_PARTY_LICENSES.md"));

const template = readFileSync(join(serverDir, "docker-compose.yml"), "utf8");
if (template.split(COMPOSE_DEFAULT).length !== 2) throw new Error(`server/docker-compose.yml muss genau einmal ${COMPOSE_DEFAULT} nennen.`);
const compose = join(out, `zettel-server-${version}-docker-compose.yml`);
writeFileSync(compose, template.replace(COMPOSE_DEFAULT, () => COMPOSE_DEFAULT.replace(":-VERSION}", `:-${version}}`)));
console.log(JSON.stringify({ stage, executable: server, compose }));
