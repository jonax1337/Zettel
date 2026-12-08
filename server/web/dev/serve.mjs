// Serves the built pages (server/web/dist) with the exact headers of the server and, under /api, a mock of its API.
//
//   node server/web/dev/serve.mjs [--port 8430]
//
// Open http://127.0.0.1:8430/admin (password zettel-mock-pass) or /setup#token=mock-token, after choosing a scenario
// with /__mock/scenario?name=<name> (see mock-api.mjs). Not shipped: a tool to look at every screen and state
// without the server, and for the CSP check. ZETTEL_MOCK_FRESH_PAGES=1 resets the scenario on every page load.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { API_HEADERS, ASSET_HEADERS, PAGE_HEADERS } from "./headers.mjs";
import { createWorld, handle, SCENARIOS } from "./mock-api.mjs";

const DIST = resolve(import.meta.dirname, "../dist");
const PAGES = { "/setup": "setup.html", "/admin": "admin.html" };
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
};

const portFlag = process.argv.indexOf("--port");
const port = portFlag > 0 ? Number(process.argv[portFlag + 1]) : 8430;
let scenario = "setup";
let world = createWorld(scenario);
// For the UX audit, which loads each page once per viewport: every page load starts from the scenario again.
const freshPages = process.env.ZETTEL_MOCK_FRESH_PAGES === "1";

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

async function readAll(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function control(req, res, url) {
  if (url.pathname === "/__mock/scenario") {
    const name = url.searchParams.get("name") ?? "";
    if (!SCENARIOS.includes(name)) return res.writeHead(400).end(`Szenarien: ${SCENARIOS.join(", ")}`);
    scenario = name;
    world = createWorld(name);
  } else if (url.pathname === "/__mock/fail") {
    const { route, ...failure } = JSON.parse((await readAll(req)).toString());
    world.fails.set(route, failure);
  } else if (url.pathname === "/__mock/latency") {
    world.latency = Number(url.searchParams.get("ms"));
  }
  res.writeHead(204).end();
}

async function api(req, res, url) {
  let body = null;
  const readBody = async ({ raw = false } = {}) => (raw ? readAll(req) : (body ??= JSON.parse((await readAll(req)).toString() || "{}")));
  const reply = await handle(world, req, url, readBody);
  const headers = { "content-type": "application/json; charset=utf-8", ...API_HEADERS, ...reply.headers };
  res.writeHead(reply.status, headers);
  res.end(reply.raw ?? (reply.body === undefined ? undefined : JSON.stringify(reply.body)));
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/__mock/")) return await control(req, res, url);
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (PAGES[url.pathname] && freshPages) world = createWorld(scenario);
    if (PAGES[url.pathname]) return await serveFile(res, join(DIST, PAGES[url.pathname]), PAGE_HEADERS);
    if (url.pathname.startsWith("/assets/") && !url.pathname.includes("..")) return await serveFile(res, join(DIST, url.pathname), ASSET_HEADERS);
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  } catch (e) {
    console.error(e);
    res.writeHead(500, { "content-type": "text/plain" }).end(String(e));
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
