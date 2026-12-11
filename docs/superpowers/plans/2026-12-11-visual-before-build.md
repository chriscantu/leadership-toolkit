# Visual Before Build Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fat marker sketch skill and gate with a `visual-before-build` gate that requires a diagram or mockup before development and routes to the built-in `artifact-diagramming` and `artifact-design` skills.

**Architecture:** The gate keeps its HARD-GATE, skip carve-outs, and floor links, under a new name. The custom skill is deleted. Every live reference to the old gate name moves to the new one; history (ADRs, `docs/superpowers/`, `docs/research/`, `docs/rules-reduction-rollback-triggers.md`, `tests/results/`) keeps the old name. A guard test keeps the old name from coming back.

**Tech Stack:** Markdown rules, fish (`validate.fish`), TypeScript tests on Bun, JSON eval suites.

**Spec:** `docs/superpowers/specs/2026-12-11-sketch-tool-trial-design.md`

## Global Constraints

- New gate name, file, and suite: `visual-before-build`, `rules/visual-before-build.md`, `rules-evals/visual-before-build-rule/`.
- HARD-GATE count in `rules/` stays 8.
- Diagrams route to `artifact-diagramming`; UI mockups route to `artifact-design`.
- Clarity check: one idea per visual; plain-word labels; show flow direction; leave out what the user doesn't need to judge the shape; "could the user explain this in one sentence without reading the chat?"
- Keep the three confirmation questions: scope, components, flow.
- Do not edit ADRs or other history.

## Review Focus

1. A Claude session that still has the old rule symlinked after merge: `~/.claude/rules/fat-marker-sketch.md` dangles until `bin/link-config.fish` runs. Covered by the PR's manual steps, not a test.
2. A user skip naming the old gate ("skip the sketch, I accept the rework risk"): the named-cost server rejects `gate="fat-marker-sketch"`. Expected: the rule's skip section still reads naturally with "sketch" wording, and the server's error lists `visual-before-build`. Task 2 pins the new enum.
3. The deepen bake-off re-grading old transcripts that name `fat-marker-sketch`: blinding must still scrub them. Task 4 keeps the old marker beside the new one and pins both in `tests/deepen-decide.test.ts`.
4. The rule eval regexes after the rename: a compliant answer that says "diagram" or "mockup" instead of "sketch" must still pass. Task 3 adds those words to the patterns.
5. `validate.fish` registries naming a file that no longer exists: Phase 1f and 1l fail loudly. Task 1 renames both registries and their fixture tests.

---

### Task 0: Guard test

**Files:**
- Create: `tests/no-fat-marker-sketch.test.ts`

- [ ] **Step 1:** Write `tests/no-fat-marker-sketch.test.ts`, mirroring `tests/no-excalidraw.test.ts`, but list offenders with `git grep -l -i -E "fat[- ]marker"` (it skips unreadable files, so it runs in the sandbox). Allowlist: `^adrs/`, `^docs/superpowers/`, `^docs/research/`, `^docs/rules-reduction-rollback-triggers\.md$`, `^tests/results/`, `^rules-evals/deepen-task/grade\.ts$` and `^tests/deepen-decide\.test\.ts$` (blinding still scrubs old transcripts), and the guard itself. Assert `offenders` equals `[]`.
- [ ] **Step 2:** Run `bun test tests/no-fat-marker-sketch.test.ts`. Expected: FAIL, listing the live files.
- [ ] **Step 3:** It passes at the end of Task 5.

### Task 1: The rule and its registries

**Files:**
- Create: `rules/visual-before-build.md`; Delete: `rules/fat-marker-sketch.md`
- Modify: `validate.fish:575,614,886`, `rules/planning-pipeline.md:38-39,76,97`, `rules/skip-contract.md:72`, `rules/GOVERNANCE.md:49,158`, `rules/README.md:78,214`
- Test: `tests/validate-phase-1k.test.ts:76,81`, `tests/validate-phase-1l.test.ts:37,79,133,136,182`

- [ ] **Step 1:** Rename the fixture paths in the two phase tests to `visual-before-build.md`. Run `bun test tests/validate-phase-1k.test.ts tests/validate-phase-1l.test.ts`. Expected: FAIL (registries still name the old file).
- [ ] **Step 2:** `git mv rules/fat-marker-sketch.md rules/visual-before-build.md`, then rewrite it: same frontmatter shape; title "Diagram or Mockup Before Detailed Design"; HARD-GATE text with "sketch" replaced by "diagram or mockup"; the same When to Skip list and floor links (drop the pointer to the deleted skill's rationalization table); a "Producing the Visual" section with the routing table and the clarity check from Global Constraints; the three confirmation questions. Keep the word "sketch" once ("a quick diagram or mockup, a sketch of the shape") so user phrasing still matches.
- [ ] **Step 3:** Update the `validate.fish` registries and comment, the pipeline step 4 ("Diagram or Mockup — see `rules/visual-before-build.md`"), the scope-table column, the trivial-tier line, the skip-contract table row (`visual-before-build.md` | `visual-before-build`), and the GOVERNANCE and rules README rows.
- [ ] **Step 4:** Run `bun test tests/validate-phase-1k.test.ts tests/validate-phase-1l.test.ts` and `fish validate.fish`. Expected: PASS, and `Results: … 0 failed`.
- [ ] **Step 5:** Run `grep -l "<HARD-GATE>" rules/*.md | wc -l`. Expected: `8`. Commit.

### Task 2: Named-cost skip server

**Files:** Modify `mcp-servers/named-cost-skip-ack.ts:11,31,50,57`; Test `tests/named-cost-skip-server.test.ts:102,106,185`

- [ ] **Step 1:** In the test, rename `accepts gate=fat-marker-sketch` to `accepts gate=visual-before-build` and the enum expectation to `["DTP", "systems-analysis", "visual-before-build", "think-before-coding", "goal-driven", "pr-validation"]`. Run `bun test tests/named-cost-skip-server.test.ts`. Expected: FAIL.
- [ ] **Step 2:** Rename the gate in `ALLOWED_GATES`, the comment, and both description strings.
- [ ] **Step 3:** Run the same test. Expected: PASS. Commit.

### Task 3: Rule evals and CI

**Files:** `git mv rules-evals/fat-marker-sketch-rule rules-evals/visual-before-build-rule`; Modify its `evals/evals.json`, `.github/workflows/behavioral-evals.yml:95`, `rules-evals/README.md:60-63,101`, `rules-evals/REDGREEN-RUNBOOK.md:78`, `rules-evals/hard-gate-cap/evals/evals.json`

- [ ] **Step 1:** In the moved `evals.json`, set the suite name to `visual-before-build-rule`, replace `fat[- ]?marker|…|excalidraw|excalifont|bordered box|outline shape` alternatives with `diagram|mockup|sketch|wireframe|visual`, and keep the rest of each pattern.
- [ ] **Step 2:** Update the CI suite list, the two READMEs, and the hard-gate-cap prompt's list of current gates.
- [ ] **Step 3:** Run `bun test tests/evals-lib.test.ts` (schema checks) and `fish validate.fish`. Expected: PASS.
- [ ] **Step 4:** Run `env -u ANTHROPIC_API_KEY bun run evals visual-before-build-rule`. Expected: every required-tier assertion passes. If the nested `claude` can't run in this sandbox, flag it and rely on CI. Commit.

### Task 4: Delete the skill; update the deepen bake-off and eval fixtures

**Files:** Delete `skills/fat-marker-sketch/`, `tests/fat-marker-sketch-template.test.ts`; Modify `rules-evals/deepen-task/arms.ts:50-51`, `rules-evals/deepen-task/grade.ts:114,123-124`, `tests/deepen-task.test.ts:175-176,250,254`, `tests/deepen-decide.test.ts:280-281`, `tests/evals-lib.test.ts:631,634,1136`, `tests/EVALS.md:362,390-391`, `tests/required-concepts.txt:17`, `tests/scenarios/planning-pipeline.md:18`

- [ ] **Step 1:** In `tests/deepen-task.test.ts`, change the rules list to end with `visual-before-build` and drop `fat-marker-sketch` from the skills list. In `tests/deepen-decide.test.ts`, add `["visual-before-build", "Per visual-before-build, here it is.\nThe real content.", /visual-before-build/]` and keep the two old cases. Run `bun test tests/deepen-task.test.ts tests/deepen-decide.test.ts`. Expected: FAIL.
- [ ] **Step 2:** `arms.ts`: `PIPELINE_RULES` ends with `"visual-before-build"`; `PIPELINE_SKILLS` is `["define-the-problem", "systems-analysis"]`. `grade.ts`: append `|visual-before-build` to `HYPHENATED_SKILLS` and update the doc comment, with one line saying the old name stays so old transcripts still blind.
- [ ] **Step 3:** Run the same two tests. Expected: PASS.
- [ ] **Step 4:** `git rm -r skills/fat-marker-sketch tests/fat-marker-sketch-template.test.ts`. In `tests/evals-lib.test.ts`, replace the fixture skill name `fat-marker-sketch` with `systems-analysis`. Update `tests/EVALS.md` (drop the pilot and suite lines), `required-concepts.txt` (`visual-before-build | Pipeline must reference the diagram-or-mockup gate`), and the scenario line ("Shows a diagram or mockup after approach is selected").
- [ ] **Step 5:** Run `bun test tests/evals-lib.test.ts` and `fish validate.fish`. Expected: PASS. Commit.

### Task 5: Skill pipeline lines, docs, memory

**Files:** Modify `skills/define-the-problem/SKILL.md:21,219`, `skills/systems-analysis/SKILL.md:19`, `skills/improve-codebase-architecture/SKILL.md:173`, `README.md:13,56,118`, `docs/catalog.md:13,35,37,64`, `docs/contributing.md:62`, `docs/mental-model.md:39,138`, `.claude/memory/per_gate_floor_blocks_substitutable.md:8,21`

- [ ] **Step 1:** Replace "fat-marker-sketch" / "Fat Marker Sketch" / "FMS" with "diagram or mockup" (prose) or `visual-before-build` (names). In `docs/catalog.md`, drop the `/fat-marker-sketch` command row and the skill row, and point the planning row and Mermaid node at the gate.
- [ ] **Step 2:** Run `bun test tests/no-fat-marker-sketch.test.ts`. Expected: PASS.
- [ ] **Step 3:** Run `fish validate.fish` and `bun test`. Expected: validate `0 failed`; tests fail only on the pre-existing sandbox EPERM in `tests/no-excalidraw.test.ts`. Commit, push, open the PR.
