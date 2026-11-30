import { invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { openPath } from "@tauri-apps/plugin-opener";
import { toast } from "$lib/ui";
import { errorMessage } from "$lib/utils/error-message";

/** Opens the protocol PDF of a filing; its path is relative to the documents root. */
export async function openFilingProtocol(relativePath: string): Promise<void> {
  try {
    await openPath(await join(await invoke<string>("get_documents_root"), relativePath));
  } catch (e) {
    toast.error("Protokoll nicht geöffnet", errorMessage(e));
  }
}
