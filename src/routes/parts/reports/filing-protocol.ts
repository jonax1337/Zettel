import { host, joinHostPath } from "$lib/host";
import { openPath } from "$lib/device/opener";
import { toast } from "$lib/ui";
import { errorMessage } from "$lib/utils/error-message";

/** Opens the protocol PDF of a filing; its path is relative to the documents root. */
export async function openFilingProtocol(relativePath: string): Promise<void> {
  try {
    await openPath(await joinHostPath(await host.call("get_documents_root"), relativePath));
  } catch (e) {
    toast.error("Protokoll nicht geöffnet", errorMessage(e));
  }
}
