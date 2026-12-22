# Working on Mew

For UI work, **read [DESIGN.md](DESIGN.md) first**. Run `npm run design:check` from the repository root after edits and before committing. Check the affected interface in its host.

Start with the [product guide](README.md). The default Mac app uses Electron with the shared renderer. The standalone renderer is a separate compatibility target. Native iPhone and iPad work lives in [ios](ios/README.md).

## Engineering conventions

- Write new JavaScript-family source in **strict TypeScript**, including tools and tests. Wire type checking and runtime or bundle support into the affected path before relying on it. Follow the [TypeScript build guide](docs/development.md#build-and-check-typescript) for both renderers. Keep focused fixes to existing files small.
- Use **Swift** for native iOS. Reuse the public **`@nuanced/ui`** exports on Mac. Keep host permissions, credentials, storage and service access behind narrow validated boundaries. Preserve renderer isolation, content security policy and existing feature gates.
- Prefer cohesive modules and descriptive names. Split by responsibility before files become difficult to review. Document non-obvious constraints at their source. Keep published instructions usable from a clean checkout.
- Protect concurrent edits. Check staged and unstaged changes before writing or committing. Keep synthetic fixtures, disposable profiles and an evidence index under an ignored task directory in `evidence/`. Leave installed apps and live user data alone.

## Choose a workflow

Project skills live in [.agents/skills](.agents/skills). Open the linked instructions directly if your client lacks skill discovery.

- [Plan](.agents/skills/mew-plan/SKILL.md) a change or challenge its assumptions. For retries and races consider [action histories and concurrency models](.agents/skills/mew-histories/SKILL.md).
- For [interaction design](.agents/skills/mew-design/SKILL.md), check keyboard access, visible focus, accessible names, contrast, text scaling and reduced motion. Follow [thread behavior](.agents/skills/mew-threads/SKILL.md) for Home and [protocol checks](.agents/skills/mew-schema/SKILL.md) for Codex integration.
- [Audit tests](.agents/skills/mew-test-audit/SKILL.md) before adding, repairing or removing coverage. Protect consequential behavior at the cheapest deterministic boundary. Simulate external events while exercising real persistence and recovery.
- [Build affected targets](.agents/skills/mew-build/SKILL.md) after code changes. Run `npm test` for desktop changes and check every affected host for shared changes. For docs and skills, verify links, discovery and examples. [Prove the outcome](.agents/skills/mew-verify/SKILL.md) before shipping.
- Use [UI walkthroughs](.agents/skills/mew-verify-ui/SKILL.md) on request. Recording is opt-in. In restricted environments obtain required GUI permissions before launching Electron, including hidden package tests.

## Publication boundaries

Use [Git and PR creation](.agents/skills/mew-git/SKILL.md) only through the requested step. [PR monitoring](.agents/skills/mew-pr-watch/SKILL.md) starts read-only.

[Shipping code to main](.agents/skills/mew-ship/SKILL.md) requires explicit scope and compliance with branch rules. [Mac releases](.agents/skills/mew-release/SKILL.md) have separate authorization and operator gates. Keep credentials, local evidence and private context out of public commits.
