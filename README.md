# Mew

Mew is the harness for serious engineering work.

Picture working on Git delta reconstruction in a real repository. You write down what must hold—decoded deltas reconstruct the exact target bytes, and one wrong byte breaks the test—then steer an agent in your checkout, inspect the diff, and check the test output before trusting the result. That is the kind of work Mew is built for: keeping the spec beside the conversation and the evidence alongside the change, so you can pick it back up tomorrow.

We’re building Mew so a teammate can join that same work, see what the agent actually ran, and take the next step without reconstructing the story from scratch.

## What works today

- **One Home across projects.** Work across local Git repositories and worktrees in one conversation on Mac, steer active agent runs, keep active work and daily priorities above the composer, or schedule read-only recurring checks.
- **Specs and notes beside the code.** Open local Markdown documents next to the conversation, discuss a passage, and review proposed edits inline before saving.
- **Cloud runs from Mac, iPhone, and iPad.** Submit prompts against public GitHub repositories through Nuanced Cloud, track progress across devices, and verify status before retrying an unconfirmed request.
- **Shared sessions (in development).** Multiplayer rooms where teammates and agents share a conversation, inspect run receipts, and resume from a project checkpoint are in development and require a compatible Nuanced server.

## Try it

Prebuilt downloads aren’t published yet. You can try Mew from source today:

- **Simulated browser walkthrough** (no account or install): run `npm run preview` with Node 24+ and open `http://127.0.0.1:4178`.
- **Mac app:** build and run locally with [the Mac build guide](tools/shared.md#build-the-local-app).
- **iPhone and iPad:** open [ios/Mew.xcodeproj](ios/Mew.xcodeproj) in Xcode—see [the iOS guide](ios/README.md).

Opening Mew pairs with a Nuanced account (`app.nuanced.dev`). Local repository work uses your own Codex CLI and ChatGPT login on your Mac; optional cloud repository runs use the paid [Nuanced](https://nuanced.dev) Cloud service.

## Docs & license

- [How Mew works & developer guide](docs/development.md) — threads, worktrees, automations, Markdown recovery, storage, tests, and release manifests
- [Mac build guide](tools/shared.md) · [iOS guide](ios/README.md) · [Design guide](DESIGN.md) · [Release notes](RELEASE_NOTES.md)

Mew is open-source software by [Nuanced](https://nuanced.dev) under the [MIT License](LICENSE). The glossy Nuanced `n` artwork is excluded from the MIT license. Packaged builds include third-party licenses and notices.
