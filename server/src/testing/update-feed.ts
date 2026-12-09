import { testSigner } from "./minisign-signer";

/** A release feed as the tests need it: signed with a key of their own (`signer.publicKey`) the way `tauri signer sign --app-version` signs, and GitHub serving it. */

export const STABLE = "https://github.com/jonax1337/zettel/releases/latest/download/server.json";
export const BETA = "https://github.com/jonax1337/zettel/releases/download/beta-feed/server.json";
export const DIGEST = "sha256:" + "ab".repeat(32);

export const signer = testSigner();
export const feedObject = (version: string, patch: Record<string, unknown> = {}) => ({
  version,
  image: "ghcr.io/jonax1337/zettel-server",
  digest: DIGEST,
  composeRevision: 2,
  minSelfUpdateFrom: "0.32.0",
  notes: "https://github.com/jonax1337/zettel/releases/tag/v" + version,
  pubDate: "2026-12-09T12:00:00.000Z",
  ...patch,
});
export const feedBytes = (feed: object) => Buffer.from(JSON.stringify(feed, null, 2) + "\n");
export const comment = (version: string, file = "server.json") => `timestamp:1796832260\tfile:${file}\tversion:${version}`;

/** The two files of a release: the feed and its signature, signed the way the tauri CLI does for the version in the feed. */
export function release(version: string, patch: Record<string, unknown> = {}) {
  const body = feedBytes(feedObject(version, patch));
  return { body, signature: signer.sign(body, comment(version)) };
}

export type Files = Record<string, Buffer | string>;
/** GitHub as the tests need it: the files at their addresses, 404 for anything else; every request is kept. */
export function github(files: Files) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFake: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init: init! });
    const file = files[String(input)];
    return file === undefined ? new Response("nicht da", { status: 404 }) : new Response(file);
  };
  return { fetch: fetchFake, calls };
}
export const published = (url: string, { body, signature }: ReturnType<typeof release>): Files => ({ [url]: body, [`${url}.sig`]: signature });
