import { verifyMinisign } from "../minisign";
import { DIGEST_PATTERN, FEED_FILE, parseObject, type Result } from "./protocol";
import type { UpdateTrust } from "./update-trust";
import { compareVersions, isStrictVersion } from "./versions";

/** What a signed feed lets an update do: the version and the image, built from the trusted repository and the signed digest. */
export type AcceptedFeed = { version: string; digest: string; reference: string; notes: string };

export type FeedCheck = {
  /** server.json and its signature, as they lie in the request volume. */
  json: Buffer;
  signature: string;
  /** The version that runs now; the feed has to be newer (the signature alone does not stop an old feed). */
  runningVersion: string;
  /** The shape of the compose file this installation has. */
  composeRevision: number;
  trust: UpdateTrust;
  /** The version the admin asked for, when the check is for a request. */
  requestedVersion?: string;
};

const refuse = (reason: string): Result<never> => ({ ok: false, reason });
const MAX_NOTES = 2000;

/**
 * Whether the feed may be acted on, with the reason when not. Used by the server before it asks for an update and again by the
 * updater, which trusts nothing the server wrote: the signature (the key of the app's updater, this file, this version), then
 * the repository (the one built in, never the feed's own word), a version above the one that runs, `minSelfUpdateFrom` and the
 * compose revision.
 */
export function acceptFeed({ json, signature, runningVersion, composeRevision, trust, requestedVersion }: FeedCheck): Result<AcceptedFeed> {
  const parsed = parseObject(json, FEED_FILE);
  if (!parsed.ok) return parsed;
  const feed = parsed.value;
  if (!isStrictVersion(feed.version)) return refuse(`${FEED_FILE} nennt keine gültige Version.`);
  const verified = verifyMinisign({ publicKey: trust.publicKey, signature, message: json, expectFile: FEED_FILE, expectVersion: feed.version });
  if (!verified.ok) return refuse(`Die Signatur des Feeds ist nicht gültig: ${verified.reason}`);
  if (requestedVersion !== undefined && feed.version !== requestedVersion) return refuse(`Der Feed bietet die Version ${feed.version}, nicht die angeforderte ${requestedVersion}.`);
  if (feed.image !== trust.repository) return refuse(`Der Feed nennt ein anderes Image als ${trust.repository}.`);
  if (typeof feed.digest !== "string" || !DIGEST_PATTERN.test(feed.digest)) return refuse(`${FEED_FILE} nennt keinen gültigen Digest.`);
  if (!isStrictVersion(runningVersion)) return refuse("Die laufende Version ist unbekannt.");
  if (compareVersions(feed.version, runningVersion) <= 0) return refuse(`Die Version ${feed.version} ist nicht neuer als die laufende ${runningVersion}.`);
  if (!isStrictVersion(feed.minSelfUpdateFrom)) return refuse(`${FEED_FILE} nennt kein gültiges minSelfUpdateFrom.`);
  if (compareVersions(feed.minSelfUpdateFrom, runningVersion) > 0) {
    return refuse(`Ein Selbst-Update auf ${feed.version} geht erst ab Version ${feed.minSelfUpdateFrom}; der Server läuft mit ${runningVersion} und wird einmal von Hand aktualisiert.`);
  }
  if (feed.composeRevision !== composeRevision) {
    return refuse(`Die Compose-Datei hat die Revision ${composeRevision}, der Feed verlangt ${String(feed.composeRevision)}: erst die neue Compose-Datei des Releases einsetzen.`);
  }
  const notes = typeof feed.notes === "string" ? feed.notes.slice(0, MAX_NOTES) : "";
  return { ok: true, value: { version: feed.version, digest: feed.digest, reference: `${trust.repository}:${feed.version}@${feed.digest}`, notes } };
}
