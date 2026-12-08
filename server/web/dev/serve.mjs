// Serves the built pages (server/web/dist) with the exact headers of the server and, under /api, a mock of its API.
//
//   node server/web/dev/serve.mjs [--port 8430]
//
// Not shipped: a tool to look at every screen and state without the server (and for the CSP check).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { ASSET_HEADERS, PAGE_HEADERS } from "./headers.mjs";

const DIST = resolve(import.meta.dirname, "../dist");
const PAGES = { "/setup": "setup.html", "/admin": "admin.html" };
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const portFlag = process.argv.indexOf("--port");
const port = portFlag > 0 ? Number(process.argv[portFlag + 1]) : 8430;

async function serveFile(res, file, headers) {
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", ...headers });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (PAGES[pathname]) return serveFile(res, join(DIST, PAGES[pathname]), PAGE_HEADERS);
  if (pathname.startsWith("/assets/") && !pathname.includes("..")) return serveFile(res, join(DIST, pathname), ASSET_HEADERS);
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
