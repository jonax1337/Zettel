import { invoke, isTauri } from "@tauri-apps/api/core";

/** The pairing as the app's Rust part shows it; the token stays there. */
export type ConnectionInfo = {
  server: string;
  fingerprint: string | null;
  deviceId: string;
  serverName: string | null;
  /** Sample data on the phone in place of a server (`demo.rs`); unpairing ends it. */
  demo: boolean;
};
export type ServerStatus = { name: string | null; version: string | null };

/** A failed command of the app's Rust part: `code` for the app's decisions, the message to show. */
export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const isCommandError = (value: unknown): value is { code: string; message: string } =>
  typeof value === "object" && value !== null && "code" in value && "message" in value;

/** Invokes a command of the app's Rust part; its failures arrive as CommandError. */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw isCommandError(error) ? new CommandError(error.code, error.message) : error;
  }
}

/** The phone's offset from UTC in minutes; the demo tells its today by it. */
const utcOffsetMinutes = () => -new Date().getTimezoneOffset();

type Check =
  | { state: "unchecked" }
  | { state: "checking" }
  | { state: "online"; server: ServerStatus }
  | { state: "failed"; error: unknown };

class Connection {
  info = $state<ConnectionInfo | null>(null);
  loaded = $state(false);
  check = $state<Check>({ state: "unchecked" });

  /** Reads the pairing and, when there is one, checks it against the server. */
  async load() {
    // Outside the app shell (`pnpm dev` in a browser) there is no key store: unpaired.
    this.info = isTauri() ? await call<ConnectionInfo | null>("connection") : null;
    // Summer time or a journey since the demo began.
    if (this.info?.demo) await call("demo_time_zone", { utcOffsetMinutes: utcOffsetMinutes() });
    this.loaded = true;
    if (this.info) await this.verify();
  }

  async verify() {
    this.check = { state: "checking" };
    try {
      this.check = { state: "online", server: await call<ServerStatus>("check_connection") };
    } catch (error) {
      this.check = { state: "failed", error };
    }
  }

  async pairFromLink(link: string, deviceName: string) {
    this.paired(await call<ConnectionInfo>("pair_from_link", { link, deviceName }));
  }

  async pairByHand(entry: { server: string; code: string; fingerprint: string; deviceName: string }) {
    this.paired(await call<ConnectionInfo>("pair_by_hand", { ...entry, fingerprint: entry.fingerprint || null }));
  }

  async startDemo() {
    this.paired(await call<ConnectionInfo>("start_demo", { utcOffsetMinutes: utcOffsetMinutes() }));
  }

  async unpair() {
    await call("unpair");
    this.info = null;
    this.check = { state: "unchecked" };
  }

  private paired(info: ConnectionInfo) {
    this.info = info;
    this.check = { state: "unchecked" };
    void this.verify();
  }
}

export const connection = new Connection();
