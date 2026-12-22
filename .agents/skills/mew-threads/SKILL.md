---
name: mew-threads
description: Change Mew Home threads, composer, Active Work, draft recovery or shared conversation behavior across Mac and iOS.
---

# Follow a conversation

Read [DESIGN.md](../../../DESIGN.md) first. Start at [shared components](../../../shared/components.jsx) and [thread rendering](../../../shared/threads.js). Use the pinned public UI for the transcript and composer. Keep project routing, permissions and storage in Mew. Trace [local](../../../local.cjs) and [cloud](../../../cloud.cjs) separately.

## Preserve identity

Bind draft text, selection and scroll to the original conversation. Switch projects while saving and deliver the old result late. Confirm it cannot replace the current draft. Retry uncertain sends with the same request ID. Keep approvals in their authorized host.

## Check each affected host

Open a task from Active Work, return to Home and check keyboard focus and scroll. Exercise both empty and long transcripts. Compare [native Home](../../../ios/Mew/Home.swift) for cloud changes and the standalone fixture for shared service changes. Check both consumers of session and run review assets. Run `npm run design:check` and the [affected builds](../mew-build/SKILL.md).
