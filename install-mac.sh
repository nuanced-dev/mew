#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin || "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]]; then
  echo 'Mew requires a Mac with Apple silicon.' >&2
  exit 1
fi

url='https://github.com/nuanced-dev/mew/releases/latest/download/Mew-mac-arm64.dmg'
echo "Downloading Mew in your browser from $url"
open "$url"
echo 'Open the downloaded disk image and drag Mew to Applications.'
