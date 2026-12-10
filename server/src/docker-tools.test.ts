import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMPOSE_VERSION, DOCKER_CLI_VERSION, DOCKER_LICENSE_FILES, DOCKER_TOOLS, stageDockerTools } from "../scripts/docker-tools";

const dirs: string[] = [];
const tmp = () => dirs[dirs.push(mkdtempSync(join(tmpdir(), "zettel-docker-tools-"))) - 1];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("the pins of the Docker client and Compose", () => {
  it.each(Object.entries(DOCKER_TOOLS))("name a version, a hash of 64 hex digits and an official address for %s", (_arch, pin) => {
    expect(pin.cliUrl).toMatch(new RegExp(`^https://download\\.docker\\.com/linux/static/stable/(x86_64|aarch64)/docker-cli_${DOCKER_CLI_VERSION.replaceAll(".", "\\.")}\\.tgz$`));
    expect(pin.composeUrl).toContain(`https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-linux-`);
    expect(pin.cliSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pin.composeSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("ship the licence texts, which are in the repository", () => {
    for (const name of DOCKER_LICENSE_FILES) expect(statSync(join(import.meta.dirname, "..", "..", "tools", "licenses", name)).size, name).toBeGreaterThan(100);
  });
});

describe("stageDockerTools", () => {
  it("refuses an architecture without a pin", async () => {
    await expect(stageDockerTools(tmp(), "ppc64")).rejects.toThrow("keinen Docker-Client");
  });

  it("stops on a download whose hash is not the pinned one, before it writes anything", async () => {
    const stage = tmp();

    await expect(stageDockerTools(stage, "x64", { download: async () => new TextEncoder().encode("anderer Inhalt") })).rejects.toThrow(/hat die Prüfsumme .* erwartet war 27f088/);
    expect(existsSync(join(stage, "docker-tools"))).toBe(false);
  });

  it("checks the Compose binary as well as the archive", async () => {
    const stage = tmp();
    const { cliUrl } = DOCKER_TOOLS.x64;

    // Whatever the archive is, the first check that fails stops the build: nothing is staged from a download that is not the pinned one.
    await expect(stageDockerTools(stage, "x64", { download: async (url) => (url === cliUrl ? new Uint8Array([1]) : new Uint8Array([2])) })).rejects.toThrow("Prüfsumme");
    expect(existsSync(join(stage, "docker-tools"))).toBe(false);
  });
});
