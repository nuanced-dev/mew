#!/bin/bash
set -euo pipefail
umask 077
fail() { echo "$1" >&2; exit 2; }
usage() { echo "Usage: $0 [--build NUMBER] [--dry-run] [--unsigned | [--allow-provisioning-updates] [--upload]]"; }

cd "$(dirname "$0")/.."
bundle=dev.nuanced.mew.ios
build=
dry=0
unsigned=0
upload=0
provision=0
while (($#)); do
  case "$1" in
    --build)
      [[ $# -gt 1 && -z "$build" && "$2" =~ ^[1-9][0-9]*$ ]] || fail "Supply one positive build number."
      build=$2
      shift ;;
    --dry-run) dry=1 ;;
    --unsigned) unsigned=1 ;;
    --upload) upload=1 ;;
    --allow-provisioning-updates) provision=1 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done
if ((unsigned && (upload || provision))); then fail "Unsigned archives cannot use provisioning or upload."; fi
build=${build:-$(git rev-list --count HEAD)}
[[ "$build" =~ ^[1-9][0-9]*$ ]] || fail "Specify --build NUMBER."
echo "Mew Release $bundle build $build for generic iOS"
if ((unsigned)); then
  echo "Unsigned archive and bundle checks only"
else
  echo "Automatic signing, archive, App Store Connect export and IPA checks"
  if ((provision)); then echo "Apple provisioning changes enabled"; fi
  if ((upload)); then echo "Upload to App Store Connect after verification"; fi
fi
if ((dry)); then echo "Dry run only. No build, signing or upload."; exit 0; fi

signing=(CODE_SIGNING_ALLOWED=NO)
portal=()
if ((!unsigned)); then
  [[ ${DEVELOPMENT_TEAM:-} =~ ^[A-Z0-9]{10}$ ]] || fail "Set DEVELOPMENT_TEAM to the Apple team ID."
  signing=(CODE_SIGN_STYLE=Automatic "DEVELOPMENT_TEAM=$DEVELOPMENT_TEAM")
  if ((provision)); then
    portal+=(-allowProvisioningUpdates)
    if [[ -n ${ASC_KEY_PATH:-}${ASC_KEY_ID:-}${ASC_ISSUER_ID:-} ]]; then
      [[ -f ${ASC_KEY_PATH:-} && -r ${ASC_KEY_PATH:-} && -n ${ASC_KEY_ID:-} && -n ${ASC_ISSUER_ID:-} ]] ||
        fail "Provide a readable ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID together."
      portal+=(-authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID"
        -authenticationKeyIssuerID "$ASC_ISSUER_ID")
    fi
  fi
fi

mkdir -p out
out=$(mktemp -d "$PWD/out/Mew-$build.XXXXXX")
echo "Output $out"
archive="$out/Mew.xcarchive"
# macOS Bash 3.2 needs this expansion for empty arrays under nounset.
xcodebuild archive -project Mew.xcodeproj -scheme Mew -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" -derivedDataPath "$out/DerivedData" \
  CURRENT_PROJECT_VERSION="$build" "${signing[@]}" ${portal[@]+"${portal[@]}"}

check() {
  local actual
  actual=$(/usr/libexec/PlistBuddy -c "Print :$2" "$1")
  [[ "$actual" == "$3" ]] || fail "Unexpected $2"
}
verify_app() {
  local info="$1/Info.plist"
  check "$info" CFBundleIdentifier "$bundle"
  check "$info" CFBundleVersion "$build"
  check "$info" CFBundleSupportedPlatforms:0 iPhoneOS
  check "$info" UIDeviceFamily:0 1
  check "$info" UIDeviceFamily:1 2
  [[ -s "$1/Mew" && -s "$1/Assets.car" ]] || fail "Missing executable or assets."
}
verify_app "$archive/Products/Applications/Mew.app"
if ((unsigned)); then echo "Unsigned archive verified."; exit 0; fi

distribute() {
  local plist="$out/ExportOptions-$1.plist"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$1</string>
  <key>teamID</key><string>$DEVELOPMENT_TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict></plist>
PLIST
  xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/$1" \
    -exportOptionsPlist "$plist" ${portal[@]+"${portal[@]}"}
}
distribute export
ipa="$out/export/Mew.ipa"
unzip -q "$ipa" -d "$out/expanded"
app="$out/expanded/Payload/Mew.app"
verify_app "$app"
codesign --verify --strict "$app"
codesign -d --entitlements - "$app" > "$out/entitlements.plist"
check "$out/entitlements.plist" com.apple.developer.team-identifier "$DEVELOPMENT_TEAM"
check "$out/entitlements.plist" get-task-allow false
check "$out/entitlements.plist" beta-reports-active true
echo "Verified $ipa"
if ((upload)); then
  distribute upload
  echo "Uploaded build $build for App Store Connect processing."
fi
