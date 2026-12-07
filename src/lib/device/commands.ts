/**
 * Commands that stay on the computer the app runs on, whoever holds the data: the
 * mail program, the operating system's text recognition (connected: of a file the server holds, read here), ERiC (certificate and PIN
 * never leave the computer), the updater, "Speichern unter", the PDF viewer, and the
 * connection to a Zettel Server (`core_calls`, the pairing, its change feed, and `pick_files` and `upload_to_server`, which open the dialog and send a file picked here by its handle, and `choose_save_target`, the save dialog whose choice is the only place a paired app writes to; the token stays in this computer's key store)
 * and the files it downloads from there (`download_server_*`, `open_server_file`, `save_server_file`).
 * The mode of the next start (`next_connection_mode`, `set_connection_mode`, `carry_over_connection_mode`) is the device's too.
 * So are the steps of setting up a server on this PC (`server_setup_*`: adapters, data folder, the elevated step, state, removal) and its administration from the app (`server_admin_*`: setup, restore, a phone's code, pairing this app; Rust holds the admin key); outside Windows they answer that this system is not supported yet.
 * Local-only commands (sandbox, tenants, the CLI, `open_database`) exist only while the app keeps
 * its data itself; a connected app will hide what uses them.
 *
 * Host commands (where the data lives) go through `host.call` in `$lib/host`.
 * `device-commands.test.ts` checks this list against the Rust signatures and that
 * every registered command is either a host, a device or a local-only command.
 */
import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import type { CallResult, WireCall } from "$lib/core/codec";
import type { ConnectionMode } from "./connection-mode";
import type { ConnectionState, ServerDevice, ServerInfo } from "./core-server";
import type { EricFilingRecord } from "$lib/db/eric-filings";
import type { EricClaim, EricResult, EricStatus, EricSubmission, KeptEricFilings } from "$lib/elster/eric";
import type { MailMessage, MailOutcome } from "$lib/mail/send";
import type { RecognizedText } from "./text-recognition";
import type {
  FolderCheck,
  ServerLocalPairing,
  ServerPairingCode,
  ServerRestoreReport,
  ServerSetupChange,
  ServerSetupInfo,
  SetupAdapter,
  SetupState,
} from "./server-setup";
import type { UpdateChannel, UpdateMetadata } from "./updater";
import type { FileFilter, PickedByRust, UploadedFile, UploadPurpose } from "./upload";

/** A data set the desktop app can switch to; the built-in one has the id `default`. */
export type TenantEntry = {
  id: string;
  label: string;
  path: string;
  current: boolean;
};

/** What a tenant's database is chosen as in Rust's dialog: a new file or an existing database of Zettel's. */
export type DatabaseChoice = "new" | "existing";

type NoArgs = Record<never, never>;

export type DeviceCommands = {
  recognize_document_text: [{ path: string }, RecognizedText];
  recognize_server_file: [{ path: string }, RecognizedText];
  save_text_file: [{ path: string; content: string }, string];
  save_binary_file: [{ path: string; content: number[] }, string];
  open_pdf_preview: [{ path: string }, void];
  download_server_file: [{ path: string }, string];
  download_server_preview: [{ path: string }, string];
  open_server_file: [{ path: string }, void];
  reveal_server_file: [{ path: string }, void];
  reveal_download: [{ path: string }, void];
  save_server_file: [{ path: string; target: string }, string];
  discard_server_files: [NoArgs, void];
  compose_mail: [{ request: MailMessage }, MailOutcome];
  check_for_update: [{ channel: UpdateChannel }, UpdateMetadata | null];
  eric_status: [NoArgs, EricStatus];
  eric_record_consent: [NoArgs, number];
  eric_open_privacy_notice: [NoArgs, void];
  eric_validate: [{ submission: EricSubmission }, EricResult];
  eric_send: [
    {
      submission: EricSubmission;
      certificatePath: string;
      pin: string;
      protocolStem: string;
      dataSet: string;
      record: EricFilingRecord;
    },
    EricResult,
  ];
  eric_pending_filings: [NoArgs, KeptEricFilings];
  eric_upload_protocol: [{ id: string }, UploadedFile];
  eric_save_protocol: [{ id: string }, string | null];
  eric_claim_filing: [{ id: string }, EricClaim];
  eric_release_filing: [{ id: string }, void];
  eric_forget_filing: [{ id: string }, void];
  core_calls: [{ calls: WireCall[] }, CallResult[]];
  pair_core_server: [{ link: string; deviceName: string }, ServerInfo];
  core_server_address: [NoArgs, string | null];
  core_server_info: [NoArgs, ServerInfo];
  core_server_state: [NoArgs, ConnectionState];
  core_server_devices: [NoArgs, ServerDevice[]];
  core_server_set_device_locked: [{ id: string; locked: boolean }, ServerDevice];
  unpair_core_server: [NoArgs, void];
  pick_files: [{ title: string | null; filters: FileFilter[]; multiple: boolean }, PickedByRust[]];
  choose_save_target: [{ defaultPath: string; filters: FileFilter[] }, string | null];
  upload_to_server: [{ handle: string; purpose: UploadPurpose }, UploadedFile];
  watch_core_server: [NoArgs, void];
  next_connection_mode: [NoArgs, ConnectionMode];
  set_connection_mode: [{ mode: ConnectionMode }, void];
  carry_over_connection_mode: [{ mode: ConnectionMode }, boolean];
  server_setup_adapters: [NoArgs, SetupAdapter[]];
  server_setup_default_folder: [NoArgs, string];
  server_setup_check_folder: [{ path: string }, FolderCheck];
  server_setup_state: [NoArgs, SetupState];
  server_setup_install: [{ dataDir: string; port: number }, SetupState];
  server_setup_remove: [NoArgs, SetupState];
  server_admin_setup: [NoArgs, ServerSetupInfo];
  server_admin_change_setup: [{ change: ServerSetupChange }, ServerSetupInfo];
  server_admin_finish_setup: [NoArgs, ServerSetupInfo];
  server_admin_restore: [{ path: string; password: string | null }, ServerRestoreReport];
  server_admin_phone_code: [NoArgs, ServerPairingCode];
  server_admin_pair_this_app: [{ deviceName: string }, ServerLocalPairing];
};

export type LocalOnlyCommands = {
  is_sandbox: [NoArgs, boolean];
  next_sandbox: [NoArgs, boolean];
  set_sandbox: [{ enabled: boolean }, void];
  list_tenants: [NoArgs, TenantEntry[]];
  choose_tenant_database: [{ choice: DatabaseChoice; fileName: string | null }, string | null];
  add_tenant: [{ label: string; path: string }, string];
  set_active_tenant: [{ id: string }, void];
  relocate_active_tenant: [{ path: string; label: string }, void];
  remove_tenant: [{ id: string }, void];
  get_active_db_url: [NoArgs, string];
  open_inbox_folder: [NoArgs, void];
  cli_path: [NoArgs, string | null];
  import_logo: [{ srcPath: string }, string];
  open_database: [NoArgs, string];
};

type Commands = DeviceCommands & LocalOnlyCommands;
export type DeviceCommand = keyof Commands;
type ArgsOf<C extends DeviceCommand> = Commands[C][0];
type ResultOf<C extends DeviceCommand> = Commands[C][1];

type ArgNames<T> = { [C in keyof T]: T[C] extends [infer A, unknown] ? readonly (keyof A)[] : never };

export const DEVICE_COMMAND_ARGS = {
  recognize_document_text: ["path"],
  recognize_server_file: ["path"],
  save_text_file: ["path", "content"],
  save_binary_file: ["path", "content"],
  open_pdf_preview: ["path"],
  download_server_file: ["path"],
  download_server_preview: ["path"],
  open_server_file: ["path"],
  reveal_server_file: ["path"],
  reveal_download: ["path"],
  save_server_file: ["path", "target"],
  discard_server_files: [],
  compose_mail: ["request"],
  check_for_update: ["channel"],
  eric_status: [],
  eric_record_consent: [],
  eric_open_privacy_notice: [],
  eric_validate: ["submission"],
  eric_send: ["submission", "certificatePath", "pin", "protocolStem", "dataSet", "record"],
  eric_pending_filings: [],
  eric_upload_protocol: ["id"],
  eric_save_protocol: ["id"],
  eric_claim_filing: ["id"],
  eric_release_filing: ["id"],
  eric_forget_filing: ["id"],
  core_calls: ["calls"],
  pair_core_server: ["link", "deviceName"],
  core_server_address: [],
  core_server_info: [],
  core_server_state: [],
  core_server_devices: [],
  core_server_set_device_locked: ["id", "locked"],
  unpair_core_server: [],
  pick_files: ["title", "filters", "multiple"],
  choose_save_target: ["defaultPath", "filters"],
  upload_to_server: ["handle", "purpose"],
  watch_core_server: [],
  next_connection_mode: [],
  set_connection_mode: ["mode"],
  carry_over_connection_mode: ["mode"],
  server_setup_adapters: [],
  server_setup_default_folder: [],
  server_setup_check_folder: ["path"],
  server_setup_state: [],
  server_setup_install: ["dataDir", "port"],
  server_setup_remove: [],
  server_admin_setup: [],
  server_admin_change_setup: ["change"],
  server_admin_finish_setup: [],
  server_admin_restore: ["path", "password"],
  server_admin_phone_code: [],
  server_admin_pair_this_app: ["deviceName"],
} as const satisfies ArgNames<DeviceCommands>;

export const LOCAL_ONLY_COMMAND_ARGS = {
  is_sandbox: [],
  next_sandbox: [],
  set_sandbox: ["enabled"],
  list_tenants: [],
  choose_tenant_database: ["choice", "fileName"],
  add_tenant: ["label", "path"],
  set_active_tenant: ["id"],
  relocate_active_tenant: ["path", "label"],
  remove_tenant: ["id"],
  get_active_db_url: [],
  open_inbox_folder: [],
  cli_path: [],
  import_logo: ["srcPath"],
  open_database: [],
} as const satisfies ArgNames<LocalOnlyCommands>;

type CallArgs<C extends DeviceCommand> = keyof ArgsOf<C> extends never ? [] : [args: ArgsOf<C>];

export const device = {
  /** Runs a device or local-only command; one without arguments is invoked without an argument object, as before. */
  call<C extends DeviceCommand>(command: C, ...args: CallArgs<C>): Promise<ResultOf<C>> {
    return args.length === 0
      ? invoke<ResultOf<C>>(command)
      : invoke<ResultOf<C>>(command, args[0] as InvokeArgs);
  },
};
