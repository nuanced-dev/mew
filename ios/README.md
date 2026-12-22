# Mew for iPhone and iPad

Open Mew.xcodeproj and run the Mew scheme on an iOS 17 or newer simulator. The universal target uses `dev.nuanced.mew.ios`. To regenerate the project after target changes, run `xcodegen generate` in this directory. No package dependencies or embedded service credentials are needed.

## Cloud Home

Sign in, open Nuanced in the browser and approve only the matching code. Return to Mew to finish pairing. Select a public GitHub repository in Projects or below the composer. Sending starts an independent cloud run and can incur usage. The client follows the [desktop contract](../cloud.cjs) at `https://app.nuanced.dev/api/mew/v1`.

Home combines the local transcript and account-visible runs. Use Active Work to jump to a running task, cancel in the transcript, or pull down to refresh. Foreground polling resumes when you return. If submission is uncertain, check Home and retry with the saved request ID. Dismissing forgets that request locally and cannot cancel server work.

The bearer token lives in device-only Keychain storage. Home, draft, selected project and pending request use a protected local file excluded from backup. Sign out clears this session locally. There is no local agent, desktop profile access, worktree management, automation, cloud steering, shared thread context or background progress notification.

Writing opens UTF-8 text from Files, previews inline Markdown and exports a copy. Export edits before closing. Document sync, block rendering, revision history and agent-assisted edits are unavailable.

## Offline verification

In Debug only, launch with both `-fixture -exercise` on a disposable simulator. This resets only the fixture session, intercepts constructed requests before transport and tests simulated pairing, history, timeout, restore, reconnect, retry, progress and cancellation. Check Library/Caches/exercise.txt in the app data container on a fresh install. Relaunch with `-fixture -keyboard` to check persistence and composer focus. These checks cannot establish hosted API availability or browser approval.

For a compile-only device check, run the following from this directory.

```sh
xcodebuild -project Mew.xcodeproj -scheme Mew -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

## Artwork

The glossy Nuanced n is excluded from the MIT code license. Mark.imageset contains the public [Mew desktop mark](../ui/mark.png) unchanged. From the repository root, `swift ios/Icons.swift` packages that same artwork on opaque light and dark backgrounds for AppIcon. The older angular Nuanced Remote icon is a different design.
