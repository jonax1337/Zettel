// Which of two release versions is newer, for the rolling feeds in the `beta-feed` release: update-feed.yml (`latest.json`) and
// server-image.yml (`server.json`) copy a feed there only if its version is newer than the one that is there, so a hotfix for an
// older line never rolls beta users back. Semver 2.0 precedence without build metadata, which release tags do not carry.
//   node .github/scripts/version-newer.mjs [--not-older] <candidate> [<current>]   prints true or false (true without a current version)
// `--not-older` also says true for the same version: a rerun then completes a feed whose upload stopped halfway.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const IDENTIFIER = String.raw`(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)`;
/** `X.Y.Z` or `X.Y.Z-pre.release`, the form of the version of a release. */
export const SEMVER = new RegExp(String.raw`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(${IDENTIFIER}(?:\.${IDENTIFIER})*))?$`);

function parse(version) {
  const match = SEMVER.exec(version);
  if (!match) throw new Error(`${JSON.stringify(version)} ist keine Version der Form X.Y.Z oder X.Y.Z-rc.N.`);
  return { core: match.slice(1, 4).map(Number), pre: match[4]?.split(".") };
}

function compareIdentifiers(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Negative, 0 or positive like `Array.sort` wants it; a release is newer than its own pre-releases. */
export function compareVersions(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < left.core.length; i++) {
    if (left.core[i] !== right.core[i]) return Math.sign(left.core[i] - right.core[i]);
  }
  if (!left.pre || !right.pre) return Number(!left.pre) - Number(!right.pre);
  for (let i = 0; i < Math.min(left.pre.length, right.pre.length); i++) {
    const order = compareIdentifiers(left.pre[i], right.pre[i]);
    if (order !== 0) return order;
  }
  return Math.sign(left.pre.length - right.pre.length);
}

export const isNewer = (candidate, current) => !current || compareVersions(candidate, current) > 0;

export const isNotOlder = (candidate, current) => !current || compareVersions(candidate, current) >= 0;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "not-older": { type: "boolean" } } });
  const [candidate, current] = positionals;
  if (!candidate || positionals.length > 2) throw new Error("Aufruf: node .github/scripts/version-newer.mjs [--not-older] <Kandidat> [<aktuell>]");
  console.log((values["not-older"] ? isNotOlder : isNewer)(candidate, current));
}
