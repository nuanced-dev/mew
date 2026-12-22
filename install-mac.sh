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
ditto node_modules/electron/dist/Electron.app "$bundle"
contents="$bundle/Contents"
resources="$contents/Resources"
mkdir "$resources/app"
git archive HEAD package.json main.cjs local.cjs writing.cjs preload.cjs cloud.cjs ui LICENSE | tar -x -C "$resources/app"
printf '%s\n' "$revision" > "$resources/REVISION"
cp node_modules/electron/dist/LICENSE* "$resources/"
mv "$contents/MacOS/Electron" "$contents/MacOS/Mew"
for key in CFBundleName CFBundleDisplayName CFBundleExecutable; do
  plutil -replace "$key" -string Mew "$contents/Info.plist"
done
plutil -replace CFBundleIdentifier -string dev.nuanced.mew "$contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$contents/Info.plist"
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
mv -n "$bundle" "$destination"
rmdir "$stage"
echo "Installed $destination at $revision"
