export const COPY_FAILED = "Kopieren ist hier nicht möglich. Markiere den Text und kopiere ihn selbst.";

/** Puts the text on the clipboard; false where the browser does not allow it (no secure context, no permission). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
