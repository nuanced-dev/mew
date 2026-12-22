---
name: mew-release
description: Run an authorized Mac release from protected public main, verify the signed arm64 draft and qualify the GitHub Releases update feed.
---

# Mew Mac release

Use the [Mac release workflow](../../../docs/mac-release.md) in the public Mew repository. A main push runs source checks only. Explicitly authorized signing and publication use separate operations of the same workflow. Never publish a local package or put credentials in the repository. Shipping source alone does not authorize a release.

## Choose the release

Fetch main. Compare its SHA to `gh api repos/nuanced-dev/mew/commits/main --jq .sha`. Review the diff, runtime files, notices and lockfiles. Check public releases, tags, unfinished drafts and active dispatches. Choose a stable three-part version higher than all shipped builds, including local builds being upgraded. Never reuse a published version.

Add user-facing notes since the last release under `## vX.Y.Z - YYYY-MM-DD` in [the release notes](../../../RELEASE_NOTES.md). For a notes-only request, stop here.

## Align release inputs

For authorized version preparation, update both [Mac jobs](../../../.github/workflows/mac.yml), [the release workflow](../../../.github/workflows/mac-release.yml) and package manifests together. Require reviewed changes to land and confirm both Mac source checks passed on one main push and attempt.

## Rehearse

Use a clean checkout on Apple silicon with Node 26.12.1 and npm 11.20.0 for the [shared build](../../../tools/shared.md#stage-the-release). Verify the tracked command symlinks, compile TypeScript and use the compiled fixtures. The separate Node 24 standalone job remains a compatibility check. Require the production shared renderer, `dev.nuanced.mew` and executable `Mew`. Reject local and verification builds.

The shared package test rebuilds the app, launches it hidden with disposable storage and verifies recovery from altered assets. Keep the live profile closed to tests. If decryption fails, preserve the encrypted file and stop the switch.

## Sign once

Check protected main, active dispatches, drafts and tags again. Require the exact successful push SHA, run ID and attempt. Dispatch `signed-draft` once for this revision. The main-only environment signs unattended. Leave branch controls and bypass protection in place. Do not request approval, change access, retry a running job or sign in another pipeline.

Follow the public run through the independent rebuild, packaged launch, compiled compatibility tests and isolated signing. Compare both build receipts and inspect `signed.json` against the actual draft assets. Require Developer ID, hardened runtime, timestamp, notarization, stapling, Gatekeeper, checksums and both updater readers. Keep any incomplete or superseded draft unpublished. Report a failed step with the public URL and SHA. Resolve its state before a new dispatch.

## Qualify and publish

Use the [independent qualification checks](../../../docs/mac-release.md#qualify-the-signed-draft) for the exact signed ZIP. Disposable simulations do not qualify native Keychain recovery or a deployed service. Never create a passing status to unblock publication.

Only for an authorized release, dispatch `publish` with the same current SHA, push run, attempt and successful signed-draft run ID. It promotes the checked assets without rebuilding or re-signing. Follow public verification of the tag target, four downloads, final checksums, update discovery and current-version rejection. On failure check the actual release state before acting. Fix a published defect with a higher version. Installation requires independent authorization.
