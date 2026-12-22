# Mew Mac release

[Mac source checks](../.github/workflows/mac.yml) run on main pushes and pull requests. Only a main push records a shared app receipt. [Mac release](../.github/workflows/mac-release.yml) is a manual GitHub Actions workflow in this public repository. Its default operation verifies a fresh build. It has no publication or installation step.

## Verify the package

Review the tree, version, lockfiles, notices and [release notes](../RELEASE_NOTES.md). Check both the repository and the Releases page as a maintainer. Resolve any draft, matching tag or active operator run before proceeding. Start from the current public main commit. Find the successful push with both Mac jobs on one attempt.

~~~sh
repo=nuanced-dev/mew
sha=$(gh api "repos/$repo/commits/main" --jq .sha)
gh run list -R "$repo" --workflow mac.yml --branch main --event push --commit "$sha"
gh run list -R "$repo" --workflow mac-release.yml --limit 5
gh release list -R "$repo"
gh api --paginate "repos/$repo/tags" --jq '.[].name'
~~~

After checking the run and attempt, set `source_run` and `source_attempt` to those numbers. Dispatch once.

~~~sh
gh workflow run mac-release.yml -R "$repo" --ref main \
  -f revision="$sha" -f source_run="$source_run" \
  -f source_attempt="$source_attempt" -f operation=verify
~~~

The build uses [the public renderer pin](../tools/ui.lock.json) and [the shared release path](../tools/shared.md#stage-the-release). It compares the full unsigned app tree, runtime inventory, renderer, styles, executable and packaged launch with the push receipt. The verification artifact contains only `verification.json`. Check the artifact digest, SHA, run and attempt before using that record. A rerun needs both Mac jobs to pass together.

The test suite runs the actual package with a hidden, signed-out profile. A separate compatibility job runs alongside signed draft preparation and exercises the 0.1.2 updater, personal Cloud retries, destination changes, inaccessible storage, session drafts and document recovery using simulated service, native updater and storage boundaries. The WebKit checks use the shared web resources. They do not qualify an iOS distribution.

## Signed draft

Use the same reviewed public SHA and source run with the **signed-draft** operation only when explicitly authorized. The workflow checks protected main again after approval. Limit the `desktop-release` environment to a custom branch policy for `main` only, with a required reviewer. Reviewers should check the exact workflow, scripts, push results, artifact hashes and current drafts. Protect workflow changes from unreviewed pushes. Disable administrator bypass. Restrict self-approval where the release team permits it.

Provision only the following environment secrets through an approved credential owner. Never put them in repository or organization secrets, workflow inputs, source, logs or artifacts.

| Name | Purpose |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64 PKCS#12 with the approved Developer ID Application identity and its private key |
| `APPLE_CERTIFICATE_PASSWORD` | PKCS#12 password |
| `APPLE_TEAM_ID` | Approved signing team |
| `APPLE_ID` | Apple account authorized for notarization |
| `APPLE_PASSWORD` | App-specific password for that account |
| `KEYCHAIN_PASSWORD` | Temporary signing keychain password |

The build job receives no signing secrets. Only a signed-draft request transfers the public app resources and plist. A separate GitHub-hosted Mac restores the pinned Electron runtime and verifies the complete unsigned digest before the credential step. It never runs the app. It creates a temporary keychain, signs nested code inside out with hardened runtime and timestamp, checks the team, notarizes and staples the app and disk image, then verifies Gatekeeper and removes the keychain. The updater reads the final ZIP after signing.

Only the protected job has repository write permission, for a draft with the four [release assets](development.md#mac-release-builds). It checks draft status, target, notes and uploaded hashes. A partial or conflicting draft stops the process. Inspect it before attempting another run. Do not publish a local build, source artifact or unsigned package.

## Before any publication or installation

Keep the candidate in draft until the operator has verified the exact signed bytes and all these gates.

- Match the release target, version, identity, signing team, notarization, Gatekeeper, asset sizes, checksums and shared update manifest. Reject older versions, earlier shared generations, changed same-version UI pins, standalone replacements and corrupt inventories.
- In a disposable macOS account, upgrade an older signed app using the native updater and restart. Test actual legacy Keychain decryption, denied access without rewriting persisted data, recovery, pairing, pending requests, personal and shared drafts and document annotations. Check a previously installed signing identity separately if it differs. For a first release use an authorized signed lower-version fixture.
- Qualify the deployed service with authorized accounts. Check personal Cloud independently, missing session routes, revoked access and the exact destination binding on shared sends and retries. Require a changed or missing destination to stop dispatch without dropping text.
- Obtain release authorization before publishing. After publication verify the exact tag target and public downloads, recheck SHA256SUMS and confirm that older clients see the update and current clients see none. A device installation needs its own authorization.
