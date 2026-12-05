#!/usr/bin/env node
/**
 * Copies the part of ERiC that Zettel ships into tools/eric/, the folder the installer bundles as
 * `eric/` (tauri.bundle.conf.json) and debug builds load directly.
 *
 *   node scripts/prepare-eric.mjs <ERiC platform folder> <privacy notice PDF> [target folder]
 *
 * The platform folder is the unpacked `ERiC-<version>/<platform>` of the ERiC package, e.g.
 * `ERiC-44.3.6.0/Windows-x86_64`; the PDF is Anhang 2 of the ERiC licence. ERiC may ship inside
 * the installer but never into the repository (licence § 4), so tools/eric/ is ignored by git.
 * A target folder other than tools/eric/ prepares the private bundle the release builds fetch
 * (docs/elster-eric.md).
 * Keep PLUGINS in step with the years Zettel files: USTVA_XML_YEARS in src/lib/elster/ustva-xml.ts and the
 * years of the Umsatzsteuererklärung and Anlage EÜR, UST_XML_YEARS in ust-xml.ts and EUER_XML_YEARS in euer-xml.ts.
 * checkZMDO checks the Zusammenfassende Meldung of every year.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIBRARIES = ["ericapi", "ericxerces", "eSigner"];
const PLUGINS = ["commonData", "checkUStVA_2024", "checkUStVA_2025", "checkUStVA_2026", "checkUSt_2025", "checkUSt_2026", "checkEUER_2025", "checkZMDO"];
const PRIVACY_NOTICE = "ERiC-Datenschutzhinweise.pdf";
const KEEP = new Set(["README.md"]);

const [platformDir, privacyNotice, targetArg] = process.argv.slice(2);
if (!platformDir || !privacyNotice) {
  console.error("Aufruf: node scripts/prepare-eric.mjs <ERiC-Plattformordner> <Datenschutzhinweise.pdf> [Zielordner]");
  process.exit(1);
}

/** Windows keeps the libraries in dll/ without prefix, Linux and macOS in lib/ as lib<name>.so|.dylib. */
function layout(dir) {
  if (existsSync(join(dir, "dll", "ericapi.dll"))) return { libDir: join(dir, "dll"), file: (name) => `${name}.dll` };
  for (const ext of ["so", "dylib"]) {
    if (existsSync(join(dir, "lib", `libericapi.${ext}`))) return { libDir: join(dir, "lib"), file: (name) => `lib${name}.${ext}` };
  }
  throw new Error(`Kein ERiC in ${dir} (erwartet dll/ericapi.dll oder lib/libericapi.so|dylib).`);
}

const target = targetArg ? resolve(targetArg) : resolve(dirname(fileURLToPath(import.meta.url)), "..", "tools", "eric");
const { libDir, file } = layout(resolve(platformDir));

mkdirSync(target, { recursive: true });
for (const entry of readdirSync(target)) {
  if (!KEEP.has(entry)) rmSync(join(target, entry), { recursive: true, force: true });
}
mkdirSync(join(target, "plugins"), { recursive: true });

const copied = [];
const copy = (from, to) => {
  copyFileSync(from, to);
  copied.push([to, statSync(to).size]);
};
for (const name of LIBRARIES) copy(join(libDir, file(name)), join(target, file(name)));
for (const name of PLUGINS) copy(join(libDir, "plugins", file(name)), join(target, "plugins", file(name)));
copy(resolve(privacyNotice), join(target, PRIVACY_NOTICE));

const total = copied.reduce((sum, [, size]) => sum + size, 0);
console.log(`ERiC nach ${target}: ${copied.length} Dateien, ${(total / 1024 / 1024).toFixed(1)} MB`);
