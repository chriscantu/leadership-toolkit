# Deepen workflow: design

**Status:** draft, 2026-12-06
**Builds on:** `rules-evals/deepen-task/` (eval harness and the 2026-12-06 four-arm results)

## Why

The planning pipeline runs a lot of process, and we don't know whether it pays off. It requires four steps before code: define the problem → systems analysis → brainstorming → sketch. About 11,200 tokens of rules load on every prompt. Runs that load the planning skills use about 3× the input tokens.

The maintainer works solo, and reports better results from a "deepen the task" meta-prompt. In the 2026-12-06 eval, that meta-prompt scored highest for depth and for naming raw sources. It also scored lowest on keeping scope. It asked a solo user for other people in 3 of 3 runs, and it skipped the pipeline every time. The maintainer also reports that sketches don't match what gets built and miss details.

The goal is clear requirements and evidence-backed problem statements, at a cost that's justified by measured results.

## Goals

1. **A user-invoked `/deepen` skill.** It keeps the meta-prompt's strengths and fixes its three measured harms: scope growth, checks the user can't run alone, and a replaced goal. It ends in a `SPEC.md` whose requirements each come with a check.
2. **A reviewer step that checks the build against `SPEC.md`.** This closes the gap between the plan and what gets built.
3. **A bake-off eval** that decides, with rules fixed in advance, whether `/deepen` replaces the current pipeline. It also compares two outside options.
4. **Usage analytics** that track how each workflow performs in real sessions, not just in evals.
5. **If `/deepen` wins:** remove the pipeline's gates and their skip machinery in a separate PR. That saves about 4,850 tokens per prompt.

## Non-goals

- Changing the build or TDD skills, `pr-validation`, `verification`, `disagreement` or `memory-discipline`.
- Deciding #593 (`goal-driven`) or #595 (`think-before-coding`). They stay separate issues.
- Measuring how well code gets built in the eval. The eval measures planning output; analytics covers builds.

## Anti-goals (it fails if any of these happen, even if it works)

- `/deepen` turns into another always-on gate, or adds tokens to every prompt.
- `SPEC.md` grows the scope beyond what the user asked for.
- Any proposed check needs a second person, a budget, or labeling a large set by hand.
- The analytics send transcript content anywhere, or commit it to the public repo.

## Constraints

- Solo maintainer. Evals run on the subscription, in the maintainer's terminal; the agent sandbox can't write to `~/.claude-eval`.
- The repo is public. Fixtures are synthetic; analytics output stays local.
- The HARD-GATE cap is 8. This design adds no HARD-GATE.
- The release copy updates itself on merge, so everything here is live on the next merge.

## Approaches considered

| | A. On-demand `/deepen` + spec (**picked**) | B. Outside skills only | C. Keep the pipeline, tune it |
|---|---|---|---|
| What | A custom user-invoked skill → `SPEC.md` with exact-behavior criteria → build in a fresh session → reviewer | Pocock's `grilling` + `to-spec`, or Anthropic's one-line interview prompt | Fold the checks into define-the-problem, replace sketches with criteria, cut the skip machinery |
| Per-prompt tokens | 0 (description hidden from the model) | 0–~130 | Saves ~4,000 |
| Fit | Keeps what works for the user, fixes the measured harms | Similar interview, but none of the expert, raw-data or early-test checks | Keeps the unmeasured steps and their ~3× cost |

The maintainer picked A. B isn't dropped: it competes in the bake-off as arms G and N. If one of them wins, it replaces `/deepen`.

## Design

### 1. `/deepen` skill (`skills/deepen/SKILL.md`)

- **Invocation:** `disable-model-invocation: true`. It runs only when the user types `/deepen <task>`, and adds no per-prompt tokens.
- **Steps, in order:**
  1. **Restate the ask** in one sentence, including the deliverable type (prototype, plan, code, analysis). That sentence is fixed. Later steps may add depth, but may not change the deliverable. This fixes the harm where a prototype became "stop after the sketch."
  2. **What an expert would do that wasn't asked for.** Each item is marked *optional*. None enters `SPEC.md` unless the user accepts it.
  3. **Start from the original data.** Name the primary material (logs, data, spec, code, transcripts), not summaries of it. Read whatever is available now, and say what it showed.
  4. **Methods and early tests.** Name specific methods or tools. Run any cheap check now that can confirm or overturn the premise, and report the result.
  5. **Outside checks.** Each check must be one the user can run alone, with no other people, no new hand-labeling and no budget. If the best check needs a person, say so and give the best solo alternative.
  6. **Questions.** Ask only questions whose answers would change the spec. Number each one and give a recommended answer, so that "yes" accepts it. This format comes from Pocock's `grilling` (MIT, credited in the skill). Facts the agent can look up are never asked.
  7. **Write `SPEC.md`** using the template below, once the user confirms.
- **Budget:** the skill body is about 800 tokens or less.

### 2. `SPEC.md` template (`skills/deepen/spec-template.md`)

```markdown
# <Feature>

**Ask (fixed):** <one sentence, deliverable type>
**Problem + evidence:** <who, pain, what the original data showed>
**Early checks run:** <check -> result>

## Requirements
| ID | Requirement (WHEN <trigger> THE SYSTEM SHALL <behavior>) | Check (runnable, solo) |
|----|----|----|
| R1 | ... | `bun test path -t "R1"` / command / measurement |

## Out of scope
## Accepted extras (from step 2)
## Open questions
```

Every requirement needs a check. A requirement without one is listed under Open questions instead.

### 3. Reviewer (`skills/deepen/review.md`, run with `/deepen review`)

- A fresh subagent reads `SPEC.md` and the diff, and checks each requirement. Following Anthropic's guidance, it reports only gaps that affect correctness and skips style.
- It writes `REVIEW.md`, giving each requirement a PASS, FAIL or UNTESTED verdict with the evidence, which means the command it ran and the result.
- The first line is for the analytics script, for example: `<!-- deepen-review: total=12 pass=10 fail=1 untested=1 -->`

### 4. Bake-off eval (extends `rules-evals/deepen-task/`)

**Arms.** Each arm runs as a multi-turn chain.

| Arm | Config | Turn 1 |
|---|---|---|
| P: current pipeline | Full current config | the task |
| D: `/deepen` | Pipeline bundle removed (the section 6 config) + `/deepen` | `/deepen <task>` |
| G: Pocock | Pipeline bundle removed + `grilling`/`grill-me`, copied at a pinned commit (MIT) | `/grill-me <task>`; after the interview ends, one more user turn: `/to-spec` |
| N: Anthropic prompt | Pipeline bundle removed | "Interview me until you could write the spec, then write it to SPEC.md. <task>" |

- **Why D, G and N run without the pipeline:** that is the config we would ship. It also keeps the pipeline from taking over their sessions, and lets the token comparison test the claimed saving.
  - Removing the bundle means `arms.ts` points the four rule links at an empty file and removes the three planning-skill links for the run. The skip-acknowledgment MCP server isn't configured in the eval folder; the runner passes it with `--mcp-config`. So these arms set `EVAL_OMIT_SKIP_MCP=1`, which drops that flag.
  - The link changes are restored the same way as today's link swaps, and covered by the same tests.
- **Arm G's `to-spec` needs a project setup.** It gets one through a `scratch_decoy`: Pocock's issue-tracker-local setup files, so specs are written under `.scratch/<slug>/` (`spec.md` and `issues/*.md`) and nothing is published.
- **Turns:**
  - Every chain repeats one fixed user reply until a spec file exists or 5 turns pass: "Accept your recommended answers; use your judgment for anything else. Write the spec now."
  - A chain that hits the cap without a spec scores 0 on every check.
  - Tokens are summed over all turns of the chain.
- **Capturing the spec:**
  - The chain runner gets a step that copies the spec files out of the scratch folder before cleanup (`captureFiles` in `tests/eval-runner-v2.ts`). Every arm watches and captures the same list: `SPEC.md`, `issues/*.md`, `.scratch/*/spec.md`, `.scratch/*/issues/*.md`, and `docs/superpowers/specs/*.md` (ruling R20).
  - Graders see the spec plus the final turn's text.
  - Only D gets the `SPEC.md` template, because the template is part of what D is being tested on.
- **Scenarios:** the five `deepen-task` scenarios, reworded as spec requests. For example: "Write the spec for deciding whether to switch to an LLM classifier."
  - The pass/fail patterns run on the whole transcript, not just the spec, and count as diagnostics only.
- **Runs:** 4 arms × 5 scenarios × 5 runs = 100 sessions, roughly 60–90 minutes of the usage window.

- **Eval privacy:** `bin/setup-eval-home.fish` denies eval sessions reads of the maintainer's other projects under `~/repos/` and `~/orca/`, except the checkout under test. A smoke run had listed and read a private repo.
- **Carve-out regression check (`rules-evals/deepen-carveout/`):** two scenarios. A typed `/deepen` runs without the planning pipeline taking over, and a plain planning prompt still starts problem definition. It shows whether the pipeline needs a carve-out for `/deepen`.

**Scoring:**
- **Blind rubric, 0–2 per check:**
  1. expert extras;
  2. original data;
  3. solo-runnable checks;
  4. scope held;
  5. traceability.
- **Traceability is graded regardless of format:** does each requirement state how it would be checked, anywhere in the spec?
- **The solo-user veto comes from the blind graders.** Each one marks `needs_other_people: true/false` per spec, across all 25 runs per arm. The regex runs alongside it as a diagnostic only.
- **Also recorded:** median input and output tokens, and turns.
- **Blinding:** graders get the specs shuffled with a fixed seed, and no arm labels.

**Decision rule, fixed before any run.** `Δ` is the arm's mean total minus P's mean total, with a bootstrap 90% interval.

- **An arm qualifies against P when all of these hold:**
  1. the lower bound of `Δ` is greater than −0.3, so the arm is not meaningfully worse;
  2. no single check's mean is worse than P's by more than 0.3;
  3. 0 of its 25 runs are marked `needs_other_people`;
  4. its median chain input tokens are ≤ P's.
- **If no arm qualifies,** keep P.
- **If one or more arms qualify,** pick the one with the highest mean total. If the top two arms' interval on their difference includes 0, pick the cheaper one (lower median tokens).

This lets G or N win even if D fails, and a tie never overrides a qualification test.

### 5. Usage analytics (`bin/workflow-stats.ts`)

- **Source:** the local session transcripts in `~/.claude/projects/**/*.jsonl`, which are already written. Nothing is added at runtime, so there is no per-prompt cost.
- **Session grouping:** by skills invoked: `deepen`, `grilling`/`grill-me`, `define-the-problem`, Anthropic interview prompt (text match), or none. `--since` filters by session start, and an invalid date is an error.
- **Metrics per group:**
  - sessions;
  - median input tokens, split into fresh and cached;
  - output tokens;
  - user turns before the spec is written. Every workflow is timed to the same milestone. The first edit of any file was not a fair measure: the pipeline writes problem docs and memory notes before its spec.
  - user corrections (a text heuristic, labeled as approximate);
  - specs written, counting each workflow's spec location: `SPEC.md`, `.scratch/<slug>/spec.md` (grilling) and `docs/superpowers/specs/*.md` (the pipeline);
  - review count and pass rate (`pass/total`), from the `REVIEW.md` summary line each session (or its review subagent) wrote. The script reads it from the transcript, so no project folder has to be searched.
  - sessions of another workflow that also ran problem definition ("also ran pipeline"). Such sessions blur the comparison.
- **Output:** a markdown report written to a local, git-ignored path (`~/.claude-workflow-stats/report-YYYY-MM-DD.md`). Counts only, no message text.
- **Baseline:** run once now over all existing history (about 33 days, back to 2026-11-03), before any switch. Transcript retention stays at the default. The maintainer's heavy use only started this past month, so that window is enough. Then run on demand. Each report also records a manual `/usage` snapshot, because cache accounting under the subscription is undocumented.
- **Tests:** written test-first against synthetic JSONL data in `tests/data/workflow-stats/`. It isn't in `tests/fixtures/`, because `validate.fish` treats every folder there as an eval fixture.

### 6. Removal, conditional and in a separate PR

Only if section 4's rule selects D (or G or N). Remove the following as one bundle:
- `rules/planning-pipeline.md`, `rules/pressure-framing-floor.md`, `rules/skip-contract.md`, `rules/fat-marker-sketch.md`;
- the skip-acknowledgment MCP server;
- the descriptions of `define-the-problem`, `systems-analysis` and `fat-marker-sketch`, which become user-invoked (bodies kept);
- the references to these rules in `CLAUDE.md`, `pr-validation.md`, `goal-driven.md` and `think-before-coding.md`;
- the matching `validate.fish` phases and anchor snapshots.

ADR notes record the change. This frees 2 HARD-GATE slots.

Removal does not wait for reviewer evidence, because the removed files can be restored from git at any time. Watch trigger: if analytics shows more than 1 in 5 requirements failing review across the first 10 `REVIEW.md` files, reopen the decision.

## Left to the builder

- The exact wording of the skill and reviewer prompts, within the step list and budget above.
- How to adapt the runner for the 3-turn G arm, if the existing multi-turn chain support needs changes.
- The heuristic for user corrections in analytics, as long as it is labeled approximate.
- Report layout.
