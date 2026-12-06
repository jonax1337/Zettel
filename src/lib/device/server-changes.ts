/**
 * Changes other devices made on the Zettel Server (plan 5.10). Rust follows the server's change feed
 * (`watch_core_server`; the token stays there) and hands the topics of each report to the webview as
 * the event `core-server-changes`. Whatever shows data of a topic reloads it.
 */
import { listen } from "@tauri-apps/api/event";
import type { ChangeTopic } from "$lib/core/change-topics";
import { device } from "./commands";

/** The event `core_events.rs` emits. */
const CHANGES_EVENT = "core-server-changes";

type Handler = (topics: ReadonlySet<ChangeTopic>) => void;

const handlers = new Set<Handler>();

/** Calls `handler` with the topics of each report, until the returned function is called. */
export function onServerChanges(handler: Handler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}

/** Calls `reload` whenever another device changed `topic`, until the returned function is called. */
export function reloadOnServerChange(topic: ChangeTopic, reload: () => unknown): () => void {
  return onServerChanges((topics) => {
    if (topics.has(topic)) void reload();
  });
}

export function deliverServerChanges(topics: readonly ChangeTopic[]): void {
  if (topics.length === 0) return;
  const changed = new Set(topics);
  for (const handler of [...handlers]) handler(changed);
}

let following = false;

/**
 * Starts following the paired server's changes; once, when the app starts connected. Rust's loop ends
 * when the server refuses (a locked device) or on unpairing, so it is asked again on each return to
 * the window.
 */
export async function followServerChanges(): Promise<void> {
  await listen<{ topics: ChangeTopic[] }>(CHANGES_EVENT, (event) => deliverServerChanges(event.payload.topics));
  following = true;
  window.addEventListener("focus", () => void resumeServerChanges());
  await resumeServerChanges();
}

/**
 * Starts Rust's loop again if it has ended, e.g. after pairing anew; a running loop goes on. Does
 * nothing unless the app follows the server.
 */
export async function resumeServerChanges(): Promise<void> {
  if (!following) return;
  try {
    await device.call("watch_core_server");
  } catch (e) {
    console.error("Following the server's changes failed", e);
  }
}
