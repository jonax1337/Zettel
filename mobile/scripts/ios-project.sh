#!/usr/bin/env bash
# Generates the Xcode project (mobile/src-tauri/gen/apple, not checked in) as every iOS job in CI
# builds it: from Zettel's template (mobile/src-tauri/ios/project.yml, Tauri's own plus the Live
# Activity extension), with Zettel's app icons. macOS only.
set -euo pipefail

mobile="$(cd "$(dirname "$0")/.." && pwd)"
cd "$mobile"
template="$mobile/src-tauri/ios/project.yml"

# The template is a copy of one CLI version's own; another version may expect another one.
expected="$(sed -n 's/^# tauri-cli: //p' "$template")"
installed="$(pnpm exec tauri --version)"
if [ "${installed##* }" != "$expected" ]; then
  echo "::error::$installed ist installiert, src-tauri/ios/project.yml stammt aus tauri-cli $expected. Template der neuen CLI übernehmen (Kopfkommentar dort)."
  exit 1
fi

# Tauri reads the template path relative to the working directory, so it goes in whole.
pnpm tauri ios init --ci --config "{\"bundle\":{\"iOS\":{\"template\":\"$template\"}}}"

# The asset catalog comes with the template's icon; Zettel's replace it (opaque, as the App Store
# requires).
icons=src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset
test -d "$icons"
cp src-tauri/icons/ios/*.png "$icons/"
