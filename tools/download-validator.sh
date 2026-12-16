#!/usr/bin/env bash
# Downloads KoSIT validator + xrechnung scenarios into tools/kosit-validator/.
# Run once for local dev. CI calls the same script. The installers and the server archive bundle
# the folder as it is, so it also gets the EUPL text of the EN 16931 Schematron (tools/licenses).
#
# Every download is checked against the SHA-256 pinned below before it takes its place, and so is
# what is there already: a file of another version, a truncated one or one from before the pins is
# deleted and fetched again, so that none of them ships.
set -euo pipefail

VALIDATOR_VERSION="1.6.3"
SCENARIO_VERSION="2026-08-31"
SCENARIO_XRECHNUNG_VERSION="3.0.2"
# SHA-256 of the two downloads above, computed from exactly these URLs (and equal to the digest
# GitHub lists for the release asset). Raising a version means raising its hash.
VALIDATOR_SHA256="799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9"
SCENARIO_SHA256="2530cd107c414511c5d0462ec10f886910395abfca820db82e83d70bf01221a8"

ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="$ROOT/kosit-validator"
# The scenarios are unpacked into the folder itself, so this file records which zip they came from.
SCENARIO_STAMP="scenarios.zip.sha256"

sha256_matches() {
  local file="$1" expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "$expected  $file" | sha256sum -c - >/dev/null 2>&1
  else
    echo "$expected  $file" | shasum -a 256 -c - >/dev/null 2>&1
  fi
}

# Downloads $1 to a .tmp file beside $2, and moves it to $2 only when it is the pinned one.
download_pinned() {
  local url="$1" target="$2" expected="$3"
  curl -fSL -o "$target.tmp" "$url"
  if ! sha256_matches "$target.tmp" "$expected"; then
    echo "✗ $url does not match its pinned SHA-256 ($expected)." >&2
    exit 1
  fi
  mv "$target.tmp" "$target"
}

# Unpacks the zip $1 into the current directory with the first extractor that actually runs: unzip,
# then python3, then python. The Windows runner image has no unzip, and the Store's python3 stub is
# on PATH but fails to run, so each Python is only accepted after it imports zipfile.
extract_zip() {
  local zip="$1"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$zip"
  elif command -v python3 >/dev/null 2>&1 && python3 -c 'import zipfile' >/dev/null 2>&1; then
    python3 -m zipfile -e "$zip" .
  elif command -v python >/dev/null 2>&1 && python -c 'import zipfile' >/dev/null 2>&1; then
    python -m zipfile -e "$zip" .
  else
    echo "Cannot unpack $zip: install unzip or Python 3 (python3 or python on PATH)." >&2
    exit 1
  fi
}

mkdir -p "$DEST"
cd "$DEST"
trap 'rm -f validator.jar.tmp scenarios.zip.tmp' EXIT

if [[ -f validator.jar ]] && ! sha256_matches validator.jar "$VALIDATOR_SHA256"; then
  echo "→ validator.jar is not the pinned ${VALIDATOR_VERSION}; removing it."
  rm -f validator.jar
fi
if [[ ! -f validator.jar ]]; then
  echo "→ downloading validator ${VALIDATOR_VERSION}…"
  download_pinned \
    "https://github.com/itplr-kosit/validator/releases/download/v${VALIDATOR_VERSION}/validator-${VALIDATOR_VERSION}-standalone.jar" \
    validator.jar "$VALIDATOR_SHA256"
fi

if [[ ! -f scenarios.xml || "$(cat "$SCENARIO_STAMP" 2>/dev/null || true)" != "$SCENARIO_SHA256" ]]; then
  echo "→ downloading xrechnung scenarios ${SCENARIO_VERSION}…"
  # Whatever is there came from another zip or from an unpack that did not finish.
  find . -mindepth 1 -maxdepth 1 ! -name validator.jar -exec rm -rf {} +
  download_pinned \
    "https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/download/v${SCENARIO_VERSION}/xrechnung-${SCENARIO_XRECHNUNG_VERSION}-validator-configuration-${SCENARIO_VERSION}.zip" \
    scenarios.zip "$SCENARIO_SHA256"
  extract_zip scenarios.zip
  # The zip extracts into a versioned subdirectory; flatten it.
  inner="$(find . -maxdepth 1 -type d -name 'xrechnung-*' | head -n1)"
  if [[ -n "$inner" ]]; then
    cp -R "$inner"/* .
    rm -rf "$inner"
  fi
  rm -f scenarios.zip
  echo "$SCENARIO_SHA256" > "$SCENARIO_STAMP"
fi

# Always, also when the downloads were there already: the folder is what ships.
cp "$ROOT/licenses/EUPL-1.2.txt" "$DEST/EUPL-1.2.txt"

echo "✓ validator ready in $DEST"
echo "  jar:        $(ls -la validator.jar | awk '{print $5}') bytes"
echo "  scenarios:  $(ls scenarios.xml 2>/dev/null && echo OK || echo MISSING)"
