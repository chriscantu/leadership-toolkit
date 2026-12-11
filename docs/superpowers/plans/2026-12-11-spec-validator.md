# Spec Validator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Warn when a `SPEC.md` or design spec has missing or unmeasurable goals, both while Claude writes it and on demand.

**Architecture:** A pure TypeScript checker (`lib/spec-check.ts`) finds goals and tests each one for a concrete anchor. A Bun command (`bin/spec-check.ts`) wraps it for files and folders and has a `--hook` mode that emits Claude Code hook JSON. A thin bash `PostToolUse` hook (`hooks/spec-check.sh`) calls that command after Write and Edit. A fish setup script registers the hook in `~/.claude/settings.json`.

**Tech Stack:** TypeScript on Bun (`bun:test`), bash + jq for the hook, fish + jq for setup.

**Spec:** `docs/superpowers/specs/2026-12-11-spec-validator-design.md`

## Global Constraints

- The checker never blocks: the hook always exits 0.
- No AI model in the check; the same file always gives the same verdict.
- Logs record `{ts, path, verdict, gap_count}` only, never spec text.
- Kill switch sentinel name: `DISABLE_SPEC_CHECK`.
- Log path: `${SPEC_CHECK_LOG_DIR:-$HOME/.claude/logs}/spec-check.log`, via `hook_log_jsonl`.
- `hooks/spec-check.sh` passes `shellcheck` 0.8.0: no `A && B || C`; use explicit `if`/`then`.
- Test fixtures are inline strings in the test files. Do not create `tests/fixtures/spec-check/`, because validate.fish Phase 1n expects fixture folders to match a skill name.
- No private project names in fixtures. Use neutral placeholders.

## Review Focus

1. **An escaped pipe `\|` inside a table cell** (the design doc's own AC8 has one). The row must not split there. Test in Task 1.
2. **CRLF line endings** (a spec saved on Windows or by some editors). Results must match the LF version. Test in Task 1.
3. **A criteria-like heading inside a fenced code block**, such as a design doc quoting a SPEC template. Headings inside ``` or ~~~ fences are ignored. Test in Task 1.
4. **A hook event for a file that no longer exists or can't be read.** The hook must not crash or go silent; Claude sees `spec-check did not run: <reason>`. Test in Task 3.
5. **A file path with spaces in the hook event.** It must be quoted end to end. Test in Task 3.

---

### Task 1: Checker core

**Files:**
- Create: `lib/spec-check.ts`
- Test: `tests/spec-check.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SpecKind = "deepen" | "design";
  export type GapCode = "no-criteria" | "empty-check" | "no-anchor";
  export interface Gap { code: GapCode; goalId: string | null; message: string }
  export interface SpecReport { skippedReason: string | null; gaps: Gap[] }
  export const ANCHOR_PATTERNS: readonly { name: string; pattern: RegExp }[];
  export function classifySpec(path: string): SpecKind | null;
  export function hasAnchor(text: string): boolean;
  export function checkSpec(text: string, kind: SpecKind, label: string): SpecReport;
  ```

- [ ] **Step 1: Write failing tests** in `tests/spec-check.test.ts`, with these `describe` blocks so `-t` filters match the spec's AC1/AC2 commands:

  `describe("classifySpec")`
  - `/x/SPEC.md` → `"deepen"`; `/x/docs/superpowers/specs/2026-01-01-foo-design.md` → `"design"`; `/x/docs/superpowers/specs/notes.md` → `null`; `/x/README.md` → `null`.

  `describe("hasAnchor")`: one `true` case per anchor type, and vague cases `false`.
  - true: `` `bun test -t R1` ``; `≥ 1 row`; `at least 2 of 3 runs`; `exits 0`; `HTTP 403`; `under 200ms`; `5%`; `tests/foo.test.ts passes`; `README.md updated`.
  - false: `verify it works`; `looks good`; `fast enough`; `Produces analysis with too-wide flags`.

  `describe("deepen")` (AC1)
  - A Requirements table with rows R1 (Check `` `bun test -t R1` ``), R2 (empty Check), R3 (Check `verify it works`) → gaps exactly `[{code:"empty-check", goalId:"R2"}, {code:"no-anchor", goalId:"R3"}]` (match on `code` and `goalId`).
  - A no-anchor message quotes the goal and names the anchor types: it contains `"verify it works"` and `no command, number, status code, or file`.
  - A Check cell of 70 characters is quoted truncated to 60 characters plus `…`.
  - `SPEC.md` text with no `## Requirements` heading → `skippedReason` is non-null and `gaps` is `[]`.
  - Review Focus 1: a row whose Check is `` `jq '[.a[] \| select(.b)] \| length'` returns 1 `` → no gap, and the goal ID is still `R1`.

  `describe("design")` (AC2)
  - No criteria heading → one gap, `no-criteria`.
  - `## Acceptance criteria` followed by only a paragraph (no items) → `no-criteria`.
  - `## How we'll know it worked` with items `- exits 0` and `- users are happy` → one `no-anchor` gap, for the second item.
  - `## Facts verified` (items, no anchors) followed by `## Success criteria` with `- \`bun test\` passes` → no gaps (`verified` does not match).
  - Table header row, separator row, and a lead-in line `Steps:` under the criteria heading are not goals.
  - Items under a deeper subheading inside the criteria section count; items after the next same-level heading do not.
  - Review Focus 2: the same deepen and design fixtures with `\r\n` give identical reports to the `\n` versions.
  - Review Focus 3: a `## Acceptance criteria` heading inside a ```` ``` ```` fence is ignored (→ `no-criteria` when it is the only one).

- [ ] **Step 2: Run tests and confirm they fail**

  Run: `bun test tests/spec-check.test.ts`
  Expected: FAIL, `Cannot find module '../lib/spec-check.ts'`.

- [ ] **Step 3: Implement `lib/spec-check.ts`.**
  - Normalize `\r\n` to `\n` first. Strip fenced blocks (```` ``` ```` or `~~~`, matched by fence character and at least the opening length) before finding headings.
  - Heading keywords for `design`: one regex, case-insensitive, word-bounded: `success`, `acceptance`, `criteria`, `verification`, `done when`, `how we['’]ll know`. Use the first matching heading.
  - Split table rows on `|` not preceded by `\`. The goal ID is the first cell; the Check is the last non-empty-trailing cell.
  - `ANCHOR_PATTERNS` holds the five anchor types from the spec as named regexes. `hasAnchor` is `ANCHOR_PATTERNS.some(...)`. The no-anchor message text is built from the pattern names, so the list stays in one place.
  - The `label` argument prefixes every message (e.g. `SPEC.md R3: …`, `foo-design.md: …`).

- [ ] **Step 4: Run tests and confirm they pass**

  Run: `bun test tests/spec-check.test.ts && bunx tsc --noEmit`
  Expected: all pass, no type errors.

- [ ] **Step 5: Commit** — `git add lib/spec-check.ts tests/spec-check.test.ts && git commit -m "Add spec checker core"`

---

### Task 2: Command (`bin/spec-check.ts`)

**Files:**
- Create: `bin/spec-check.ts`
- Test: `tests/spec-check-cli.test.ts`

**Interfaces:**
- Consumes: `classifySpec`, `checkSpec` from Task 1.
- Produces (used by Task 3), from the shell:
  - `bun bin/spec-check.ts <path>...` → stdout: one `path: message` line per gap, sorted by path. Exit 0 if no gaps, 1 if any gap, 2 on bad arguments or an unreadable path (the reason goes to stderr). Skipped files print `path: skipped (<reason>)` and don't affect the exit code.
  - `bun bin/spec-check.ts --hook <path>` → if `<path>` isn't a spec kind: no output, exit 0. If gaps: one line of JSON `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"spec-check found N gap(s) in <path>:\n<lines>"}}`, exit 0. If clean or skipped: no output, exit 0. If unreadable: the same JSON shape with `additionalContext` `spec-check did not run: <reason>`, exit 0. On stderr, always one line `verdict=<clean|gaps|skipped|ignored|error> gap_count=<n>` for the hook to log.

- [ ] **Step 1: Write failing tests** in `tests/spec-check-cli.test.ts`, using `spawnSync("bun", [CLI, ...])` against files in a `mkdtempSync` folder (the pattern in `tests/setup-safety.test.ts`):
  - Clean `SPEC.md` → exit 0, empty stdout.
  - `SPEC.md` with one vague row → exit 1, stdout has one line starting with the file path and containing `R1`.
  - A folder holding a clean `SPEC.md` and a `docs/superpowers/specs/x-design.md` with no criteria → exit 1, exactly one line, for the design file. A non-spec `notes.md` in the same folder is not reported.
  - Two runs over the same folder give byte-identical stdout (sorted output).
  - Missing path → exit 2, stderr names the path.
  - `--hook` on a vague `SPEC.md` → exit 0; stdout parses as JSON; `.hookSpecificOutput.hookEventName === "PostToolUse"`; `additionalContext` contains `R1`; stderr contains `verdict=gaps gap_count=1`.
  - `--hook` on `src/foo.ts` → exit 0, empty stdout, stderr `verdict=ignored`.
  - `--hook` on a missing `SPEC.md` → exit 0, `additionalContext` starts with `spec-check did not run:`, stderr `verdict=error`.

- [ ] **Step 2: Run and confirm failure** — `bun test tests/spec-check-cli.test.ts` → FAIL (CLI file missing).

- [ ] **Step 3: Implement `bin/spec-check.ts`** with a `#!/usr/bin/env bun` line and a header comment matching `bin/workflow-stats.ts`. Use `node:util` `parseArgs`. Walk folders recursively, skipping `node_modules` and `.git`, and sort the paths. All file I/O lives here, not in `lib/`.

- [ ] **Step 4: Run tests** — `bun test tests/spec-check-cli.test.ts tests/spec-check.test.ts && bunx tsc --noEmit` → all pass.

- [ ] **Step 5: Verify the spec's AC3 and AC4 against real files**
  - `bun bin/spec-check.ts ~/repos/.github/SPEC.md; echo "exit=$?"` → no gap lines, `exit=0` (AC3).
  - `bun bin/spec-check.ts docs/superpowers/specs/ | grep no-criteria` → exactly the 5 files in the spec's "Known gaps today" list (AC4). The overall exit code is 1.
  - `bun bin/spec-check.ts docs/superpowers/specs/2026-12-11-spec-validator-design.md; echo "exit=$?"` → `exit=0` (the design doc passes its own rule).
  - If any of these fails, fix the checker (adding a Task 1 test for the case) before moving on.

- [ ] **Step 6: Commit** — `git add bin/spec-check.ts tests/spec-check-cli.test.ts && git commit -m "Add spec-check command"`

---

### Task 3: Hook (`hooks/spec-check.sh`)

**Files:**
- Create: `hooks/spec-check.sh` (executable)
- Test: `tests/hooks/spec-check.test.sh`

**Interfaces:**
- Consumes: `bun bin/spec-check.ts --hook <path>` contract from Task 2; `hook_disabled`, `hook_read_input`, `hook_input_field`, `hook_log_jsonl` from `hooks/lib/hook-runtime.sh`; `require_cmd`, `warn_degraded` from `hooks/lib/preflight.sh`.
- Produces: a `PostToolUse` hook command path for Task 4: `$HOME/.claude/hooks/spec-check.sh`.

- [ ] **Step 1: Write failing tests** in `tests/hooks/spec-check.test.sh`, copying the harness shape of `tests/hooks/rules-shadow.test.sh` (`set -u`, temp dir, `trap`, `assert_eq`, PASS/FAIL counters, exit 1 on any failure). Export `SPEC_CHECK_LOG_DIR="$TMP/logs"` and `HOOK_SENTINEL_DIR="$TMP/sentinels"`. Cases:
  - **AC5:** a Write event for `$TMP/a/SPEC.md` holding one vague row → exit 0; stdout `jq -r .hookSpecificOutput.additionalContext` contains `R1`; the last log line has `verdict` `gaps` and `gap_count` `1`, and does not contain the row text.
  - **AC5:** a Write event for `$TMP/src/foo.ts` → exit 0, empty stdout, no log line written.
  - An Edit event with a clean `SPEC.md` → exit 0, empty stdout, log `verdict` `clean`.
  - **AC6:** run with `PATH` set to a temp folder holding only links to `jq`, `cat`, `dirname`, `readlink`, `mkdir`, `wc`, `tr`, `tail`, `date` (no `bun`) → exit 0; `additionalContext` contains `spec-check did not run: bun not found`; log `verdict` `degraded`.
  - **AC7:** `touch "$HOOK_SENTINEL_DIR/DISABLE_SPEC_CHECK"` → exit 0, empty stdout, no log line. Remove the sentinel afterwards.
  - Review Focus 4: a Write event for a `SPEC.md` path that doesn't exist → exit 0, `additionalContext` starts with `spec-check did not run:`, log `verdict` `error`.
  - Review Focus 5: a vague `SPEC.md` under `$TMP/with space/` → same result as the AC5 vague case.
  - Empty stdin → exit 0, no output.

- [ ] **Step 2: Run and confirm failure** — `bash tests/hooks/spec-check.test.sh` → FAIL (hook missing).

- [ ] **Step 3: Implement `hooks/spec-check.sh`** following `hooks/rules-shadow.sh`'s prelude: resolve `HOOK_DIR` with `readlink -f`, source `lib/hook-runtime.sh`, then in order: kill switch → read input (exit 0 on empty) → `require_cmd jq` (degrade silently with `warn_degraded`, exit 0) → read `.tool_input.file_path` → `require_cmd bun` (on failure, print the `bun not found` JSON, log `degraded`, exit 0) → run `bun "$HOOK_DIR/../bin/spec-check.ts" --hook "$path"`, passing stdout through and parsing the stderr `verdict=… gap_count=…` line → log `{ts, path, verdict, gap_count}` with `jq -nc`, except when the verdict is `ignored` → exit 0. Path filtering happens in the TypeScript command, so the file-kind table lives in one place (decision: always call bun; the design left this to the builder).

- [ ] **Step 4: Run tests and lint** — `bash tests/hooks/spec-check.test.sh && shellcheck hooks/spec-check.sh` → all PASS, no shellcheck output.

- [ ] **Step 5: Confirm link-config picks it up** — `fish bin/link-config.fish --source . --home "$TMPDIR/lc-home" && test -L "$TMPDIR/lc-home/hooks/spec-check.sh" && echo linked` → `linked`.

- [ ] **Step 6: Commit** — `git add hooks/spec-check.sh tests/hooks/spec-check.test.sh && git commit -m "Add spec-check PostToolUse hook"`

---

### Task 4: Registration and docs

**Files:**
- Create: `bin/setup-spec-check.fish`
- Test: `tests/setup-spec-check.test.ts`
- Modify: `README.md` (the hooks table near line 107, and one line after the `setup-safety` paragraph near line 100)

**Interfaces:**
- Consumes: hook path `$HOME/.claude/hooks/spec-check.sh` from Task 3.
- Produces: `fish bin/setup-spec-check.fish`, honoring `FIRST_RUN_SETTINGS_PATH`.

- [ ] **Step 1: Write failing tests** in `tests/setup-spec-check.test.ts`, reusing the throwaway-HOME pattern from `tests/setup-safety.test.ts` (fake executable `~/.claude/hooks/spec-check.sh`):
  - **AC8:** run twice → `.hooks.PostToolUse` has exactly 1 entry whose hooks include the spec-check command, with matcher `Write|Edit|MultiEdit`; the second run prints `already registered` and doesn't create a `.bak` file.
  - Existing `PostToolUse` entries and all other keys are kept unchanged.
  - Malformed settings JSON → exit 1, and the file is byte-identical afterwards.
  - Missing hook link → exit 2 with a message telling the user to run `fish install.fish` first.

- [ ] **Step 2: Run and confirm failure** — `bun test tests/setup-spec-check.test.ts` → FAIL.

- [ ] **Step 3: Implement `bin/setup-spec-check.fish`** by following `bin/setup-safety.fish`'s structure, minus the template and sandbox parts: `jq` preflight, hook-executable preflight, valid-object check, merge in memory and `cmp` before writing, timestamped backup, atomic `mv`, read back to confirm registration. Entry shape: `{matcher: "Write|Edit|MultiEdit", hooks: [{type: "command", command: $hook, timeout: 10}]}`.

- [ ] **Step 4: Run tests** — `bun test tests/setup-spec-check.test.ts` → PASS.

- [ ] **Step 5: Update `README.md`**: add a hooks-table row for `hooks/spec-check.sh` (what it warns about, that it never blocks, the `DISABLE_SPEC_CHECK` off switch) and one sentence with both setup and on-demand commands: `fish bin/setup-spec-check.fish` and `bun ~/.claude-config-release/bin/spec-check.ts <file-or-folder>`. Verify: `grep -c "spec-check" README.md` ≥ 2.

- [ ] **Step 6: Commit** — `git add bin/setup-spec-check.fish tests/setup-spec-check.test.ts README.md && git commit -m "Add spec-check registration script and docs"`

---

### Task 5: Full verification and PR

- [ ] **Step 1: AC10** — `bun run typecheck && bun test tests/ && for t in tests/hooks/*.test.sh; do bash "$t" || echo "FAILED $t"; done && shellcheck hooks/spec-check.sh && fish validate.fish` → all exit 0, no `FAILED` lines.
- [ ] **Step 2: Push and open the PR** with the repo body format: one AS A / I WANT TO / SO THAT story, an `**ACCEPTANCE CRITERIA**` label with AC1–AC10 as one-line bullets, and a `## Test Plan` listing each AC's command. Mark AC9 **post-merge** with the reason (the linked hook resolves to the release copy, which only updates from `main`). Body via `--body-file`.
- [ ] **Step 3: Check CI** — `gh pr checks <n> -R chriscantu/leadership-toolkit` → all checks pass, including `acceptance-criteria`.
- [ ] **Step 4 (post-merge, AC9):** after the release copy updates, run `fish bin/setup-spec-check.fish`, then in a scratch repo ask Claude to write a `SPEC.md` with one vague check. Pass when `tail -1 ~/.claude/logs/spec-check.log | jq -r .verdict` prints `gaps` and Claude's reply mentions the gap. Post the result on the PR.
- [ ] **Step 5 (post-merge follow-up):** sort the anchor-free items from `bun ~/.claude-config-release/bin/spec-check.ts docs/superpowers/specs/` into "truly vague" and "false alarm". If more than a third are false alarms, open an issue to tune `ANCHOR_PATTERNS`.
