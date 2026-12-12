#!/usr/bin/env bash
# Builds the phone app for the App Store, signed automatically through the App Store Connect API key,
# and exports the IPA under mobile/src-tauri/gen/apple/build; registers missing bundle IDs first. Used
# by the TestFlight job in build.yml and the signing check in mobile.yml. Takes the APPLE_* secrets (docs/mobile-release.md) and BUILD_NUMBER;
# the key file stays in $RUNNER_TEMP/private_keys, where altool looks for it as well. macOS only.
set -euo pipefail

missing="fehlt (docs/mobile-release.md)"
: "${APPLE_API_KEY:?APPLE_API_KEY $missing}" "${APPLE_API_ISSUER:?APPLE_API_ISSUER $missing}"
: "${APPLE_API_KEY_P8:?APPLE_API_KEY_P8 $missing}" "${APPLE_DEVELOPMENT_TEAM:?APPLE_DEVELOPMENT_TEAM $missing}"
: "${BUILD_NUMBER:?}" "${RUNNER_TEMP:?}"

mobile="$(cd "$(dirname "$0")/.." && pwd)"
cd "$mobile"

# The App Store takes at most three numbers as the version (CFBundleShortVersionString), so
# 0.30.0-rc.2 goes up as 0.30.0; the build number tells its builds apart (CFBundleVersion). Set
# before the project is generated, which gives both to the app and its extension.
node -e '
  const fs = require("fs");
  const path = "src-tauri/tauri.conf.json";
  const conf = JSON.parse(fs.readFileSync(path, "utf8"));
  conf.version = conf.version.replace(/-.*$/, "");
  conf.bundle.iOS = { ...conf.bundle.iOS, bundleVersion: process.env.BUILD_NUMBER };
  fs.writeFileSync(path, JSON.stringify(conf, null, 2));
  console.log(conf.version, conf.bundle.iOS.bundleVersion);
'

bash "$mobile/scripts/ios-project.sh"

keys="$RUNNER_TEMP/private_keys"
mkdir -p "$keys"
printf '%s' "$APPLE_API_KEY_P8" > "$keys/AuthKey_$APPLE_API_KEY.p8"
export APPLE_API_KEY_PATH="$keys/AuthKey_$APPLE_API_KEY.p8"

# Exporting creates the profiles but cannot register a new bundle ID, such as an extension's.
node "$mobile/scripts/ios-register-bundle-ids.mjs"

pnpm tauri ios build --export-method app-store-connect --ci
