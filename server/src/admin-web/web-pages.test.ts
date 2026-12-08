import { describe, expect, it } from "vitest";
import { EMPTY_WEB_ASSETS, type WebAssets } from "../web-assets";
import { ASSET_HEADERS, PAGE_HEADERS } from "../web-headers";
import { webPages } from "./web-pages";

const asset = (type: string, text: string, immutable: boolean) => ({ type, body: Buffer.from(text).toString("base64"), immutable });

const ASSETS: WebAssets = {
  "/setup": asset("text/html; charset=utf-8", "<p>setup</p>", false),
  "/admin": asset("text/html; charset=utf-8", "<p>admin</p>", false),
  "/assets/a-1.js": asset("text/javascript; charset=utf-8", "js", true),
  "/assets/a-1.css": asset("text/css; charset=utf-8", "css", true),
  "/assets/f-1.ttf": asset("font/ttf", "ttf", true),
  "/assets/f-1.woff2": asset("font/woff2", "woff", true),
  "/assets/i-1.svg": asset("image/svg+xml", "<svg/>", true),
  "/assets/p-1.html": asset("text/html; charset=utf-8", "<p/>", true),
  "/assets/mutable.js": asset("text/javascript; charset=utf-8", "js", false),
  "/assets/wrong-type.js": asset("text/html; charset=utf-8", "<script/>", true),
};

describe("webPages", () => {
  const pages = webPages(ASSETS);

  it("serves a page as text with the page headers, never cached", () => {
    const reply = pages.page("/admin");

    expect(reply.status).toBe(200);
    expect(reply.bytes?.toString()).toBe("<p>admin</p>");
    expect(reply.headers).toMatchObject({ ...PAGE_HEADERS, "content-type": "text/html; charset=utf-8" });
  });

  it("serves an asset with the asset headers and its own fixed type", () => {
    for (const [name, type] of [["a-1.js", "text/javascript; charset=utf-8"], ["a-1.css", "text/css; charset=utf-8"], ["f-1.ttf", "font/ttf"], ["f-1.woff2", "font/woff2"]] as const) {
      const reply = pages.asset(name);
      expect([reply.status, reply.headers?.["content-type"]], name).toEqual([200, type]);
      expect(reply.headers).toMatchObject(ASSET_HEADERS);
    }
  });

  it("serves no SVG, no HTML, no asset that is not immutable, none of a type assets do not have, and no unknown name", () => {
    for (const name of ["i-1.svg", "p-1.html", "mutable.js", "wrong-type.js", "none.js", "", "..", "a-1.js/", "setup", "admin"]) expect(pages.asset(name).status, name).toBe(404);
  });

  it("has no page that is missing from the build, or one that is no HTML", () => {
    expect(webPages(EMPTY_WEB_ASSETS).page("/admin").status).toBe(404);
    expect(webPages({ "/admin": asset("text/plain", "x", false) }).page("/admin").status).toBe(404);
  });
});
