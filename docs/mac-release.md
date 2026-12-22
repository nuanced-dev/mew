# Mew Mac release

[Mac source checks](../.github/workflows/mac.yml) run on main pushes and pull requests. Only a main push records a shared app receipt. [Mac release](../.github/workflows/mac-release.yml) is a manual GitHub Actions workflow in this public repository. Its default operation verifies a fresh build. Only an explicit dispatch can sign or publish. No operation installs the app.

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

The package test launches Mew hidden with a disposable signed-out profile. A second assembly runs the same production payload with a test driver, synthetic account and simulated secure storage. It exercises Settings, Cancel, confirmed sign-out, interrupted cleanup and relaunch through Electron. The driver stays outside the shipped app.

Before signing, the compatibility job compiles strict TypeScript, scopes standalone tests to their own process and rechecks rollback under the shared renderer. It exercises the 0.1.2 and 0.1.3 updaters, personal Cloud retries, destination changes, inaccessible storage, session drafts and document recovery using simulated service, native updater and storage boundaries. The WebKit checks use the shared web resources. They do not qualify an iOS distribution.

## Signed draft

With signing authorized, use the same inputs and set `operation=signed-draft`. Check for a running dispatch before starting one. The workflow verifies the exact protected main SHA and the latest successful push attempt before signing. The `desktop-release` environment runs unattended with one custom branch policy for `main`, excluding tags, and administrator bypass disabled. Protect changes to the workflow and its scripts. A normal fast-forward during notarization can retain an already signed draft for inspection. Only a current tip can be published.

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

The candidate job uses repository write permission for a draft with the four [release assets](development.md#mac-release-builds). It checks draft status, target, notes and uploaded hashes and records the final digests in `signed.json`. The publication job has no signing environment. A partial or conflicting draft stops the process. Inspect it before attempting another run. Do not publish a local build, source artifact or unsigned package.

## Qualify the signed draft

Keep the candidate in draft until the exact signed bytes pass these checks.

- Match the release target, version, identity, signing team, notarization, Gatekeeper, asset sizes, checksums and shared update manifest. Reject older versions, earlier shared generations, changed same-version UI pins, standalone replacements and corrupt inventories.
- In a disposable macOS account, upgrade an older signed app using the native updater and restart. Test actual legacy Keychain decryption, denied access without rewriting persisted data, recovery, pairing, pending requests, personal and shared drafts and document annotations. Check a previously installed signing identity separately if it differs. For a first release use an authorized signed lower-version fixture.
- Qualify the deployed service with authorized accounts. Check personal Cloud independently, missing session routes, revoked access and the exact destination binding on shared sends and retries. Require a changed or missing destination to stop dispatch without dropping text.

Independent verifiers report their results as GitHub commit statuses on the exact public revision. Use `mew/native-migration` for the native upgrade, Keychain and rollback checks and `mew/deployed-cloud` for the service checks. The latest status in each context must be successful after signing, with the exact description `run <signed-draft run ID> sha256 <signed ZIP digest>` using the lowercase hexadecimal digest. Keep accounts, profiles and service data out of public results. The release workflow only reads statuses. Missing, superseded or failed evidence blocks publication.

## Publish the verified assets

Only after release authorization and both independent results, set `candidate_run` to the completed signed-draft run ID. Preserve the original revision and source inputs. Do not redispatch signing.

~~~sh
gh workflow run mac-release.yml -R "$repo" --ref main \
  -f revision="$sha" -f source_run="$source_run" -f source_attempt="$source_attempt" \
  -f operation=publish -f candidate_run="$candidate_run"
~~~

The workflow requires a successful, complete signing attempt and one exact matching draft. It downloads all four assets, checks their hashes and manifest, and verifies the signed app, stapled tickets, Gatekeeper and updater again. It rechecks main, the independent results and the draft immediately before promotion. If any check fails, inspect the run and current release state before proceeding. Never publish a partial, failed or superseded draft.

After publication verify the public tag, notes, downloads and `SHA256SUMS`. Confirm the previous updater sees exactly this manifest and the current version sees none. Fix an already published failure with a newer version. Device installation requires separate authorization.
