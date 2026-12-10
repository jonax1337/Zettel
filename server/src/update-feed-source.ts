/** A signed update feed as the server holds it: `server.json` and its minisign signature (`server.json.sig`). */
export type SignedFeed = { json: Buffer; signature: string };

/** Where the server gets the feed of the latest release from: the search for updates (`update-check.ts`). */
export type FeedSource = {
  latest(): Promise<SignedFeed | null>;
  /** Why `latest()` has nothing, in words for the admin: the search is off, or it is on and found nothing it could verify. */
  unavailableReason(): string;
};
