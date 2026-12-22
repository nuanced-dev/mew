# Designing Mew

Keep the conversation or document in view. Give the current decision one clear action. Let repeated utilities recede until the user needs them.

## Choose the surface

### Home on Mac

Keep the light canvas white and barless. Leave room for window controls and dragging. Projects and Open document sit on the canvas with their own clickable regions. Preserve the quiet empty state and let the transcript fill the space as messages arrive.

Keep **Active Work** above the rounded composer. Expanding a task should preserve the draft. Returning should restore the reader’s place and focus. Keep the destination legible before Send, especially when a long project name competes with an input request.

### Docs beside Home

Use the split view for reading and editing. Keep document actions and save status with the file. Give the text a stable measure as the pane resizes. Keep passage markers clear of adjacent lines and distinguish a proposal from an accepted edit with wording and insertion or deletion styling. A stale selection needs a recovery action.

### iPhone and iPad

Start with [Home](ios/Mew/Home.swift), [Timeline](ios/Mew/Timeline.swift) and [Writing](ios/Mew/Writing.swift). Use SwiftUI system colors, text styles and native navigation. Keep selection distinct from a command. Preserve safe areas, keyboard clearance and a reachable retry action in compact and split layouts. Check [shared sessions](ios/Mew/SharedSessions.swift) when embedded content crosses the native boundary.

### Standalone Mac

The [standalone UI](ui/index.html) has its own fixture and layout. Check common behavior there when shared services change. Use the shared renderer for decisions about the shipping interface.

## Component inventory

Start at the [Mac integration](shared/components.tsx). Reuse public exports from the [pinned UI package](tools/ui.lock.json). Keep host layout outside shared controls and respect the scope boundaries in [Mew styles](shared/style.css).

- **Conversation** uses `HomeThreads` for Home. Follow the existing `ThreadUiRoot` and `ChatComposer` integration for session input. Preserve draft identity and selection across remounts.
- **Commands** use `CommandButton` and `Icon`. Give icon buttons accessible names. Use native links for navigation and native field semantics for choices. Keep quiet utilities visually secondary to the commitment.
- **Documents** use `HomeDivider`, `BesideToolbar`, `FileEditor` and `DocumentFooter`. Preserve editor history, selection anchors and the stylesheet nonce. Keep [review behavior](shared/review.ts) tied to the original passage.
- **Settings** use `SettingsPage`, `SettingsSection` and `SettingsRow`. Distinguish immediate changes from choices awaiting confirmation. Mark pending actions busy and prevent duplicate submissions.

## Color and depth

Follow system appearance, including menus rendered outside their parent. The [host theme](ui/theme.css) supplies semantic roles. Keep shared component styles from the package intact.

- Use `--surface-canvas` for work, `--surface-nav` for navigation and `--surface-elevated` for raised content. Canvas and elevated surfaces can coincide in light mode and diverge in dark mode.
- Separate peers with `--stroke-subtle`. Reserve `--shadow-panel` for floating layers. Use `--surface-interactive-hover` for the pointer and `--surface-interactive-selected` for a choice that persists after it leaves.
- Use `--text-primary` for content and `--text-secondary` for supporting copy. Pair `--accent` with `--text-on-accent`. Pair status colors with explicit text. Check contrast on the final background, including translucent layers.
- In Docs, use roles such as `--docs-text`, `--docs-line` and `--docs-error` for document content, boundaries and errors. Keep selection legible through focus changes.

## Type, spacing and shape

Use the system face. Let body copy wrap and preserve document line spacing. Use weight for row emphasis and reserve smaller text for metadata. Check compact and large text before fixing a control height.

Follow the host’s four-pixel rhythm. The panel styles use `--space-2`, `--space-3` and `--space-4` for progressively wider gaps. Keep optical offsets around window controls and editor gutters. Put width and outer spacing on the container.

Match the neighboring control’s height and corner radius. Keep the composer’s generous curve distinct from small buttons and fields. Use dividers between repeated rows to avoid nesting rounded panels.

## Motion and accessibility

Keep typing and frequent commands immediate. Use short transitions to explain where a pane came from. Preserve button size on press and let interrupted movement reverse smoothly. Honor reduced motion in CSS and SwiftUI with immediate state changes.

- Tab through the flow in both appearances. Keep `--focus-ring` visible and unclipped. Check Escape, focus return and keyboard alternatives to pointer actions.
- Announce status changes without moving focus. Check names and reading order with VoiceOver. Aim for at least 4.5:1 contrast for normal text and 3:1 for large text and meaningful control boundaries.
- Exercise long titles and Dynamic Type on phone and tablet. Provide 44-point touch targets, including small removal controls. Check touch, pointer and hardware keyboard where supported.

## Maintain the guide

Change host roles in the theme and shared components through the [public package workflow](tools/shared.md#package-and-host-boundary). Review both appearances and all consumers of a role. Keep this inventory aligned with imports. Avoid duplicating token values or editing generated bundles.

Run the host checks from the repository root after UI edits.

```sh
npm run design:check
```

The [checks](test/design.test.cts) exercise draft routing, review markers and recovery. Inspect layout, contrast and interaction separately in the affected host. Follow the [build guide](.agents/skills/mew-build/SKILL.md) for platform checks.
