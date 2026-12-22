# Mew

Mew is an open-source workspace for macOS, iPhone, and iPad built by [Nuanced](https://nuanced.dev). It brings local Codex conversations, Markdown editing, and optional Nuanced Cloud runs into one Home—designed for developers and writers who want a calm place to work across local repositories, documents, and cloud tasks without juggling separate tools.

## What you can do today

- **Work across projects in one Home (macOS):** Chat locally with Codex in Home or a trusted Git repository, create or switch Git worktrees, steer active turns, and keep **Active work** and **Today** priorities right above the composer.
- **Write and review Markdown beside the conversation (macOS, iPhone, and iPad):** Open local UTF-8 Markdown files, discuss passages or review inline edit suggestions on Mac (with local draft history and recovery), and draft or preview Markdown on iPhone and iPad.
- **Schedule local read-only checks (macOS):** Set up manual, interval, or weekday automations that run in fresh Git worktrees while Mew is open.
- **Start cloud runs on public GitHub repositories (macOS, iPhone, and iPad):** Submit prompts against public GitHub repos through Nuanced Cloud (`app.nuanced.dev`), track progress in **Recent / History**, and retry unconfirmed submissions safely.

### Open source and Nuanced Cloud

- **Mew is open source** under the [MIT License](LICENSE) (the glossy Nuanced `n` artwork is excluded).
- **Local work uses your own tools:** After pairing with a Nuanced account (`app.nuanced.dev`), local conversations, worktrees, automations, and Markdown editing run on your Mac using your own Codex CLI and ChatGPT login.
- **Cloud runs are optional:** Submitting repository runs to cloud workers uses the paid [Nuanced](https://nuanced.dev) Cloud service.
- **Build from source today:** Prebuilt Mac and iOS downloads are not published yet.

## Try Mew today

### 1. Quick browser preview (no account or Codex required)

Requires Node 24 or newer (no `npm install` needed):

```sh
npm run preview
```

Open `http://127.0.0.1:4178` for a simulated standalone browser walkthrough. It has no access to the desktop bridge, credentials, local files, or cloud.

### 2. Build and run on macOS (Apple silicon)

The Mac app uses the shared Home and Docs components from [`@nuanced/ui`](https://github.com/nuanced-dev/ui) and runs in a separate `Mew Local` profile without signing or automatic updates. Requires Apple silicon, Node `26.12.1`, npm `11.20.0`, and macOS Command Line Tools:

```sh
unset MEW_RELEASE_VERSION MEW_VERIFICATION_VERSION NODE_PATH NODE_OPTIONS ESBUILD_BINARY_PATH
export MEW_RENDERER=shared MEW_LOCAL_VERSION=0.1.3
node tools/ui.cjs fetch
npm ci --prefix out/ui-source --ignore-scripts --no-audit --no-fund
node tools/ui.cjs build
node tools/shared.cjs
npm run mew
```

Choose **Sign in to Nuanced** to pair in your browser, and connect your local Codex CLI / ChatGPT in **Settings** for local repository work. See [the shared Mac build guide](tools/shared.md) for verification flags and reproducible assembly details.

### 3. Build on iPhone and iPad

Open [ios/Mew.xcodeproj](ios/Mew.xcodeproj) in Xcode and run the `Mew` scheme on an iOS 17 or newer simulator. See [the iOS guide](ios/README.md) for pairing, local Markdown drafts, offline simulator checks, and TestFlight archiving.

## Documentation

- [How Mew works & developer guide](docs/development.md) — detailed feature behavior (routing, threads, worktrees, automations, Markdown recovery, shared sessions, storage and privacy), running tests, Mac branding assets, standalone renderer builds, and the Mac update manifest contract
- [Shared Mac build guide](tools/shared.md) — pinned `@nuanced/ui` assembly, verification checks, and release staging
- [iPhone and iPad guide](ios/README.md) — native SwiftUI cloud client, Markdown editing, simulator tests, and archiving
- [Design guide](DESIGN.md) — interface conventions for Mac Home, Docs, and iOS
- [Release notes](RELEASE_NOTES.md) — changes by version

## License & attribution

Mew’s source code is licensed under the [MIT License](LICENSE). The glossy Nuanced `n` artwork (`assets/Mew.icns`, `assets/Mew.png`, `ui/mark.png`, and the iOS app icons) is Nuanced artwork and is excluded from the MIT code license.

Mew is built with [Electron](https://www.electronjs.org/), [`@nuanced/ui`](https://github.com/nuanced-dev/ui), and [Playwright](https://playwright.dev/), each under its own license. Packaged builds include Electron’s license files and upstream component notices.
