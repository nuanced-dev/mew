---
name: mew-design
description: Design, implement or critique Mew controls, visual hierarchy, tactile feedback, accessibility and motion.
---

# Review an interaction

Read [DESIGN.md](../../../DESIGN.md) first. Identify the host, the work that should stay visible and the next decision. Compare against the nearest shipped component. Trace the public export and theme role before introducing a new treatment.

## Inspect states

Walk through rest, hover, keyboard focus, press, pending, failure and recovery. Keep geometry stable and separate persistent selection from transient press. Try a long label, high text scale and a narrow pane. Review light and dark appearances on the actual background.

## Tune motion

Describe the start, trigger, destination and interruption. Keep frequent actions immediate. For a panel, show its origin, reverse cleanly on dismissal and restore focus. Prefer composited movement where possible. Test rapid reversals and reduced motion. Check dropped frames on the target host when performance matters.

Report concrete observations by location, impact and suggested change. After edits run `npm run design:check` and exercise the changed host.
