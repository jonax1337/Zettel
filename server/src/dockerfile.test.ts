import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the updater of docs/server-updates.md relies on in the image; no Docker runs here, the CI job "image" checks the built one.
const dockerfile = readFileSync(resolve(import.meta.dirname, "../Dockerfile"), "utf8");
const workflow = readFileSync(resolve(import.meta.dirname, "../../.github/workflows/server.yml"), "utf8");
const instructions = dockerfile
  .replace(/\\\n\s*/g, " ")
  .split("\n")
  .filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
const instruction = (name: string) => instructions.filter((line) => line.startsWith(`${name} `));

describe("server/Dockerfile", () => {
  it("labels the image with the version it is built for, and declares the argument before the label", () => {
    expect(instruction("ARG")).toEqual(["ARG VERSION"]);
    expect(instruction("LABEL")).toHaveLength(1);
    expect(instruction("LABEL")[0]).toContain('org.opencontainers.image.version="${VERSION}"');
    expect(instructions.indexOf("ARG VERSION")).toBeLessThan(instructions.indexOf(instruction("LABEL")[0]));
  });

  it("keeps the labels it had", () => {
    const label = instruction("LABEL")[0];
    for (const key of ["source", "description", "licenses"]) expect(label).toContain(`org.opencontainers.image.${key}=`);
  });

  it("fails the build without a version", () => expect(instruction("RUN")[0]).toMatch(/^RUN test -n "\$\{VERSION\}" \|\|/));

  it("makes the folder of the updater's request, owned by the server's user, before it drops root", () => {
    const run = instruction("RUN")[0];
    expect(run).toContain("mkdir -p /update/request");
    expect(run).toContain("chown zettel /update/request");
    expect(instructions.indexOf(instruction("RUN")[0])).toBeLessThan(instructions.indexOf("USER zettel"));
  });

  it("makes the updater's status folder as well, and leaves it to root: the server only reads what the updater writes", () => {
    const run = instruction("RUN")[0];
    expect(run).toContain("mkdir -p /update/request /update/status");
    expect(run).not.toMatch(/chown [^&]*\/update\/status/);
  });

  it("carries the docker client and the Compose plugin for the updater from the staged folder, and no buildx", () => {
    expect(instruction("COPY")).toEqual(expect.arrayContaining(["COPY docker-tools/docker /usr/local/bin/docker", "COPY docker-tools/docker-compose /usr/local/lib/docker/cli-plugins/docker-compose"]));
    expect(instructions.join("\n")).not.toMatch(/buildx/);
  });

  it("has the health check the updater waits for: 30 s apart, 10 s each, 15 minutes to start", () => {
    expect(instruction("HEALTHCHECK")).toEqual(['HEALTHCHECK --interval=30s --timeout=10s --start-period=15m CMD ["zettel-server", "health", "--data", "/data"]']);
  });

  it("is built with the version by the workflow that builds the image", () => {
    expect(workflow).toContain('docker build -f server/Dockerfile --build-arg VERSION="$version"');
  });
});
