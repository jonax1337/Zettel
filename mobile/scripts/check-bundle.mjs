#!/usr/bin/env node
// Fails when desktop-only code reached the phone app's bundle: the database layer, the host layer
// (`src/lib/host.ts`, which names its commands in a table) and the desktop plugins call Tauri commands
// the phone app does not have.
//
//   node mobile/scripts/check-bundle.mjs [assets dir]   default: mobile/dist/assets

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP_MARKERS = [
  "plugin:sql|",
  "plugin:updater|",
  "plugin:dialog|",
  "plugin:process|",
  "plugin:opener|",
  "bundle_backup",
  "generate_invoice",
];

const assets = process.argv[2] ?? fileURLToPath(new URL("../dist/assets", import.meta.url));
const scripts = readdirSync(assets).filter((name) => name.endsWith(".js"));
if (scripts.length === 0) {
  console.error(`Keine Skripte in ${assets}; zuerst bauen.`);
  process.exit(1);
}

const findings = scripts.flatMap((name) => {
  const text = readFileSync(join(assets, name), "utf8");
  return DESKTOP_MARKERS.filter((marker) => text.includes(marker)).map((marker) => `${name}: ${marker}`);
});
if (findings.length > 0) {
  console.error(`Desktop-Code im Bündel der Handy-App:\n${findings.join("\n")}`);
  process.exit(1);
}
console.log(`Bündel ohne Desktop-Code (${scripts.length} Skripte geprüft).`);
