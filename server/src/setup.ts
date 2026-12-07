import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { httpsOrigin } from "./addresses";
import { cleanText } from "./devices";
import { error, HttpError } from "./reply";

export const SETUP_FILE = "setup.json";
const FILE_VERSION = 1;
export const SERVER_NAME_MAX_LENGTH = 64;

/** A server is open for setup from the start that creates its database until "Fertig" or the first paired desktop app. */
export type SetupState = "open" | "done";

type SetupData = { name: string; address: string | null; state: SetupState };

/** What the setup link (plan 6.2) may still do: both close with the first paired device and with the end of the setup. */
export type SetupLinkRights = { import: boolean; address: boolean };

/**
 * `state/setup.json`: the server's name and address and whether it is still being set up, kept beside
 * `devices.json` outside the database. Only a start that creates the database writes it (`create`); a directory
 * without it, every server up to 0.30, counts as set up. Only the running server writes the file, each time as
 * a whole (temporary file, then rename).
 */
export class SetupStore {
  private constructor(
    private readonly path: string,
    private data: SetupData,
  ) {}

  /** The setup of an existing data directory; without the file it is done, named after this machine, without an address. */
  static open(path: string): SetupStore {
    if (!existsSync(path)) return new SetupStore(path, { name: hostname(), address: null, state: "done" });
    const file = JSON.parse(readFileSync(path, "utf8")) as { version: number } & SetupData;
    if (file.version !== FILE_VERSION) throw new Error(`${path}: unbekannte Version ${file.version}`);
    return new SetupStore(path, { name: file.name, address: file.address, state: file.state });
  }

  /** A new data directory: open, named after this machine, without an address. */
  static create(path: string): SetupStore {
    const store = new SetupStore(path, { name: hostname(), address: null, state: "open" });
    store.save();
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

  update(change: SetupChange): void {
    this.data = { ...this.data, ...change };
    this.save();
  }

  /** Ends the setup for good; false when it was done already. */
  finish(): boolean {
    if (this.data.state === "done") return false;
    this.data = { ...this.data, state: "done" };
    this.save();
    return true;
  }

  /** A device that is paired locks import and address: what the owner would set up was set up by then. */
  linkRights(deviceCount: number): SetupLinkRights {
    const open = this.data.state === "open" && deviceCount === 0;
    return { import: open, address: open };
  }

  private save(): void {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ version: FILE_VERSION, ...this.data }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.path);
  }
}

/** What the admin API shows of the setup. */
export function describeSetup(setup: SetupStore, deviceCount: number) {
  return { name: setup.name, address: setup.address, state: setup.state, setupLink: setup.linkRights(deviceCount) };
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
