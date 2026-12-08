import { renameSync, writeFileSync } from "node:fs";

/**
 * Writes `value` as JSON to `path` as a whole: a temporary file next to it (readable by the owner only), then a
 * rename, so a crash leaves either the old or the new file. The same way `setup.json` and `devices.json` are written.
 */
export function writeJsonAtomic(path: string, value: unknown): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
