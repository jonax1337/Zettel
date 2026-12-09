import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { build } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { webAssets } from "../../vite.config.ts";

type Embedded = Record<string, { type: string; body: string; immutable: boolean }>;
const MODULE = "virtual:zettel-web";
const PREFIX = "export default ";

let dist: string;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "zettel-web-"));
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

function writeDist(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), text);
  }
}

/** The module the plugin loads for `virtual:zettel-web`, as the map it exports. */
function embedded(mode: "required" | "empty"): Embedded {
  const plugin = webAssets(mode, dist) as unknown as { resolveId: (id: string) => string | undefined; load: (id: string) => string | undefined };
  const code = plugin.load(plugin.resolveId(MODULE)!)!;
  expect(code.startsWith(PREFIX)).toBe(true);
  return JSON.parse(code.slice(PREFIX.length, -1));
}

describe("webAssets", () => {
  it("maps the pages to their routes and the hashed files to /assets, as base64 with their type", () => {
    writeDist({ "setup.html": "<s>", "admin.html": "<a>", "assets/app-1a2b.js": "let x", "assets/app-1a2b.css": "a{}", "assets/Font-3c.ttf": "ttf", "assets/Font-5e.woff2": "woff2" });

    const map = embedded("required");

    expect(Object.keys(map)).toEqual(["/setup", "/admin", "/assets/Font-3c.ttf", "/assets/Font-5e.woff2", "/assets/app-1a2b.css", "/assets/app-1a2b.js"]);
    expect(map["/admin"]).toEqual({ type: "text/html; charset=utf-8", body: Buffer.from("<a>").toString("base64"), immutable: false });
    expect(map["/assets/app-1a2b.js"]).toEqual({ type: "text/javascript; charset=utf-8", body: Buffer.from("let x").toString("base64"), immutable: true });
    expect(map["/assets/Font-3c.ttf"].type).toBe("font/ttf");
  });

  it("names the build to run when the web build is missing", () => {
    expect(() => embedded("required")).toThrow("Zuerst pnpm --filter zettel-server build:web");
  });

  it("refuses a file type it has no content type for", () => {
    writeDist({ "setup.html": "<s>", "admin.html": "<a>", "assets/x.exe": "MZ" });

    expect(() => embedded("required")).toThrow("Unbekannter Dateityp in web/dist/assets: x.exe");
  });

  it("refuses an SVG: the server serves none, so the build inlines the images and an asset file of that kind is a build setting that slipped", () => {
    writeDist({ "setup.html": "<s>", "admin.html": "<a>", "assets/mark-4d.svg": "<svg/>" });

    expect(() => embedded("required")).toThrow("Unbekannter Dateityp in web/dist/assets: mark-4d.svg");
  });

  it("embeds an empty map without a web build in empty mode", () => {
    expect(embedded("empty")).toEqual({});
  });

  it("lets a bundler import the module, and fails that build without the web build", async () => {
    writeDist({ "setup.html": "<s>", "admin.html": "<a>", "assets/a.js": "x" });
    const entry = join(dist, "..", `${basename(dist)}-entry.js`);
    writeFileSync(entry, `export { default } from "${MODULE}";`);
    const bundle = (mode: "required" | "empty") =>
      build({ configFile: false, logLevel: "silent", plugins: [webAssets(mode, dist)], build: { write: false, ssr: entry } });

    const built = (await bundle("required")) as { output: { code: string }[] };
    expect(built.output[0].code).toContain("/assets/a.js");

    rmSync(dist, { recursive: true });
    await expect(bundle("required")).rejects.toThrow("Zuerst pnpm --filter zettel-server build:web");
    await expect(bundle("empty")).resolves.toBeDefined();
    rmSync(entry);
  });
});
