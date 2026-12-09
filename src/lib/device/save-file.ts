import { device } from "./commands";

/** Writes text as UTF-8 to a path the user chose in the save dialog; returns the written path. */
export function saveTextFile(path: string, content: string): Promise<string> {
  return device.call("save_text_file", { path, content });
}

/** Writes the bytes unchanged to a path the user chose in the save dialog; returns the written path. */
export function saveBinaryFile(path: string, content: Uint8Array): Promise<string> {
  return device.call("save_binary_file", { path, content: Array.from(content) });
}
