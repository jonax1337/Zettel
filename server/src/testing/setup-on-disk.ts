import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What `state/setup.json` of a data directory holds now: the server writes it with every change of the setup. */
export const setupOnDisk = (dataDir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dataDir, "state", "setup.json"), "utf8"));

/**
 * Makes the next write of `state/setup.json` fail: a directory stands in its place, which nothing can be renamed over.
 * Returns the function that puts the file back as it was.
 */
export function blockSetupFile(dataDir: string): () => void {
  const path = join(dataDir, "state", "setup.json");
  const original = readFileSync(path);
  rmSync(path);
  mkdirSync(path);
  return () => {
    rmSync(path, { recursive: true });
    writeFileSync(path, original);
  };
}
