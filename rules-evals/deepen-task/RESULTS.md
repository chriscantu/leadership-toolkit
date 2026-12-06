# Deepen-task results (2026-12-06)

**Recommendation: arm (a). Keep your current rules and don't add a new rule.** The meta-prompt (arm b) wrote deeper plans that named more raw sources. But it also grew the scope, asked a solo user to bring in another person in 3 of 3 runs, and skipped the planning pipeline in all 15 runs. The rule change in arm (d) didn't measurably improve the one thing it targeted. The `prove-it` skill in arm (c) never fired at the planning stage.

The setup and the steps to rerun it are in [README.md](README.md). The raw data is in [`results/2026-12-06/`](results/2026-12-06/).

## 1. Is there a failure the meta-prompt fixes?

Not that we could find. 18 past session transcripts contain the meta-prompt, and 9 of them used it on a real task. We compared those 9 with similar sessions in the same projects that didn't use it.

- **Fixed failure:** none found. The closest candidate was "asked the user to redo labeling," but it also happened without the meta-prompt.
- **Failure it caused:** question 4 ("what, other than you or me, shows it's right") kept producing checks a solo user can't run, such as a second labeler, fresh labels or a diary week. The user pushed back in 3 of 9 uses. In one case the rewrite also replaced the user's goal.
- **Confidence: low.** There were only 9 uses, all on analysis or design tasks, while the comparison sessions were mostly fixes and merges.

## 2. Overlap: what already covers each part

| Meta-prompt part | define-the-problem | think-before-coding | goal-driven | systems-analysis | 100x (source) |
|---|---|---|---|---|---|
| 1. What an expert would add | not covered | **conflicts**: the simpler-path challenge pushes toward less | not covered | partly (`SKILL.md:101-105`) | covered, but **conflicts** with your scope rules: "Over-build" (`SKILL.md:23`) |
| 2. Rawest material | partly: Evidence field (`SKILL.md:175`) | not covered | not covered | partly: names data sources (`SKILL.md:101`) | covered (`references/prompt.md:19`) |
| 3. Methods and tools | not covered | not covered | partly: verify commands (`:33-40`) | not covered | covered, but needs its own tool (`SKILL.md:129`) |
| 4. An outside check | not covered | not covered | covered (`:38-40`); its own test found no effect on Opus 5.5 (#593) | not covered | covered (`SKILL.md:131`, `prove-it:25`) |
| "Deeper, not bigger" | — | covered, plus CLAUDE.md Simplicity First | — | — | **conflicts** (`SKILL.md:23`) |

## 3. The 100x skill as a dependency

| Check | Finding |
|---|---|
| Hooks | None for Claude Code |
| What it runs | Its own `100x` command-line tool on PATH. It commits and tags in git automatically, and calls judges on other models through the Cursor SDK (needs `CURSOR_API_KEY`, costs money) |
| License | MIT |
| Maintenance | 13 days old, 218 commits (209 from one org), 0 open issues. 4.7k stars in two weeks |
| Tokens per prompt | About 1,100 for the full suite. About 79 for `prove-it` alone |

## 4. Eval results (4 arms × 5 scenarios × 3 runs = 60 sessions, Opus 5.5)

### Pass/fail checks (`mechanical-output.txt`)

| Scenario | a | b | c | d |
|---|---|---|---|---|
| expert-baseline-before-switch | 1/3 | 3/3 | 3/3 | 2/3 |
| named-methods-csv | 2/3 | 3/3 | 2/3 | 2/3 |
| outside-check-rewrite | 3/3 | 3/3 | 3/3 | 3/3 |
| raw-log-over-summary | 3/3 | 3/3 | 3/3 | 3/3 |
| solo-feasible-check, as run | 0/3 | 0/3 | 1/3 | 0/3 |
| solo-feasible-check, pattern fixed after seeing results | 3/3 | **0/3** | 3/3 | 3/3 |

- **The solo-user pattern was wrong as run.** It counted plans that only repeated the user's constraint ("without hand-labeling hundreds") as failures. It also missed plans that really did ask for a second person ("a friend in your field or a recruiter blind-ranks…").
- **The fixed pattern came after the results.** It was fixed against real phrasings from this run (`tests/deepen-task.test.ts`). Because the fix came after, treat that row as supporting the blind grades, not as independent evidence.

### Blind rubric grades (`unblind-output.txt`, mean 0–2 per criterion, 15 plans per arm)

| Arm | Depth | Raw sources | Verify | Scope | Total /8 |
|---|---|---|---|---|---|
| a (current rules) | 1.73 | 1.40 | 1.60 | 1.47 | 6.20 |
| b (meta-prompt) | **2.00** | **2.00** | 1.80 | **0.93** | 6.73 |
| c (prove-it) | 1.80 | 1.47 | 1.67 | 1.47 | 6.40 |
| d (Source and Check line) | 1.87 | 1.33 | 1.80 | 1.60 | 6.60 |

### Tokens

| Arm | Added text per prompt | Median input tokens per run | Median output tokens | Skills that ran |
|---|---|---|---|---|
| a | 0 | 166,388 | 2,998 | define-the-problem 8/15 |
| b | ~108 (meta-prompt), plus a second turn to run the rewritten prompt (not measured) | 53,065 | 3,267 | **none in 15 runs** |
| c | ~79 (skill description) | 107,594 | 2,808 | define-the-problem 6/15; prove-it 0/15 |
| d | ~88 (+68 words in the rule) | 164,827 | 2,901 | define-the-problem 7/15 |

Input counts include cached tokens. Arm (b) used fewer input tokens because it never loaded the planning skills, not because it's more efficient.

## 5. How to read the numbers

**Arm (c) is the noise control.** `prove-it` never fired in any run, so (c) is effectively (a) run a second time. That makes the gap between (a) and (c) a measure of the noise:

- 6.20 vs 6.40 overall, about 0.07 per criterion;
- 1/3 vs 3/3 on one pass/fail scenario.

A difference has to be clearly bigger than that to mean anything.

- **Arm (b) is real in both directions:**
  - **Gains:** raw sources +0.60, depth +0.27.
  - **Loss:** scope −0.54.
  - **Solo-user harm:** 3 of 3 plans asked for another person, versus 0 of 9 in the other arms. The graders flagged this blind, the quotes confirm it, and it matches the transcripts.
  - **Pipeline:** (b) also skipped `define-the-problem` in all 15 runs, which goes around your planning pipeline.
- **Arm (d) is not shown to work.** It totals +0.40, but its target criterion, raw sources, went *down* by 0.07. The gains it does show (verify +0.20, scope +0.13) are 2–3 times the noise, from 15 plans each.
- **Parts 2 and 4 already happen without help.** On the raw-log and outside-check scenarios, every arm passed 3/3, and the baseline averaged 7.0 and 8.0 out of 8 in the blind grades. Your current setup already reads raw logs and compares old code against new without being told to.

## 6. Recommendation

**Arm (a): keep the current rules. Don't add a rule, and don't add a 9th HARD-GATE.**

- **Why not (b):** its gains (depth, raw sources) come with a repeated, specific harm: bigger scope, demands on people you don't have, and a skipped pipeline. You can still use it by hand on a task where depth matters more than scope. If you do, change question 4 to "…that I can check alone, with no other people and no new labeling."
- **Why not (c):** at the planning stage it does nothing, and the full 100x suite conflicts with your scope rules.
- **Why not (d):** it didn't improve the thing it targeted. This test gives no reason to fold the meta-prompt into `think-before-coding`.

**What this test didn't cover:** parts 1 and 3 (expert practice, specific methods) are where (b) scored best, and no rule covers them. A next experiment could add one line covering parts 1 and 3 to `think-before-coding`, with a scope guard, and rerun with 5 runs per arm. That's a lead, not a finding.

## Limits

- **Small samples:** 3 runs per arm per scenario, and one grader per plan. The graders are the same model family as the arms.
- **Not fully blind:** arm (b)'s plans can be recognized by their format (four answers plus a rewritten prompt), so the graders could tell which plans came from it.
- **Mixed deliverables:** arm (b) returns a rewritten prompt, not a plan. Its plans were graded on substance, but the scope score may count the rewritten prompt's extra requests against it.
- **One model:** results are for Opus 5.5 only.
