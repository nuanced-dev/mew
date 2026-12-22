---
name: mew-histories
description: Investigate sequence-dependent bugs with generated action histories or model concurrent orderings and recovery.
---

# Choose the experiment

## Generated histories

For state that survives multiple actions, define a compact independent oracle. For example, map each destination to its last acknowledged draft. Generate bounded sequences of typing, switching, delayed writes, failed saves and reopening against the real [draft adapter](../../../shared/drafts.js). Check after each step that no other destination gained that text.

Use a reproducible seed and record inputs and outcomes. Shrink a failure by dropping actions while preserving preconditions. Replay the smallest trace against the original and fixed implementations.

## Concurrent orderings

For a design question, model two clients, one request ID and a bounded number of retries. Split submit, server acceptance, lost reply, retry and recovery into distinct transitions. Enumerate enabled transitions from each reachable state, tracking predecessors. Check that one logical request cannot produce two accepted runs. Separate safety from eventual progress and state any delivery assumptions.

A small transition table or a bounded TLA+ model suffices. Report bounds and unexplored cases. Map counterexamples to the [cloud adapter](../../../cloud.cjs) and reproduce at the real boundary before claiming a product defect. Neither experiment requires adding a runtime dependency.
