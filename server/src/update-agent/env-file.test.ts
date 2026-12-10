import { describe, expect, it } from "vitest";
import { readImageChoice, rewriteEnv } from "./env-file";

const DIGEST = `sha256:${"ab".repeat(32)}`;
const CHOICE = { version: "0.33.0", digest: DIGEST };

describe("rewriteEnv", () => {
  it("replaces its two lines in place and keeps every other line, comments and blank lines included", () => {
    const before = ["# Zettel", "", "COMPOSE_PROFILES=selbst-update", "ZETTEL_VERSION=0.32.0", "DOCKER_SOCKET=/run/user/1000/docker.sock", "ZETTEL_DIGEST=", "TZ=Europe/Berlin", ""].join("\n");

    expect(rewriteEnv(before, CHOICE)).toBe(
      ["# Zettel", "", "COMPOSE_PROFILES=selbst-update", "ZETTEL_VERSION=0.33.0", "DOCKER_SOCKET=/run/user/1000/docker.sock", `ZETTEL_DIGEST=@${DIGEST}`, "TZ=Europe/Berlin", ""].join("\n"),
    );
  });

  it("adds a line that is missing, at the end", () => {
    expect(rewriteEnv("A=1\n", CHOICE)).toBe(`A=1\nZETTEL_VERSION=0.33.0\nZETTEL_DIGEST=@${DIGEST}\n`);
    expect(rewriteEnv("", CHOICE)).toBe(`ZETTEL_VERSION=0.33.0\nZETTEL_DIGEST=@${DIGEST}\n`);
  });

  it("writes an empty digest for a way back that had none", () => {
    expect(rewriteEnv(`ZETTEL_VERSION=0.33.0\nZETTEL_DIGEST=@${DIGEST}\n`, { version: "0.32.0", digest: null })).toBe("ZETTEL_VERSION=0.32.0\nZETTEL_DIGEST=\n");
  });

  it("keeps the line ending of the file, and a file without a final one gets one", () => {
    expect(rewriteEnv("A=1\r\nZETTEL_VERSION=0.32.0\r\n", CHOICE)).toBe(`A=1\r\nZETTEL_VERSION=0.33.0\r\nZETTEL_DIGEST=@${DIGEST}\r\n`);
    expect(rewriteEnv("A=1\nZETTEL_VERSION=0.32.0", CHOICE)).toBe(`A=1\nZETTEL_VERSION=0.33.0\nZETTEL_DIGEST=@${DIGEST}\n`);
  });

  it("writes each of its keys once, also where the file has them twice, with export or spaces", () => {
    const before = "ZETTEL_VERSION=0.1.0\nexport ZETTEL_VERSION=0.2.0\n ZETTEL_DIGEST = @x\nZETTEL_VERSION=0.3.0\n";

    const after = rewriteEnv(before, CHOICE);

    expect(after).toBe(`ZETTEL_VERSION=0.33.0\nZETTEL_DIGEST=@${DIGEST}\n`);
  });

  it("leaves a key that only starts with its name alone", () => {
    expect(rewriteEnv("ZETTEL_VERSION_NOTE=x\nMY_ZETTEL_VERSION=y\n", CHOICE)).toContain("ZETTEL_VERSION_NOTE=x\nMY_ZETTEL_VERSION=y\n");
  });

  it.each([
    "0.33.0\nEVIL=1",
    "0.33.0\r\nEVIL=1",
    "0.33.0 EVIL=1",
    "0.33.0;rm -rf /",
    "${EVIL}",
    "$(id)",
    "0.33",
    "v0.33.0",
    "01.2.3",
    "",
    "0.33.0#",
    '0.33.0"',
  ])("refuses the version %j before anything is written", (version) => {
    expect(() => rewriteEnv("A=1\n", { version, digest: null })).toThrow("Keine gültige Version");
  });

  it.each([
    `sha256:${"ab".repeat(32)}\nEVIL=1`,
    `@sha256:${"ab".repeat(32)}`,
    `sha256:${"AB".repeat(32)}`,
    `sha256:${"ab".repeat(31)}`,
    "sha256:",
    `md5:${"ab".repeat(32)}`,
    "latest",
    "",
  ])("refuses the digest %j", (digest) => {
    expect(() => rewriteEnv("A=1\n", { version: "0.33.0", digest })).toThrow("Kein gültiger Digest");
  });
});

describe("readImageChoice", () => {
  it("reads the version and the digest of the file, the last line of a key winning", () => {
    expect(readImageChoice(`ZETTEL_VERSION=0.1.0\nZETTEL_VERSION="0.2.0"\nZETTEL_DIGEST=@${DIGEST}\n`)).toEqual({ version: "0.2.0", digest: DIGEST });
  });

  it("answers null for what is missing, empty or not a value", () => {
    expect(readImageChoice("")).toEqual({ version: null, digest: null });
    expect(readImageChoice("ZETTEL_VERSION=latest\nZETTEL_DIGEST=sha256:abc\n")).toEqual({ version: null, digest: null });
    expect(readImageChoice("ZETTEL_DIGEST=\n")).toEqual({ version: null, digest: null });
  });
});
