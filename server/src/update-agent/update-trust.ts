/**
 * What the server and the updater trust an update to be: the public key its feed is signed with, and the one repository the
 * image comes from. Both are fixed when the server is built (`serverBuildConfig` in vite.config.ts: the key of the app's updater
 * from tauri.conf.json, the repository on GHCR) and never read from a file, a request or the environment: whoever can change what
 * the updater trusts does not need an update to run what they like as root.
 */
export type UpdateTrust = { publicKey: string; repository: string };

export const RELEASE_REPOSITORY = "ghcr.io/jonax1337/zettel-server";

/** Replaced by the build with the JSON of the trust; absent in a run from source, where the tests hand over their own. */
declare const __ZETTEL_UPDATE_TRUST__: string | undefined;

export function builtInTrust(): UpdateTrust {
  if (typeof __ZETTEL_UPDATE_TRUST__ !== "string") throw new Error("Dieser Server wurde ohne Schlüssel für Updates gebaut (nur der gebaute Server kennt ihn).");
  return JSON.parse(__ZETTEL_UPDATE_TRUST__) as UpdateTrust;
}
