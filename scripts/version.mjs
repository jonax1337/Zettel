#!/usr/bin/env node
// Keeps the app version identical in every manifest that carries it.
//
//   node scripts/version.mjs set 0.23.0-rc.1   bump all manifests
//   node scripts/version.mjs check [v0.23.0]   fail unless all manifests agree (and match the tag)

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const JSON_VERSION = /("version":\s*")[^"]+(")/;
const cargoPackageVersion = (name) =>
  new RegExp(`(\\[package\\]\\r?\\nname = "${name}"\\r?\\nversion = ")([^"]+)(")`);
const lockPackageVersion = (name) =>
  new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = ")([^"]+)(")`);
/** The packages of the Cargo workspace in src-tauri, all on the app version. */
const CARGO_PACKAGES = [
  { name: "zettel", manifest: "src-tauri/Cargo.toml" },
  { name: "zettel-core", manifest: "src-tauri/core/Cargo.toml" },
  { name: "zettel-host", manifest: "src-tauri/host/Cargo.toml" },
  { name: "zettel-client", manifest: "src-tauri/client/Cargo.toml" },
];
/** The phone app's crate, a workspace of its own with its own lock file. */
const MOBILE_CRATE = { name: "zettel-mobile", manifest: "mobile/src-tauri/Cargo.toml", lock: "mobile/src-tauri/Cargo.lock" };
/** The crates of src-tauri the phone app uses too; its lock file carries their version as well. */
const SHARED_CRATES = ["zettel-client"];

const read = (path) => readFileSync(ROOT + path, "utf8");
const write = (path, text) => writeFileSync(ROOT + path, text);

function captureVersion(text, pattern, path) {
  const match = text.match(pattern);
  if (!match) throw new Error(`Keine Version zu ${pattern.source} in ${path} gefunden.`);
  return match[2];
}

const jsonManifest = (path) => ({
  path,
  get: (text) => JSON.parse(text).version,
  set: (text, version) => text.replace(JSON_VERSION, `$1${version}$2`),
});

const cargoManifest = (path, pattern, label = path) => ({
  path,
  label,
  get: (text) => captureVersion(text, pattern, path),
  set: (text, version) => text.replace(pattern, `$1${version}$3`),
});

const manifests = [
  jsonManifest("package.json"),
  jsonManifest("server/package.json"),
  jsonManifest("mobile/package.json"),
  jsonManifest("src-tauri/tauri.conf.json"),
  jsonManifest("mobile/src-tauri/tauri.conf.json"),
  ...CARGO_PACKAGES.map(({ name, manifest }) => cargoManifest(manifest, cargoPackageVersion(name))),
  ...CARGO_PACKAGES.map(({ name }) =>
    cargoManifest("src-tauri/Cargo.lock", lockPackageVersion(name), `src-tauri/Cargo.lock (${name})`),
  ),
  cargoManifest(MOBILE_CRATE.manifest, cargoPackageVersion(MOBILE_CRATE.name)),
  cargoManifest(MOBILE_CRATE.lock, lockPackageVersion(MOBILE_CRATE.name), `${MOBILE_CRATE.lock} (${MOBILE_CRATE.name})`),
  ...SHARED_CRATES.map((name) => cargoManifest(MOBILE_CRATE.lock, lockPackageVersion(name), `${MOBILE_CRATE.lock} (${name})`)),
];

function setVersion(version) {
  if (!SEMVER.test(version)) {
    throw new Error(`"${version}" ist keine SemVer-Version (z. B. 0.23.0 oder 0.23.0-rc.1).`);
  }
  for (const { path, label = path, get, set } of manifests) {
    const updated = set(read(path), version);
    if (get(updated) !== version) throw new Error(`Version in ${label} konnte nicht gesetzt werden.`);
    write(path, updated);
    console.log(`${label}: ${version}`);
  }
}

function checkVersion(tag) {
  const found = manifests.map(({ path, label = path, get }) => ({ path: label, version: get(read(path)) }));
  for (const { path, version } of found) console.log(`${path}: ${version}`);
  const expected = tag ? tag.replace(/^v/, "") : found[0].version;
  const mismatches = found.filter(({ version }) => version !== expected);
  if (mismatches.length > 0) {
    const list = mismatches.map(({ path, version }) => `${path} (${version})`).join(", ");
    throw new Error(`Erwartet ${expected}, abweichend: ${list}. Fix: node scripts/version.mjs set ${expected}`);
  }
}

const [command, argument] = process.argv.slice(2);
try {
  if (command === "set" && argument) setVersion(argument);
  else if (command === "check") checkVersion(argument);
  else throw new Error("Usage: node scripts/version.mjs set <version> | check [tag]");
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
