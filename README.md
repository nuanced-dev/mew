# Mew

Mew brings local Codex and cloud project runs into one Home. This early Electron client requires Nuanced browser approval. The hosted API must be available for sign-in and cloud execution.

The Mac app uses shared Home and Docs by default. Follow [the shared build instructions](tools/shared.md) for a local developer build with a separate profile. Run `npm run mew` to open that build. Check `Contents/Resources/REVISION` for the commit. Use the signed updater to upgrade an existing installation.

1. Choose **Sign in to Nuanced** and verify the displayed code on https://app.nuanced.dev.
2. Open **Projects** with the sidebar button or ⌘B. Home and folders use local Codex by default. Choose **Add project** and enter a public GitHub repository to send a message as an independent cloud run. Under a folder’s **Execution** settings you can specify a public repository for future messages or return to local execution. Independent cloud runs receive the submitted prompt only. Documents, folder tools and automations stay on this Mac. A failed request never changes destinations. Recent reconnects to runs visible to the current account. Retry an uncertain submission with the same request ID. Dismiss only after checking Recent.
3. For local work, install the Codex CLI and connect ChatGPT in Settings. Choose Home for a read-only conversation with priority and project tools. Choose a trusted local folder when needed. Settings can enable workspace edits for a selected folder. Codex asks for additional access through native dialogs. Review the command and folder before approving. Send another message to steer an active turn. Home records local results and resumes Codex threads by folder, model, sandbox and approval policy. A quit interrupts active work. Reopen Home to review its last state. When a saved Home session lacks current tools or Codex reports a missing thread, Mew starts a replacement with excerpts of up to eight completed exchanges. It sends only the new request. Check results before repeating an unconfirmed turn.
4. Add a trusted Git repository root in Projects. New worktree creates a branch from its committed HEAD. Ask local Home to dispatch work to a project, inspect results, steer or cancel tasks. Review native confirmations before allowing actions. Expand the folder to choose a thread or start a new one. Use **Manage project** to rename the current thread or change where messages go. Switching threads keeps the same files. Clean worktree removal keeps its branch. Commit or move changes before removal.
5. Ask local Home to create an automation or use Automations. Choose a manual, interval or local weekday schedule. Each run creates a fresh worktree from the project's current HEAD. It runs Codex read-only and declines additional access. Worktrees remain until you remove them, so check disk usage. Each automation can store up to 8,000 characters of notes for future runs. Review notes and reported findings in Automations. Open a run for the full reply or search loaded prompts and replies in Recent. Schedules run while Mew is open and signed in. On return Mew catches up once within 12 hours and skips older or overlapping occurrences.
6. Choose **Open document** in Home to create or open a local Markdown file. A Markdown filename below a local reply opens the picker or returns to the file you chose for that reply. Select a passage for **Discuss** or **Suggest edit** with an empty Home composer. Review the prepared message before sending. Accept or reject a proposed revision inline. If Mew cannot identify the exact passage, reject the edit and select the text again. Save explicitly with ⌘S.
7. The encrypted account profile keeps local file drafts, comments, pending reviews and up to 20 earlier versions. **File → Unsent comments and replies** reopens drafts for the original passage or review. If the target has changed, copy the text before discarding the draft. Use **File → History** to restore an earlier version as a draft. Find or recover a draft searches names, text and comments of documents opened in this session. Opening a snapshot grants no file access. Reopen the original through the picker before saving, or save a new copy. If the file changed, compare the draft with disk and keep both. Save replaces a regular, writable file atomically and may change its extended metadata. Use a copy for linked files or files with special permissions.

Open **Projects → Shared sessions** on Mac or **Shared sessions** on iOS with a compatible server. Choose an accessible Docs project. Session owners can select an existing project member to invite. Discovery uses the Mew project list and roster. Older servers require a desktop session with Docs access. Return from Active work to pick up the current goal, decision and checkpoint. New conversations in the project have their own transcripts.

New shared messages default to **People**. If a saved draft loses its recipient, run or checkpoint, choose a recipient again before sending. **Ask agent** shares the instruction and up to 12 recent messages from that session with a cloud worker. It requires access and an unused project checkpoint. Home and unsent drafts stay private. A steering submission can take time to reach the worker. Check for acknowledgement before assuming it took effect. Reconnecting refreshes history. If delivery is uncertain, check history. **Retry same request** keeps the original request ID. Mew checks the agent destination again before sending. If the run or checkpoint changed, **Stop retrying and keep draft** clears the retry ID without sending. Choose a recipient explicitly before sending again. Mac saves conversation drafts and pending session messages in the encrypted account profile. Mobile drafts and retry IDs last only for the open sheet.

Worker evidence shows server receipts when available. Inspect any unconfirmed changes before repeating work. Review shows receipts for recent runs in the selected session. Expand a command to inspect its streams and clipping indicators. Older servers with only session messaging keep discussion available without agent controls. If the server has no shared sessions, use Home, local documents and individual cloud runs as usual. The local development build keeps a separate read-only Git example outside the release app.

Expand **Active work** above the composer to find local project tasks and known cloud runs. Open a row to jump to its message and use Back to Home to restore focus. Local requests for input appear on the task. Command and file approvals still require the native dialog. Cloud runs expose only the statuses and controls supplied by the hosted API. Refresh Recent to discover runs started elsewhere.

**Today** tracks completed priorities for the local calendar day. Paste one per line, edit inline, or use Alt+Up and Alt+Down to reorder. Enter saves and Escape cancels an edit. Local Home can read, change and link priorities to local tasks. Recording priorities grants no permission to start work. Codex retains the tools registered when a thread was created. Older threads can still use the Today controls in the app. Priorities live in the encrypted session on this device and clear on sign-out.

Check connection in Settings to fetch provider usage. Stale percentages expire after 15 minutes or the reported reset. Settings also controls separate child and automation model defaults, text size and command approval policy. Hosted document sync and cloud steering are unavailable.

The session, project references, local run summaries, automation definitions, cloud prompts and pending submission use Electron safeStorage with an OS credential store. Sign out clears that session including its automation definitions, recovery drafts and review history. Save any needed copies first. Worktrees and Codex thread files remain on disk in the separate app profile. Local Codex uses a separate profile and system keyring. Signing out of Nuanced does not revoke the provider login. No worker credentials are needed on the desktop.

Run `npm test` for contract tests. With Playwright Chromium available, run `node test/work.cjs` for Active work and Today. With a local Codex CLI, `node test/resume.cjs` and `node test/resume.cjs --legacy` check tool registration using a temporary home and a loopback model. With Playwright Chromium available, `node test/theme.cjs` checks system palette changes. Use `npm run preview` at http://127.0.0.1:4178 for a simulated browser walkthrough. It has no access to the desktop bridge, credentials, files or cloud. For recorded tests install Playwright Chromium and run `node test/browser.cjs`. The offline local demos use disposable repositories and simulated provider responses. Run `node test/demo.cjs`, `node test/demo.cjs writing` and `node test/demo.cjs settings`.

MIT. Electron and Playwright have their own licenses. The local installer includes Electron's license files.

### Mac branding

Mew retains its name and `dev.nuanced.mew` identifier. The glossy lowercase n is Nuanced artwork, excluded from the MIT code license. The Mac icon uses the original Nuanced iPhone artwork adapted for macOS. Only finished assets are included.

- `assets/Mew.icns` supplies Finder and the packaged Dock icon.
- `assets/Mew.png` is the matching Nuanced app tile for the development Dock icon.
- `ui/mark.png` is the transparent Nuanced brand mark for welcome, sign-in, the empty workspace and the preview favicon.

To build without installing, run `bash package-mac.sh node_modules/electron/dist /path/to/new/Mew.app` from a clean checkout with dependencies available. The bundle includes the committed app files from HEAD.

### iPhone and iPad

Open [ios/Mew.xcodeproj](ios/Mew.xcodeproj) to build the native SwiftUI cloud client. See [iOS setup and limitations](ios/README.md) for pairing, offline checks and artwork credits.

### Verify the shared Mac renderer

Follow [the pinned shared build](tools/shared.md) to assemble and check the Home and Docs renderer with public inputs. The local app runs with a separate profile and updates disabled. The shared CI job stages the release renderer and only launches it hidden with disposable storage. The standalone and shared jobs have separate inputs and acceptance checks.

### Mac release builds

Use [the release staging commands](tools/shared.md#stage-the-release) on Apple silicon. The output of `npm run package:mac` is an unsigned shared app in `out/Mew-darwin-arm64/Mew.app`. The hosted release operator verifies the exact public revision and CI run before signing and notarizing it. See [release notes](RELEASE_NOTES.md) and the [release skill](.agents/skills/mew-release/SKILL.md).

Developer ID builds check [Mew releases](https://github.com/nuanced-dev/mew/releases) after startup and every six hours. Use **Mew → Check for Updates…** to check manually. Downloading requires confirmation. Finish active runs and save work before restarting or quitting to install. Development and ad hoc copies require a manual first installation of a signed release. Preserve the existing profile. If macOS denies Keychain access after the signer changes, stop and resolve access before attempting to pair again.

Each stable `vX.Y.Z` release includes `Mew-mac-arm64.dmg`, `Mew-mac-arm64.zip` containing Mew.app at its root, `SHA256SUMS` and `mew-update.json`. The manifest is a JSON object with these fields.

| Field | Value |
| --- | --- |
| version | X.Y.Z matching the release tag |
| platform | darwin |
| arch | arm64 |
| file | Mew-mac-arm64.zip |
| size | Exact ZIP length in bytes, at most 512 MiB |
| sha256 | Lowercase hexadecimal digest of the finished ZIP |
| revision | Full Mew source commit |
| renderer | shared |
| rendererGeneration | Positive integer, initially 1 |
| componentVersion | UI package version |
| componentRevision | Full UI source commit |
| runtimeSha256 | SHA-256 of the packaged `app/runtime-files.json` bytes |

Mew selects the highest stable release, verifies the archive locally and passes it to the native Mac updater for signature verification. The manifest cannot redirect the app to another repository. The six additional fields after `sha256` are compatible with the 0.1.1 reader. Shared builds require them and reject older generations, UI downgrades, changed sources at the same UI version and standalone or local-only replacements.

### Verify the standalone renderer without signing

Choose `MEW_RENDERER=standalone` explicitly for development with the earlier UI. On Node 24, run `npm ci` and `MEW_RENDERER=standalone npm run mew`. The separate `MEW_RENDERER=standalone ./install-mac.sh` development installer refuses to replace an existing app. The standalone CI job uses an ad hoc signature and cannot qualify a release. Review changes to the UI inventory in `tools/standalone.cjs` alongside renderer changes. From a clean checkout on Node 24, use an empty resources directory to reproduce the app payload without installing dependencies or running Electron.

```sh
resources=$(mktemp -d)
MEW_RENDERER=standalone node tools/standalone.cjs "$resources" "$(git rev-parse HEAD)" 0.1.3
node --test test/standalone.test.cjs
```

The digest covers the revision marker, icon and app files including the versioned package metadata. It excludes Electron, the outer bundle and signatures. The package test verifies against committed bytes before executing the disposable migration check. A standalone result only qualifies that renderer.
