import { readFileSync } from "node:fs";

/** The file exists but could not be read (permissions, a directory in its place, a failing disk): not the same as a broken file. */
export class StateFileReadError extends Error {
  constructor(path: string, code: string) {
    super(`${path} kann nicht gelesen werden (${code}). Berechtigungen und Datenträger prüfen.`);
  }
}

/** The text of a state file, or null when there is no such file. Any other failure to read it is a `StateFileReadError` with the system's code. */
export function readStateFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unbekannt";
    if (code === "ENOENT") return null;
    throw new StateFileReadError(path, code);
  }
}
