import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The pages run under a CSP without 'unsafe-inline' and show text from the server (names, QR SVG, logs): no source in
// this folder may turn a string into markup or code.
const FORBIDDEN: [RegExp, string][] = [
  [/\{@html\b/, "{@html}"],
  [/\b(?:inner|outer)HTML\b/, "innerHTML/outerHTML"],
  [/\binsertAdjacentHTML\b/, "insertAdjacentHTML"],
  [/\bdocument\.write\b/, "document.write"],
  [/\beval\s*\(/, "eval("],
  [/\bnew\s+Function\b/, "new Function"],
  [/\bstyle\s*=\s*["'{]/, "an inline style attribute"],
];

export function offences(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([name, text]) => FORBIDDEN.filter(([pattern]) => pattern.test(text)).map(([, what]) => `${name}: ${what}`));
}

function sources(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, sources(path));
    else if (/\.(svelte|ts)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) files[path] = readFileSync(path, "utf8");
  }
  return files;
}

describe("web sources", () => {
  it("never build markup or code from strings", () => {
    const files = sources(import.meta.dirname);
    expect(Object.keys(files).length).toBeGreaterThan(20);
    expect(offences(files)).toEqual([]);
  });

  it("the rule sees each forbidden construct", () => {
    const samples = ["<div>{@html x}</div>", "el.innerHTML = x", "el.insertAdjacentHTML('a', x)", "document.write(x)", "eval(x)", "new Function(x)", '<div style="color:red">'];
    for (const sample of samples) expect(offences({ "sample.svelte": sample }), sample).toHaveLength(1);
    expect(offences({ "ok.svelte": "<div class={x}>{text}</div>" })).toEqual([]);
  });
});
