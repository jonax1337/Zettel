import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * `server-setup.json`: where the server that the desktop app set up on this PC keeps its data, written by the
 * assistant (plan 6.5) and read by `zettel-server stop --setup-file` and `start --setup-file`. `dataDir` is the
 * `--data` folder (a relative path counts from the folder of this file), `port` the `--port` of the server for
 * devices, `task` the full name of the task of the Task Scheduler that runs it.
 */
export type ServerSetupFile = { version: 1; dataDir: string; port: number; task: string | undefined };

/** The file, with `dataDir` made absolute; null when there is none, which is no error: no server was set up this way. */
export function readServerSetupFile(path: string): ServerSetupFile | null {
  if (!existsSync(path)) return null;
  let file: Partial<ServerSetupFile>;
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} ist keine gültige JSON-Datei.`);
  }
  if (file === null || typeof file !== "object" || Array.isArray(file)) throw new Error(`${path} ist keine Einrichtungsdatei: erwartet wird ein JSON-Objekt mit version, dataDir und port.`);
  if (file.version !== 1) throw new Error(`${path}: unbekannte Version ${file.version}`);
  if (typeof file.dataDir !== "string" || file.dataDir === "") throw new Error(`${path}: dataDir fehlt.`);
  if (!Number.isInteger(file.port) || file.port! < 1 || file.port! > 65535) throw new Error(`${path}: port muss eine Zahl von 1 bis 65535 sein.`);
  if (file.task !== undefined && (typeof file.task !== "string" || file.task === "")) throw new Error(`${path}: task muss der Name einer Aufgabe sein.`);
  return { version: 1, dataDir: resolve(dirname(path), file.dataDir), port: file.port!, task: file.task };
}
