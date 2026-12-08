/** What the Rust commands of the server setup answer with (`src-tauri/src/server_setup`, Windows only). */
import type { IntegrityReport } from "$lib/db/seals";
import type { ServerInfo } from "./server-types";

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
  | "otherDrive"
  | "linked";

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

/** The setup of the server on this PC, as its admin API describes it (`server_admin_*`, `server/src/setup.ts`). */
export type ServerSetupInfo = {
  name: string;
  /** The address of the server that the stored setup names; `null` when none was given. */
  address: string | null;
  /** The address new pairing links carry: `--public-url`, else `address`, else the one the server listens on. */
  effectiveAddress: string;
  /** `--public-url` of the server's start wins over `address`. */
  addressOverridden: boolean;
  /** "open" until the setup is finished: pairing, restore or `finishServerSetup`. */
  state: "open" | "done";
  /** What the one-time setup link may still do; once a device is paired, only the admin can. */
  setupLink: { import: boolean; address: boolean };
};

/** A field that is left out stays as it is; `address: null` clears the address. */
export type ServerSetupChange = { name?: string; address?: string | null };

export type ServerPairingCode = {
  /** As shown to a person, with a dash: `ABCD-2345`. */
  code: string;
  role: "desktop" | "phone";
  /** ISO time. */
  expiresAt: string;
  address: string;
  fingerprint: string | null;
  /** `zettel://pair?…`, what the QR code carries. */
  link: string;
  /** The QR code as SVG, rendered by the server. */
  qrSvg: string;
};

/** The server's report of a restore; its own backup of the earlier state is `safetyBackup`. */
export type ServerRestoreReport = {
  restored: string;
  kept: string | null;
  safetyBackup: string;
  schema: { backup: number; current: number };
  warnings: string[];
  integrity: IntegrityReport | { error: string };
};

/** How pairing with the server on this PC ended: `alreadyPaired` when this app was paired to it before and the server still accepts that. */
export type ServerLocalPairing = { info: ServerInfo; alreadyPaired: boolean };
