import { isConnected } from "$lib/core/transport";
import { device } from "./commands";
import { fromServer } from "./download";

export type RecognizedText = {
  /** False where the operating system offers no text recognition (Linux). */
  supported: boolean;
  text: string;
};

/**
 * Text recognition of the operating system for a photo, a scan or the first pages of a PDF, named by the path the
 * core knows it by. It always runs on this computer: connected, Rust reads the original a file picked here was sent
 * from, or downloads the server's copy into its cache and removes it once read (`recognize_server_file`).
 */
export async function recognizeDocumentText(path: string): Promise<RecognizedText> {
  return isConnected() ? fromServer(() => device.call("recognize_server_file", { path })) : device.call("recognize_document_text", { path });
}
