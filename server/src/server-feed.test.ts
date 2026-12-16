import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..");
const feedScript = join(root, "server", "scripts", "server-feed.mjs");
const newerScript = join(root, ".github", "scripts", "version-newer.mjs");
const fixtures = join(import.meta.dirname, "testing", "minisign-test-only");
const fixturePublicKey = readFileSync(join(fixtures, "test.key.pub"), "utf8").trim();
const updaterPublicKey: string = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8")).plugins.updater.pubkey;
const digest = "sha256:" + "ab".repeat(32);
const image = "ghcr.io/jonax1337/zettel-server";

const run = (script: string, args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status, stdout, stderr };
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-server-feed-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("server-feed.mjs build", () => {
  const build = (overrides: Record<string, string>) => {
    const options = { version: "0.32.0", image, digest, notes: "https://github.com/jonax1337/zettel/releases/tag/v0.32.0", out: join(dir, "server.json"), ...overrides };
    return run(feedScript, ["build", ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value])]);
  };

  it("writes the feed of the release in a fixed order", () => {
    const result = build({});

    expect(result.status).toBe(0);
    const text = readFileSync(join(dir, "server.json"), "utf8");
    const feed = JSON.parse(text);
    expect(Object.keys(feed)).toEqual(["version", "image", "digest", "composeRevision", "minSelfUpdateFrom", "notes", "pubDate"]);
    expect(feed).toMatchObject({
      version: "0.32.0",
      image,
      digest,
      composeRevision: 2,
      minSelfUpdateFrom: "0.32.0-rc.1",
      notes: "https://github.com/jonax1337/zettel/releases/tag/v0.32.0",
    });
    expect(new Date(feed.pubDate).toISOString()).toBe(feed.pubDate);
    expect(text).toBe(JSON.stringify(feed, null, 2) + "\n");
  });

  it("takes a release candidate", () => {
    expect(build({ version: "0.32.0-rc.1" }).status).toBe(0);
  });

  it.each([["0.32"], ["v0.32.0"], ["0.32.0.1"], ["01.2.3"], ["0.32.0+build"], [""]])("rejects the version %j", (version) => {
    const result = build({ version });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Die Version|Aufruf/);
  });

  it.each([
    ["ab".repeat(32)],
    ["sha256:" + "AB".repeat(32)],
    ["sha256:" + "ab".repeat(31)],
    ["ghcr.io/jonax1337/zettel-server@" + digest],
    ["md5:" + "ab".repeat(16)],
  ])("rejects the digest %j", (value) => {
    const result = build({ digest: value });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Der Digest");
  });

  it.each([["zettel-server"], ["docker.io/jonax1337/zettel-server"], ["ghcr.io/Jonax1337/zettel-server"], ["ghcr.io/jonax1337"], ["ghcr.io/a b/c"]])(
    "rejects the image %j",
    (value) => {
      expect(build({ image: value }).stderr).toContain("Das Image");
    },
  );

  it("takes the image the workflow names", () => {
    expect(build({ image: "ghcr.io/someone-else/zettel-server" }).status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "server.json"), "utf8")).image).toBe("ghcr.io/someone-else/zettel-server");
  });

  it("rejects notes that would make the feed too big for the server", () => {
    expect(build({ notes: "x".repeat(2001) }).stderr).toContain("Die Hinweise sind länger als 2000 Zeichen.");
  });

  it("asks for what is missing", () => {
    expect(run(feedScript, ["build", "--version", "0.32.0"]).stderr).toContain("Aufruf:");
    expect(run(feedScript, []).stderr).toContain("Aufruf:");
  });
});

describe("server-feed.mjs verify", () => {
  const verify = (options: { pubkey?: string; file?: string; sig?: string; expectVersion?: string }) => {
    const { pubkey = fixturePublicKey, file = join(fixtures, "server.json"), sig = join(fixtures, "server.json.sig"), expectVersion } = options;
    return run(feedScript, ["verify", "--pubkey", pubkey, "--file", file, "--sig", sig, ...(expectVersion === undefined ? [] : ["--expect-version", expectVersion])]);
  };
  /** The fixture's feed with `change` applied to its text, next to the fixture's signature. */
  const changedFeed = (change: (text: string) => string) => {
    const file = join(dir, "server.json");
    writeFileSync(file, change(readFileSync(join(fixtures, "server.json"), "utf8")));
    copyFileSync(join(fixtures, "server.json.sig"), join(dir, "server.json.sig"));
    return { file, sig: join(dir, "server.json.sig") };
  };

  it("accepts the feed that the tauri CLI signed for its own version", () => {
    const result = verify({});

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Signatur gültig, Version 0.32.0");
  });

  it("accepts the feed for the version that was to be published", () => {
    expect(verify({ expectVersion: "0.32.0" }).status).toBe(0);
  });

  it("rejects a validly signed feed of another version than the one to be published", () => {
    const result = verify({ expectVersion: "0.32.1" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("nennt die Version 0.32.0, erwartet wurde 0.32.1.");
  });

  it("rejects a feed that was changed after it was signed", () => {
    const result = verify(changedFeed((text) => text.replace(digest, "sha256:" + "cd".repeat(32))));

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Die Signatur passt nicht zur Datei.");
  });

  it("rejects the key of the updater for a signature of another key", () => {
    const result = verify({ pubkey: updaterPublicKey });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Die Signatur stammt von einem anderen Schlüssel.");
  });

  it("rejects a feed without a version", () => {
    const result = verify(changedFeed((text) => text.replace('"version"', '"release"')));

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("nennt keine gültige Version");
  });
});

describe("version-newer.mjs", () => {
  const isNewer = (candidate: string, current?: string) => run(newerScript, current === undefined ? [candidate] : [candidate, current]).stdout.trim();
  const isNotOlder = (candidate: string, current: string) => run(newerScript, ["--not-older", candidate, current]).stdout.trim();

  it.each([
    ["0.32.0", undefined, "true"],
    ["0.32.0", "", "true"],
    ["0.32.1", "0.32.0", "true"],
    ["0.33.0", "0.32.9", "true"],
    ["1.0.0", "0.99.99", "true"],
    ["0.10.0", "0.9.0", "true"],
    ["0.32.0", "0.32.0-rc.4", "true"],
    ["0.32.0-rc.10", "0.32.0-rc.9", "true"],
    ["0.32.0-rc.1", "0.32.0-beta.7", "true"],
    ["0.32.0-rc.1.1", "0.32.0-rc.1", "true"],
    ["0.32.0", "0.32.0", "false"],
    ["0.32.0-rc.1", "0.32.0", "false"],
    ["0.31.5", "0.32.0-rc.1", "false"],
    ["0.32.0-rc.2", "0.32.0-rc.10", "false"],
    ["0.32.0-rc.1", "0.32.0-rc.1", "false"],
  ])("%s against %j is newer: %s", (candidate, current, expected) => {
    expect(isNewer(candidate, current)).toBe(expected);
  });

  it.each([
    ["0.32.0", "0.32.0", "true"],
    ["0.32.0-rc.1", "0.32.0-rc.1", "true"],
    ["0.32.1", "0.32.0", "true"],
    ["0.32.0", "0.32.0-rc.4", "true"],
    ["0.32.0-rc.1", "0.32.0", "false"],
    ["0.31.5", "0.32.0-rc.1", "false"],
    ["0.32.0-rc.2", "0.32.0-rc.10", "false"],
  ])("%s is not older than %s with --not-older: %s", (candidate, current, expected) => {
    expect(isNotOlder(candidate, current)).toBe(expected);
  });

  it("is true without a current version with --not-older as well", () => {
    expect(run(newerScript, ["--not-older", "0.32.0"]).stdout.trim()).toBe("true");
  });

  it("refuses something that is not a version", () => {
    const result = run(newerScript, ["latest", "0.32.0"]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("ist keine Version");
  });
});
