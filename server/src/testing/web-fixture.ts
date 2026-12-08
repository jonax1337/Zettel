import type { ScryptParams } from "../admin-web/password";
import type { WebAsset, WebAssets } from "../web-assets";

/** Cheap enough for the tests that hash a dozen passwords; the real parameters have their own test in `password.test.ts`. */
export const TEST_PASSWORD_PARAMS: ScryptParams = { N: 16, r: 1, p: 1 };

const asset = (type: string, text: string, immutable: boolean): WebAsset => ({ type, body: Buffer.from(text).toString("base64"), immutable });

export const SETUP_HTML = "<!doctype html><title>Zettel Server Einrichtung</title><script type=\"module\" src=\"/assets/setup-abc123.js\"></script>";
export const ADMIN_HTML = "<!doctype html><title>Zettel Server</title><script type=\"module\" src=\"/assets/admin-abc123.js\"></script>";
export const SCRIPT = "console.log('zettel');";
export const STYLE = "body{margin:0}";

/** What the build embeds, in small: the two pages, a script, a style and a font, and an SVG that is no asset the server may serve. */
export const TEST_WEB: WebAssets = {
  "/setup": asset("text/html; charset=utf-8", SETUP_HTML, false),
  "/admin": asset("text/html; charset=utf-8", ADMIN_HTML, false),
  "/assets/admin-abc123.js": asset("text/javascript; charset=utf-8", SCRIPT, true),
  "/assets/setup-abc123.js": asset("text/javascript; charset=utf-8", SCRIPT, true),
  "/assets/app-abc123.css": asset("text/css; charset=utf-8", STYLE, true),
  "/assets/Nunito-abc123.ttf": asset("font/ttf", "ttf-bytes", true),
  "/assets/logo-abc123.svg": asset("image/svg+xml", "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>", true),
  "/assets/page-abc123.html": asset("text/html; charset=utf-8", "<script>alert(1)</script>", true),
};
