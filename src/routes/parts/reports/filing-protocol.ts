import { documentPath } from "$lib/documents";
import { openStoredFile } from "$lib/device/download";
import { toast } from "$lib/ui";
import { errorMessage } from "$lib/utils/error-message";

/** Opens the protocol PDF of a filing; its path is relative to the documents root. */
export async function openFilingProtocol(relativePath: string): Promise<void> {
  try {
    await openStoredFile(await documentPath(relativePath));
  } catch (e) {
    toast.error("Protokoll nicht geöffnet", errorMessage(e));
  }
}
