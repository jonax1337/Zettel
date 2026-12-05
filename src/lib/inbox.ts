import { invoke } from "@tauri-apps/api/core";
import { host } from "$lib/host";

/** A receipt waiting in the Eingang folder below the documents root. */
export type InboxFile = { path: string; name: string; size: number; modifiedUnix: number };

export function listInbox(): Promise<InboxFile[]> {
  return host.call("list_inbox");
}

/** Whether the path is a receipt lying in the folder, as opposed to a file dropped from elsewhere. */
export function inboxContains(path: string): Promise<boolean> {
  return host.call("inbox_contains", { path });
}

/** Opens the folder in the file manager; it is created on first use. */
export function openInboxFolder(): Promise<void> {
  return invoke<void>("open_inbox_folder");
}

/** Copies files into the folder; returns the copies' paths. Files Zettel cannot read are skipped. */
export function addToInbox(paths: string[]): Promise<string[]> {
  return host.call("add_to_inbox", { paths });
}

/** For a receipt an expense now keeps its own copy of. */
export function removeInboxFile(path: string): Promise<void> {
  return host.call("remove_inbox_file", { path });
}

/** Moves the receipt into Eingang/Aussortiert; nothing is deleted. */
export function setAsideInboxFile(path: string): Promise<string> {
  return host.call("set_aside_inbox_file", { path });
}
