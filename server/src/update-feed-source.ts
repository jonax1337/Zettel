/** A signed update feed as the server holds it: `server.json` and its minisign signature (`server.json.sig`). */
export type SignedFeed = { json: Buffer; signature: string };

/** Where the server gets the feed of the latest release from. */
export type FeedSource = { latest(): Promise<SignedFeed | null> };

/**
 * TODO(merge of feat/server-update-notice): the check of that branch (`update-check.ts`, its cache in `state/updates.json`) fetches and
 * verifies the very feed this asks for, and its source replaces this one. Until then there is no feed to offer, and a request
 * without `--feed` (the command line hands the files over itself) is answered with "kein Feed".
 */
export const noFeedSource: FeedSource = { latest: async () => null };
