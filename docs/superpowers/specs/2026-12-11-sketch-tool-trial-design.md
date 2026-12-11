# Replace the Fat Marker Sketch — Design

## Intent

The planning pipeline asks Claude to show a visual of what it will build before
detailed design. For about three months, the `fat-marker-sketch` skill's visuals
have been hard to understand: the user can't tell what the sketch is saying.
The problem held across both renderers (Excalidraw before #586, HTML after), so
the cause is more likely the skill's own rules (black and white only, ASCII
arrows, marker font, no bullets) than the drawing tool.

The goal is **intuitive visuals**: diagrams and mockups the user understands at
a glance. The only part of the old setup worth keeping is the requirement that
Claude show a diagram or mockup before development. Everything else about the
"fat marker sketch" goes: the skill, its name, and its drawing rules.

## Goals

- Before detailed design or code, Claude shows a diagram or a mockup.
- The user understands it at a glance and can explain it back in one sentence.
- It shows the core idea, not extra detail.
- No custom drawing skill to maintain.

## Non-goals

- Changing the skip rules. The requirement keeps the same named-cost skip,
  pressure-framing floor, and emergency bypass the sketch gate had.
- Rewriting history. ADRs, past specs and plans, and `tests/results/` keep
  their fat-marker-sketch wording; they record what was true then.

## Anti-goals

- Polished pictures crowded with detail. Pretty but busy fails the goal.
- A ninth HARD-GATE. This renames an existing gate; the count stays at 8.

## Approaches considered

| Option | Trade-off | Outcome |
|---|---|---|
| A. Blind bake-off: 4 diagram and 3 UI candidates, about 36 sketches scored blind | Numbers on every criterion; about 1 hour to set up and 20 to 30 minutes to score | Not picked |
| B. Live trial of built-in skills, old skill kept but switched off | Free, tests real use, 3-file change; keeps the old name and skill around | First picked, then widened by the user to a full replacement |
| **B+. Full replacement: built-in skills plus a renamed, slimmed gate** | About 25 files, mostly mechanical renames; cleanest end state; revert is one `git revert` of the PR | **Picked by the user** |
| C. Strip the old skill's rules first | Keeps the user maintaining the skill they want to drop | Not picked |

## Design

### The tools

| Job | Tool |
|---|---|
| Diagrams: workflow, process, concept, before/after, architecture | Built-in `artifact-diagramming` skill |
| UI mockups | Built-in `artifact-design` skill |

Both ship with Claude Code and are maintained by Anthropic. Neither lives in
this repo.

### The new rule

`rules/fat-marker-sketch.md` becomes `rules/visual-before-build.md` (name is
the builder's call; see below). It keeps the HARD-GATE: after the user picks an
approach and before detailed design, show a diagram or mockup and get the user
to confirm it. It keeps the existing When to Skip carve-outs and the links to
`skip-contract.md` and `pressure-framing-floor.md`.

It replaces the drawing rules with a short clarity check, aimed at "intuitive":

- One idea per visual. If it needs two ideas, make two visuals.
- Plain-word labels the user would use, not internal names.
- Show the direction of flow or the order of steps.
- Leave out anything the user doesn't need to judge the shape.
- Before showing it, ask: could the user explain this in one sentence without
  reading the chat? If not, simplify.

It ends with the same three questions the old skill asked (scope, components,
flow), so the confirmation step survives.

### Files

**Delete**

- `skills/fat-marker-sketch/` (skill, references, assets, evals)
- `tests/fat-marker-sketch-template.test.ts`

**Rename and rewrite**

- `rules/fat-marker-sketch.md` -> `rules/visual-before-build.md`
- `rules-evals/fat-marker-sketch-rule/` -> `rules-evals/visual-before-build-rule/`;
  drop Excalidraw and marker-font words from its patterns, keep "diagram",
  "mockup", "visual", and "before detailed design"

**Update the gate name** (`fat-marker-sketch` -> `visual-before-build`)

- `mcp-servers/named-cost-skip-ack.ts` and `tests/named-cost-skip-server.test.ts`
- `rules/skip-contract.md` (per-gate table)
- `rules/planning-pipeline.md` (step 4, scope table, trivial-tier list)
- `rules/GOVERNANCE.md`, `rules/README.md`
- `validate.fish` and `tests/validate-phase-1k.test.ts`,
  `tests/validate-phase-1l.test.ts`
- `.github/workflows/behavioral-evals.yml` (suite list)
- `rules-evals/README.md`, `rules-evals/REDGREEN-RUNBOOK.md`,
  `rules-evals/hard-gate-cap/evals/evals.json`
- `rules-evals/deepen-task/arms.ts`, `grade.ts`, and
  `tests/deepen-task.test.ts`, `tests/deepen-decide.test.ts`
- `tests/EVALS.md`, `tests/evals-lib.test.ts`, `tests/required-concepts.txt`,
  `tests/scenarios/planning-pipeline.md`
- `skills/define-the-problem/SKILL.md`, `skills/systems-analysis/SKILL.md`,
  `skills/improve-codebase-architecture/SKILL.md` (pipeline diagrams)
- `README.md`, `docs/catalog.md`, `docs/contributing.md`,
  `docs/mental-model.md`, `docs/rules-reduction-rollback-triggers.md`
- `.claude/memory/per_gate_floor_blocks_substitutable.md`

**Outside the sandbox (the user runs these)**

- `.claude/settings.json` has an `Edit(~/.claude/skills/fat-marker-sketch/**)`
  permission. The sandbox can't write this file; the user removes the line.
- After merge, the release copy under `~/.claude-config-release` updates on its
  own, but the `~/.claude/skills/fat-marker-sketch` and
  `~/.claude/rules/fat-marker-sketch.md` symlinks will dangle and the new rule
  needs a link. The user re-runs `fish bin/link-config.fish`.

## Trial

- Runs from the merge until 2026-12-25.
- After each diagram or mockup, the user notes pass or fail on "I got it at a
  glance."
- On 2026-12-25: if most pass, done. If not, revert the PR or run Option A.

## Verification

- `grep -rIl "fat-marker" rules skills mcp-servers validate.fish .github tests/*.ts`
  returns nothing.
- `fish validate.fish` exits 0.
- `bun test` passes.
- `env -u ANTHROPIC_API_KEY bun run evals visual-before-build-rule` passes every
  required-tier assertion.
- The HARD-GATE count in `rules/` is still 8 (`grep -l "<HARD-GATE>" rules/*.md | wc -l`).

## Left to the builder

- The exact name `visual-before-build`, if a clearer one fits.
- Exact rule wording, within the existing word budget for `rules/`.
