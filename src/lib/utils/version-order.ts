/**
 * The order of release versions, the one `key()` in `.github/workflows/update-feed.yml` uses for the
 * beta feed: by `major.minor.patch`, and a pre-release (`0.32.0-rc.1`) before the release of its core
 * version; the parts of a pre-release compare one by one, numbers before words.
 */

/** A dot-separated part of a pre-release: a number, or a word (which may contain digits). */
type PreIdentifier = bigint | string;

export type ParsedVersion = {
  core: [bigint, bigint, bigint];
  pre: PreIdentifier[];
};

const NUMBER = "(0|[1-9]\\d*)";
const PRE_IDENTIFIER = "(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)";
const BUILD = "[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*";
/** Strict semver 2.0.0 (semver.org): three numbers without leading zeros, no `v`. */
const SEMVER = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${PRE_IDENTIFIER}(?:\\.${PRE_IDENTIFIER})*))?(?:\\+${BUILD})?$`);

/** The parts of a strict semver version (build metadata does not count), or null for anything else. */
export function parseVersion(version: string): ParsedVersion | null {
  const match = SEMVER.exec(version);
  if (!match) return null;
  const [, major, minor, patch, pre] = match;
  return {
    core: [BigInt(major), BigInt(minor), BigInt(patch)],
    pre: pre === undefined ? [] : pre.split(".").map((part) => (/^\d+$/.test(part) ? BigInt(part) : part)),
  };
}

function order<T extends bigint | string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIdentifiers(a: PreIdentifier, b: PreIdentifier): number {
  if (typeof a === "bigint") return typeof b === "bigint" ? order(a, b) : -1;
  return typeof b === "bigint" ? 1 : order(a, b);
}

const isRelease = ({ pre }: ParsedVersion): number => (pre.length === 0 ? 1 : 0);

/** Negative when `a` is the older version, positive when it is the newer, 0 when they are the same release. */
function compareParsed(a: ParsedVersion, b: ParsedVersion): number {
  for (let i = 0; i < a.core.length; i++) {
    const byCore = order(a.core[i], b.core[i]);
    if (byCore !== 0) return byCore;
  }
  const byRelease = order(isRelease(a), isRelease(b));
  if (byRelease !== 0) return byRelease;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const byPre = compareIdentifiers(a.pre[i], b.pre[i]);
    if (byPre !== 0) return byPre;
  }
  return order(a.pre.length, b.pre.length);
}

/** Like `compareParsed` for version strings; anything that is no strict semver version throws. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new Error(`"${left ? b : a}" ist keine Version.`);
  return compareParsed(left, right);
}

/** `v0.32.0`, and `v0.32.0-rc.1 (Vorabversion)` for a pre-release. */
export function versionLabel(version: string): string {
  return parseVersion(version)?.pre.length ? `v${version} (Vorabversion)` : `v${version}`;
}
