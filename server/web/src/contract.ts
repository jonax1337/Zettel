// The HTTP contract of the server's setup and admin pages (plan 3.2 and 3.6). Shapes the plan names are copied;
// what it leaves open is marked "assumed" and is what the backend (WP4) has to match.

export type Role = "phone" | "desktop";

/** `{ error: { code, message } }` as every refusal of the server comes; `removed` is set by a failed restore that deleted the upload. */
export type ErrorBody = { error: { code: string; message: string; removed?: boolean } };

export type DeviceInfo = {
  id: string;
  name: string;
  role: Role;
  platform: string;
  /** ISO time. */
  created: string;
  lastSeen: string | null;
  locked: boolean;
};

export type BackupKind = "auto" | "manual" | "pre-restore" | "pre-update" | "import" | "other";
export type BackupInfo = { name: string; kind: BackupKind; size: number; modified: string };

/** A pairing code with the link it stands for and the QR code of that link as SVG text. */
export type IssuedCode = {
  code: string;
  role: Role;
  expiresAt: string;
  address: string;
  fingerprint: string | null;
  link: string;
  qrSvg: string;
};

/** What a restore answers: the server's report plus the text it formats from it (`formatRestore`). */
export type RestoreReport = {
  restored: string;
  kept: string | null;
  safetyBackup: string;
  schema: { backup: number; current: number };
  warnings: string[];
  text: string;
};

export type SetupState = "open" | "done";

/** `describeSetup`: what admin and setup show of the setup. */
export type SetupDescription = {
  name: string;
  address: string | null;
  effectiveAddress: string;
  addressOverridden: boolean;
  state: SetupState;
  setupLink: { import: boolean; address: boolean };
};

/** `GET /api/setup` (with `adminPasswordSet` as plan 3.6 adds it). */
export type SetupInfo = SetupDescription & {
  publicUrl: string | null;
  fingerprint: string | null;
  backupMaxBytes: number;
  backupFitsBytes: number;
  backupFreeBytes: number;
  adminPasswordSet: boolean;
  pairedDevices: number;
  /** Whether the server may look for newer releases (off until it is switched on). */
  updateCheck: boolean;
};

export type SetupSession = { sessionKey: string; expiresAt: string };

export type AdminState = { passwordSet: boolean; signedIn: boolean; csrf?: string };

export type Storage = { database: number; documents: number | null; backups: number; free: number };

export type AutoBackup = { enabled: boolean; intervalDays: number };

export type Overview = {
  name: string;
  version: string;
  startedAt: string;
  effectiveAddress: string;
  address: string | null;
  addressOverridden: boolean;
  fingerprint: string | null;
  transport: "tls" | "proxy";
  companion: boolean;
  setupState: SetupState;
  devices: { phone: number; desktop: number; locked: number };
  storage: Storage;
  lastBackup: BackupInfo | null;
  autoBackup: AutoBackup;
  /** A newer release than the installed one, found by the update search; null when there is none or the search is off. */
  update: { available: boolean; version: string } | null;
};

export type UpdateChannel = "stable" | "beta";
/** The signed feed of a release (`server.json`), as the server has checked it. */
export type UpdateFeed = {
  version: string;
  image: string;
  digest: string;
  composeRevision: number;
  minSelfUpdateFrom: string;
  /** Usually the address of the release's page; free text otherwise. Never markup. */
  notes: string;
  pubDate: string;
};
export type LastCheck = { at: string; ok: boolean; error?: string };
/** `GET /api/admin/updates`, and what the changes of the search and a check answer. */
export type UpdateStatus = {
  installed: string;
  check: boolean;
  channel: UpdateChannel;
  lastCheck: LastCheck | null;
  latest: UpdateFeed | null;
  available: boolean;
};

/** The steps of an update run, as the updater's journal has them (`PHASES` of the server); a test pins the list. */
export type UpdatePhase = "requested" | "pulled" | "draining" | "switching" | "verifying" | "done" | "rolling-back" | "rolled-back" | "failed" | "aborted";
/** The updater's heartbeat with what the server made of it. */
export type UpdateAgent = { protocol: number; composeRevision: number; version: string; at: string; alive: boolean; compatible: boolean };
export type UpdateRun = {
  runId: string;
  phase: UpdatePhase;
  from: string;
  to: string;
  step: "stopped" | "env" | "data" | null;
  /** The updater's own text; shown as text, never as markup. */
  error: string | null;
  startedAt: string;
  updatedAt: string;
};
/** `GET /api/admin/updates/run`: the updater and the last run it knows. */
export type UpdateRunSummary = {
  /** False in the companion mode, which has no data set of its own to update. */
  enabled: boolean;
  agent: UpdateAgent | null;
  run: UpdateRun | null;
  /** The updater refused a request (it checks everything once more), with its reason; `runId` names the request. */
  rejected: { runId: string; reason: string; at: string } | null;
  /** The request the server wrote that the updater has neither started nor refused yet (for two minutes at most): no second one is taken meanwhile. */
  pending: { runId: string; version: string; requestedAt: string } | null;
  /** The last run failed and the next one waits for the admin to confirm it. */
  needsConfirmation: boolean;
  /** A run is under way and the updater does not beat: it has to be started again to finish or reverse the run. */
  updaterMissing: boolean;
};
/** What `POST /api/admin/updates/install` answers (202): the run the updater is asked for. */
export type InstallAccepted = { runId: string; from: string; to: string };

/** The closed list of actions in the protocol (plan 3.3); a test pins it to `ADMIN_ACTIONS` of the server. */
export type EventAction =
  | "login" | "login-failed" | "logout" | "sessions-revoked"
  | "password-set" | "password-changed" | "password-reset"
  | "device-renamed" | "device-locked" | "device-unlocked" | "device-removed"
  | "code-issued" | "setup-changed" | "setup-done"
  | "backup-created" | "backup-downloaded" | "backup-uploaded" | "restore"
  | "update-settings-changed" | "update-requested" | "update-completed" | "update-rolled-back" | "update-failed";
export type EventVia = "web" | "cli" | "setup";
/** Flat, with the few fields each action may record (`DETAIL_FIELDS` of the server). */
export type EventDetail = Readonly<Record<string, string | number | boolean | null>>;
export type EventRow = { at: string; action: EventAction; detail: EventDetail; address: string; via: EventVia };

/** Assumed: the list answers wrap their rows like `GET /api/v1/devices` and `GET /api/backups` do. */
export type DevicesAnswer = { devices: DeviceInfo[] };
export type BackupsAnswer = { backups: BackupInfo[] };
export type EventsAnswer = { events: EventRow[] };
