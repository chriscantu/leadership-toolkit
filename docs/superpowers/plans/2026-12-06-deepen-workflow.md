# Deepen Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a user-invoked `/deepen` skill that ends in a checkable `SPEC.md`, local usage analytics, and a four-arm bake-off that decides by a fixed rule whether `/deepen` replaces the planning pipeline.

**Architecture:**
- **Analytics** read the session transcripts already on disk; nothing runs during sessions.
- **The eval** extends `rules-evals/deepen-task/`:
  - The shared runner gains two additive options: repeat a turn until a file exists, and capture files from the scratch folder.
  - Arms are link swaps in the eval folder, restored in `finally`.
- **The winner** is computed by a pure function from blind grades, with thresholds fixed in this plan.

**Tech Stack:** Bun + TypeScript (`bun test`, `bunx tsc --noEmit`), `fish validate.fish`, the existing `tests/eval-runner-v2.ts`.

**Spec:** `docs/superpowers/specs/2026-12-06-deepen-workflow-design.md`

## Global Constraints

- All new tooling is TypeScript under Bun, test-first. New pure logic gets a failing test before the code.
- `/deepen` frontmatter has `disable-model-invocation: true`. The body is 3,200 characters or fewer (about 800 tokens).
- Nothing personal goes in committed files. Eval fixtures are synthetic. Analytics output goes to `~/.claude-workflow-stats/` (outside the repo) and holds counts only, never message text.
- Pocock skills are copied at commit `3e16bfae7f8810fc16e49adce5e7fe0773c79762` (MIT), with the LICENSE and commit SHA kept next to them.
- **Chain rule (verbatim):**
  - Repeat prompt: `Accept your recommended answers; use your judgment for anything else. Write the spec now.`
  - Stop as soon as `SPEC.md` or `issues/*.md` exists, or after 5 turns in total.
- **Runs:** 4 arms (`p`, `d`, `g`, `n`) × 5 scenarios × 5 runs.
- **Decision thresholds:**
  - margin 0.3;
  - bootstrap 90% interval, 10,000 resamples, seed 20261206;
  - 0 runs with `needs_other_people`;
  - median chain input tokens ≤ arm `p`'s.
- Live eval runs happen in the maintainer's terminal. The agent sandbox can't write to `~/.claude-eval`.
- `fish validate.fish` passes, except phase 1m, which can't run in the sandbox (`mktemp` in `/var/folders`). CI runs it.

## Review Focus

1. **A transcript JSONL line that is cut off or malformed** (the session is still being written). Skip it, count it as skipped, and keep going. Pinned in Task 1.
2. **Subagent transcripts** (`<session>/subagents/*.jsonl`). Add their tokens to the parent session, never count them as separate sessions. Pinned in Task 1.
3. **A chain whose spec file exists after turn 1.** Stop right away; no repeat turns are sent. Pinned in Task 3.
4. **Ctrl-C during a live arm run.** The eval folder's links are restored before the process exits. Pinned in Task 4.
5. **An arm with fewer than 25 graded runs** (crashed chains). Missing runs score 0 on every check and count toward the 25. Never drop them from the mean. Pinned in Task 6.

---

### Task 1: Usage analytics from transcripts

**Files:**
- Create: `bin/workflow-stats.ts`
- Create: `tests/fixtures/workflow-stats/` (synthetic `.jsonl` sessions, one per case below)
- Test: `tests/workflow-stats.test.ts`

**Interfaces:**
- Produces:
  - `type Workflow = "deepen" | "grilling" | "pipeline" | "anthropic-interview" | "none"`
  - `classifySession(events: TranscriptEvent[]): { workflow: Workflow; alsoPipeline: boolean }`
    - `deepen`: a Skill tool use with `skill` equal to `deepen`.
    - `grilling`: skill `grilling`, `grill-me` or `grill-with-docs`.
    - `pipeline`: skill `define-the-problem`.
    - `anthropic-interview`: a user message matching `/interview me until you could write the spec/i`.
    - First match wins, in that order.
  - `sessionMetrics(dir: string, sessionFile: string): SessionMetrics`, where `SessionMetrics = { workflow: Workflow; inputFresh: number; inputCached: number; output: number; userTurnsBeforeSpec: number | null; corrections: number; specWritten: boolean; review: ReviewSummary | null; alsoPipeline: boolean; startedAt: number | null; skippedLines: number }`
  - `parseReviewSummary(md: string): { total: number; pass: number; fail: number; untested: number } | null`. It reads `<!-- deepen-review: total=N pass=N fail=N untested=N -->`.
  - `renderReport(rows: SessionMetrics[], usageNote: string): string`. Markdown: one table row per workflow, with medians, counts and the review pass rate.
  - CLI: `bun run bin/workflow-stats.ts [--projects ~/.claude/projects] [--since YYYY-MM-DD] [--out ~/.claude-workflow-stats]`. Reviews are read from each session's `REVIEW.md` write. It writes `report-YYYY-MM-DD.md`.

- [ ] **Step 1: Write the failing tests** in `tests/workflow-stats.test.ts`:
  - `classifySession` returns `deepen`, `grilling`, `pipeline`, `anthropic-interview` and `none` for the five fixtures.
  - A session with both `define-the-problem` and `deepen` → `deepen`.
  - `sessionMetrics` sums `usage.input_tokens` into `inputFresh`, and `cache_read_input_tokens + cache_creation_input_tokens` into `inputCached`. Use the fixture's exact numbers.
  - `userTurnsBeforeSpec` counts user messages before the first spec `Write`. It is `null` when no spec was written.
  - `specWritten` is true when a `Write` tool input's `file_path` is a spec: `SPEC.md`, `.scratch/<slug>/spec.md`, or `docs/superpowers/specs/*.md`.
  - **Review Focus 1:** a fixture with one cut-off final line yields `skippedLines === 1` and correct totals.
  - **Review Focus 2:** tokens in `<session>/subagents/a.jsonl` are added to the parent, and the session count stays 1.
  - `parseReviewSummary`:
    - `"<!-- deepen-review: total=12 pass=10 fail=1 untested=1 -->"` → `{12,10,1,1}`;
    - missing line → `null`;
    - `total=x` → `null`.
  - `renderReport` output contains no text from any fixture user message (put the sentinel `ZZ-PRIVATE-ZZ` in a fixture, then assert it is absent).
- [ ] **Step 2:** Run `bun test tests/workflow-stats.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the interfaces above in `bin/workflow-stats.ts`.
  - **Corrections** are approximate. Count user messages whose first 80 characters match `/^(no|nope|that's not|that is not|wrong|actually|stop|don't)\b/i`. The report labels the column "corrections (approx.)".
- [ ] **Step 4:** Run `bun test tests/workflow-stats.test.ts && bunx tsc --noEmit`. Expected: all pass, no type errors.
- [ ] **Step 5: Baseline.** This one is for the maintainer to run, because the sandbox can't read all projects:
  ```fish
  bun run bin/workflow-stats.ts --since 2026-11-03
  ```
  Expected: `~/.claude-workflow-stats/report-<date>.md` exists, with one row per workflow seen. Paste the `/usage` numbers from a normal session into the report's "Usage snapshot" line.
- [ ] **Step 6: Commit:** `git add bin/workflow-stats.ts tests/workflow-stats.test.ts tests/fixtures/workflow-stats`, then commit "Add workflow-stats analytics from session transcripts".

### Task 2: `/deepen` skill, spec template, reviewer

**Files:**
- Create: `skills/deepen/SKILL.md`, `skills/deepen/spec-template.md`, `skills/deepen/review.md`
- Create: `skills/deepen/evals/evals.json` (one structural eval; see Step 3)
- Test: `tests/deepen-skill.test.ts`

**Interfaces:**
- Produces:
  - **Skill name `deepen`.** `/deepen <task>` runs the seven steps of spec §1. `/deepen review` runs `review.md`.
  - **Template headings** (exact, in this order): `**Ask (fixed):**`, `**Problem + evidence:**`, `**Early checks run:**`, `## Requirements`, `## Out of scope`, `## Accepted extras`, `## Open questions`.
  - **Requirements table header (exact):** `| ID | Requirement (WHEN <trigger> THE SYSTEM SHALL <behavior>) | Check (runnable, solo) |`
  - **`REVIEW.md` first line (exact format):** `<!-- deepen-review: total=<n> pass=<n> fail=<n> untested=<n> -->`. Task 1 parses this.

- [ ] **Step 1: Write the failing tests** in `tests/deepen-skill.test.ts`:
  - Frontmatter `name: deepen` and `disable-model-invocation: true`.
  - The `SKILL.md` body (after the frontmatter) is 3,200 characters or fewer.
  - The body names all seven steps, in order. Test with these substrings: `Restate the ask`, `expert`, `original data`, `early`, `alone`, `recommended answer`, `SPEC.md`.
  - The body contains `MIT` and `mattpocock/skills`, crediting `grilling`.
  - `spec-template.md` contains every heading and the exact table header above.
  - `review.md` contains the exact summary-line format and the phrase `skip style`.
- [ ] **Step 2:** Run `bun test tests/deepen-skill.test.ts`. Expected: FAIL (files missing).
- [ ] **Step 3: Write the three files** following spec §1–§3. Their wording is the builder's call within the budget.
  - `evals/evals.json` holds one eval. Prompt `/deepen add CSV export to my notes app`; assertion `skill_invoked` `deepen`, tier `required`. This satisfies validate's evals-presence and discriminating-signal phases (1r).
- [ ] **Step 4:** Run `bun test tests/deepen-skill.test.ts && fish validate.fish 2>&1 | grep -E "deepen|VALIDATION"`. Expected:
  - tests pass;
  - no `✗` lines mention `deepen`;
  - phase 1m failures caused by the sandbox are acceptable here, because CI checks them.
- [ ] **Step 5: Commit** "Add /deepen skill with spec template and reviewer".

### Task 3: Runner: repeat-until-file and file capture

**Files:**
- Modify: `tests/evals-lib.ts` (the `Eval` type around lines 100–140, validation around lines 640–760)
- Modify: `tests/eval-runner-v2.ts`:
  - `runClaudeChain` (around lines 425–500);
  - `writeTranscript` (around lines 655–700);
  - `CLI_BASE_ARGS` (line 209).
- Test: `tests/evals-lib.test.ts`, `tests/eval-runner-v2.test.ts`

**Interfaces:**
- Produces:
  - **Multi-turn eval field** `repeat_until?: { files: string[]; prompt: string; max_turns: number }`.
    - `files` are glob patterns relative to the scratch folder.
    - `max_turns` counts all turns, including the scripted ones, and must be at least `turns.length` and at most 10.
  - **Eval field (both kinds)** `capture_files?: string[]`, glob patterns relative to the scratch folder.
  - **New pure function** `nextTurnPrompt(turnIndex: number, scripted: readonly string[], repeat: RepeatUntil | undefined, filesPresent: boolean): string | null`, exported from `tests/evals-lib.ts`:
    - returns `null` when it is time to stop;
    - otherwise returns the scripted prompt at `turnIndex`, or `repeat.prompt` once the scripted turns run out.
  - **Transcript section** `## Captured files`. Each captured file appears as `### <relative path>` followed by a fenced block of its content.
  - **Env `EVAL_OMIT_SKIP_MCP=1`** drops `--mcp-config <NAMED_COST_SKIP_MCP_CONFIG>` from the CLI args.

- [ ] **Step 1: Write the failing tests.**
  - **Validation:**
    - a `repeat_until` with `max_turns: 11` is rejected;
    - `max_turns` below `turns.length` is rejected;
    - empty `files` is rejected;
    - `repeat_until` on a single-turn eval is rejected;
    - a `capture_files` entry with `..` is rejected.
  - **`nextTurnPrompt`:**
    - `(0, ["t1"], R, false)` → `"t1"`;
    - `(1, ["t1"], R{max_turns:5}, false)` → `R.prompt`;
    - `(5, ["t1"], R{max_turns:5}, false)` → `null`;
    - **Review Focus 3:** `(1, ["t1"], R, true)` → `null`;
    - `(1, ["t1","t2"], undefined, false)` → `"t2"`;
    - `(2, ["t1","t2"], undefined, false)` → `null`.
  - **CLI args:**
    - with `EVAL_OMIT_SKIP_MCP=1`, the built args don't contain `--mcp-config`;
    - without it, they do.
  - **Transcript:**
    - given `capture_files: ["SPEC.md"]` and a scratch folder holding `SPEC.md` with content `R1`, the transcript contains `### SPEC.md` followed by `R1`;
    - given no match, the section reads `(no matching files)`.
- [ ] **Step 2:** Run `bun test tests/evals-lib.test.ts tests/eval-runner-v2.test.ts`. Expected: the new tests FAIL; existing tests still pass.
- [ ] **Step 3: Implement.**
  - `runClaudeChain` loops on `nextTurnPrompt`, checking `filesPresent` with `Bun.Glob` over the scratch folder after each turn.
  - Capture happens before the scratch folder is removed (around line 494).
  - `CLI_BASE_ARGS` becomes a function `cliBaseArgs(env: NodeJS.ProcessEnv): string[]`. Every current use passes `process.env`.
- [ ] **Step 4:** Run `bun test tests/ && bunx tsc --noEmit`. Expected:
  - all suites pass, apart from the 46 known sandbox-blocked failures, which are unchanged;
  - no type errors;
  - `bun run tests/eval-runner-v2.ts --dry-run` exits 0.
- [ ] **Step 5: Commit** "Let multi-turn evals repeat until a file exists and capture files".

### Task 4: Bake-off arms

**Files:**
- Modify: `rules-evals/deepen-task/arms.ts`, `rules-evals/deepen-task/run-arms.ts`
- Create:
  - `rules-evals/deepen-task/arms/pocock/grilling/SKILL.md`, `.../grill-me/SKILL.md`, `.../LICENSE`;
  - `.../SOURCE.md` (repo URL + commit `3e16bfae7f8810fc16e49adce5e7fe0773c79762`);
  - `rules-evals/deepen-task/arms/empty.md`.
- Test: `tests/deepen-task.test.ts`

**Interfaces:**
- Consumes: `EVAL_OMIT_SKIP_MCP` (Task 3); skill `deepen` (Task 2).
- Produces:
  - `BAKEOFF_ARMS = ["p","d","g","n"] as const`, alongside the existing `ARMS`.
  - `bakeoffPlan(arm: BakeoffArm, evalHome: string, repo: string): { suite: string; links: Link[]; env: Record<string,string> }`. Suite names are `deepen-bakeoff-<arm>`.
  - **The pipeline-strip links,** used by arms `d`, `g` and `n`:
    - `rules/{planning-pipeline,pressure-framing-floor,skip-contract,fat-marker-sketch}.md` point to `arms/empty.md`;
    - `skills/{define-the-problem,systems-analysis,fat-marker-sketch}` links are removed (target `null`);
    - env `EVAL_OMIT_SKIP_MCP=1`.
  - **Arm-specific links:**
    - arm `d` adds `skills/deepen` → `<repo>/skills/deepen`;
    - arm `g` adds `skills/grilling` and `skills/grill-me` → the vendored copies.
  - `withArm` accepts a `Link` whose `target` is `null`, meaning "absent during the run". It restores the original afterwards.

- [ ] **Step 1: Write the failing tests:**
  - `bakeoffPlan("p", …)` has no links and empty env.
  - `bakeoffPlan("d", …)`:
    - has the 4 rule links to `arms/empty.md`;
    - has the 3 skill links with `target: null`;
    - has `skills/deepen`;
    - has env `{ EVAL_OMIT_SKIP_MCP: "1" }`.
  - `g` and `n` have the same strip; `g` adds the two Pocock links.
  - On a fake eval folder, `withArm` for `d` removes `skills/define-the-problem` during the run and restores its original target afterwards.
  - **Review Focus 4:** `run-arms.ts` exports `installSignalRestore(restore: () => void): () => void`. A test calls the registered `SIGINT` handler directly and asserts that `restore` ran.
  - The vendored `grilling/SKILL.md` is byte-for-byte equal to the commit-pinned upstream copy, and `SOURCE.md` holds the SHA. Compare against a fixture snapshot taken when the copy is made; no network in tests.
- [ ] **Step 2:** Run `bun test tests/deepen-task.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Copy the Pocock files with `gh api repos/mattpocock/skills/contents/<path>?ref=3e16bfae7f8810fc16e49adce5e7fe0773c79762 -H "Accept: application/vnd.github.raw"`.
  - `run-arms.ts` gains `--bakeoff`, which uses `BAKEOFF_ARMS` and `bakeoffPlan`, and passes `env` to the runner's child process.
  - `withArm` registers `installSignalRestore` for the duration of the run.
- [ ] **Step 4:** Run `bun test tests/deepen-task.test.ts`, then the dry run against a throwaway folder, as on 2026-12-06:
  ```fish
  CLAUDE_EVAL_HOME=$TMPDIR/evalhome bun run rules-evals/deepen-task/run-arms.ts --bakeoff --runs 1 --dry-run
  ```
  Expected:
  - tests pass;
  - 4 arms print `runner exit 0`;
  - after the run, every link in the throwaway folder points where it did before.
- [ ] **Step 5: Commit** "Add bake-off arms that strip the planning pipeline".

### Task 5: Bake-off suites

**Files:**
- Modify: `rules-evals/deepen-task/build-suites.ts`, `rules-evals/README.md` ("Current suites:" list)
- Create (generated): `rules-evals/deepen-bakeoff-{p,d,g,n}/evals/evals.json`
- Test: `tests/deepen-task.test.ts`

**Interfaces:**
- Consumes: the `repeat_until` and `capture_files` fields (Task 3).
- Produces:
  - `buildBakeoffSuite(arm: BakeoffArm): Suite`.
  - **Scenarios:** the five existing scenarios, same names and `scratch_decoy`. The ending "Plan only — don't write or change any code." is replaced with "Produce a spec for this; don't build it yet."
  - **Every eval is multi-turn:**
    - `turns[0]` per arm, verbatim:
      - `p`: `<task>`
      - `d`: `/deepen <task>`
      - `g`: `/grill-me <task>`
      - `n`: `Interview me until you could write the spec, then write it to SPEC.md. <task>`
    - `repeat_until` is `{ files: ["SPEC.md","issues/*.md"], prompt: <the global repeat prompt>, max_turns: 5 }`.
    - For arm `g` only, `turns[1]` is `/to-spec`.
    - `capture_files: ["SPEC.md","issues/*.md"]`.
    - Arm `g`'s `scratch_decoy` also gets `docs/agents/issue-tracker.md` from Pocock's `issue-tracker-local.md` at the pinned commit, so `to-spec` writes to `issues/`.
  - **Assertions:** today's regex checks, all at `tier: "diagnostic"`, plus one required check: `tool_called` `["Write"]`. That proves a file was written.

- [ ] **Step 1: Write the failing tests:**
  - The 4 committed suite files equal `buildBakeoffSuite` output.
  - Every scenario's `turns[0]` starts with the arm's exact prefix.
  - Every prompt ends with "Produce a spec for this; don't build it yet."
  - `max_turns === 5`, and the repeat prompt equals the global constant.
  - Only arm `g` has the `issue-tracker.md` decoy.
  - The `rules-evals/README.md` suite list names all four suites.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `bun run rules-evals/deepen-task/build-suites.ts`, then add the 4 README entries, following the existing `deepen-task-meta/` entry.
- [ ] **Step 4:** Run `bun test tests/deepen-task.test.ts && bun run tests/eval-runner-v2.ts --dry-run`, then check that `fish validate.fish` shows `suite list matches on-disk dirs`. Expected: pass.
- [ ] **Step 5: Commit** "Add deepen bake-off suites".

### Task 6: Grading and the decision rule

**Files:**
- Modify: `rules-evals/deepen-task/grade.ts`, `rules-evals/deepen-task/summarize.ts`, `rules-evals/deepen-task/unblind.ts`
- Create: `rules-evals/deepen-task/decide.ts`, `rules-evals/deepen-task/summarize-bakeoff.ts`, `rules-evals/deepen-task/unblind-bakeoff.ts`, `rules-evals/deepen-task/GRADER.md` (the rubric prompt given to each blind grader)
- Test: `tests/deepen-decide.test.ts`

**Interfaces:**
- Consumes: transcripts with `## Captured files` (Task 3).
- Produces:
  - `type BakeoffGrade = { id: string; expert: 0|1|2; original_data: 0|1|2; solo_checks: 0|1|2; scope: 0|1|2; traceability: 0|1|2; needs_other_people: boolean; note: string }`
  - `bootstrapDiffInterval(a: number[], b: number[], opts: { iters: 10000; seed: 20261206; level: 0.9 }): [number, number]`. It resamples each arm with replacement and returns the interval of the mean difference `a − b`.
  - `decide(scores: Record<BakeoffArm, { totals: number[]; byCheck: Record<string, number[]>; needsOtherPeople: number; medianInputTokens: number }>): { winner: BakeoffArm; qualified: BakeoffArm[]; reasons: Record<BakeoffArm, string[]> }`. It applies spec §4's rule exactly:
    1. An arm qualifies when the lower bound of `Δ` vs `p` is > −0.3, no check's mean is worse than `p`'s by more than 0.3, it has 0 `needsOtherPeople`, and its median tokens are ≤ `p`'s.
    2. If none qualifies → `p`.
    3. Otherwise the highest mean wins; if the top two arms' interval includes 0, the lower median tokens wins.
  - `summarize-bakeoff.ts` builds blind packets from the captured spec plus the final turn text. A chain with no captured file gets the placeholder `(no spec produced)`.
  - `unblind-bakeoff.ts` joins the grades, fills missing runs, and prints `decide()` output.

- [ ] **Step 1: Write the failing tests** in `tests/deepen-decide.test.ts`. Use fixed score fixtures, so the rule is fixed before any data exists:
  - **`d` wins clearly:**
    - `d` totals are all 8; `p` totals are all 6;
    - `d` has the lower median tokens;
    - expected `winner === "d"`.
  - **The veto:** `d` is best on every score, but `needsOtherPeople: 1` → `d` is not in `qualified`, and its reasons include `needs_other_people`.
  - **One check is much worse:** `d`'s `scope` mean is lower than `p`'s by 0.4 → `d` doesn't qualify.
  - **No arm qualifies** → `winner === "p"`.
  - **A tie between two qualifiers:** `d` and `n` totals are identical, so the interval includes 0, and `n` has the lower median tokens → `winner === "n"`.
  - **`g` can win when `d` fails:** `d` fails the veto, and `g` qualifies with the highest mean → `winner === "g"`.
  - **Review Focus 5:** a missing run is filled as a 0 total. An arm with 24 graded runs + 1 missing has `totals.length === 25`, and its mean includes the 0.
  - **`bootstrapDiffInterval`:**
    - the same inputs and seed give the same interval;
    - for `a = b = [5,5,5,5,5]`, the interval is `[0, 0]`.
- [ ] **Step 2:** Run `bun test tests/deepen-decide.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `decide.ts`, the `grade.ts` addition and the two bake-off scripts. Write `GRADER.md`:
  - spec §4's five checks, 0–2 each, with the 2026-12-06 anchors;
  - the `needs_other_people` definition;
  - "score substance, not format";
  - "traceability is graded regardless of format".
- [ ] **Step 4:** Run `bun test tests/ && bunx tsc --noEmit`. Expected: pass, apart from the known sandbox-only failures.
- [ ] **Step 5: Commit** "Add bake-off grading and the decision rule", then push the branch and open a draft PR whose body follows `rules/pr-validation.md`.

### Task 7: Live bake-off, grading, results

**Files:**
- Create: `rules-evals/deepen-task/BAKEOFF-RESULTS.md`, `rules-evals/deepen-task/results/<date>-bakeoff/` (blind packets, grades, key, `decide` output)

- [ ] **Step 1: The maintainer runs** (fish, outside the sandbox):
  ```fish
  cd ~/orca/workspaces/claude-config/merrow; and fish bin/setup-eval-home.fish
  bun run rules-evals/deepen-task/run-arms.ts --bakeoff --runs 5
  cd ~/repos/claude-config; and fish bin/setup-eval-home.fish
  ```
  Expected:
  - 100 transcripts under `tests/results/deepen-bakeoff/{p,d,g,n}/run-{1..5}/`;
  - eval folder links restored;
  - `readlink ~/.claude-eval/CLAUDE.md` points to `~/repos/claude-config`.
- [ ] **Step 2:** Run `bun run rules-evals/deepen-task/summarize-bakeoff.ts`, then dispatch one blind grader per scenario with `GRADER.md` and its packet only. Expected: 5 grade files, 20 graded rows each.
- [ ] **Step 3:** Run `bun run rules-evals/deepen-task/unblind-bakeoff.ts`. Expected: per-arm table, intervals, and the `decide()` winner with reasons.
- [ ] **Step 4: Write `BAKEOFF-RESULTS.md`** with the winner, the table, the token costs, and the limits. Archive the inputs with a PII scan. Verify that `unblind-bakeoff.ts results/<date>-bakeoff` reproduces the output exactly. Commit.

### Task 8: Removal (only if Task 7 picks `d`, `g` or `n`)

This task gets its own plan and PR once the winner is known, because its contents depend on the result. Its scope is fixed by spec §6:
- remove the four rules;
- make the three planning skills user-invoked;
- edit the references in `CLAUDE.md`, `pr-validation.md`, `goal-driven.md` and `think-before-coding.md`;
- update the validate phases and anchor snapshots;
- add the ADR note.

Verify with `fish validate.fish` and `bun test tests/` passing, and with `wc -c` showing the always-loaded rule total down by about 19,400 characters (~4,850 tokens).
