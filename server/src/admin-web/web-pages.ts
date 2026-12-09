import { ASSET_HEADERS, PAGE_HEADERS } from "../web-headers";
import type { Reply } from "../reply";
import { error } from "../reply";
import type { WebAssets } from "../web-assets";

/** What an asset may be: scripts, styles and fonts. An SVG or an HTML file is a document with scripts of its own and is never served as an asset. */
const ASSET_TYPES: ReadonlySet<string> = new Set(["text/javascript; charset=utf-8", "text/css; charset=utf-8", "font/ttf", "font/woff2"]);
const HTML_TYPE = "text/html; charset=utf-8";

export type PageRoute = "/setup" | "/admin";

/** The pages and assets of the web app, ready to answer: decoded once, with the header sets of `web-headers.ts`. */
export type WebPages = { page(route: PageRoute): Reply; asset(name: string): Reply };

const missing = () => error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");

export function webPages(assets: WebAssets): WebPages {
  const files = new Map<string, { type: string; bytes: Buffer }>();
  for (const [route, { type, body, immutable }] of Object.entries(assets)) {
    const isPage = route === "/setup" || route === "/admin";
    const isAsset = route.startsWith("/assets/") && immutable && ASSET_TYPES.has(type);
    if ((isPage && type === HTML_TYPE) || isAsset) files.set(route, { type, bytes: Buffer.from(body, "base64") });
  }
  const serve = (route: string, headers: Record<string, string>): Reply => {
    const file = files.get(route);
    return file ? { status: 200, body: null, bytes: file.bytes, headers: { ...headers, "content-type": file.type } } : missing();
  };
  return {
    page: (route) => serve(route, PAGE_HEADERS),
    asset: (name) => serve(`/assets/${name}`, ASSET_HEADERS),
  };
}
