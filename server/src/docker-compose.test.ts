import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The decisions of plan 6.4 about the compose file; package.mjs fills in the version, the CI job "image" runs the result.
const compose = readFileSync(resolve(import.meta.dirname, "../docker-compose.yml"), "utf8");
const lines = compose.split("\n").filter((line) => !line.trimStart().startsWith("#"));
const keys = lines.map((line) => line.trim());

describe("server/docker-compose.yml", () => {
  it("names the image of the release once, for package.mjs to fill in the version", () => {
    expect(compose.match(/ghcr\.io\/jonax1337\/zettel-server:VERSION/g)).toHaveLength(1);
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

  it("has no command and no address: the server asks the setup page for it", () => {
    expect(keys.filter((key) => /^(command|entrypoint|environment):/.test(key))).toEqual([]);
    expect(lines.join("\n")).not.toContain("--public-url");
    expect(keys.filter((key) => key.startsWith("- ") && key.includes(":8420:8420"))).toEqual([]);
  });

  it("says in a comment that Docker publishes on all network interfaces", () => {
    expect(compose).toMatch(/#.*allen Netzwerkkarten/);
  });
});
