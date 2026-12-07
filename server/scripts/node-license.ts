import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The file the licence of Node is saved as, next to `zettel-server`: the executable is a copy of node, which brings its licence. */
export const NODE_LICENSE_FILE = "LICENSE.node";

/**
 * SHA-256 of `LICENSE` in the node repository at the tag of each Node version the server has been built with
 * (https://raw.githubusercontent.com/nodejs/node/v<version>/LICENSE), for the build that does not find the file beside
 * the Node it runs with. A new Node in server/.node-version needs a line here (a test says so).
 */
export const NODE_LICENSE_SHA256: Record<string, string> = {
  "24.23.0": "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b",
};

export const nodeLicenseUrl = (version: string): string => `https://raw.githubusercontent.com/nodejs/node/v${version}/LICENSE`;

/** The `LICENSE` of the Node installation `execPath` belongs to (beside `node.exe`, or one folder up from `bin/node`), if it has one. */
export function installedNodeLicense(execPath: string): string | undefined {
  return [join(dirname(execPath), "LICENSE"), join(dirname(dirname(execPath)), "LICENSE")].find(existsSync);
}

type Download = (url: string) => Promise<Uint8Array>;

const fetchBytes: Download = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};

/**
 * The licence text of the Node of `version`: the file of the installation the build runs with (what setup-node and the
 * official archives have), else the one of the node repository at the tag of that version, which must match the pinned
 * SHA-256. A version without a pin fails: a new Node comes with the checksum of its licence.
 */
export async function nodeLicenseText(
  version: string,
  { execPath = process.execPath, pins = NODE_LICENSE_SHA256, download = fetchBytes }: { execPath?: string; pins?: Record<string, string>; download?: Download } = {},
): Promise<Uint8Array> {
  const installed = installedNodeLicense(execPath);
  if (installed !== undefined) return readFileSync(installed);
  const pinned = pins[version];
  if (pinned === undefined) throw new Error(`Die Lizenz von Node ${version} liegt nicht neben ${execPath}, und für diese Version ist keine Prüfsumme hinterlegt (server/scripts/node-license.ts).`);
  const text = await download(nodeLicenseUrl(version));
  const actual = createHash("sha256").update(text).digest("hex");
  if (actual !== pinned) throw new Error(`Die Lizenz von Node ${version} aus ${nodeLicenseUrl(version)} hat die Prüfsumme ${actual}, erwartet war ${pinned}.`);
  return text;
}

/** Writes the licence of the Node this build runs with (a copy of it is `zettel-server`) as `LICENSE.node` into `folder`. */
export async function writeNodeLicense(folder: string, version: string, options?: Parameters<typeof nodeLicenseText>[1]): Promise<string> {
  const target = join(folder, NODE_LICENSE_FILE);
  writeFileSync(target, await nodeLicenseText(version, options));
  return target;
}
