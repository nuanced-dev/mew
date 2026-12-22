# Verify the shared Mac build

This path assembles the Mew application with its local and cloud services and the [public UI package](https://github.com/nuanced-dev/ui/tree/230fed50feab778eca687fde4db4b060e041ed04). It requires a clean committed checkout on Apple silicon, Node 26.12.1, npm 11.20.0 and the macOS command line tools. Use fresh output directories. No sibling repository, npm credential, global dependency or developer identity is required.

## Stage the release

The shared renderer is the Mac packaging default. Use a fresh checkout of the release commit. The version must match both committed package manifests. Run these commands from its root.

```sh
unset MEW_LOCAL_VERSION MEW_VERIFICATION_VERSION NODE_PATH NODE_OPTIONS ESBUILD_BINARY_PATH
export MEW_RENDERER=shared MEW_RELEASE_VERSION="$(node -p 'require("./package.json").version')"
node tools/ui.cjs fetch
npm ci --prefix out/ui-source --ignore-scripts --no-audit --no-fund
node tools/ui.cjs build
node tools/shared.cjs out/shared-release
node test/shared-package.cjs out/shared-release/Mew.app
```

The last two steps are equivalent to `npm run package:mac` and `npm run test:package` with their default `out/Mew-darwin-arm64` output. For inspection without any app process, use `node test/shared-package.cjs --inspect-only out/shared-release/Mew.app`. The staging app uses the product identity and profile. Avoid opening it as a development copy. The staged app is unsigned and must pass the release operator's checks before distribution. Record the exact CI run, version, revisions, unsigned bundle digest and runtime inventory digest. Use the final signed ZIP's hash and size when preparing the [update manifest](../docs/development.md#mac-release-builds).

Release staging includes the shared session view and uses the signed-in cloud adapter for `/api/mew/v1/sessions`. Test the upgrade from 0.1.2 with the original generation and component pin. Check account and draft retention before submitting any messages. The loopback transport and example project belong only to local builds. Neither is a release fallback.

## Build the local app

Run from the Mew checkout root. The local build uses the package version and a separate application identity. It never signs, installs or uploads the app.

```sh
unset MEW_RELEASE_VERSION MEW_VERIFICATION_VERSION NODE_PATH NODE_OPTIONS ESBUILD_BINARY_PATH
export MEW_RENDERER=shared MEW_LOCAL_VERSION="$(node -p 'require("./package.json").version')"
node tools/ui.cjs fetch
npm ci --prefix out/ui-source --ignore-scripts --no-audit --no-fund
node tools/ui.cjs build
node tools/shared.cjs
node test/shared-package.cjs
```

The output is `out/local-mac/Mew.app`. Run `npm run mew` to open it. A normal local launch uses the production APIs and a separate persistent Mew Local profile, including its own Codex home. Existing installed sessions are left alone. The candidate has no automatic updates. This unsigned output is for local use only. Do not replace an installed app or point the candidate at a live profile.

For a verification-only build, unset `MEW_LOCAL_VERSION` and set `MEW_VERIFICATION_VERSION` to the package version. That produces `out/shared-mac/Mew.app` and exits on normal launch. Both versions use the same shared renderer and services.

For a background comparison without any application process, use `node test/shared-package.cjs --inspect-only` in place of the final command. A report with `launchSkipped` requires a separate launch check. The hosted shared job runs the full check against the release candidate, including a rebuild under a restrictive umask.

The fetch step verifies the pinned public GitHub archive and source tree before dependency resolution. The build runs the package's build script with lifecycle hooks disabled. Assembly copies the verified dist files, package manifest, README, license and notices into private temporary storage. The 0.1.2 archive contains 180 files. Assembly sets their modes to 0644 and runs `npm pack --ignore-scripts --offline`. The `packSha256` pin covers the full uncompressed tar stream, including paths, modes and headers. This allows Node builds with different gzip implementations to produce the same verified package. The builder extracts those exact bytes, verifies the file inventory and bundles the packed ESM entry with the locked browser dependencies. It reads Mew sources from the exact Git revision. It obtains the pinned arm64 Electron ZIP from GitHub or the file named by `MEW_ELECTRON_ARCHIVE` and checks its SHA-256 before extraction. No root npm install is needed.

The verifier rebuilds to a fresh directory and compares file bytes, executable bits and symbolic link destinations, excluding times, ownership and extended attributes. It checks the product identity, source receipts and license inventory. It launches the selected app hidden with a disposable profile and no update service, then checks rejection of changed script bytes and missing CSS in a temporary copy. Recovery requires restoring the original bytes. For another independent build, use a second fresh checkout of the same commit and compare the reported `bundleSha256` and `runtimeSha256`.

## TypeScript and hosted builds

Follow the [typecheck instructions](../docs/development.md#build-and-check-typescript) for both projects. The packaging commands above work without root dependencies. The existing `.cjs` command paths are relative symlinks to Node-native `.cts` tools. Preserve symlinks in the checkout. Operators reading Git blobs directly must read the TypeScript targets and use the pinned compiler for byte comparisons. Compare the packaged runtime paths against the rebuilt inventory.

## Package and host boundary

- [The lock](ui.lock.json) selects GitHub source for `@nuanced/ui` 0.1.2. The package is marked private to npm. It provides `HomeThreads`, chat and priorities, `FileEditor`, editor history and selection APIs, the split view, footer, settings primitives, Detent and styles. Use one React and React DOM 19.2.4 pair and one CodeMirror state and view. No source edits or deep imports are needed.
- Mew supplies selection, projects, recent work, execution settings, local prompts and follow-ups, cloud request IDs, recovery, file permissions and storage. The shared entry omits the standalone renderer. The [standalone build](../docs/development.md#verify-the-standalone-renderer-without-signing) remains a separate explicit target.
- The renderer serves inventoried assets from its local origin. Scripts are local, dynamic editor styles require a per-load nonce and renderer network connections are blocked. Signed-in service calls use the main process. Unsupported attachments, skills and diagram rendering are off.
- Keep the Mew license, UI license, Detent and other component notices, dependency notices and Electron licenses. The full upstream notices include optional packages. The browser module receipt identifies the actual graph. Exclude Mermaid and its layout dependencies, including both versions of layout-base, from shipped code while attribution remains unresolved. Never distribute the source staging directory or dependency cache with the app. Nuanced artwork stays outside the code license.

## Verify the host integration

The [UI consumer guide](https://github.com/nuanced-dev/ui/blob/230fed50feab778eca687fde4db4b060e041ed04/README.md) describes the public interfaces. The lock's `archiveSha256` covers the GitHub source download. For this pin the npm 11.20.0 pack has SHA-256 `0093eb2347ae9086982f5cc601f114b97c21089681ee5ad0d8564ed4b9964fab`. The build checks the decompressed tar against `packSha256` to account for different gzip encoders.

Home uses the public view handle to preserve focus, transcript position and the current selection. Mew pairs positions with conversation keys and restores selection offsets across remounts only for the original draft. The host still authorizes the destination, model and file access on each action.

Docs stores unsent comments and replies in the same encrypted document record as the local draft. The host matches the exact document and passage or review and edit IDs. It uses the same passage checks to disable stale edits and to authorize a final replacement. Sign-out invalidates open handles and removes the local review records.

Run `npm run design:check` for the headless host checks. With Playwright and its headless Chromium available, run `node out/build/test/document-restart.cjs out/shared-mac` after the verification build. This exercises the bundled renderer and document handler in separate browser and Node processes across restarts. The test uses a disposable profile, a local file, simulated provider output and a test replacement for the OS key store. The hidden Electron launch check remains separate.

## Before distribution

Review any pin change against the public consumer contract, verify the clean archive, build, pack, browser inputs and notices, and rerun both renderer jobs. Preserve the runtime receipt and the `REVISION` marker. Hashes support reproducibility and damage detection. Authenticity requires platform signature validation.

The release owner checks branding and notices, a new stable version, Developer ID signing and notarization, and a feed that binds the app revision, renderer, generation, UI version and revision, and runtime inventory digest to the signed ZIP. Local and verification builds are ineligible. Require signed ZIP compatibility with previous readers and signed profile migration in a disposable macOS account, including Keychain failure and recovery, restart, interruption and rejection of standalone or older UI updates. Earlier binaries cannot acquire the new profile guard retroactively.
