// The operating system's file dialogs; they always run on this computer.
import { device } from "./commands";
import type { FileFilter } from "./upload";

export { open, save } from "@tauri-apps/plugin-dialog";

/**
 * The save dialog, opened by Rust, which keeps the place the user chose: a paired app writes exports only there
 * (`save_text_file`, `save_binary_file`, `save_server_file`, `write_year_archive`). Null when the dialog is closed.
 */
export function chooseSaveTarget(defaultPath: string, filters: FileFilter[]): Promise<string | null> {
  return device.call("choose_save_target", { defaultPath, filters });
}
