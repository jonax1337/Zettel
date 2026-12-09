import { describe, expect, it } from "vitest";
import { sourceImports } from "$lib/testing/imports";

/**
 * The interface (routes, components, UI building blocks) reaches the database, the host and the
 * computer only through named functions in `src/lib`: a `host.call` must be able to run where the
 * data lives, and the device and local-only commands must stay where a connected app can hide them.
 */
const SURFACE = import.meta.glob<string>(
  ["/src/routes/**/*.{svelte,ts}", "/src/lib/components/**/*.{svelte,ts}", "/src/lib/ui/**/*.{svelte,ts}", "/src/App.svelte", "!/src/**/*.test.ts"],
  { query: "?raw", import: "default", eager: true },
);

/** Modules only the core and the device part may import. */
const FORBIDDEN = ["/src/lib/db/client", "/src/lib/host", "/src/lib/device/commands"];

describe("the interface", () => {
  it("is not empty", () => {
    expect(Object.keys(SURFACE).length).toBeGreaterThan(100);
  });

  it("imports neither client.ts, host.ts nor the raw device commands", () => {
    const offenders = Object.entries(SURFACE).flatMap(([path, source]) =>
      sourceImports(path, source)
        .filter((entry) => !entry.typeOnly && FORBIDDEN.includes(entry.resolved))
        .map((entry) => `${path}: ${entry.specifier}`),
    );
    expect(offenders).toEqual([]);
  });

  it("calls no command by name", () => {
    const offenders = Object.entries(SURFACE)
      .filter(([, source]) => /\b(?:host|device)\.call\s*\(/.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});

describe("sourceImports", () => {
  it("resolves aliases and relative paths and marks type-only imports", () => {
    const source = [
      'import { a } from "$lib/host";',
      'import type { B } from "../lib/db/client";',
      'export { c } from "./c.ts";',
      'const d = await import("$lib/device/commands");',
      'import "./side-effect";',
    ].join("\n");
    expect(sourceImports("/src/routes/X.svelte", source)).toEqual([
      { specifier: "$lib/host", resolved: "/src/lib/host", typeOnly: false },
      { specifier: "../lib/db/client", resolved: "/src/lib/db/client", typeOnly: true },
      { specifier: "./c.ts", resolved: "/src/routes/c", typeOnly: false },
      { specifier: "$lib/device/commands", resolved: "/src/lib/device/commands", typeOnly: false },
      { specifier: "./side-effect", resolved: "/src/routes/side-effect", typeOnly: false },
    ]);
  });
});
