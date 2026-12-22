---
name: mew-verify
description: Prove a change works, reproduce regressions, check parity or performance and hand off evidence.
---

# Verify the observable outcome

Define the starting state, user action, visible result and what must survive failure. For a fix reproduce on the old revision in isolation and replay the same case on the candidate. For a migration compare both paths with identical inputs, including focus, persisted state and failure recovery.

Drive the changed boundary. For example, interrupt a save and reopen the file with disposable storage. A rendered success message alone cannot establish persistence. Use synthetic external events and the real host logic. For latency compare repeated equivalent runs with the same fixture, device and build mode and report spread and outliers.

## Report evidence

Use [the build guide](../mew-build/SKILL.md) for affected checks. For skills validate metadata, links and executable examples and inspect project discovery in a fresh checkout. Separate partial evidence from end-to-end results. Clean up only owned processes and fixtures. Report revision, environment, observed outcome, gaps and indexed evidence. On handoff include outstanding decisions and completed side effects so the next contributor can verify before retrying.
