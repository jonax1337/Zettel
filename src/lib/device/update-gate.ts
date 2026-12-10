/**
 * What an app update may be while the app works on a Zettel Server: the server runs core calls only
 * for the exact version of the app (`server/src/core-calls.ts`), so an update that is not the server's
 * version would cut the app off from its data. A local app takes the feed as ever.
 */
import { compareVersions, parseVersion } from "$lib/utils/version-order";
import type { ConnectionMode } from "./connection-mode";
import type { ConnectionView } from "./connection-state";

export type UpdateTarget =
  /** Local: whatever the configured channel offers. */
  | { kind: "feed" }
  /** Connected and the server is newer than the app: exactly the server's version. */
  | { kind: "exact"; version: string }
  /** Connected and both run the same version: the feed may say there is more, but nothing is installable. */
  | { kind: "inform"; reason: string }
  /** Connected and the server is older or its version is not known: nothing is installed. */
  | { kind: "hold"; reason: string };

/** How to update the Zettel Server; the gate's hint for a server older than the app. */
export const SERVER_UPDATE_GUIDE_URL = "https://jonax1337.github.io/Zettel/server/aktualisieren/";

const HOLD_UNKNOWN = "Version des Servers unbekannt. Zettel installiert nichts, was die Verbindung zum Zettel Server trennen könnte.";
const HOLD_CHECKING = "Die Version des Zettel Servers wird noch geprüft.";

/** The version the server reported, where its state says one. */
function reportedServerVersion(view: ConnectionView): string | null {
  switch (view.state) {
    case "connected":
      return view.info.version;
    case "versionMismatch":
      return view.serverVersion;
    default:
      return null;
  }
}

/**
 * Whether the link has said enough to decide on an update: a connected app waits until it knows the
 * server's version (or that it differs), so a server that is out of reach at start is asked about later.
 */
export function updateCheckReady(mode: ConnectionMode, view: ConnectionView): boolean {
  return mode !== "connected" || view.state === "connected" || view.state === "versionMismatch";
}

/**
 * The update the app may take. `view` is the settled state of the link: a caller that meets
 * "checking" waits for the first answer first (`connectionWatch.known()`).
 */
export function updateTarget(mode: ConnectionMode, view: ConnectionView, appVersion: string): UpdateTarget {
  if (mode !== "connected") return { kind: "feed" };
  if (view.state === "checking") return { kind: "hold", reason: HOLD_CHECKING };
  const server = reportedServerVersion(view);
  if (server === null || parseVersion(server) === null || parseVersion(appVersion) === null) {
    return { kind: "hold", reason: HOLD_UNKNOWN };
  }
  const order = compareVersions(server, appVersion);
  if (order > 0) return { kind: "exact", version: server };
  if (order === 0) {
    return {
      kind: "inform",
      reason: `Zettel und Zettel Server laufen mit v${appVersion}. Eine neuere Version lässt sich erst installieren, wenn der Zettel Server darauf aktualisiert ist.`,
    };
  }
  return {
    kind: "hold",
    reason: `Zettel Server auf v${appVersion} aktualisieren: Er läuft mit v${server}, diese App mit v${appVersion}.`,
  };
}
