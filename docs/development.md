# How Mew works & developer guide

This guide collects the detailed product behavior, storage model, testing commands, branding assets, release manifest contract, and standalone renderer checks referenced from the [README](../README.md).

## Feature details

### Sign-in and project routing

1. Choose **Sign in to Nuanced** and verify the displayed code on `app.nuanced.dev`.
2. Open **Projects** with the sidebar button or `⌘B`. Home and local folders use local Codex by default.
3. Choose **Add project** and enter a public GitHub repository URL to send messages as independent cloud runs. Under a folder’s **Execution** settings you can point future messages at a public repository or return to local execution.
4. Independent cloud runs receive the submitted prompt only. Documents, local tools, and automations stay on this Mac. A failed request never changes destinations. **Recent** reconnects to runs visible to the current account. Retry an uncertain submission with the same request ID, and dismiss only after checking **Recent**.

### Local Codex conversations and threads

- Install the Codex CLI and connect ChatGPT in **Settings**.
- **Home** starts a read-only conversation with priority and project tools. Choose a trusted local folder when you want to work with files; **Settings → Permissions** can enable workspace edits for a selected folder. Codex asks for additional access through native dialogs—review the command and folder before approving.
- Send another message to steer an active turn. Home records local results and resumes Codex threads by folder, model, sandbox, and approval policy. Quitting interrupts active work; reopen Home to review its last state.
- When a saved Home session lacks current tools or Codex reports a missing thread, Mew starts a replacement with excerpts of up to eight completed exchanges and sends only the new request. Check results before repeating an unconfirmed turn.

### Git repositories and worktrees

- Add a trusted Git repository root in **Projects**. **New worktree** creates a branch from its committed `HEAD`.
- Ask local Home to dispatch work to a project, inspect results, steer, or cancel tasks. Review native confirmations before allowing actions.
- Expand a folder to choose a thread or start a new one. Use **Manage project** to rename the current thread or change where messages go. Switching threads keeps the same files. Clean worktree removal keeps its branch—commit or move changes before removing a worktree.

### Scheduled local automations

- Ask local Home to create an automation or open **Automations**. Choose a manual, interval, or local weekday schedule.
- Each run creates a fresh worktree from the project’s current `HEAD`, runs Codex read-only, and declines additional access. Worktrees remain until you remove them, so check disk usage.
- Each automation can store up to 8,000 characters of notes for future runs. Review notes and reported findings in **Automations**, open a run for the full reply, or search loaded prompts and replies in **Recent**.
- Schedules run while Mew is open and signed in. On return, Mew catches up once within 12 hours and skips older or overlapping occurrences.

### Markdown documents and review

- Choose **Open document** in Home to create or open a local UTF-8 Markdown file. A Markdown filename below a local reply opens the picker or returns to the file you chose for that reply.
- Select a passage for **Discuss** or **Suggest edit** with an empty Home composer, review the prepared message before sending, and accept or reject proposed revisions inline. If Mew cannot identify the exact passage, reject the edit and select the text again. Save explicitly with `⌘S`.
- The encrypted account profile keeps local file drafts, comments, pending reviews, and up to 20 earlier versions. **File → Unsent comments and replies** reopens drafts for the original passage or review; if the target changed, copy the text before discarding the draft. Use **File → History** to restore an earlier version as a draft.
- **Find or recover a draft** searches names, text, and comments of documents opened in this session. Opening a snapshot grants no file access—reopen the original through the picker before saving, or save a new copy. If the file changed on disk, compare the draft with disk and keep both. Save replaces a regular, writable file atomically and may change its extended metadata; use a copy for linked files or files with special permissions.

### Active work, Today, and Settings

- Expand **Active work** above the composer to find local project tasks and known cloud runs. Open a row to jump to its message and use **Back to Home** to restore focus. Local requests for input appear on the task; command and file approvals still require the native dialog. Cloud runs expose only the statuses and controls supplied by the hosted API. Refresh **Recent** to discover runs started elsewhere.
- **Today** tracks completed priorities for the local calendar day. Paste one per line, edit inline, or use `Alt+Up` and `Alt+Down` to reorder (`Enter` saves, `Escape` cancels). Local Home can read, change, and link priorities to local tasks; recording priorities grants no permission to start work. Older threads can still use the Today controls in the app. Priorities live in the encrypted session on this device and clear on sign-out.
- Check connection in **Settings** to fetch provider usage (stale percentages expire after 15 minutes or the reported reset). Settings also controls separate child and automation model defaults, text size, and command approval policy. Hosted document sync and cloud steering are unavailable.

### Shared sessions (compatible server required)

- Open **Projects → Shared sessions** on Mac or **Shared sessions** on iOS when connected to a compatible Nuanced server, then choose an accessible Docs project. Session owners can invite existing project members. Return from **Active work** to pick up the current goal, decision, and checkpoint.
- New shared messages default to **People**. If a saved draft loses its recipient, run, or checkpoint, choose a recipient again before sending. **Ask agent** shares the instruction and up to 12 recent messages from that session with a cloud worker when the server provides a valid destination binding and an unused project checkpoint. Home and unsent drafts stay private.
- A steering submission can take time to reach the worker—check for acknowledgement before assuming it took effect. Reconnecting refreshes history. If delivery is uncertain, check history before retrying. **Retry same request** keeps the original request ID and verifies the destination again; if the run or checkpoint changed, **Stop retrying and keep draft** clears the retry ID without sending.
- Both Mac (encrypted account profile) and iOS (device-protected local storage excluded from backup) persist unsent shared drafts and unconfirmed request IDs per account and conversation across relaunch, and clear them when access is revoked or you sign out.
- **Review** shows server receipts for recent runs in the selected session; expand a command to inspect its streams and clipping indicators. Older servers with session messaging only keep discussion available without agent controls. If the server has no shared sessions, Home, local documents, and individual cloud runs continue working as usual. Local development builds keep a separate read-only Git example outside the release app.

## Storage and privacy

The session, project references, local run summaries, automation definitions, cloud prompts, and pending submission use Electron `safeStorage` backed by the OS credential store (and device-only Keychain plus file-protected storage on iOS). Signing out clears that local session, including automation definitions, recovery drafts, and review history—save any needed copies first. Worktrees and Codex thread files remain on disk in the separate app profile. Local Codex uses a separate profile and system keyring; signing out of Nuanced does not revoke your local provider login. No worker credentials are needed on the desktop.

## Build and check TypeScript

Use Node 24 for standalone compatibility or the [pinned shared toolchain](../tools/shared.md). From the repository root run the following commands.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

`npm run build` checks the Node, test and standalone browser projects and recreates `out/build`. Tests run this step automatically. Preview compiles directly with Node and needs no root dependencies. Run it again before invoking an individual compiled fixture after edits.

For the shared renderer, fetch and build the pinned UI in a clean checkout, then check the TSX against its public declarations.

```sh
node tools/ui.cjs fetch
npm ci --prefix out/ui-source --ignore-scripts --no-audit --no-fund
node tools/ui.cjs build
npm run typecheck:ui
```

Use `.cts` for CommonJS and `.ts` for classic browser scripts. Use type-only imports and erasable syntax. Node strips the types without changing the sandbox preload or adding module wrappers to global scripts. Keep runtime references to `.cjs` and `.js`. The shared component bundle uses `.tsx` and the pinned UI build tools. Xcode generates the two bridge scripts during its build. Keep generated files out of Git.

## Running tests and local demos

- Contract and host tests: `npm test`
- Headless Home and Docs design checks: `npm run design:check`
- Simulated browser walkthrough (no desktop bridge, credentials, files, or cloud): `npm run preview` at `http://127.0.0.1:4178`
- With Playwright Chromium available:
  - `node out/build/test/work.cjs` (Active work and Today)
  - `node out/build/test/theme.cjs` (system palette changes)
  - `node out/build/test/browser.cjs` (recorded browser walkthrough)
  - `node out/build/test/demo.cjs`, `node out/build/test/demo.cjs writing`, `node out/build/test/demo.cjs settings` (offline demos with disposable repositories and simulated responses)
- With a local Codex CLI: `node out/build/test/resume.cjs` and `node out/build/test/resume.cjs --legacy` (tool registration using a temporary home and loopback model)

## Mac branding

Mew uses the `dev.nuanced.mew` bundle identifier. The glossy lowercase `n` is Nuanced artwork and is excluded from the MIT code license. The Mac icon adapts the Nuanced iPhone artwork for macOS; only finished assets are included.

- `assets/Mew.icns` — Finder and packaged Dock icon
- `assets/Mew.png` — development Dock icon
- `ui/mark.png` — transparent Nuanced mark used in welcome, sign-in, empty workspace, and preview favicon

## Mac release builds

Use [the release staging commands](../tools/shared.md#stage-the-release) on Apple silicon. `npm run package:mac` produces an unsigned shared app in `out/Mew-darwin-arm64/Mew.app`. One authorized [Mac release request](mac-release.md) prepares notes and a patch version, verifies the exact public push and starts unattended signing. Independent profile recovery and signed updater checks gate promotion. The same Release Mew run must verify anonymous downloads and updater discovery after publication. Deployed Cloud integration is optional. See [RELEASE_NOTES.md](../RELEASE_NOTES.md) and the [release skill](../.agents/skills/mew-release/SKILL.md).

Developer ID builds check [Mew releases](https://github.com/nuanced-dev/mew/releases) after startup and every six hours, or manually via **Mew → Check for Updates…**. Downloading requires confirmation; finish active runs and save work before restarting or quitting to install. Development and ad hoc copies require a manual first installation of a signed release while preserving the existing profile. If macOS denies Keychain access after the signer changes, resolve access before attempting to pair again.

Each stable `vX.Y.Z` release includes `Mew-mac-arm64.dmg`, `Mew-mac-arm64.zip` (with `Mew.app` at its root), `SHA256SUMS`, and `mew-update.json`:

| Field | Value |
| --- | --- |
| `version` | `X.Y.Z` matching the release tag |
| `platform` | `darwin` |
| `arch` | `arm64` |
| `file` | `Mew-mac-arm64.zip` |
| `size` | Exact ZIP length in bytes, at most 512 MiB |
| `sha256` | Lowercase hexadecimal digest of the finished ZIP |
| `revision` | Full Mew source commit |
| `renderer` | `shared` |
| `rendererGeneration` | Positive integer, initially `1` |
| `componentVersion` | UI package version |
| `componentRevision` | Full UI source commit |
| `runtimeSha256` | SHA-256 of the packaged `app/runtime-files.json` bytes |

Mew selects the highest stable release, verifies the archive locally, and hands it to the native Mac updater for signature verification. The manifest cannot redirect the app to another repository. Shared builds require all fields above and reject older generations, UI downgrades, changed sources at the same UI version, and standalone or local-only replacements.

## Verify the standalone renderer without signing

Set `MEW_RENDERER=standalone` explicitly for development with the earlier standalone UI. On Node 24, run `npm ci` and `MEW_RENDERER=standalone npm run mew`. The separate `MEW_RENDERER=standalone ./install-mac.sh` installer refuses to replace an existing app. To build without installing, run `MEW_RENDERER=standalone bash package-mac.sh node_modules/electron/dist /path/to/new/Mew.app` from a clean checkout with dependencies available.

The standalone CI job uses an ad hoc signature and cannot qualify a release. Review changes to the UI inventory in `tools/standalone.cts` alongside renderer changes. From a clean checkout on Node 24, use an empty resources directory to reproduce the standalone app payload without installing dependencies or running Electron:

```sh
resources=$(mktemp -d)
MEW_RENDERER=standalone node tools/standalone.cjs "$resources" "$(git rev-parse HEAD)" "$(node -p 'require("./package.json").version')"
node tools/build.cts
node --test out/build/test/standalone.test.cjs
```

The digest covers the revision marker, icon, and app files including versioned package metadata, excluding Electron, the outer bundle, and signatures. A standalone result qualifies only the standalone renderer.
