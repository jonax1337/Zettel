// The files dropped on the window, as Rust registered them (`picked_files.rs`): with the handles they can be sent with.
import { listen } from "@tauri-apps/api/event";
import type { PickedByRust, PickedFile } from "./upload";

const DROPPED_EVENT = "zettel://files-dropped";

export function listenForDroppedFiles(handler: (files: PickedFile[]) => void): Promise<() => void> {
  return listen<PickedByRust[]>(DROPPED_EVENT, ({ payload }) => handler(payload.map(({ handle, path }) => ({ path, handle }))));
}
