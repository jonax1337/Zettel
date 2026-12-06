import { discardServerFiles } from "$lib/device/download";
import { discardPdfPreviews } from "$lib/sidecar/pdf-preview";
import { errorMessage } from "$lib/utils/error-message";

/**
 * Removes the draft PDFs and what a connected app downloaded from the server. Each runs even when
 * the other fails (a locked preview must not keep customer PDFs from the server's downloads);
 * the failures come back as one error.
 */
export async function discardCachedFiles(): Promise<void> {
  const results = await Promise.allSettled([discardPdfPreviews(), discardServerFiles()]);
  const failures = results.flatMap((result) => (result.status === "rejected" ? [errorMessage(result.reason)] : []));
  if (failures.length > 0) throw new Error(failures.join(" "));
}
