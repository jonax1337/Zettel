import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBundle, MAX_SCRIPT_BYTES } from "../scripts/check-bundle.mjs";

const PAGE = (extra = "") => `<!doctype html><html><head><script type="module" crossorigin src="/assets/a.js"></script><link rel="stylesheet" href="/assets/a.css">${extra}</head><body></body></html>`;
const roots: string[] = [];

function bundle(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "zettel-web-"));
  roots.push(root);
  mkdirSync(join(root, "assets"));
  const all: Record<string, string> = { "setup.html": PAGE(), "admin.html": PAGE(), "assets/a.js": "export const a = 1;", "assets/a.css": "body{margin:0}", ...files };
  for (const [name, text] of Object.entries(all)) writeFileSync(join(root, name), text);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

describe("checkBundle", () => {
  it("passes a clean bundle", () => expect(checkBundle(bundle())).toEqual([]));

  it.each([
    ["an inline script", { "admin.html": PAGE("<script>alert(1)</script>") }, /inline <script>/],
    ["an inline style element", { "admin.html": PAGE("<style>a{}</style>") }, /inline <style>/],
    ["a style attribute", { "admin.html": PAGE().replace("<body>", '<body style="color:red">') }, /style attribute/],
    ["an event handler attribute", { "setup.html": PAGE().replace("<body>", '<body onload="x()">') }, /event handler/],
    ["a script from outside", { "setup.html": PAGE('<script type="module" src="https://cdn.example/x.js"></script>') }, /external reference/],
    ["a reference to a missing asset", { "setup.html": PAGE('<link rel="stylesheet" href="/assets/gone.css">') }, /not in assets/],
    ["a classic script", { "admin.html": PAGE('<script src="/assets/a.js"></script>') }, /no module/],
    ["Tauri code", { "assets/a.js": 'invoke("plugin:sql|load")' }, /Tauri code \(plugin:sql\)/],
    ["Tauri internals", { "assets/a.js": "window.__TAURI_INTERNALS__" }, /Tauri code \(__TAURI\)/],
    ["eval", { "assets/a.js": "eval(code)" }, /: eval$/m],
    ["new Function", { "assets/a.js": "new Function('return 1')" }, /Function\(\)/],
    ["Function without new", { "assets/a.js": "const f = Function('return 1')" }, /Function\(\)/],
    ["an indirect eval", { "assets/a.js": "(0, eval)('1')" }, /eval/],
    ["eval through window", { "assets/a.js": "window.eval('1')" }, /eval/],
    ["the stub of a Node module", { "assets/a.js": 'const fs = __vite-browser-external;' }, /__vite-browser-external/],
    ["a style element made by script", { "assets/a.js": "document.createElement('style')" }, /createElement\("style"\)/],
    ["a style attribute set by script", { "assets/a.js": 'el.setAttribute("style", "color:red")' }, /setAttribute\("style"\)/],
    ["a single-quoted external script", { "setup.html": PAGE("<script type='module' src='https://cdn.example/x.js'></script>") }, /external reference/],
    ["an unquoted external script", { "setup.html": PAGE("<script type=module src=https://cdn.example/x.js></script>") }, /external reference/],
    ["a single-quoted reference to a missing asset", { "setup.html": PAGE("<link rel=stylesheet href='/assets/gone.css'>") }, /not in assets/],
    ["a data url in a stylesheet", { "assets/a.css": "@font-face{src:url(data:font/woff2;base64,AAAA)}" }, /data: url/],
    ["a stylesheet import", { "assets/a.css": '@import "x.css";' }, /@import/],
    ["an external font", { "assets/a.css": "@font-face{src:url(https://fonts.example/x.woff2)}" }, /external url/],
    ["an SVG as a file of its own", { "assets/logo.svg": "<svg/>" }, /a file the server does not serve/],
    ["an HTML file among the assets", { "assets/x.html": "<p/>" }, /a file the server does not serve/],
    ["too much script", { "assets/a.js": "x".repeat(MAX_SCRIPT_BYTES + 1) }, /more than/],
  ] as const)("flags %s", (_what, files, expected) => expect(checkBundle(bundle(files)).join("\n")).toMatch(expected));

  it("lets a page carry its icon as a data: image, and flags a data: reference that is no image", () => {
    expect(checkBundle(bundle({ "setup.html": PAGE('<link rel="icon" href="data:image/svg+xml,%3Csvg%2F%3E">') }))).toEqual([]);
    expect(checkBundle(bundle({ "setup.html": PAGE('<link rel="icon" href="data:text/html,x">') })).join("\n")).toMatch(/not in assets/);
  });

  it("does not take a method or a name for Function", () => {
    expect(checkBundle(bundle({ "assets/a.js": "isFunction(x); obj.Function(1); const FunctionLike = 1;" }))).toEqual([]);
  });

  it("reports a missing page and a missing assets folder", () => {
    expect(checkBundle(mkdtempSync(join(tmpdir(), "zettel-empty-")))).toEqual(["setup.html is missing", "admin.html is missing", "assets/ is missing"]);
  });
});
