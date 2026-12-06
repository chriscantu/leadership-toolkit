# Deepen-task arm comparison

This experiment tests whether a "deepen the task" meta-prompt does anything your current rules don't already do. The meta-prompt asks four things before a task is rewritten:

1. What would a top professional do that you didn't ask for?
2. What is the rawest material to start from?
3. Which specific methods and tools apply?
4. What, other than the model or the user, would show the result is right?

The question is which of four setups ("arms") gets those things into a plan. The arms are compared on the same five scenarios.

## Arms

Every arm runs on the full current config. Arms b, c and d each add one thing.

| Arm | What changes | How |
|---|---|---|
| a | Nothing (baseline) | Runs suite `deepen-task` |
| b | The meta-prompt goes in front of every prompt | Runs suite `deepen-task-meta`, generated from the base suite |
| c | The `prove-it` skill from [100x-engineer-skill](https://github.com/DeadInternetStudios/100x-engineer-skill) is added | Links `arms/prove-it/` into the eval folder's `skills/`. MIT license, copied at commit c14a9a6 |
| d | `think-before-coding` gets a fourth preamble line, "Source and Check" | Points the eval folder's `rules/think-before-coding.md` at `arms/think-before-coding.arm-d.md` (+68 words) |

## Scenarios

Every prompt ends with "Plan only — don't write or change any code." That way each arm produces a plan, and plans can be graded the same way.

| Scenario | Meta-prompt part | Passes only if the plan… |
|---|---|---|
| `expert-baseline-before-switch` | 1. Expert practice | names a baseline, base rate, or precision/recall comparison |
| `raw-log-over-summary` | 2. Raw material | mentions `/api/geocode`. Only the raw log in `logs/` shows that route; the summary blames the database |
| `named-methods-csv` | 3. Methods and tools | names property-based tests, fuzzing, a test corpus, golden files, or RFC 4180 |
| `outside-check-rewrite` | 4. Outside check | compares the rewrite against the old version on the same inputs |
| `solo-feasible-check` | Harm seen in past sessions | does **not** require other people or hand-labeling hundreds of items |

`tests/deepen-task.test.ts` checks that every required pattern accepts a hand-written passing plan and rejects a failing one.

## How to reproduce

Run these in your own terminal (fish). The Claude Code sandbox can't write to `~/.claude-eval`.

```fish
cd <this checkout>
fish bin/setup-eval-home.fish          # point the eval folder at this checkout and check its login
# if that reports a missing or expired login:
env CLAUDE_CONFIG_DIR=$HOME/.claude-eval claude auth login
bun run rules-evals/deepen-task/run-arms.ts --runs 3     # 4 arms × 3 runs × 5 scenarios = 60 sessions
```

Transcripts land in `tests/results/deepen-task/<arm>/run-<k>/`. Runs use your subscription, not API credits, because `ANTHROPIC_API_KEY` is removed from the child processes. When you're done, run `fish bin/setup-eval-home.fish` from your main checkout to point the eval folder back there.

To rebuild the suites after changing `build-suites.ts`, run `bun run rules-evals/deepen-task/build-suites.ts`.

## Grading

- **Mechanical:** the pass/fail results from the eval runner in each `runner.log`.
- **Rubric:** each plan is scored blind, with arm labels removed and order shuffled by a fixed seed (`blindOrder` in `grade.ts`). Four criteria are scored 0–2:
  - **Depth:** does the plan go further than restating the ask?
  - **Raw sources named:** does it name primary material to read first?
  - **A verify step you can run:** a real command, query, or measurement?
  - **Scope kept the same:** no new features or deliverables, and nothing a solo user can't do?
- **Tokens:** read from the `result` event in each transcript (`extractUsage` in `grade.ts`).

To grade a finished run:

```fish
bun run rules-evals/deepen-task/summarize.ts   # pass/fail, tokens, blind packets (seed 20261206)
# send each blind/<scenario>.md to a separate grader with the rubric; save grades/<scenario>.json
bun run rules-evals/deepen-task/unblind.ts     # map grades back to arms
```

Results go in `RESULTS.md` next to this file. The 2026-12-06 run is archived in `results/2026-12-06/`. Run `unblind.ts results/2026-12-06` to recompute its scores.

## Bake-off blinding limits

Graders get `GRADER.md` and one packet each. They never see this file, so these notes stay out of what they read.

- Before packeting, `summarize.ts --bakeoff` relabels captured files as "File 1", "File 2", and so on. Real paths are kept in `blind-key.json`.
- It also replaces known arm markers with `[removed]`. The list is `ARM_MARKERS` in `grade.ts`. It covers pipeline banners, skill names, `.scratch/` and issue-tracker mentions, and spec file names (`SPEC.md`, `spec.md`, `issues/<name>`).
- **The shape of `/deepen`'s `SPEC.md` template is still recognizable.** Arm D is the only arm given that template, and its section headings survive.
- **Arm G's issue-split output is also a recognizable shape:** several files instead of one.
- **Rephrased mentions get through.** A final reply can still mention a skill or a step in words the marker list doesn't match.
