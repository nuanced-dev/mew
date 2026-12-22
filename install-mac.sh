#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
test "$(uname)" = Darwin
revision=$(git rev-parse HEAD)
test -z "$(git status --porcelain --untracked-files=normal)"
destination="$HOME/Applications/Mew.app"
if [[ -e "$destination" || -L "$destination" || -e /Applications/Mew.app ]]; then
  echo "Mew already exists. Choose a separate installation location."
  exit 1
fi
npm ci --ignore-scripts
node node_modules/electron/install.js
mkdir -p "$HOME/Applications"
stage=$(mktemp -d "$HOME/Applications/.mew-build.XXXXXX")
bundle="$stage/Mew.app"
bash package-mac.sh node_modules/electron/dist "$bundle"
mv -n "$bundle" "$destination"
rmdir "$stage"
echo "Installed $destination at $revision"
