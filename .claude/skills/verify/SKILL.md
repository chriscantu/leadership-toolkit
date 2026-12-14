---
name: verify
description: Check a change to this repo end to end. Use before committing or claiming a change works.
---

1. Run `bun run typecheck`. It must exit 0.
2. Run `bun test tests/`. All tests must pass. Inside the Claude Code sandbox, `tests/no-excalidraw.test.ts` can fail with `EPERM` on `.env.example` fixtures; that failure comes from the sandbox, so confirm it in a normal terminal.
3. Run `fish validate.fish`. It must exit 0.
4. If the change touches a rule in `rules/` or a skill in `skills/`, run its eval suite:
   1. Run `fish bin/setup-eval-home.fish` so the eval home links the current rules.
   2. Run `env -u ANTHROPIC_API_KEY bun run evals <suite>`. Unsetting the key uses your subscription, not API billing.
   3. Read the new transcript under `tests/results/` and check every line under `## Assertions (required)` says `[pass]`.
5. Report the commands you ran and their output. Don't report success without them.
