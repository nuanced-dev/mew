#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
dist=${1:?Electron dist directory required}
bundle=${2:?New app path required}
test ! -e "$bundle" && test ! -L "$bundle" || exit 1
revision=$(git rev-parse HEAD)
ditto "$dist"/Electron.app "$bundle"
contents="$bundle/Contents"
resources="$contents/Resources"
git show "$revision:assets/Mew.icns" > "$resources/Mew.icns"
plutil -replace CFBundleIconFile -string Mew.icns "$contents/Info.plist"
mkdir "$resources/app"
git archive "$revision" package.json main.cjs local.cjs home.cjs priorities.cjs worktrees.cjs automations.cjs schedule.cjs writing.cjs preload.cjs cloud.cjs ui LICENSE | tar -x -C "$resources/app"
printf '%s\n' "$revision" > "$resources/REVISION"
cp "$dist"/LICENSE* "$resources/"
mv "$contents/MacOS/Electron" "$contents/MacOS/Mew"
for key in CFBundleName CFBundleDisplayName CFBundleExecutable; do
  plutil -replace "$key" -string Mew "$contents/Info.plist"
done
plutil -replace CFBundleIdentifier -string dev.nuanced.mew "$contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$contents/Info.plist"
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
