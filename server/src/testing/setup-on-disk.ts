import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What `state/setup.json` of a data directory holds now: the server writes it with every change of the setup. */
export const setupOnDisk = (dataDir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dataDir, "state", "setup.json"), "utf8"));
