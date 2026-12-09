import type { ConnectionView } from "$lib/device/connection-state";

/** The line under "Einstellungen": whose data the app works on. `connected`: the app runs against a Zettel Server. */
export function settingsSubtitle(appVersion: string, connected: boolean, view: ConnectionView): string {
  if (!connected) return `Zettel v${appVersion}, lokal auf diesem Rechner`;
  if (view.state !== "connected") return `Zettel v${appVersion}, Daten auf dem Zettel Server`;
  return `Zettel v${appVersion}, verbunden mit ${view.info.name ?? view.info.address}`;
}
