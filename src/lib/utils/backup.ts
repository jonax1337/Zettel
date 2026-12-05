import { documentPath } from "$lib/documents";
import { writeDatabaseCopy } from "$lib/db/database-copy";
import { host, type RestoreSections } from "$lib/host";
import { CURRENT_DB_SCHEMA_VERSION } from "./schema-version";

/** Snapshots the open database and bundles it with the PDFs into `targetZip`; `password` encrypts it. */
export async function writeBackupZip(targetZip: string, password: string | null): Promise<void> {
  const snapshotPath = await host.call("snapshot_db_path");
  await writeDatabaseCopy(snapshotPath);
  await host.call("bundle_backup", {
    snapshotPath,
    targetZip,
    invoiceCount: null,
    dbSchemaVersion: CURRENT_DB_SCHEMA_VERSION,
    password,
  });
}

/** `2026-05-04_13-45-09` (UTC), sortable and valid in file names. */
export function backupTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
}

/**
 * Unencrypted backup next to the auto-backups, taken before a change that
 * overwrites data. Returns its path.
 */
export async function writeSafetyBackup(prefix: string, date: Date = new Date()): Promise<string> {
  const target = await host.call("auto_backup_target", {
    filename: `${prefix}-${backupTimestamp(date)}.zip`,
  });
  await writeBackupZip(target, null);
  return target;
}

/** The folder of the auto-backups and safety backups. */
export function backupFolder(): Promise<string> {
  return documentPath("Backups");
}

/**
 * Checks the backup (and its password) and stages it; `sections` null restores everything at the
 * next start, otherwise `applyPendingPartialRestore` applies the staged part right away.
 */
export function stageRestore(
  sourceZip: string,
  sections: RestoreSections | null,
  password: string | null,
): Promise<string> {
  return host.call("stage_restore", { sourceZip, sections, password });
}

export function applyPendingPartialRestore(): Promise<void> {
  return host.call("apply_pending_partial_restore");
}

export function discardPendingRestore(): Promise<void> {
  return host.call("discard_pending_restore");
}
