// The update feed of the Zettel Server, `server.json` with a minisign signature in `server.json.sig` (docs/server-updates.md, 2).
//   node server/scripts/server-feed.mjs build --version <X.Y.Z> --image <ghcr.io/…> --digest <sha256:…> --notes <text> --out <server.json>
//       writes the feed of a release whose image is pushed to GHCR under that digest
//   node server/scripts/server-feed.mjs verify --pubkey <public key> --file <server.json> --sig <server.json.sig> [--expect-version <X.Y.Z>]
//       checks the signature the way the server will: made with the key of the updater, for this file and for the version in it,
//       and, with --expect-version, that this is the version that was to be published
// server-image.yml builds, signs (`tauri signer sign --app-version <version>`) and verifies the feed with it, server.yml tests that.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { SEMVER } from "../../.github/scripts/version-newer.mjs";
import { verifyMinisign } from "../src/minisign.ts";

const FEED_FILE = "server.json";
// COMPOSE_REVISION and MIN_SELF_UPDATE_FROM describe the self-update of docs/server-updates.md, 3. They stay in sync with
// `x-zettel-compose` in server/docker-compose.yml (which gets it with the self-update) and with the first version that updates
// itself; change them together with those, not alone.
/** The shape of the compose file (`x-zettel-compose`) that the self-update of this feed's version works with. */
const COMPOSE_REVISION = 2;
/** The oldest server that updates itself to this feed's version; older ones need the new compose file by hand first. */
const MIN_SELF_UPDATE_FROM = "0.32.0-rc.1";
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const IMAGE = /^ghcr\.io\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._/-]*$/;
/** A release URL is the usual note; the feed stays far below what the server reads of it (16 KB). */
const MAX_NOTES_LENGTH = 2000;

const USAGE = [
  "Aufruf: node server/scripts/server-feed.mjs build --version <X.Y.Z> --image <ghcr.io/…> --digest <sha256:…> --notes <Text> --out <server.json>",
  "        node server/scripts/server-feed.mjs verify --pubkey <öffentlicher Schlüssel> --file <server.json> --sig <server.json.sig> [--expect-version <X.Y.Z>]",
].join("\n");

function build({ version, image, digest, notes, out }) {
  if (!version || !image || !digest || !notes || !out) throw new Error(USAGE);
  if (!SEMVER.test(version)) throw new Error(`Die Version ${version} hat nicht die Form X.Y.Z oder X.Y.Z-rc.N.`);
  if (!IMAGE.test(image)) throw new Error(`Das Image ${image} hat nicht die Form ghcr.io/<Konto>/<Name>.`);
  if (!DIGEST.test(digest)) throw new Error(`Der Digest ${digest} hat nicht die Form sha256:<64 Hex-Zeichen>.`);
  if (notes.length > MAX_NOTES_LENGTH) throw new Error(`Die Hinweise sind länger als ${MAX_NOTES_LENGTH} Zeichen.`);
  const feed = { version, image, digest, composeRevision: COMPOSE_REVISION, minSelfUpdateFrom: MIN_SELF_UPDATE_FROM, notes, pubDate: new Date().toISOString() };
  writeFileSync(out, JSON.stringify(feed, null, 2) + "\n");
  console.log(`${out}: Version ${version}, ${digest}`);
}

function verifyFeed({ pubkey, file, sig, "expect-version": expectedVersion }) {
  if (!pubkey || !file || !sig) throw new Error(USAGE);
  const message = readFileSync(file);
  const { version } = JSON.parse(message.toString("utf8"));
  if (typeof version !== "string" || !SEMVER.test(version)) throw new Error(`${file} nennt keine gültige Version.`);
  if (expectedVersion !== undefined && version !== expectedVersion) throw new Error(`${file} nennt die Version ${version}, erwartet wurde ${expectedVersion}.`);
  const result = verifyMinisign({ publicKey: pubkey, signature: readFileSync(sig, "utf8"), message, expectFile: FEED_FILE, expectVersion: version });
  if (!result.ok) throw new Error(`Der Feed ${file} ist nicht gültig signiert: ${result.reason}`);
  console.log(`${file}: Signatur gültig, Version ${version}`);
}

const commands = { build, verify: verifyFeed };
const [command, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(commands, command ?? "")) throw new Error(USAGE);
const { values } = parseArgs({
  args: rest,
  options: { version: { type: "string" }, image: { type: "string" }, "expect-version": { type: "string" }, digest: { type: "string" }, notes: { type: "string" }, out: { type: "string" }, pubkey: { type: "string" }, file: { type: "string" }, sig: { type: "string" } },
});
commands[command](values);
