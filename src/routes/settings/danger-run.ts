import { resetNumberingCounters, wipeAllBusinessData, wipeTables } from "$lib/db/danger";
import { writeSafetyBackup } from "$lib/utils/backup";
import type { DangerAction } from "./danger-actions";

export const SAFETY_BACKUP_PREFIX = "pre-wipe";

/**
 * Takes the unencrypted safety backup and only then runs the action: a backup that fails throws
 * before anything is deleted. Connected, both run on the server, the backup in its
 * `documents/Backups`. `backedUp` gets the backup's path before the action starts.
 */
export async function runDangerAction(action: DangerAction, backedUp: (path: string) => void): Promise<void> {
  backedUp(await writeSafetyBackup(SAFETY_BACKUP_PREFIX));
  switch (action.kind) {
    case "wipeAll":
      return wipeAllBusinessData();
    case "wipeTables":
      return wipeTables(action.tables);
    case "resetCounters":
      return resetNumberingCounters();
  }
}
