import { device } from "./commands";

export type RecognizedText = {
  /** False where the operating system offers no text recognition (Linux). */
  supported: boolean;
  text: string;
};

/** Text recognition of the operating system for a photo, a scan or the first pages of a PDF. */
export async function recognizeDocumentText(path: string): Promise<RecognizedText> {
  return device.call("recognize_document_text", { path });
}
