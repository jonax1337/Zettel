#!/usr/bin/env bash
# Downloads KoSIT validator + xrechnung scenarios into tools/kosit-validator/.
# Run once for local dev. CI calls the same script. The installers and the server archive bundle
# the folder as it is, so it also gets the EUPL text of the EN 16931 Schematron (tools/licenses).
set -euo pipefail

VALIDATOR_VERSION="1.6.3"
SCENARIO_VERSION="2026-08-31"
SCENARIO_XRECHNUNG_VERSION="3.0.2"

ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="$ROOT/kosit-validator"

mkdir -p "$DEST"
cd "$DEST"

if [[ ! -f "validator.jar" ]]; then
  echo "→ downloading validator ${VALIDATOR_VERSION}…"
  curl -fSL -o validator.jar \
    "https://github.com/itplr-kosit/validator/releases/download/v${VALIDATOR_VERSION}/validator-${VALIDATOR_VERSION}-standalone.jar"
fi

if [[ ! -f "scenarios.xml" ]]; then
  echo "→ downloading xrechnung scenarios ${SCENARIO_VERSION}…"
  curl -fSL -o scenarios.zip \
    "https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/download/v${SCENARIO_VERSION}/xrechnung-${SCENARIO_XRECHNUNG_VERSION}-validator-configuration-${SCENARIO_VERSION}.zip"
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
