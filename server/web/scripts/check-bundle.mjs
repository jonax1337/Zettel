// Guards what the server ships of the web app (web/dist): the pages must run under the strict CSP of plan 3.7
// (no inline script or style, nothing from outside), and the desktop app's Tauri code must not have come along.
// Run after `pnpm --filter zettel-server build:web`; exits 1 and lists the offences.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PAGES = ["setup.html", "admin.html"];
/** Raw size of all scripts together; the build is ~0.4 MB, so a jump past this is a library that came along. */
export const MAX_SCRIPT_BYTES = 600 * 1024;

const TAURI_MARKERS = ["__TAURI", "@tauri-apps", "plugin:sql", "plugin:fs", "plugin:dialog", "plugin:shell"];
const FORBIDDEN_IN_SCRIPTS = [
  [/\beval\s*\(/, "eval()"],
  [/\bnew\s+Function\s*\(/, "new Function()"],
];

const read = (path) => readFileSync(path, "utf8");

function pageOffences(name, html, assets) {
  const out = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const [, attributes, body] = match;
    if (!/\bsrc\s*=/.test(attributes)) out.push(`${name}: inline <script>`);
    else if (body.trim() !== "") out.push(`${name}: <script src> with a body`);
    if (!/\btype\s*=\s*"module"/.test(attributes)) out.push(`${name}: <script> that is no module`);
  }
  if (/<style\b/i.test(html)) out.push(`${name}: inline <style>`);
  if (/\sstyle\s*=/i.test(html)) out.push(`${name}: style attribute`);
  if (/\son[a-z]+\s*=/i.test(html)) out.push(`${name}: event handler attribute`);
  for (const [, url] of html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/gi)) {
    if (/^(?:[a-z]+:)?\/\//i.test(url)) out.push(`${name}: external reference ${url}`);
    else if (!url.startsWith("/assets/") || !assets.has(url.slice("/assets/".length))) out.push(`${name}: reference to ${url}, which is not in assets`);
  }
  return out;
}

/** The offences of a built web folder as readable lines; an empty list means the bundle may ship. */
export function checkBundle(dir) {
  const out = [];
  const assetsDir = join(dir, "assets");
  for (const page of PAGES) if (!existsSync(join(dir, page))) out.push(`${page} is missing`);
  if (!existsSync(assetsDir)) return [...out, "assets/ is missing"];
  const assets = new Set(readdirSync(assetsDir));
  for (const page of PAGES) if (existsSync(join(dir, page))) out.push(...pageOffences(page, read(join(dir, page)), assets));

  let scriptBytes = 0;
  for (const file of assets) {
    const path = join(assetsDir, file);
    if (file.endsWith(".js")) {
      const text = read(path);
      scriptBytes += statSync(path).size;
      for (const marker of TAURI_MARKERS) if (text.includes(marker)) out.push(`assets/${file}: Tauri code (${marker})`);
      for (const [pattern, what] of FORBIDDEN_IN_SCRIPTS) if (pattern.test(text)) out.push(`assets/${file}: ${what}`);
    } else if (file.endsWith(".css")) {
      const text = read(path);
      if (/@import\b/.test(text)) out.push(`assets/${file}: @import`);
      if (/url\(\s*["']?(?:[a-z]+:)?\/\//i.test(text)) out.push(`assets/${file}: external url()`);
    }
  }
  if (scriptBytes > MAX_SCRIPT_BYTES) out.push(`scripts total ${scriptBytes} bytes, more than the ${MAX_SCRIPT_BYTES} allowed`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
  const offences = checkBundle(dir);
  if (offences.length > 0) {
    console.error(`web bundle breaks the CSP rules:\n${offences.map((o) => `  - ${o}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`web bundle ok: ${dir}`);
}
