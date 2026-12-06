import { errorMessage } from "$lib/utils/error-message";
import { isConnected } from "$lib/core/transport";
import { listenForDroppedFiles } from "$lib/device/dropped-files";
import type { PickedFile } from "$lib/device/upload";
import { getCurrentWebview } from "$lib/device/window";
import { toast } from "$lib/ui";

type FileDropHandlers = {
  /** True while files are dragged over the window, false when they leave or drop. */
  onHover: (over: boolean) => void;
  /** Connected, the files carry the handles Rust gave them: the paths the webview hears of are not used to send anything. */
  onDrop: (files: PickedFile[]) => void;
};

/** Listens for files dropped on the window; call it from onMount and return the result as cleanup. */
export function listenForFileDrop({ onHover, onDrop }: FileDropHandlers): () => void {
  const unavailable = (e: unknown) => {
    toast.warning("Drag & Drop nicht verfügbar", errorMessage(e));
    return () => {};
  };
  const stops = [
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (payload.type === "over") {
          onHover(true);
        } else if (payload.type === "leave") {
          onHover(false);
        } else if (payload.type === "drop") {
          onHover(false);
          if (!isConnected()) onDrop(payload.paths.map((path) => ({ path, handle: null })));
        }
      })
      .catch(unavailable),
    listenForDroppedFiles((files) => {
      if (isConnected()) onDrop(files);
    }).catch(unavailable),
  ];

  return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
}
