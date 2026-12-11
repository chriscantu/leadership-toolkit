# Spec Validator — Design

## Why

A spec is the document Claude builds against. If its goals are missing or vague, "done" means whatever the build session decides. Today nothing checks this:

- `/deepen` asks for a runnable check on every requirement, but only as an instruction to the model. No code enforces it.
- Design specs from brainstorming (`docs/superpowers/specs/*-design.md`) have no criteria rule at all. On 2026-12-11, 5 of the 18 in this repo had no success or acceptance section.
- `/deepen review` catches a vague check only after the build, when it marks the requirement UNTESTED.

The goal: every spec has clearly defined goals, and each goal is measurable in some way. The validator flags gaps while the spec is being written, when a fix is cheapest.

## Goals

- **G1.** Flag a `SPEC.md` Requirements row whose Check cell is empty or has no concrete anchor.
- **G2.** Flag a design spec that has no criteria section, and flag each criteria item that has no concrete anchor.
- **G3.** Run automatically when Claude writes or edits a spec, in any repo that uses this global config.
- **G4.** Run on demand against any file or folder, to cover old specs and specs edited by hand.
- **G5.** Make it visible when the check did not run (missing bun, hook not registered).

## Non-goals

- Judging whether a check actually tests its requirement. `/deepen review` keeps that job.
- Blocking any write, commit, or PR.
- Fixing old specs automatically.
- Changing the superpowers brainstorming format. It's a third-party plugin, and an update would overwrite our changes.
- An AI model grading criteria. Results vary between runs and each check costs money.

## Anti-goals (what would make this a failure even if it works)

- **Alert fatigue.** Enough false alarms that the warning gets ignored or switched off.
- **Silent non-firing.** The hook isn't registered and nobody notices.
- **Teaching the model to game the check.** For example, wrapping `verify it works` in backticks to pass. The warning text must name the missing anchor, not suggest the trick.

## Constraints

- TypeScript on Bun for the logic. The hook itself is a thin bash script, like every other hook in `hooks/`, and must pass shellcheck 0.8.0 (Ubuntu 22.04 CI).
- Solo-runnable: every check below runs without a second person.
- No new HARD-GATE rule. The 8-rule cap stays where it is.
- No AI model in the check. The same file always gives the same verdict (STANDARDS §2).
- Logs record path and verdict only, never spec text (public repo, no private content in logs or fixtures).

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Warning hook after Write/Edit + on-demand command, sharing one checker** | Catches gaps at write time in every repo. Adds the first hook that needs bun, and a settings registration step. | **Picked** |
| B. Git pre-commit hook + command | Also catches hand edits, but covering every repo means a global `core.hooksPath`, which replaces each repo's own git hooks. Catches gaps later. | Rejected |
| C. Instructions only (tighten `/deepen`, add a rule) | No code, but this is today's state, which let 5 of 18 specs through. A rule would spend a HARD-GATE slot. | Rejected |

Rule choice for design specs: **warn on each unanchored item** (picked), rather than "at least one measurable item." A probe on 2026-12-11 showed the looser rule passes all 13 specs that have a criteria section, including one where only 2 of 11 items had an anchor.

## Shape

Two ways in, one checker, two ways out.

```mermaid
flowchart LR
  A[Claude writes or edits a spec] --> H[hooks/spec-check.sh]
  B[You run spec-check FILE or FOLDER] --> C
  H --> C[lib/spec-check.ts]
  C --> W[Warning in Claude's context]
  C --> P[One line per gap, exit 1 if any]
```

### 1. The checker — `lib/spec-check.ts`

A pure function: spec text and file kind in, a list of gaps out. No file or network access inside it (STANDARDS §2, §6).

**Which files it checks:**

| File | Kind |
|---|---|
| basename is `SPEC.md` | `deepen` |
| path matches `docs/superpowers/specs/*-design.md` | `design` |
| anything else | ignored |

**Finding the goals:**

- `deepen`: the table under the `## Requirements` heading. Each `| R<n> |` row is one goal. Its Check is the last cell. A file named `SPEC.md` with no `## Requirements` heading is reported once, as "not a /deepen spec, skipped." Other tools also use that filename, so this is a note, not a gap.
- `design`: the first heading (any level) whose text contains `success`, `acceptance`, `criteria`, `verification`, `done when`, or `how we'll know` (any case, whole words). "Verification" must not match "verified": `## Facts verified` in `2026-11-05-release-config-split-design.md` is a list of facts, not goals, while that spec's real criteria sit under `## How we'll know it worked`. *(Call made during review.)* Each bullet, numbered item, checkbox, or table data row under it, up to the next heading of the same or higher level, is one goal. Table header and separator rows, and lines ending in `:`, are not goals.

**What counts as an anchor** (at least one is required per goal):

1. A backticked span with a command or path in it.
2. A number with a comparison: `≥ 1`, `<= 200`, `= 0`, `at least 2`, `at most 3`, `2 of 3`, `exactly 4`, `under 500`.
3. An exit or status code: `exit 0`, `exits 1`, `HTTP 403`, `returns 200`.
4. A number with a unit: `200ms`, `5%`, `150 lines`, `3 runs`.
5. A file path with an extension: `tests/foo.test.ts`, `README.md`.

The list lives in one exported constant, so tuning it is a one-place change (STANDARDS §4).

**Gaps it reports:**

| Code | Meaning |
|---|---|
| `no-criteria` | Design spec has no criteria section, or the section has no goals. |
| `empty-check` | `SPEC.md` row with an empty Check cell. |
| `no-anchor` | A goal with no anchor. The message quotes up to 60 characters of the goal and names the anchor types. |

Example message: `SPEC.md R4: check "verify it works" has no command, number, status code, or file to check against.`

### 2. The hook — `hooks/spec-check.sh`

- Registered as a `PostToolUse` hook with matcher `Write|Edit|MultiEdit`.
- Sources `hooks/lib/hook-runtime.sh` for the kill switch (sentinel file `DISABLE_SPEC_CHECK`), stdin event parsing, and the size-capped JSONL log.
- Reads `tool_input.file_path`. If the path isn't a `deepen` or `design` kind, it exits 0 with no output, and nothing goes to the log, to keep the log small.
- Runs `bun <repo>/bin/spec-check.ts --hook <path>`, where `<repo>` comes from resolving the hook's real path (the existing `readlink -f` pattern).
- With gaps: prints `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"<gaps>"}}` so Claude sees them. Exit 0. It never blocks.
- Clean: exit 0, and log `{path, verdict:"clean"}`.
- Bun missing: prints `additionalContext` saying "spec-check did not run: bun not found," so Claude sees it. It also calls the existing `warn_degraded` from `preflight.sh`, which only writes to stderr, and logs `verdict:"degraded"`. The `additionalContext` line is what makes this visible, because Claude never sees stderr from a hook that exits 0.
- Log file: `${SPEC_CHECK_LOG_DIR:-$HOME/.claude/logs}/spec-check.log`, written through `hook_log_jsonl`, matching `hooks/rules-shadow.sh`.

### 3. The command — `bin/spec-check.ts`

- `bun bin/spec-check.ts <file-or-folder>...` checks each spec file it finds (folders are walked, sorted for stable output). It prints `path: message` per gap and exits 1 if any gap was found, 0 if none, and 2 on bad arguments or unreadable files.
- `--hook <path>` is the mode the hook uses. It prints the JSON payload instead of lines.
- From another repo, run it through the release copy: `bun ~/.claude-config-release/bin/spec-check.ts <path>`. The README documents this one line. While developing the checker, run `bun bin/spec-check.ts` from the working repo instead, because the release copy only updates after a merge. *(Call made during review: a short global `spec-check` command would mean a new target folder in `bin/link-config.fish`, plus its `--check` and orphan-pruning logic. That's real scope for a convenience, so it's out of scope here.)*

### 4. Registration

A new `bin/setup-spec-check.fish` merges the `PostToolUse` entry into `~/.claude/settings.json` with `jq`, following `bin/setup-safety.fish`: it refuses malformed JSON, only adds what's missing, and is safe to re-run. It must be a separate script because Claude can't edit `settings.json` (deny rule), so you run it once by hand.

## Acceptance criteria

| ID | Criterion | Check (runnable, solo) |
|---|---|---|
| AC1 | A `SPEC.md` row with an empty or anchor-free Check is reported; an anchored row is not. | `bun test tests/spec-check.test.ts -t "deepen"`: fixtures cover empty cell, vague cell, and each of the 5 anchor types. |
| AC2 | A design spec with no criteria section gets `no-criteria`; each anchor-free item gets `no-anchor`; header rows and lead-in lines ending in `:` are not counted. | `bun test tests/spec-check.test.ts -t "design"` |
| AC3 | No false alarms on a well-written spec. | `bun bin/spec-check.ts ~/repos/.github/SPEC.md` exits 0 (13 of 13 rows anchored). |
| AC4 | The command finds today's gaps. | `bun bin/spec-check.ts docs/superpowers/specs/` exits 1 and reports `no-criteria` for exactly the 5 specs listed under Known gaps below. |
| AC5 | The hook warns Claude on a vague spec and stays silent on a non-spec file. | `bash tests/hooks/spec-check.test.sh`: piping a Write event for a vague `SPEC.md` prints JSON with `additionalContext`; a Write event for `src/foo.ts` prints nothing. Both exit 0. |
| AC6 | Missing bun is visible, not silent. | `tests/hooks/spec-check.test.sh` runs the hook with `PATH` stripped of bun, and the output contains `spec-check did not run`. |
| AC7 | The kill switch works. | `tests/hooks/spec-check.test.sh` with `HOOK_SENTINEL_DIR` holding `DISABLE_SPEC_CHECK`: no output, exit 0. |
| AC8 | Registration is idempotent. | Run `FIRST_RUN_SETTINGS_PATH=<tmp> fish bin/setup-spec-check.fish` twice; `jq '[.hooks.PostToolUse[] \| select(.hooks[].command \| test("spec-check"))] \| length'` returns 1. |
| AC9 | The hook fires in a real session in another repo. **Runs after merge**: the linked hook resolves to the release copy, which only updates from `main`. The PR test plan flags it as post-merge, with that reason. *(Call made during review.)* | After the merge, the release-copy update, and `fish bin/setup-spec-check.fish`: in a scratch repo, ask Claude to write a `SPEC.md` with one vague check. The hook log at `~/.claude/logs/spec-check.log` gains a line with that path, and Claude's reply mentions the gap. |
| AC10 | Type-check and the existing suite stay green. | `bun run typecheck` and `bun test tests/` exit 0; `shellcheck hooks/spec-check.sh` exits 0. |

### Known gaps today (expected AC4 output)

- `2026-04-18-multi-turn-eval-substrate-design.md`
- `2026-04-30-onboard-design.md`
- `2026-05-17-scope-tier-memory-check-design.md`
- `2026-06-16-risk-register-design.md`
- `2026-12-06-deepen-workflow-design.md`

`2026-05-29-skill-recommendations-from-swarm-batch.md` also has no criteria heading, but its name doesn't end in `-design.md`, so it isn't checked. Verified on 2026-12-11 with a grep using the heading keywords above. Expect AC4 to also report `no-anchor` items in other specs. That's intended; those items aren't part of AC4's pass condition.

## Risks and how we'll know

- **False alarm rate is unknown.** A rough probe found about 38 anchor-free items out of about 113. The counts are approximate, because the probe also counted the `## Facts verified` list described above. Some are truly vague, some are false alarms (for example, "HARD-GATE eval suite passes unchanged"). **Follow-up, after merge:** sort those 38 by hand (about 10 minutes) and tune the anchor list if more than a third are false alarms.
- **Specs written via a shell command skip the hook.** Only Write and Edit trigger it. `spec-check` covers those cases.
- **Claude may ignore the warning.** Accepted. That's the price of warning instead of blocking.

## Left to the builder

- The exact regexes behind the five anchor types, as long as AC1–AC3 pass.
- Whether the hook filters file paths in bash before calling bun, or always calls bun. Filtering in bash copies the file-kind table; always calling bun starts bun on every Write. If filtering in bash, a test must keep the two tables in sync.
- Log file name and fields beyond `{ts, path, verdict, gap_count}`.
