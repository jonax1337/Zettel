// Release versions as the update feed names them: `X.Y.Z` or `X.Y.Z-pre.release`, semver 2.0 precedence without build metadata.
// The same rules as .github/scripts/version-newer.mjs, which the feed's CI uses (update-versions.test.ts holds the two together);
// the server's bundle cannot take that script as it is, it runs its own command line when it is the entry file.

const IDENTIFIER = String.raw`(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)`;
export const STRICT_SEMVER = new RegExp(String.raw`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(${IDENTIFIER}(?:\.${IDENTIFIER})*))?$`);
const VERSION_MAX_LENGTH = 64;

export const isStrictVersion = (value: unknown): value is string => typeof value === "string" && value.length <= VERSION_MAX_LENGTH && STRICT_SEMVER.test(value);

function parse(version: string) {
  const match = STRICT_SEMVER.exec(version);
  if (!match) throw new Error(`${JSON.stringify(version)} ist keine Version der Form X.Y.Z oder X.Y.Z-rc.N.`);
  return { core: match.slice(1, 4).map(Number), pre: match[4]?.split(".") };
}

function compareIdentifiers(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Negative, 0 or positive like `Array.sort` wants it; a release is newer than its own pre-releases. */
export function compareVersions(a: string, b: string): number {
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
