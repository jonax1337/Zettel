import { DIGEST_PATTERN } from "./protocol";
import { isStrictVersion } from "./versions";

/**
 * The two lines of the project's `.env` the updater owns (`docs/server-updates.md`, 3): the version of the image and its
 * digest, which wins over the tag. Every other line is left exactly as it is. Both values are checked before they are
 * written: they end up in a file Compose reads, so a line break in one would be a way to add settings of its own.
 */
export const VERSION_KEY = "ZETTEL_VERSION";
export const DIGEST_KEY = "ZETTEL_DIGEST";

/** The image of a run: its version and its digest (`sha256:…`, as the feed has it; null for none, as a `.env` without a digest line). */
export type ImageChoice = { version: string; digest: string | null };

const ENV_DIGEST = /^@(sha256:[0-9a-f]{64})$/;
const OWN_LINE = /^\s*(?:export\s+)?(ZETTEL_VERSION|ZETTEL_DIGEST)\s*=(.*)$/;

const unquoted = (value: string): string => {
  const trimmed = value.trim();
  return /^(["']).*\1$/.test(trimmed) && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed;
};

/** What the file says now; a key that is missing, empty or not a valid value is null. The last line of a key wins, as it does for Compose. */
export function readImageChoice(text: string): { version: string | null; digest: string | null } {
  const found: Record<string, string> = {};
  for (const line of text.split(/\r\n|\n/)) {
    const match = OWN_LINE.exec(line);
    if (match) found[match[1]] = unquoted(match[2]);
  }
  const digest = ENV_DIGEST.exec(found[DIGEST_KEY] ?? "")?.[1] ?? null;
  return { version: isStrictVersion(found[VERSION_KEY]) ? found[VERSION_KEY] : null, digest };
}

/** The text of the file with its version and digest lines set to `choice`; a missing line is added at the end, the line ending of the file is kept. */
export function rewriteEnv(text: string, choice: ImageChoice): string {
  if (!isStrictVersion(choice.version)) throw new Error(`Keine gültige Version für die .env: ${JSON.stringify(choice.version)}`);
  if (choice.digest !== null && !DIGEST_PATTERN.test(choice.digest)) throw new Error(`Kein gültiger Digest für die .env: ${JSON.stringify(choice.digest)}`);
  const wanted: Record<string, string> = { [VERSION_KEY]: `${VERSION_KEY}=${choice.version}`, [DIGEST_KEY]: `${DIGEST_KEY}=${choice.digest === null ? "" : `@${choice.digest}`}` };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r\n|\n/);
  const written = new Set<string>();
  const kept: string[] = [];
  for (const line of lines) {
    const key = OWN_LINE.exec(line)?.[1];
    if (key === undefined) kept.push(line);
    else if (!written.has(key)) {
      kept.push(wanted[key]);
      written.add(key);
    }
  }
  const endsWithBreak = kept.length > 0 && kept[kept.length - 1] === "";
  if (endsWithBreak) kept.pop();
  for (const key of [VERSION_KEY, DIGEST_KEY]) if (!written.has(key)) kept.push(wanted[key]);
  return `${kept.join(eol)}${eol}`;
}
