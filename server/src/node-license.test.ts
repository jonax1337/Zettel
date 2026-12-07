import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NODE_LICENSE_FILE, NODE_LICENSE_SHA256, nodeLicenseText, nodeLicenseUrl, writeNodeLicense } from "../scripts/node-license";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-node-license-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const bytes = (text: string) => new TextEncoder().encode(text);
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const neverDownloads = async () => {
  throw new Error("downloaded");
};

describe("the licence of Node in the server's folder", () => {
  it("has a checksum for the Node of server/.node-version", () => {
    const shipped = readFileSync(join(import.meta.dirname, "..", ".node-version"), "utf8").trim();
    expect(NODE_LICENSE_SHA256[shipped]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("takes the file beside node.exe (setup-node, the Windows archive)", async () => {
    writeFileSync(join(dir, "LICENSE"), "MIT beside the executable");

    const text = await nodeLicenseText("24.23.0", { execPath: join(dir, "node.exe"), download: neverDownloads });

    expect(new TextDecoder().decode(text)).toBe("MIT beside the executable");
  });

  it("takes the file one folder above bin/node (macOS, Linux)", async () => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "LICENSE"), "MIT above bin");

    const text = await nodeLicenseText("24.23.0", { execPath: join(dir, "bin", "node"), download: neverDownloads });

    expect(new TextDecoder().decode(text)).toBe("MIT above bin");
  });

  it("fetches the file of that version from the node repository when the installation has none, and checks it", async () => {
    const licence = bytes("the licence of node 99.0.0");
    const urls: string[] = [];
    const download = async (url: string) => (urls.push(url), licence);

    const target = await writeNodeLicense(dir, "99.0.0", { execPath: join(dir, "node.exe"), pins: { "99.0.0": sha256(licence) }, download });

    expect(urls).toEqual(["https://raw.githubusercontent.com/nodejs/node/v99.0.0/LICENSE"]);
    expect(target).toBe(join(dir, NODE_LICENSE_FILE));
    expect(readFileSync(target)).toEqual(Buffer.from(licence));
  });

  it("refuses a download that does not match the pinned checksum, and writes nothing", async () => {
    const download = async () => bytes("something else");

    await expect(writeNodeLicense(dir, "99.0.0", { execPath: join(dir, "node.exe"), pins: { "99.0.0": sha256(bytes("the licence")) }, download })).rejects.toThrow(/Prüfsumme/);
    await expect(nodeLicenseText("99.0.0", { execPath: join(dir, "node.exe"), pins: {}, download })).rejects.toThrow(/keine Prüfsumme hinterlegt/);
    expect(() => readFileSync(join(dir, NODE_LICENSE_FILE))).toThrow();
  });

  it("is written by package.mjs next to the executable, for the archive and for the installer", () => {
    const script = readFileSync(join(import.meta.dirname, "..", "scripts", "package.mjs"), "utf8");
    expect(script).toContain("await writeLicenseOfNode(folder);"); // the installer's server/ folder
    expect(script).toContain("await writeLicenseOfNode(stage);"); // the archive
  });

  it("names the repository file of the tag", () => {
    expect(nodeLicenseUrl("24.23.0")).toBe("https://raw.githubusercontent.com/nodejs/node/v24.23.0/LICENSE");
  });
});
