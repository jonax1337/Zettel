// Which of two release versions is newer, for the rolling feeds in the `beta-feed` release: update-feed.yml (`latest.json`) and
// server-image.yml (`server.json`) copy a feed there only if its version is newer than the one that is there, so a hotfix for an
// older line never rolls beta users back. The order itself is in version-order.mjs, which the server shares.
//   node .github/scripts/version-newer.mjs [--not-older] <candidate> [<current>]   prints true or false (true without a current version)
// `--not-older` also says true for the same version: a rerun then completes a feed whose upload stopped halfway.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { compareVersions, isNewer, isNotOlder, SEMVER } from "./version-order.mjs";

export { compareVersions, isNewer, isNotOlder, SEMVER };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "not-older": { type: "boolean" } } });
  const [candidate, current] = positionals;
  if (!candidate || positionals.length > 2) throw new Error("Aufruf: node .github/scripts/version-newer.mjs [--not-older] <Kandidat> [<aktuell>]");
  console.log((values["not-older"] ? isNotOlder : isNewer)(candidate, current));
}
