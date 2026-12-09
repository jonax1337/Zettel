/**
 * The host: what runs where the data lives (PDF and XML through the sidecar, the
 * documents folders, backups, the validator, the exchange rate). The core reaches it
 * only through `host.call`; in the desktop app that is a Tauri command of the same
 * name. Device commands (dialogs, mail, OCR, ERiC) and local-only commands (sandbox,
 * tenants) are not host commands.
 *
 * `HOST_COMMAND_ARGS` names each command's arguments as Tauri expects them (the Rust
 * parameters in camelCase); `host-commands.test.ts` checks it against the Rust
 * signatures and keeps `host-commands.json` (the list for `zettel-host`) in step.
 */
import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import type { InboxFile } from "./inbox";
import type { BankParseError, BankParseResult } from "./sidecar/bank";
import type { ExtractResult, ExtractTextResult } from "./sidecar/extract";
import type { PdfVersion } from "./sidecar/invoice";
import type { PreviewKind } from "./sidecar/pdf-preview";
import type { SheetSuccess } from "./sidecar/preview";
import type { SidecarError, SidecarResponse, XrechnungSuccess } from "./sidecar/types";
import type { RustReport, RustStatus } from "./validator";
import type { ArchiveText } from "./reports/year-archive";

export type FilingProtocolForm = "ustva" | "euer" | "ust" | "zm";
export type RestoreSections = { customers: boolean; invoices: boolean; settings: boolean };
export type ArchiveSummary = { written: number; missing: string[] };

type NoArgs = Record<never, never>;

/** Arguments and result of every host command. */
export type HostCommands = {
  generate_invoice: [{ payload: object }, SidecarResponse];
  generate_offer: [{ payload: object }, SidecarResponse];
  generate_reminder: [{ payload: object }, SidecarResponse];
  generate_xrechnung: [{ payload: object }, XrechnungSuccess | SidecarError];
  generate_pdf_preview: [{ kind: PreviewKind; id: number; payload: object }, SidecarResponse];
  render_document_html: [{ payload: object }, SheetSuccess | SidecarError];
  extract_zugferd: [{ pdfPath: string }, ExtractResult];
  extract_text_pdf: [{ pdfPath: string }, ExtractTextResult];
  extract_einvoice_xml: [{ xmlPath: string }, ExtractResult];
  extract_text_fields: [{ text: string }, ExtractTextResult];
  parse_bank_statement: [{ path: string; format: string }, BankParseResult | BankParseError];
  list_inbox: [NoArgs, InboxFile[]];
  inbox_contains: [{ path: string }, boolean];
  add_to_inbox: [{ paths: string[] }, string[]];
  remove_inbox_file: [{ path: string }, void];
  set_aside_inbox_file: [{ path: string }, string];
  import_expense_pdf: [{ srcPath: string; vendorSlug: string | null }, string];
  import_transaction_document: [{ srcPath: string; year: number }, string];
  import_filing_protocol: [{ srcPath: string; form: FilingProtocolForm; year: number }, string];
  archive_pdf_version: [{ path: string; previous?: string | null }, string | null];
  restore_pdf_version: [{ archived: string; path: string }, void];
  list_pdf_versions: [{ path: string }, PdfVersion[]];
  discard_pdf_previews: [NoArgs, void];
  export_target: [{ filename: string }, string];
  write_year_archive: [{ target: string; texts: ArchiveText[]; files: string[] }, ArchiveSummary];
  snapshot_db_path: [NoArgs, string];
  auto_backup_target: [{ filename: string }, string];
  bundle_backup: [
    {
      snapshotPath: string;
      targetZip: string;
      invoiceCount: number | null;
      dbSchemaVersion: number;
      password: string | null;
    },
    string,
  ];
  stage_restore: [{ sourceZip: string; sections: RestoreSections | null; password: string | null }, string];
  apply_pending_partial_restore: [NoArgs, void];
  discard_pending_restore: [NoArgs, void];
  validator_status: [NoArgs, RustStatus];
  validate_einvoice_xml: [{ xmlPath: string }, RustReport];
  validate_einvoice_pdf: [{ pdfPath: string }, RustReport];
  fetch_ecb_exchange_rate: [{ currency: string }, string];
  get_documents_root: [NoArgs, string];
};

export type HostCommand = keyof HostCommands;
export type ArgsOf<C extends HostCommand> = HostCommands[C][0];
type ResultOf<C extends HostCommand> = HostCommands[C][1];

/** Argument names per command, at runtime; must list exactly the keys of the argument type. */
export const HOST_COMMAND_ARGS = {
  generate_invoice: ["payload"],
  generate_offer: ["payload"],
  generate_reminder: ["payload"],
  generate_xrechnung: ["payload"],
  generate_pdf_preview: ["kind", "id", "payload"],
  render_document_html: ["payload"],
  extract_zugferd: ["pdfPath"],
  extract_text_pdf: ["pdfPath"],
  extract_einvoice_xml: ["xmlPath"],
  extract_text_fields: ["text"],
  parse_bank_statement: ["path", "format"],
  list_inbox: [],
  inbox_contains: ["path"],
  add_to_inbox: ["paths"],
  remove_inbox_file: ["path"],
  set_aside_inbox_file: ["path"],
  import_expense_pdf: ["srcPath", "vendorSlug"],
  import_transaction_document: ["srcPath", "year"],
  import_filing_protocol: ["srcPath", "form", "year"],
  archive_pdf_version: ["path", "previous"],
  restore_pdf_version: ["archived", "path"],
  list_pdf_versions: ["path"],
  discard_pdf_previews: [],
  export_target: ["filename"],
  write_year_archive: ["target", "texts", "files"],
  snapshot_db_path: [],
  auto_backup_target: ["filename"],
  bundle_backup: ["snapshotPath", "targetZip", "invoiceCount", "dbSchemaVersion", "password"],
  stage_restore: ["sourceZip", "sections", "password"],
  apply_pending_partial_restore: [],
  discard_pending_restore: [],
  validator_status: [],
  validate_einvoice_xml: ["xmlPath"],
  validate_einvoice_pdf: ["pdfPath"],
  fetch_ecb_exchange_rate: ["currency"],
  get_documents_root: [],
} as const satisfies { [C in HostCommand]: readonly (keyof ArgsOf<C>)[] };

export const HOST_COMMANDS = Object.keys(HOST_COMMAND_ARGS) as HostCommand[];

type CallArgs<C extends HostCommand> = keyof ArgsOf<C> extends never ? [] : [args: ArgsOf<C>];

export const host = {
  /** Runs a host command. A command without arguments is invoked without an argument object, as before. */
  call<C extends HostCommand>(command: C, ...args: CallArgs<C>): Promise<ResultOf<C>> {
    return args.length === 0 ? invoke<ResultOf<C>>(command) : invoke<ResultOf<C>>(command, args[0] as InvokeArgs);
  },
};

/** Joins path segments the way the host's operating system does; host paths come from host commands. */
export const joinHostPath: (...paths: string[]) => Promise<string> = join;
