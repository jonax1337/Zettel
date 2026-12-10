import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The decisions of plan 6.4 and of the self-update about the compose file; package.mjs fills in the version, the CI jobs "image" and "self-update-e2e" run the result.
const compose = readFileSync(resolve(import.meta.dirname, "../docker-compose.yml"), "utf8");
const lines = compose.split("\n").filter((line) => !line.trimStart().startsWith("#"));
const keys = lines.map((line) => line.trim());
const text = lines.join("\n");

/** The lines of one service, from its heading to the next top-level entry or service. */
function service(name: string): string[] {
  const start = lines.indexOf(`  ${name}:`);
  expect(start, name).toBeGreaterThan(-1);
  const end = lines.findIndex((line, i) => i > start && /^( {0,2})\S/.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).map((line) => line.trim());
}

describe("server/docker-compose.yml", () => {
  it("names the image of the release once, through an anchor, with the version as the default of ZETTEL_VERSION for package.mjs to fill in", () => {
    expect(compose.match(/ghcr\.io\/jonax1337\/zettel-server/g)).toHaveLength(1);
    expect(text).toContain("x-image: &image ghcr.io/jonax1337/zettel-server:${ZETTEL_VERSION:-VERSION}${ZETTEL_DIGEST:-}");
    expect(compose.match(/\$\{ZETTEL_VERSION:-VERSION\}/g)).toHaveLength(1);
    expect(service("zettel")).toContain("image: *image");
    expect(service("selbst-update")).toContain("image: *image");
  });

  it("states the shape the updater knows, x-zettel-compose, as the revision the feed and the updater check", () => {
    const revision = Number(/^x-zettel-compose: (\d+)$/m.exec(text)?.[1]);
    const protocol = readFileSync(resolve(import.meta.dirname, "update-agent/protocol.ts"), "utf8");

    expect(revision).toBe(Number(/COMPOSE_REVISION = (\d+)/.exec(protocol)?.[1]));
  });

  it("keeps the data in the volume zettel-daten, publishes 8420 and restarts unless stopped", () => {
    expect(keys).toContain("- zettel-daten:/data");
    expect(keys).toContain("zettel-daten:");
    expect(keys).toContain('- "8420:8420"');
    expect(keys).toContain("restart: unless-stopped");
  });

  it("is the project zettel with the volume zettel-daten from any folder, the one of the docker run example", () => {
    expect(lines).toContain("name: zettel");
    expect(lines).toContain("    name: zettel-daten");
  });

  it("has no command, entrypoint, environment and no address for the server: it asks the setup page for it", () => {
    expect(service("zettel").filter((key) => /^(command|entrypoint|environment):/.test(key))).toEqual([]);
    expect(lines.join("\n")).not.toContain("--public-url");
    expect(keys.filter((key) => key.startsWith("- ") && key.includes(":8420:8420"))).toEqual([]);
  });

  it("says in a comment that Docker publishes on all network interfaces", () => {
    expect(compose).toMatch(/#.*allen Netzwerkkarten/);
  });
});

describe("the self-update in the compose file", () => {
  const server = () => service("zettel");
  const updater = () => service("selbst-update");

  it("gives the server the request volume to write and the status volume to read, and no socket", () => {
    expect(server()).toEqual(expect.arrayContaining(["- zettel-update-auftrag:/update/request", "- zettel-update-stand:/update/status:ro"]));
    expect(server().join("\n")).not.toMatch(/docker\.sock|DOCKER_SOCKET/);
  });

  it("gives the updater the request volume to read, the status volume to write, the project folder and the socket", () => {
    expect(updater()).toEqual(
      expect.arrayContaining(["- zettel-update-auftrag:/update/request:ro", "- zettel-update-stand:/update/status", "- ./:/projekt", "- ${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock"]),
    );
  });

  it("has the socket in the updater and nowhere else, and each volume with one writer", () => {
    const sockets = keys.filter((key) => key.includes("docker.sock"));
    expect(sockets).toEqual(["- ${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock"]);
    expect(updater()).toContain(sockets[0]);
    // The writer of a volume mounts it without :ro, every other service with it.
    expect(server().filter((key) => key.includes("zettel-update-stand"))).toEqual(["- zettel-update-stand:/update/status:ro"]);
    expect(updater().filter((key) => key.includes("zettel-update-auftrag"))).toEqual(["- zettel-update-auftrag:/update/request:ro"]);
  });

  it("starts the updater only with the profile, as root, without a network, without a published port and without a health check", () => {
    expect(updater()).toEqual(expect.arrayContaining(['profiles: ["selbst-update"]', 'user: "0:0"', "network_mode: none", "restart: unless-stopped"]));
    expect(updater().filter((key) => /^(ports|networks|environment|privileged|cap_add|pid|ipc):/.test(key))).toEqual([]);
    expect(updater()).toEqual(expect.arrayContaining(["healthcheck:", "disable: true"]));
  });

  it("mounts a tmpfs at /data of the updater, so that the image's VOLUME /data creates no anonymous volume per container", () => {
    expect(updater()).toEqual(expect.arrayContaining(["tmpfs:", "- /data:size=1m,mode=0700"]));
  });

  it("runs the updater as the subcommand update-agent on the project folder", () => {
    expect(updater()).toContain('command: ["update-agent", "--project", "/projekt"]');
  });

  it("names the three volumes with fixed names, so that they are the same from any folder", () => {
    for (const name of ["zettel-daten", "zettel-update-auftrag", "zettel-update-stand"]) expect(lines).toContain(`    name: ${name}`);
  });
});
