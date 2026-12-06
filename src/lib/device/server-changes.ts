/**
 * Changes other devices made on the Zettel Server (plan 5.10). Rust follows the server's change feed
 * (`watch_core_server`; the token stays there) and hands the topics of each report to the webview as
 * the event `core-server-changes`. Whatever shows data of a topic reloads it.
 */
import { listen } from "@tauri-apps/api/event";
import type { ChangeTopic } from "$lib/core/change-topics";
import { device } from "./commands";
import type { ConnectionWatch } from "./connection-watch.svelte";
import type { ConnectionState } from "./core-server";

/** The events `core_events.rs` emits: the topics of a report, and why the server refused the feed. */
const CHANGES_EVENT = "core-server-changes";
const STATE_EVENT = "core-server-state";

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

/**
 * Follows the paired server's changes while the link is usable; called once, when the app starts
 * connected. Rust's loop starts each time the watch finds the link usable and ends when the server
 * refuses it, handing the reason to the watch, so a locked device shows as such at once and is not
 * asked again until it is unlocked.
 */
export async function followServerChanges(link: Pick<ConnectionWatch, "onConnected" | "report">): Promise<void> {
  await Promise.all([
    listen<{ topics: ChangeTopic[] }>(CHANGES_EVENT, (event) => deliverServerChanges(event.payload.topics)),
    listen<ConnectionState>(STATE_EVENT, (event) => link.report(event.payload)),
  ]);
  link.onConnected(() => {
    device.call("watch_core_server").catch((e) => console.error("Following the server's changes failed", e));
  });
}
