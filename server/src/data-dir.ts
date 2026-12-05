import { mkdirSync } from "node:fs";
import { join } from "node:path";

/** What the server keeps in its data directory (plan: "Datenverzeichnis des Servers"). */
export type DataDir = {
  root: string;
  database: string;
  documents: string;
  state: string;
  /** Certificate and key of the TLS mode; zettel-host creates the folder with them. */
  tls: string;
  cache: string;
};

function dataDirAt(root: string): DataDir {
  return {
    root,
    database: join(root, "zettel.db"),
    documents: join(root, "documents"),
    state: join(root, "state"),
    tls: join(root, "state", "tls"),
    cache: join(root, "cache"),
  };
}

/**
 * Creates the data directory and its folders where missing. New folders are private to the server's
 * user on Linux and macOS; the database and, later, the device tokens live here.
 */
export function prepareDataDir(root: string): DataDir {
  const dir = dataDirAt(root);
  for (const path of [dir.root, dir.documents, dir.state, dir.cache]) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
  }
  return dir;
}
