# Source

These files are unmodified copies of Matt Pocock's skills, used as bake-off arm `g`. `issue-tracker-local.md` and `triage-labels.md` are not skills: the arm `g` suite seeds them as `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md` (with a generated `AGENTS.md` block) so `to-spec` finds its setup.

- Repository: https://github.com/mattpocock/skills
- Commit: `3e16bfae7f8810fc16e49adce5e7fe0773c79762`
- Copied on 2026-12-06 with `gh api 'repos/mattpocock/skills/contents/<path>?ref=<commit>' -H "Accept: application/vnd.github.raw"`.
- License: MIT, see `LICENSE` (copied from the repository root).

| Local file | Upstream path | Git blob SHA |
|---|---|---|
| `grilling/SKILL.md` | `skills/productivity/grilling/SKILL.md` | `692b3210bcb2cfc964038c543634898fd20fe0ae` |
| `grill-me/SKILL.md` | `skills/productivity/grill-me/SKILL.md` | `3947ff9c4ad980d14fc07fccbf659d47c114e81d` |
| `issue-tracker-local.md` | `skills/engineering/setup-matt-pocock-skills/issue-tracker-local.md` | `0209a19af92c9c485cf3acc3d9e253171517ea17` |
| `triage-labels.md` | `skills/engineering/setup-matt-pocock-skills/triage-labels.md` | `5276464244857a3cc29890ff4a978a197b21f3fc` |
| `LICENSE` | `LICENSE` | `f1dd2c09108dde1a5f56097cee8461b3ea834499` |

`tests/deepen-task.test.ts` checks each file against its blob SHA, so any edit fails the test.
