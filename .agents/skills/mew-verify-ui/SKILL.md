---
name: mew-verify-ui
description: Check Mew UI behavior on explicit request or prepare a requested app demo. Recording requires explicit consent.
---

# Exercise the requested surface

Read [DESIGN.md](../../../DESIGN.md). Specify the interaction, expected result, viewport, appearance and input method. Use synthetic data, a disposable profile and isolated services. Avoid live accounts and paid requests.

- `npm run design:check` covers host behavior. For the shared renderer with Playwright Chromium use `node out/build/test/document-restart.cjs out/shared-mac` after a verification build for document recovery. Substitute the actual output directory if it differs. For hidden Electron startup and asset integrity follow [shared verification](../../../tools/shared.md). Neither alone proves native interaction.
- `npm run preview` serves the standalone fixture on loopback port 4178. Stop it before running `MEW_NO_VIDEO=1 node out/build/test/demo.cjs`, which owns that port and needs Playwright Chromium. Label fixture evidence clearly. For native iOS use the offline simulator scenario in [Actions](../../../.github/workflows/ios.yml).
- Check keyboard traversal, dismissal and return focus, accessible names, long content, narrow layouts and pending, error and retry states. Compare the requested interaction before and after. If the exact surface cannot run safely, name the gap.

## Requested recordings

For an explicitly requested recording only, check scope and privacy first. For the standalone walkthrough use the demo script with `MEW_NO_VIDEO` unset and Playwright video support. Show context, one action at a time and a readable end state. Inspect playback for leaks and index approved local evidence. Keep capture and sharing separate.
