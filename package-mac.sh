#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
test "$(uname -sm)" = "Darwin arm64"
dist=${1:-node_modules/electron/dist}
bundle=${2:-out/Mew-darwin-arm64/Mew.app}
if [[ -e "$bundle" || -L "$bundle" ]]; then
  echo "Output already exists: $bundle" >&2
  exit 1
fi
revision=$(git rev-parse HEAD)
git diff --quiet HEAD -- || { echo 'Package committed changes only' >&2; exit 1; }
version=$(node -e 'const v = process.env.MEW_RELEASE_VERSION ?? require("./package.json").version
require("./release.cjs").versionParts(v)
console.log(v)')
test "$(cat "$dist/version")" = "$(node -p 'require("./package.json").devDependencies.electron')"
test "$(lipo -archs "$dist/Electron.app/Contents/MacOS/Electron")" = arm64
mkdir -p "$(dirname "$bundle")"
stage=$(mktemp -d "$(dirname "$bundle")/.mew.XXXXXX")
trap 'rm -rf "$stage"' EXIT
ditto "$dist/Electron.app" "$stage/Mew.app"
contents="$stage/Mew.app/Contents"
resources="$contents/Resources"
rm -f "$resources/default_app.asar" "$resources/electron.icns"
git show "$revision:assets/Mew.icns" > "$resources/Mew.icns"
mkdir "$resources/app"
git archive "$revision" package.json main.cjs local.cjs home.cjs priorities.cjs worktrees.cjs automations.cjs schedule.cjs writing.cjs preload.cjs cloud.cjs release.cjs updater.cjs ui LICENSE | tar -x -C "$resources/app"
node -e 'const fs = require("node:fs")
const [file, version] = process.argv.slice(1)
const pkg = JSON.parse(fs.readFileSync(file))
fs.writeFileSync(file, JSON.stringify({ ...pkg, version }, null, 2) + "\n")' "$resources/app/package.json" "$version"
printf '%s\n' "$revision" > "$resources/REVISION"
cp "$dist"/LICENSE* "$resources/"
mv "$contents/MacOS/Electron" "$contents/MacOS/Mew"
for key in CFBundleName CFBundleDisplayName CFBundleExecutable; do
  plutil -replace "$key" -string Mew "$contents/Info.plist"
done
plutil -replace CFBundleIconFile -string Mew.icns "$contents/Info.plist"
plutil -replace CFBundleIdentifier -string dev.nuanced.mew "$contents/Info.plist"
for key in CFBundleShortVersionString CFBundleVersion; do
  plutil -replace "$key" -string "$version" "$contents/Info.plist"
done
codesign --force --deep --sign - "$stage/Mew.app"
codesign --verify --deep --strict "$stage/Mew.app"
mv -n "$stage/Mew.app" "$bundle"
test ! -d "$stage/Mew.app"
echo "$bundle $version $revision"
