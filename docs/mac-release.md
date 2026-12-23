# Mew Mac release

One authorized command starts the public Mac release. [Source checks](../.github/workflows/mac.yml) run on ordinary main pushes and pull requests. Neither a push nor a tag can start signing. The signing environment accepts only protected `main`, so the release uses one reviewed dispatch there. GitHub creates `vX.Y.Z` at the signed source when the verified draft is promoted.

## Start a release

Use Git, Python 3.11 or newer and an authenticated GitHub CLI with the existing maintainer access to public Mew. Review current protected main, outstanding releases and drafts, the UI pin, lockfiles, notices, user changes and the public diff. Follow branch rules. Use a clean checkout at the reviewed public tip, with a normal upstream push URL and the approved Git identity. Run the [release command](../tools/mac-release/release.py) only with explicit release authorization.

~~~sh
python3 -B tools/mac-release/release.py "Recover unsent replies after restarting Mew."
~~~

Replace the example with one to five short, public, user-facing sentences. The command checks for active runs, prepares the next patch version from the last released manifest, and adds a dated entry to [release notes](../RELEASE_NOTES.md). Only the notes, package version and two lockfile versions can change. It validates a single metadata commit and pushes it by fast-forward. If the current version is still pending, finish that release first. The 0.1.6 recovery required exactly the two superseded unpublished drafts, 0.1.4 and 0.1.5, and no tags before preparation. The [history check](../tools/mac-release/policy.py) pins each ID, source, metadata and all four uploaded asset identities, sizes and digests verified against the signing receipts. Missing, altered or competing records block signing and promotion. Never publish, delete or replace either draft.

Keep protected main at the new metadata commit until public verification completes. A fresh version requires the full build and signing path. If GitHub denies promotion, reconcile the release and tag state and stop. Do not bump again to retry a permission failure.

The command sends one fingerprint of the reviewed tip, version and intent to [Release Mew](../.github/workflows/mac-release.yml). The workflow recomputes it and locates the unique successful Mac push for that revision. Both the Node 24 standalone and Node 26.12.1 shared jobs must pass together on the same attempt. It waits up to 30 minutes for source CI. No run IDs, SHA or attempt numbers need to be entered.

## Build and sign once

1. The independent clean [shared build](../tools/shared.md#stage-the-release) must match the push receipt. It checks the complete unsigned tree, production identity, runtime, UI, license inventory, hidden packaged launch, CSP and recovery from damaged inputs.
2. A fresh Mac restores the verified resources and exercises older updaters, rollback, personal Cloud, session destinations, inaccessible storage and document recovery. Simulated providers, storage and native updater tests cannot qualify production delivery.
3. A separate GitHub-hosted Mac checks the pinned runtime and reconstructs the original unsigned digest without running the application. The `desktop-release` environment stays restricted to main with administrator bypass disabled. Only the signing step receives the existing environment secrets. Keep all credentials out of the checkout, workflow inputs, logs and artifacts.

| Environment secret | Purpose |
| --- | --- |
| `APPLE_CERTIFICATE` | Developer ID Application signing identity |
| `APPLE_CERTIFICATE_PASSWORD` | Unlock the signing input |
| `APPLE_TEAM_ID` | Require the approved team |
| `APPLE_ID` and `APPLE_PASSWORD` | Apple notarization |
| `KEYCHAIN_PASSWORD` | Disposable signing keychain |

The signer checks nested Developer ID signatures, secure timestamps, hardened runtime, Apple notarization, stapling and Gatekeeper for the app and disk image. It removes the signing keychain before testing the ZIP. The four [delivery files](development.md#mac-release-builds) remain in a draft. An immutable Actions receipt pins the run, attempt, version, source, signed app tree and asset digests. Keep the receipt available until delivery completes. New receipts request 90 days of retention, subject to repository limits.

## Independent delivery checks

In the same run, `select` checks the protected dispatch and requires successful source, build, compatibility and signing jobs on the signing attempt. It uses the signer’s completion time to reject stale results. A later failure can leave a valid receipt for recovery. Two independent hosted Macs run in parallel with read-only repository access. Each must match the signing receipt and establish its one-use transfer identity. Neither job has signing credentials or permission to publish or post statuses.

GitHub restricts draft access. The existing publisher downloads the exact four files, checks hashes, signatures, notarization and Gatekeeper, and uses [pinned age tools](../tools/mac-release/handoff.py) to seal the files to two one-use recipients. Each verifier keeps its identity in runner temporary storage and deletes it after receipt. The run can share only public recipients, a one-day encrypted transfer and the result digests. Plaintext binaries, personal data, signing material and temporary identity files stay out of Actions artifacts.

Each verifier checks the archive against the original signing receipt and repeats the platform checks. The publisher waits for both successful GitHub jobs, their actual verification steps and matching result digests from that same delivery attempt. Missing, duplicate, expired or unrelated artifacts stop delivery. A failed verifier cannot authorize promotion.

### Native migration and signed updater

On a fresh hosted Mac the [native driver](../tools/mac-release/native.cts) uses the verified signed candidate and Electron safe storage to seed a disposable profile in the earlier format without a generation marker. It checks that an unavailable Keychain leaves the encrypted pairing and document unchanged. After restoring access it verifies the generation marker, pairing, pending request, history, document annotations, personal and shared drafts, restart, interrupted writes and Settings sign-out. The signed app tree must remain identical throughout.

A separate Mac checks the exact signed ZIP and manifest with [previous readers](../test/mac-release.cts) and [rollback and discovery checks](../tools/mac-release/readers.cts). Both jobs must pass. This tests profile migration and archive compatibility without installing an older binary or exercising in-place Squirrel replacement.

### Optional deployed Cloud integration

The [Cloud integration workflow](../.github/workflows/cloud-integration.yml) runs only by separate authorized manual dispatch on protected main. It compiles the client at that revision. No deployed credentials or endpoints are required to build, sign or publish Mew.

An authorized service owner must supply a dedicated, restricted test principal and a side-effect-free validation facility. Keep real accounts and worker credentials out of this job. The [deployed verifier](../tools/mac-release/deployed.cts) expects a single protected test input `MEW_CLOUD_PROBE` with a token, project, accessible and revoked session IDs, personal run, checkpoint and validator path. Provisioning requires separate authorization. Never place the input in source or a workflow dispatch.

The compiled adapter reads the deployed personal run before and after access denial, checks the real session, execution permissions, history and recovered checkpoint, then revalidates the destination. Only the approved read operations may reach production runs and sessions. Older-server fallback is also checked separately in compatibility tests.

The validator is a **service prerequisite**. Its contract uses a separate same-origin qualification path under the Mew API. It must run the deployed destination and idempotency checks without accepting work, persisting messages or dispatching workers. Initial validation must return the selected run, pin, checkpoint, binding and target. Retry must preserve the binding. Changed and missing destinations must fail. Each result must match a fresh challenge and request ID, report zero dispatches and leave history unchanged. A missing or unsupported validator fails only this integration run. A successful local contract test provides no deployment evidence.

## Check the release controls locally

From the repository root with Python 3.11+, Bash, jq and Node 26.12.1, run these offline checks. They exercise the final workflow condition with synthetic job results and cannot qualify a live release.

~~~sh
python3 -B tools/mac-release/test_release.py
node --test tools/mac-release/test_probes.cts
~~~

## Publication and recovery

The existing publisher requires both exact successful jobs, their archive bindings, successful original signing, green source, current protected main, an unchanged draft and no competing version or tag. It rechecks the uploaded hashes, downloaded files and updater before one promotion to Latest. No workflow moves a tag. A fresh read-only Mac downloads the public tag, release, Latest, DMG, ZIP, manifest and checksums anonymously. It verifies the actual downloads, previous-version discovery and no reoffer to the installed version.

Follow one **Release Mew** run through `public` and `complete`. A successful dispatch only acknowledges the request. The final job always checks the expected job results, promotion step when required, and anonymous download and updater step. A published version can still have a failed run. Reconcile it before retrying. Never use GitHub’s re-run button. The retired 0.1.1 binary stays out of the release path. Its historical reader is used only for discovery compatibility.

For an already authorized interrupted release, check the Release Mew history, the draft, tags and public Latest first. Allow active runs to finish. After reconciling the failure, use the same command with the resume option from clean reviewed main.

~~~sh
python3 -B tools/mac-release/release.py --resume
~~~

| Observed state | Recovery |
| --- | --- |
| Metadata push rejected | Review the branch rules and tip. The original command can retry the same unmodified metadata commit. |
| Push landed but dispatch response was lost | Check for an existing run. Resume only when no active dispatch remains. |
| Failure before signing began | Correct the failure. A new request can sign only if prior jobs prove the signing step never ran. |
| Signing may have started, partial draft, ambiguous or expired receipt | Stop and reconcile. Never delete, replace or re-sign automatically. |
| Complete protected signing and retained draft | Resume skips the build and signer. Both independent checks run again. |
| Promotion response lost or public check failed | If the original release and tag already exist, resume only verifies the public downloads. A mismatch stops the workflow. |
| Product changed or a newer tag exists | Hold the draft. Review a new version separately. |

Only the exact pinned message changes in the packaging and draft summaries are allowed outside the control list. A retained release may survive a linear sequence of [listed release tooling and documentation changes](../tools/mac-release/route.py) only. Both the original product pin and the workflow tip need green source checks. A merge, any intervening product change, changed notes or an altered receipt blocks delivery. The first 0.1.4 receipt is pinned separately to its successful pre-automation signing run. It can never enter a second signing job. The release never installs Mew on a user’s Mac.
