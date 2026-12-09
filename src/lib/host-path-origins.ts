import type { ArgsOf, HostCommand } from "./host";

/**
 * Where the file or folder an argument names comes from. A connected app's host is the server (plan
 * 5.7), so a path of this computer must never reach a host command:
 * - `server`: a path the host or the data set gave out (the Eingang listing, a stored PDF, a folder the
 *   host chose); it is the server's however the app is run.
 * - `upload`: may be a file the user picked on this computer. Where it is picked, `pathForCore`
 *   (`device/upload.ts`) turns it into the path of a copy on the server when the app is connected.
 * - `pending`: a path on this computer, or one made for it, that no upload or download covers yet:
 *   the file a backup is saved to or restored from on this computer (5.6 brought the backup commands to the
 *   server but not the transfer of a backup file). The year archive's target is the server's since 5.8:
 *   `export_target` names it, and the app downloads the file from there (`writeExport`).
 *
 * Every argument that `server/src/core-host.ts` treats as a path is classified here
 * (`server/src/host-origins.test.ts`, `host-commands.test.ts`), so a new path argument cannot go unnoticed. The documents of the sidecar
 * commands (`payload`) carry their own paths: the output file is the server's, the logo is an upload
 * (`LogoField.svelte`).
 */
export type PathOrigin = "server" | "upload" | "pending";

type PathOrigins = { [C in HostCommand]?: { [A in keyof ArgsOf<C>]?: PathOrigin } };

export const HOST_PATH_ORIGINS = {
  extract_zugferd: { pdfPath: "upload" },
  extract_text_pdf: { pdfPath: "upload" },
  extract_einvoice_xml: { xmlPath: "upload" },
  parse_bank_statement: { path: "upload" },
  inbox_contains: { path: "upload" },
  add_to_inbox: { paths: "upload" },
  remove_inbox_file: { path: "server" },
  set_aside_inbox_file: { path: "server" },
  import_expense_pdf: { srcPath: "upload" },
  import_transaction_document: { srcPath: "upload" },
  import_filing_protocol: { srcPath: "upload" },
  archive_pdf_version: { path: "server", previous: "server" },
  restore_pdf_version: { archived: "server", path: "server" },
  list_pdf_versions: { path: "server" },
  write_year_archive: { target: "server", files: "server" },
  bundle_backup: { snapshotPath: "server", targetZip: "pending" },
  stage_restore: { sourceZip: "pending" },
  validate_einvoice_xml: { xmlPath: "upload" },
  validate_einvoice_pdf: { pdfPath: "upload" },
} as const satisfies PathOrigins;
