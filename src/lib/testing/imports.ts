/**
 * Static imports of a source file, for the tests that guard which part may import which. Reads the
 * text, so it sees `import … from`, `export … from` and `import("…")`; type-only imports are
 * reported with `typeOnly`, since they never load the module at runtime.
 */
export type SourceImport = { specifier: string; resolved: string; typeOnly: boolean };

const IMPORT_PATTERN =
  /\b(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

/** `$lib/x`, `./x` and `../x` as a path below `/src` without extension; packages stay as written. */
export function resolveSpecifier(fromPath: string, specifier: string): string {
  let path: string;
  if (specifier.startsWith("$lib/")) path = `/src/lib/${specifier.slice("$lib/".length)}`;
  else if (specifier.startsWith(".")) {
    const parts = fromPath.split("/").slice(0, -1);
    for (const segment of specifier.split("/")) {
      if (segment === "..") parts.pop();
      else if (segment !== ".") parts.push(segment);
    }
    path = parts.join("/");
  } else return specifier;
  return path.replace(/\.(ts|js)$/, "");
}

export function sourceImports(fromPath: string, source: string): SourceImport[] {
  return [...source.matchAll(IMPORT_PATTERN)].map((match) => {
    const specifier = match[2] ?? match[3];
    return { specifier, resolved: resolveSpecifier(fromPath, specifier), typeOnly: Boolean(match[1]) };
  });
}

/** The file an import resolves to among `files` (paths below `/src`), or null for packages and unknown paths. */
export function resolveFile(resolved: string, files: ReadonlySet<string>): string | null {
  for (const candidate of [resolved, `${resolved}.ts`, `${resolved}/index.ts`]) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}
