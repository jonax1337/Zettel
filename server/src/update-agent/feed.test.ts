import { describe, expect, it } from "vitest";
import { testSigner } from "../testing/minisign-signer";
import { acceptFeed } from "./feed";
import { COMPOSE_REVISION } from "./protocol";
import { RELEASE_REPOSITORY } from "./update-trust";

const signer = testSigner();
const trust = { publicKey: signer.publicKey, repository: RELEASE_REPOSITORY };
const DIGEST = `sha256:${"cd".repeat(32)}`;

function signedFeed(fields: Record<string, unknown> = {}) {
  const feed = { version: "0.33.0", image: RELEASE_REPOSITORY, digest: DIGEST, composeRevision: COMPOSE_REVISION, minSelfUpdateFrom: "0.32.0", notes: "Hinweis", pubDate: "2026-12-09T12:00:00.000Z", ...fields };
  const json = Buffer.from(JSON.stringify(feed));
  return { json, signature: signer.signFeed(json, { file: "server.json", version: String(feed.version) }) };
}
const check = (feed = signedFeed(), runningVersion = "0.32.0") => acceptFeed({ ...feed, runningVersion, composeRevision: COMPOSE_REVISION, trust });

describe("acceptFeed", () => {
  it("accepts a feed that is signed, newer, for this repository and this compose file, and builds the image from the repository it trusts", () => {
    expect(check()).toEqual({ ok: true, value: { version: "0.33.0", digest: DIGEST, reference: `${RELEASE_REPOSITORY}:0.33.0@${DIGEST}`, notes: "Hinweis" } });
  });

  it("lets a release candidate of the first self-updating line update itself", () => {
    expect(check(signedFeed({ version: "0.32.0", minSelfUpdateFrom: "0.32.0-rc.1" }), "0.32.0-rc.1").ok).toBe(true);
  });

  it("takes a pre-release as newer than an older release, and a release as newer than its pre-release", () => {
    expect(check(signedFeed({ version: "0.33.0-rc.1" }), "0.32.0").ok).toBe(true);
    expect(check(signedFeed({ version: "0.33.0" }), "0.33.0-rc.2").ok).toBe(true);
    expect(check(signedFeed({ version: "0.33.0-rc.1" }), "0.33.0").ok).toBe(false);
  });

  it("does not take the image of the feed, only checks it is the one it trusts", () => {
    const refused = check(signedFeed({ image: "localhost:5000/zettel-server" }));

    expect(refused).toEqual({ ok: false, reason: expect.stringContaining(RELEASE_REPOSITORY) });
  });

  it("asks for the version that was requested, when the check is for a request", () => {
    expect(acceptFeed({ ...signedFeed(), runningVersion: "0.32.0", composeRevision: COMPOSE_REVISION, trust, requestedVersion: "0.33.0" }).ok).toBe(true);
    expect(acceptFeed({ ...signedFeed(), runningVersion: "0.32.0", composeRevision: COMPOSE_REVISION, trust, requestedVersion: "0.34.0" })).toMatchObject({ ok: false });
  });

  it.each([
    ["a feed that is no JSON object", { json: Buffer.from("[1]"), signature: "x" }],
    ["a signature that is none", { ...signedFeed(), signature: "nein" }],
    ["a version that is none", signedFeed({ version: 33 })],
    ["a missing minSelfUpdateFrom", signedFeed({ minSelfUpdateFrom: undefined })],
    ["a digest of the wrong form", signedFeed({ digest: "sha256:" + "CD".repeat(32) })],
    ["an unknown running version", signedFeed()],
  ])("refuses %s", (name, feed) => {
    expect(check(feed, name === "an unknown running version" ? "latest" : "0.32.0").ok).toBe(false);
  });
});
