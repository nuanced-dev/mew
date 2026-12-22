# Mew for iPhone and iPad

Work with coding agents on public GitHub repositories, follow active runs, and draft local Markdown notes from iPhone and iPad.

Make Node 26.12.1 available on PATH for the session resource build phase. Open [Mew.xcodeproj](Mew.xcodeproj) and run the `Mew` scheme on an iOS 17 or newer simulator. The universal target uses `dev.nuanced.mew.ios`. To regenerate the project after target changes, run `xcodegen generate` in this directory. No package dependencies or embedded service credentials are needed.

## Cloud Home

Sign in, open Nuanced in the browser and approve only the matching code. Return to Mew to finish pairing. Select a public GitHub repository in Projects or below the composer. Sending starts an independent cloud run and can incur usage. The client follows the [desktop contract](../cloud.cts) at `https://app.nuanced.dev/api/mew/v1`.

Switching projects changes the destination and restores that project’s draft. A message typed before choosing a first project stays in the composer. Home combines the local transcript and account-visible runs. Use Active Work to jump to a running task, cancel in the transcript, or pull down to refresh. Foreground polling resumes when you return. If submission is uncertain, check Home and retry with the saved request ID. Dismiss and Return to draft preserve the prompt and forget the request ID. Check for an existing run before sending the draft as a new request.

Tap the destination in the composer to see the full owner and repository. For similar names, the compact labels emphasize the part that differs. VoiceOver reads the full destination.

To add a project, enter its public GitHub URL and tap Use project or press Go. While you enter an address, the picker keeps saved projects out of the way. Dismiss the keyboard to review the full address. Tap the address to edit it again or tap Clear address to return to saved projects. Swiping down preserves an unfinished address. Tap Cancel to leave without switching projects.

In iPhone landscape, Use project appears in the toolbar for a valid address. When you type in Home, the keyboard controls move into the composer. The compact count opens Active Work. While space is tight, tap the cloud warning to retry a refresh. History always has the full progress log.

Open History for a run’s project, status, identifier and progress. Completed replies start with the answer. On failure, Review request opens the details and lets you prepare the prompt as a draft. If you already have a draft for that project, the action explicitly appends to it. Sending is always a separate action.

The bearer token lives in device-only Keychain storage. A protected local timeline and its draft files are excluded from backup. Each edit queues an atomic write of just the changed field off the UI thread. Pending writes for that field can coalesce. After a full save, an older draft cannot supersede the new timeline. A hard stop before a queued write finishes can still lose that edit. Sign out in Settings clears this session locally. There is no local agent, desktop profile access, worktree management, automation, cloud steering, shared thread context or background progress notification.

## Shared sessions

Open Shared sessions from navigation to choose a Docs project on a compatible server. Members can open available sessions and owners can create them. Home stays private. The session view uses the bundled web interface and the native cloud client. Messages go to people by default. Asking an agent can share recent session messages with a cloud worker and incur usage.

The shared project shortcut appears above an idle Home composer. It yields to the keyboard, active runs and delivery or connection issues. The Shared sessions button stays available in navigation. Unsent session text and unconfirmed requests are saved in protected local storage for that account and conversation. Reopening a session never sends them. Check history before retrying. If the original agent destination can no longer be confirmed, keep the draft and choose the recipient again.

## Documents

Open Documents from navigation to edit UTF-8 Markdown. In regular width, Home and the editor share the screen. Use the formatting toolbar on selected text or at the cursor. Preview supports inline formatting, headings, lists, tasks, quotes, rules and fenced code. It does not implement all CommonMark or GitHub extensions.

Document options opens Files or exports a copy. Keep draft retains one local working copy. Discard removes it without modifying the original file. Export before switching to another document if you want a separate copy. Document sync, revision history and agent-assisted edits are unavailable.

## Offline verification

In Debug only, launch with both `-fixture -exercise` on a disposable simulator. This resets only the fixture session, intercepts constructed requests before transport and tests simulated pairing, history, timeout, restore, reconnect, retry, progress and cancellation. Check Library/Caches/exercise.txt in the app data container on a fresh install. Relaunch with `-fixture -keyboard` to check persistence and composer focus. These checks cannot establish hosted API availability or browser approval.

Run the shared Mew scheme’s tests on disposable iPhone and iPad simulators. Unit tests cover persistence, upgrade compatibility, stale drafts, Markdown transformations, project labels, run states, session response codes and CryptoKit verification of UTF-8 snapshots.

UI tests use a separate fixture Keychain entry and exercise first use, interrupted submission, recovery, retry, Active Work, cancellation, failure details, History, projects, shared session recovery after relaunch, document editing and drafts, Settings, keyboard input and rotation. The suite audits Home and the project picker for contrast, hit regions, accessibility descriptions and traits. It checks the enabled project action in both appearances and the return to saved projects after clearing an address. The large-text cases inject a dark appearance and the first and largest accessibility text sizes. They cover a long project name, reduced motion and the return of the shared project shortcut after cancellation. Physical haptics and spoken VoiceOver require separate review.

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
