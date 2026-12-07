import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { httpsOrigin } from "./addresses";
import { cleanText } from "./devices";
import { error, HttpError } from "./reply";

export const SETUP_FILE = "setup.json";
const FILE_VERSION = 1;
export const SERVER_NAME_MAX_LENGTH = 64;
const FALLBACK_NAME = "Zettel Server";

/** A server is open for setup from the start that creates its database until "Fertig" or the first paired desktop app. */
export type SetupState = "open" | "done";

type SetupData = { name: string; address: string | null; state: SetupState; imported: boolean };

/** What the setup link (plan 6.2) may still do: both close with the first paired device and with the end of the setup. */
export type SetupLinkRights = { import: boolean; address: boolean };

/**
 * `state/setup.json`: the server's name and address and whether it is still being set up, kept beside
 * `devices.json` outside the database. Only a start that creates the database writes it (`create`); a directory
 * without it, every server up to 0.30, counts as set up. Only the running server writes the file, each time as
 * a whole (temporary file, then rename). `imported` says that a backup was restored over the setup link: the data was
 * not made on this server, so a restart gives no new link (see `SetupImport.restore`).
 */
export class SetupStore {
  private constructor(
    private readonly path: string,
    private data: SetupData,
  ) {}

  /**
   * The setup of an existing data directory; without the file it is done, named after this machine, without an
   * address. A file that is not what `save` writes is refused, not guessed at: the start fails and says so.
   */
  static open(path: string): SetupStore {
    if (!existsSync(path)) return new SetupStore(path, { name: machineName(), address: null, state: "done", imported: false });
    return new SetupStore(path, readSetupFile(path));
  }

  /** A new data directory: open, named after this machine, without an address. */
  static create(path: string): SetupStore {
    const store = new SetupStore(path, { name: machineName(), address: null, state: "open", imported: false });
    store.save(store.data);
    return store;
  }

  get name(): string {
    return this.data.name;
  }

  get address(): string | null {
    return this.data.address;
  }

  get state(): SetupState {
    return this.data.state;
  }

  get imported(): boolean {
    return this.data.imported;
  }

  update(change: SetupChange): void {
    this.replace({ ...this.data, ...change });
  }

  /** Ends the setup for good; false when it was done already. */
  finish(): boolean {
    if (this.data.state === "done") return false;
    this.replace({ ...this.data, state: "done" });
    return true;
  }

  /** Written before the restore replaces the data, and taken back when it did not. */
  setImported(imported: boolean): void {
    this.replace({ ...this.data, imported });
  }

  /** A device that is paired locks import and address: what the owner would set up was set up by then. */
  linkRights(deviceCount: number): SetupLinkRights {
    const open = this.data.state === "open" && deviceCount === 0;
    return { import: open, address: open };
  }

  /** Memory changes only once the file is written, so that a failed write leaves both as they were. */
  private replace(next: SetupData): void {
    this.save(next);
    this.data = next;
  }

  private save(data: SetupData): void {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ version: FILE_VERSION, ...data }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.path);
  }
}

/** The name of this machine as a server name: cleaned like one a user gives, with a fallback for a machine without one. */
const machineName = () => cleanText(hostname(), SERVER_NAME_MAX_LENGTH) ?? FALLBACK_NAME;

/** The fields of `setup.json` as `save` writes them, or an error that names the file and what to do about it. */
function readSetupFile(path: string): SetupData {
  const broken = (problem: string) =>
    new Error(`${path} ist beschädigt (${problem}). Datei löschen, dann gilt der Server als eingerichtet.`);
  let file: Partial<SetupData> & { version?: unknown };
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw broken("keine gültige JSON-Datei");
  }
  if (file === null || typeof file !== "object" || Array.isArray(file)) throw broken("kein JSON-Objekt");
  if (file.version !== FILE_VERSION) throw new Error(`${path}: unbekannte Version ${file.version}`);
  const name = cleanText(file.name, SERVER_NAME_MAX_LENGTH);
  if (name === null) throw broken("name fehlt");
  if (file.state !== "open" && file.state !== "done") throw broken("state ist weder open noch done");
  if (file.address !== null && typeof file.address !== "string") throw broken("address fehlt");
  // Absent in a file of a server that never imported over the link.
  if (file.imported !== undefined && typeof file.imported !== "boolean") throw broken("imported ist weder true noch false");
  let address: string | null = null;
  if (file.address !== null) {
    try {
      address = httpsOrigin(file.address, "Adresse");
    } catch (e) {
      throw broken((e as Error).message);
    }
  }
  return { name, address, state: file.state, imported: file.imported ?? false };
}

/**
 * What the admin API shows of the setup. `address` is the stored one; `effectiveAddress` is what new pairing links
 * carry, and `addressOverridden` says that `--public-url` leaves the stored one without effect.
 */
export function describeSetup(setup: SetupStore, deviceCount: number, link: { address: () => string; publicUrl: string | null }) {
  return {
    name: setup.name,
    address: setup.address,
    effectiveAddress: link.address(),
    addressOverridden: link.publicUrl !== null && setup.address !== null && setup.address !== link.publicUrl,
    state: setup.state,
    setupLink: setup.linkRights(deviceCount),
  };
}

export type SetupChange = { name?: string; address?: string | null };

const badRequest = (message: string) => new HttpError(error(400, "BAD_REQUEST", message));

/** The change a PUT asks for: a name, an address (an https origin, or null for none) or both; left out stays as it is. */
export function parseSetupChange(body: Record<string, unknown>): SetupChange {
  const change: SetupChange = {};
  if (body.name !== undefined) {
    const name = cleanText(body.name, SERVER_NAME_MAX_LENGTH);
    if (name === null) throw badRequest("name muss ein Text mit Zeichen sein.");
    change.name = name;
  }
  if (body.address !== undefined) {
    if (body.address !== null && typeof body.address !== "string") throw badRequest("address muss Text oder null sein.");
    try {
      change.address = body.address === null ? null : httpsOrigin(body.address, "Adresse");
    } catch (e) {
      throw badRequest((e as Error).message);
    }
  }
  if (Object.keys(change).length === 0) throw badRequest("name oder address fehlt.");
  return change;
}
