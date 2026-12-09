/**
 * Files below the documents root of the open data set (`<Dokumente>/Zettel`, a tenant's or the
 * sandbox's folder). The root belongs to the host: these paths are paths of the machine that holds
 * the data.
 */
import { host, joinHostPath, type FilingProtocolForm } from "$lib/host";

/** The absolute path of a file or folder stored relative to the documents root. */
export async function documentPath(relativePath: string): Promise<string> {
  return joinHostPath(await host.call("get_documents_root"), relativePath);
}

/** Where the host writes an export for a connected app to fetch; see `writeExport` in `$lib/device/download`. */
export function exportPath(filename: string): Promise<string> {
  return host.call("export_target", { filename });
}

/** Copies the protocol PDF of a filing below the documents root; returns its path relative to the root. */
export function importFilingProtocol(srcPath: string, form: FilingProtocolForm, year: number): Promise<string> {
  return host.call("import_filing_protocol", { srcPath, form, year });
}
