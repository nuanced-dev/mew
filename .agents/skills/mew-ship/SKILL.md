---
name: mew-ship
description: Integrate verified changes into public Mew main when explicitly asked to ship code or docs. Excludes app releases.
---

# Ship to main

## Confirm scope

Confirm the requested destination is nuanced-dev/mew and that main integration is authorized. Resolve the push URL with `git remote get-url --push origin`. Fetch main, inspect every outgoing commit and review the public diff for copied material, identities, credentials and generated output. Use [selective commits](../mew-git/SKILL.md) and [verify the outcome](../mew-verify/SKILL.md).

## Integrate safely

Check GitHub branch protection and applicable rulesets, including required reviews, checks and merge queue. Follow the required PR path when protected. If permissions or requirements are unclear, stop. Never override a rule. For authorized direct integration require `git merge-base --is-ancestor origin/main HEAD` and push with `git push origin HEAD:refs/heads/main`. On divergence fetch again, integrate in isolation preserving concurrent work, review and rerun affected checks. Never force.

## Identify the run

Compare the public commit with the intended SHA. If main moved, verify ancestry. For a PR use the actual integrated SHA. Find push runs with `gh run list -R nuanced-dev/mew --branch main --event push --commit <sha>`. Expect Mac source checks and apply the [iOS filters](../../../.github/workflows/ios.yml). Missing or pending runs remain unverified.

## Follow failures

Inspect jobs and attempts with `gh run view <id> -R nuanced-dev/mew`. For failures inspect failed logs, compare the prior baseline and reproduce. Fix attributable regressions forward through the same gates and follow the new SHA. Retry a transient fault only with authorization and a bound. Report unrelated failures or blocked checks with links, SHA and remaining risk.

No tags, release publication, deployment or changes to installed apps.
