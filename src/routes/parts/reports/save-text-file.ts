import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";

type SaveDialogOptions = { defaultPath: string; filterName: string; extension: string };

async function askTargetPath(options: SaveDialogOptions): Promise<string | null> {
  return await save({
    defaultPath: options.defaultPath,
    filters: [{ name: options.filterName, extensions: [options.extension] }],
  });
}

/** Asks where to save, then writes the bytes unchanged (for files that must not be UTF-8). */
export async function saveBinaryFileWithDialog(options: SaveDialogOptions & { content: Uint8Array }): Promise<boolean> {
  const targetPath = await askTargetPath(options);
  if (!targetPath) return false;
  await invoke<string>("save_binary_file", { path: targetPath, content: Array.from(options.content) });
  return true;
}

/** Asks where to save, then writes the text there. Resolves to false when the user cancelled. */
export async function saveTextFileWithDialog(options: SaveDialogOptions & { content: string }): Promise<boolean> {
  const targetPath = await askTargetPath(options);
  if (!targetPath) return false;
  await invoke<string>("save_text_file", { path: targetPath, content: options.content });
  return true;
}
