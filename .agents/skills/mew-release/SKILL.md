---
name: mew-release
description: Run or resume one authorized public Mac release from protected main and verify the signed profile recovery and public updater.
---

# Mew Mac release

Follow the [Mac release guide](../../../docs/mac-release.md). Confirm authorization to release this version. A source push alone does not authorize publication. For notes only, prepare concise user-facing text and stop before the command.

## Review public main

Fetch public main, check branch rules, confirm the reviewed tip and inspect the outgoing changes, package versions, [notes](../../../RELEASE_NOTES.md), public UI pin, notices and [production staging](../../../tools/shared.md#stage-the-release). Check releases, drafts, tags and active [Release Mew](../../../.github/workflows/mac-release.yml) runs. Preserve any existing draft. Keep credentials, live profiles and installed apps out of tests.

## Start once

From a clean checkout with the approved identity and explicit release authorization, pass one to five reviewed public sentences to the [command](../../../tools/mac-release/release.py).

~~~sh
python3 -B tools/mac-release/release.py "Recover unsent replies after restarting Mew."
~~~

Use the actual release notes. The command prepares the next patch, validates and pushes just its metadata, and submits one protected-main request. Ordinary pushes run CI only. Never enter a SHA, attempt or run ID manually. Never sign elsewhere, hand-create a tag, change access, bypass protections or repeat a running dispatch.

## Follow through

Require both Mac jobs on the exact push, matching clean shared build and runtime, isolated Developer ID signing, notarization, stapling, Gatekeeper and four checked draft assets. Follow the same run through the [independent checks](../../../docs/mac-release.md#independent-delivery-checks). Require signed profile migration, unavailable Keychain recovery, draft and pairing preservation, signed ZIP compatibility and rollback protection. No older binary or deployed service is required. Run [optional Cloud integration](../../../docs/mac-release.md#optional-deployed-cloud-integration) only under separate authorization. Local tests and reported statuses cannot substitute for the independent jobs.

Confirm one publication at the signed source. Verify public Latest, anonymous DMG, ZIP, manifest, checksums, updater discovery and no reoffer. Require green `public` and `complete` jobs before reporting success. Keep the retired 0.1.1 binary out of the process. Report the source SHA, run link, hashes and any blocked gate. Installation needs separate authorization.

## Resume safely

Avoid GitHub re-runs. Check [recovery rules](../../../docs/mac-release.md#publication-and-recovery) before retrying. Reconcile active or ambiguous attempts, compare the draft with the pinned receipt and verify the current protected tip. Preserve failed or stale drafts. When the release is still authorized and the blocker has been resolved, run the same command with `--resume` and no notes. A retained receipt skips signing. A completed promotion runs public checks only. Never publish a partial draft or move an existing tag.
