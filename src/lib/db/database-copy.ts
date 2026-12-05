import { execute } from "./client";

/** Writes a consistent copy of the open database to `path` (`VACUUM INTO`); the file must not exist yet. */
export async function writeDatabaseCopy(path: string): Promise<void> {
  await execute("VACUUM INTO ?", [path]);
}
