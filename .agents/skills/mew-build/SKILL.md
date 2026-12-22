---
name: mew-build
description: Build or validate Mew Electron renderers, Mac packages and native iOS changes. Diagnose build failures.
---

# Select by affected path

Read [Mac Actions](../../../.github/workflows/mac.yml) and [iOS Actions](../../../.github/workflows/ios.yml) for exact environments. Report target, revision, commands, results and any skipped boundary.

- Root services and renderer changes use `npm ci --ignore-scripts` then `npm test`. For UI run `npm run design:check` too. Run both consumers for shared assets used on iOS. Documentation and skills alone need link, command and discovery checks.
- Shared Mac is the default. Use a clean committed checkout on Apple silicon and the [local build guide](../../../tools/shared.md#build-the-local-app) with its pinned Node and npm. For disposable verification use the verification version instead of the local version and fresh output. For a no-launch check of the default verification output, replace the final test with `node test/shared-package.cjs --inspect-only out/shared-mac/Mew.app`. The full shared package test launches hidden Electron. Avoid overwriting existing output.
- For standalone compatibility use the Node 24 package job environment including its matching version and standalone renderer. Run `npm run package:mac`, `npm run test:package` and the workflow's Chromium checks with Playwright installed. Keep the two builds in separate clean trees.
- For Swift use the [Mew scheme](../../../ios/README.md) and offline simulator tests on iPhone and iPad as in Actions. For packaging use only `ios/scripts/testflight.sh --unsigned` in a build task. Check simulator and installation permissions first. Regenerate the project only for target changes.

## Diagnose failures

Trace the first failing step. Separate toolchain, download and pin mismatches from compile and behavior failures. Preserve receipt and integrity checks. Building grants no permission to install, restart or distribute the app.
