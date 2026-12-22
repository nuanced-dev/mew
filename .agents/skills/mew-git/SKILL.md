---
name: mew-git
description: Create a branch from current changes, commit locally, push a topic branch or open a Mew pull request. Stop at the requested step.
---

# Preserve the working set

Check `git status -sb`, both staged and unstaged diffs, untracked paths, worktrees and upstream. Identify task hunks and any sensitive evidence. Leave unrelated work and staging intact. If ownership overlaps and cannot be separated, stop and identify the conflict.

- **Branch** from changes with `git switch -c <topic>` on the current base. Derive a short name from the behavior. Respect a designated worktree branch.
- **Commit** only after verification. Stage explicit paths or hunks and review the cached diff including whitespace errors. With unrelated staged files use `git commit --only -- <paths>` only for whole files owned by the task. Check the resulting commit and remaining status.
- **Push** after confirming the remote and outgoing range. Use a normal explicit topic refspec. A request to publish a branch leaves main alone.
- **Open a PR** only on request. Check for an existing PR on that head before creating one. Confirm base and head, review the three-dot diff, and use `gh pr create` with outcome, proof and remaining risk. Return the URL and head SHA. Monitoring, merging and release are separate scopes.
