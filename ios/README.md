# Mew for iPhone and iPad

Open Mew.xcodeproj and run the Mew scheme on an iOS 17 or newer simulator. The universal target uses `dev.nuanced.mew.ios`. To regenerate the project after target changes, run `xcodegen generate` in this directory. No package dependencies or embedded service credentials are needed.

## Cloud Home

Sign in, open Nuanced in the browser and approve only the matching code. Return to Mew to finish pairing. Select a public GitHub repository in Projects or below the composer. Sending starts an independent cloud run and can incur usage. The client follows the [desktop contract](../cloud.cjs) at `https://app.nuanced.dev/api/mew/v1`.

Switching projects changes the destination and restores that project’s draft. A message typed before choosing a first project stays in the composer. Home combines the local transcript and account-visible runs. Use Active Work to jump to a running task, cancel in the transcript, or pull down to refresh. Foreground polling resumes when you return. If submission is uncertain, check Home and retry with the saved request ID. Dismiss and Return to draft preserve the prompt and forget the request ID. Check for an existing run before sending the draft as a new request.

The bearer token lives in device-only Keychain storage. Home, project drafts, a document draft, selected project and pending request use a protected local file excluded from backup. Sign out clears this session locally. There is no local agent, desktop profile access, worktree management, automation, cloud steering, shared thread context or background progress notification.

Open Documents from the sidebar or navigation menu to edit UTF-8 text, preview inline Markdown and export a copy to Files. Keep draft retains one local working copy. Discard removes it. Settings contains manual refresh and sign-out. Document sync, block rendering, revision history and agent-assisted edits are unavailable.

## Offline verification

In Debug only, launch with both `-fixture -exercise` on a disposable simulator. This resets only the fixture session, intercepts constructed requests before transport and tests simulated pairing, history, timeout, restore, reconnect, retry, progress and cancellation. Check Library/Caches/exercise.txt in the app data container on a fresh install. Relaunch with `-fixture -keyboard` to check persistence and composer focus. These checks cannot establish hosted API availability or browser approval.

Run the shared Mew scheme’s UI tests on disposable iPhone and iPad simulators. The tests use a separate fixture Keychain entry. They exercise first use, interruption during an uncertain send, recovery, retry, Active Work, cancellation, projects, document drafts, Settings and keyboard input. The large-text case injects a dark appearance and the first accessibility text size, disables custom animations and audits accessibility descriptions and traits. Physical haptics and spoken VoiceOver require separate review.

For a compile-only device check, run the following from this directory.

```sh
xcodebuild -project Mew.xcodeproj -scheme Mew -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

## Archive and TestFlight

Run these commands from the repository root. The script uses the checked-in Xcode project. Each build gets a private, unique directory under ignored `ios/out/`. Keep archives, provisioning files and logs out of source control.

```sh
# Preview the full workflow without using signing credentials or running Xcode
ios/scripts/testflight.sh --dry-run --allow-provisioning-updates --upload

# Build and verify an unsigned Release archive offline
ios/scripts/testflight.sh --unsigned

# After setting DEVELOPMENT_TEAM locally, export and verify a signed IPA
ios/scripts/testflight.sh
```

The build number defaults to the Git commit count. Use `--build NUMBER` to select a fresh positive number for a retry or shallow clone.

For signing, export `DEVELOPMENT_TEAM` in the shell and use an authorized Xcode account. Automatic signing uses existing signing assets by default. Add `--allow-provisioning-updates` only when Xcode may create or change identifiers, profiles and certificates. With that flag, CI can provide `ASC_KEY_PATH` (absolute path outside the checkout), `ASC_KEY_ID` and `ASC_ISSUER_ID` together instead of using an Xcode account.

Confirm the App Store Connect app record for `dev.nuanced.mew.ios` and upload permissions. Add `--upload` only to send a build. The script checks the local IPA signature, team, distribution entitlements and bundle metadata first. Xcode then exports the same archive to App Store Connect for processing. Complete any required compliance questions and select testers in TestFlight. The script never submits an App Store release.

## Artwork

The glossy Nuanced n is excluded from the MIT code license. Mark.imageset contains the public [Mew desktop mark](../ui/mark.png) unchanged. From the repository root, `swift ios/Icons.swift` packages that same artwork on opaque light and dark backgrounds for AppIcon. The older angular Nuanced Remote icon is a different design.
