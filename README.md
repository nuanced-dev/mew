# Mew

Mew brings local Codex and cloud project runs into one Home. This early Electron client requires Nuanced browser approval. The hosted API must be available for sign-in and cloud execution.

Use Node 24 or newer. Run `npm ci` and `npm run mew` for development. On macOS, run `./install-mac.sh` from a clean checkout to build a separate, locally signed Mew.app in ~/Applications. The installer refuses to replace an existing app. Check Contents/Resources/REVISION for the commit.

1. Choose **Sign in to Nuanced** and verify the displayed code on https://app.nuanced.dev.
2. For cloud work, open Projects and enter a public GitHub repository URL. Send a prompt to create an independent run. Recent reconnects to runs visible to the current account. Retry an uncertain submission with the same request ID. Dismiss only after checking Recent.
3. For local work, install the Codex CLI and connect ChatGPT in Settings. Select Local for a read-only conversation. Choose a trusted local folder when needed. Settings can enable workspace edits for a selected folder. Codex asks for additional access through native dialogs. Review the command and folder before approving. Send another message to steer an active turn. Local threads are held in memory by folder, model and sandbox until logout or quit.
4. Choose Writing and open a local Markdown file. Select a passage to prepare a discussion or revision prompt in Local mode. Review the local response before applying it and save explicitly. Switching panes preserves the draft. Notes and unsaved changes disappear on reload or quit.

Check connection in Settings to fetch provider usage. Stale percentages expire after 15 minutes or the reported reset. Local models are configured by name. This version has no background scheduler, integrated worktree manager, synced documents or cloud steering.

The session, cloud prompts and pending submission use Electron safeStorage with an OS credential store. Sign out clears that local session. Local Codex uses a separate profile and system keyring. Signing out of Nuanced does not revoke the provider login. No worker credentials are needed on the desktop.

Run `npm test` for contract tests. Use `npm run preview` at http://127.0.0.1:4178 for a simulated browser walkthrough. It has no access to the desktop bridge, credentials, files or cloud. For recorded tests install Playwright Chromium and run `node test/browser.cjs`.

MIT. Electron and Playwright have their own licenses. The local installer includes Electron's license files.

### Mac branding

Mew retains its name and `dev.nuanced.mew` identifier. The glossy lowercase n is Nuanced artwork, excluded from the MIT code license. The Mac icon uses the original Nuanced iPhone artwork adapted for macOS. Only finished assets are included.

- `assets/Mew.icns` supplies Finder and the packaged Dock icon.
- `assets/Mew.png` is the matching Nuanced app tile for the development Dock icon.
- `ui/mark.png` is the transparent Nuanced brand mark for welcome, sign-in, the empty workspace and the preview favicon.

To build without installing, run `bash package-mac.sh node_modules/electron/dist /path/to/new/Mew.app` from a clean checkout with dependencies available. The bundle includes the committed app files from HEAD.
