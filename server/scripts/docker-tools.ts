import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The two programs the updater container runs (docs/server-updates.md, 3): the static `docker` command line client and the
 * Compose plugin. Both are pinned by version and SHA-256, and fetched at build time; a hash that does not match fails the
 * build. No buildx, no daemon: the updater talks to the daemon of the host through its socket.
 * A new version needs new hashes: both projects publish them, Compose as `docker-compose-linux-<arch>.sha256` in its
 * release, Docker as `<archive>.sha256` next to the archive on download.docker.com. The client comes from the archive that holds
 * the command line client only (`docker-cli_<version>.tgz`), not the one with the daemon.
 */
export const DOCKER_CLI_VERSION = "29.10.1";
export const COMPOSE_VERSION = "5.8.1";

type Pin = { cliUrl: string; cliSha256: string; composeUrl: string; composeSha256: string };

/** By `process.arch` of the build, which is the architecture of the image. */
export const DOCKER_TOOLS: Record<"x64" | "arm64", Pin> = {
  x64: {
    cliUrl: `https://download.docker.com/linux/static/stable/x86_64/docker-cli_${DOCKER_CLI_VERSION}.tgz`,
    cliSha256: "27f08878ebbe062e4cf32f2b7c14f7a40b0fb93b92570fcd750c75de77a2fcaa",
    composeUrl: `https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-linux-x86_64`,
    composeSha256: "cf2713394ca63900da5d00e0be12045634cea93a504e1ab2f2ae24eed7f2d359",
  },
  arm64: {
    cliUrl: `https://download.docker.com/linux/static/stable/aarch64/docker-cli_${DOCKER_CLI_VERSION}.tgz`,
    cliSha256: "866fd254309313bf714eb8116f8ea058ada51401d2d183e7670b00bef2f2d941",
    composeUrl: `https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-linux-aarch64`,
    composeSha256: "e169103deb35aa6633a78eca0a2a0658275d573dd689a33c839c71badfa00cce",
  },
};

/** Both are Apache-2.0; the texts are in the repository and travel in the image. */
export const DOCKER_LICENSE_FILES = ["docker-cli-LICENSE.txt", "docker-cli-NOTICE.txt", "docker-compose-LICENSE.txt", "docker-compose-NOTICE.txt"];

type Download = (url: string) => Promise<Uint8Array>;

const fetchBytes: Download = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};

async function verified(url: string, sha256: string, download: Download): Promise<Uint8Array> {
  const bytes = await download(url);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) throw new Error(`${url} hat die Prüfsumme ${actual}, erwartet war ${sha256}.`);
  return bytes;
}

/**
 * Puts `docker-tools/docker` and `docker-tools/docker-compose` and the licence texts (`docker-licenses/`) into `stage`, the folder
 * the image is built from. The client comes out of the archive of the command line client (`bin/docker`).
 */
export async function stageDockerTools(stage: string, arch: string, { download = fetchBytes, licenses = resolve(import.meta.dirname, "..", "..", "tools", "licenses") }: { download?: Download; licenses?: string } = {}): Promise<void> {
  const pin = DOCKER_TOOLS[arch as keyof typeof DOCKER_TOOLS];
  if (pin === undefined) throw new Error(`Für die Architektur ${arch} gibt es keinen Docker-Client (server/scripts/docker-tools.ts).`);
  const archive = await verified(pin.cliUrl, pin.cliSha256, download);
  const compose = await verified(pin.composeUrl, pin.composeSha256, download);

  const target = join(stage, "docker-tools");
  mkdirSync(target, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "zettel-docker-cli-"));
  try {
    writeFileSync(join(work, "docker.tgz"), archive);
    execFileSync("tar", ["-xzf", join(work, "docker.tgz"), "-C", work, "bin/docker"]);
    copyFileSync(join(work, "bin", "docker"), join(target, "docker"));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  writeFileSync(join(target, "docker-compose"), compose);
  for (const name of ["docker", "docker-compose"]) chmodSync(join(target, name), 0o755);

  const licensesTarget = join(stage, "docker-licenses");
  mkdirSync(licensesTarget, { recursive: true });
  for (const name of DOCKER_LICENSE_FILES) copyFileSync(join(licenses, name), join(licensesTarget, name));
}
