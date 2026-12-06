/** What the Rust commands for the paired Zettel Server answer with (`core_server.rs`). */

/** The paired server; name, version and time zone are what the server says about itself. */
export type ServerInfo = {
  address: string;
  name: string | null;
  version: string | null;
  timeZone: string | null;
  /** This app's own entry in the server's device list. */
  deviceId: string | null;
};

/**
 * How the paired server is doing. Only "unreachable" is worth asking again by itself; a locked or
 * unknown device ("unpaired") is turned away and counted against the address's failed attempts each time.
 */
export type ConnectionState =
  | { state: "connected"; info: ServerInfo }
  | { state: "unreachable" | "locked" | "unpaired" | "refused"; message: string };

/** A device of the server's list. */
export type ServerDevice = {
  id: string;
  name: string;
  role: "desktop" | "phone";
  platform: string;
  created: string;
  lastSeen: string | null;
  locked: boolean;
};
