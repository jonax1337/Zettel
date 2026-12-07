/** What the Rust commands of the server setup answer with (`src-tauri/src/server_setup`, Windows only). */

/** How an adapter is classified; the assistant lists them in this order and preselects the first home network. */
export type AdapterKind = "home" | "noGateway" | "vpn" | "virtual";

/** The profile Windows gave a network; the firewall rule opens the port for "private" only. */
export type NetworkProfile = "public" | "private" | "domain";

export type SetupAdapter = {
  name: string;
  description: string;
  addresses: string[];
  gateway: string | null;
  kind: AdapterKind;
  profile: NetworkProfile | null;
};

export type FolderState = "new" | "empty" | "existingServerData";

export type FolderProblem =
  | "notAbsolute"
  | "unclean"
  | "driveRoot"
  | "notOnLocalDisk"
  | "notOnFixedDisk"
  | "insideAppFolder"
  | "synchronized"
  | "notAFolder"
  | "notCreatable"
  | "notEmpty"
  | "tooLong"
  | "otherDrive";

/** The verdict on a data folder; a refusal carries the German text for the user. */
export type FolderCheck =
  | { status: "ok"; path: string; state: FolderState }
  | { status: "refused"; problem: FolderProblem; message: string };

/** `server-setup.json` in the app's data folder. */
export type SetupFile = { version: 1; dataDir: string; port: number; task: string };

/** "boot": the server starts with the PC; "logon": only while the user is logged on. */
export type Autostart = "boot" | "logon" | "other";

export type SetupState = {
  /** `ours`: the task starts this installation's server as this user; the setup changes no other. */
  task: { ours: boolean; autostart: Autostart; restarts: boolean } | null;
  rule: { enabled: boolean; privateOnly: boolean; program: string; port: number | null } | null;
  running: boolean;
  homeProfile: NetworkProfile | null;
  setup: SetupFile | null;
};
