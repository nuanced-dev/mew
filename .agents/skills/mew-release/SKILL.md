---
name: mew-release
description: Prepare a Mew Mac app release with the authorized operator, verify the public arm64 source package, write versioned release notes and check the Mew GitHub Releases update feed.
---

# Mew Mac release

The public workflow checks the shared release app and an explicit standalone development build. The authorized hosted operator owns signing, notarization, tags and publication. Never publish a local package or put credentials in this repository.

Only prepare the requested release steps. Code shipping alone does not authorize a release.

## Choose the release

Fetch main. Compare the source SHA to `gh api repos/nuanced-dev/mew/commits/main --jq .sha`. Review the diff, runtime files and lockfile. Check public releases and coordinate unfinished drafts or active releases with the operator. Choose a stable three-part version higher than all shipped builds, including local builds being upgraded. Never reuse a published version.

Add user-facing notes since the last release under `## vX.Y.Z - YYYY-MM-DD` in [the release notes](../../../RELEASE_NOTES.md). For a notes-only request, stop here.

## Align release inputs

For authorized version preparation, update both [Mac jobs](../../../.github/workflows/mac.yml) and the package manifests together. Require reviewed changes to land and confirm Mac source checks passed on the selected SHA before handoff.

## Rehearse

Use a clean checkout on Apple silicon with Node 26.12.1 and npm 11.20.0 for shared staging. Match the version in `package.json`, `package-lock.json`, release notes and CI. Run the commands in [the shared build guide](../../../tools/shared.md#stage-the-release) with a fresh output directory. The separate Node 24 standalone job remains a compatibility check. Require both Mac jobs on the same main push and attempt.

The shared package test rebuilds the app, launches it hidden with disposable storage and verifies recovery from altered assets. Keep the live profile closed to tests. Changing signer can require Keychain approval even with the same app name. If decryption fails, preserve the encrypted file and stop the switch.

## Hand off

Give the hosted operator the public SHA, version, notes and CI run. Rebuild the shared release app from those inputs and compare the unsigned bundle hash, renderer receipt and runtime inventory. Reject local, verification-only and standalone packages. Preserve `dev.nuanced.mew` and executable `Mew`.

Verify nested Developer ID signatures, hardened runtime, timestamp, notarization, stapling and Gatekeeper. Require a native upgrade and restart test from an older signed build in a disposable macOS account with synthetic data. Use a lower-version signed fixture for the first release.

## Verify publication

Use the [developer guide asset contract](../../../docs/development.md#mac-release-builds) with shared manifest fields. Hash the final ZIP after signing and stapling. Keep the release in draft until all assets, tag target, manifest and notes match the handoff.

After publication check downloads and `SHA256SUMS`, then confirm an older signed build sees the update and the current version sees none. Stop on mismatches and report the failing step. Fix a published defect with a higher version.
