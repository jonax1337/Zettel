#!/usr/bin/env bash
# Downloads KoSIT validator + xrechnung scenarios into tools/kosit-validator/.
# Run once for local dev. CI calls the same script. The installers and the server archive bundle
# the folder as it is, so it also gets the EUPL text of the EN 16931 Schematron (tools/licenses).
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

# Stops, and removes the file, when it is not the one pinned: it would ship in every installer.
verify_sha256() {
  local file="$1" expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "$expected  $file" | sha256sum -c - >/dev/null && return 0
  else
    echo "$expected  $file" | shasum -a 256 -c - >/dev/null && return 0
  fi
  echo "✗ $file does not match its pinned SHA-256 ($expected); removed." >&2
  rm -f "$file"
  exit 1
}

mkdir -p "$DEST"
cd "$DEST"

if [[ ! -f "validator.jar" ]]; then
  echo "→ downloading validator ${VALIDATOR_VERSION}…"
  curl -fSL -o validator.jar \
    "https://github.com/itplr-kosit/validator/releases/download/v${VALIDATOR_VERSION}/validator-${VALIDATOR_VERSION}-standalone.jar"
  verify_sha256 validator.jar "$VALIDATOR_SHA256"
fi

if [[ ! -f "scenarios.xml" ]]; then
  echo "→ downloading xrechnung scenarios ${SCENARIO_VERSION}…"
  curl -fSL -o scenarios.zip \
    "https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/download/v${SCENARIO_VERSION}/xrechnung-${SCENARIO_XRECHNUNG_VERSION}-validator-configuration-${SCENARIO_VERSION}.zip"
  verify_sha256 scenarios.zip "$SCENARIO_SHA256"
  unzip -q scenarios.zip
  # The zip extracts into a versioned subdirectory; flatten it.
  inner="$(find . -maxdepth 1 -type d -name 'xrechnung-*' | head -n1)"
  if [[ -n "$inner" ]]; then
    cp -R "$inner"/* .
    rm -rf "$inner"
  fi
  rm -f scenarios.zip
fi

# Always, also when the downloads were there already: the folder is what ships.
cp "$ROOT/licenses/EUPL-1.2.txt" "$DEST/EUPL-1.2.txt"

echo "✓ validator ready in $DEST"
echo "  jar:        $(ls -la validator.jar | awk '{print $5}') bytes"
echo "  scenarios:  $(ls scenarios.xml 2>/dev/null && echo OK || echo MISSING)"
