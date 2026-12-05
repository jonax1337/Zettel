import { device } from "./commands";

// Hands a file, folder or link to the operating system (viewer, file manager, browser).
export { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

/** Opens a PDF preview in the system's PDF viewer; Rust only opens its own preview files. */
export function openPreviewPdf(path: string): Promise<void> {
  return device.call("open_pdf_preview", { path });
}
