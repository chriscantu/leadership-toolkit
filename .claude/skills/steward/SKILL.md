---
name: steward
description: House rules for looking after PRs in this repository
user-invocable: false
disable-model-invocation: true
---

- Before pushing a fix, run `bun run typecheck && bun test tests/`.
- Then run `fish validate.fish`. CI's required `validate` check runs it and the tests, but not the type-check, so run that locally.
- Never edit `STANDARDS.md` or `.github/workflows/standards.yml`. Both are copied from `chriscantu/.github`, and the next sync overwrites local edits. Raise the change there instead.
- CI runs shellcheck 0.8.0, which flags `A && B || C` (SC2015) even when a newer local shellcheck stays quiet. Write `if`/`then` in bash hooks instead.
- Leave comments about rule wording, HARD-GATE changes or design to the author.
