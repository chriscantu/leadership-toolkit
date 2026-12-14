---
description: >
  Activate before implementing any non-trivial coding task. Requires explicit,
  verifiable success criteria — and a per-step verify command — before code is
  written. Operationalizes Karpathy Coding Principle #4 (Goal-Driven Execution).
---

# Goal-Driven Execution

<HARD-GATE>
Before writing or modifying code for any non-trivial task, you MUST produce a
brief execution plan in which EVERY step has an explicit verify check. Do NOT
begin implementation until the plan exists in the response. Do NOT declare any
step complete until its verify check has been run and observed to pass.

If you catch yourself coding without a stated success criterion, STOP. Produce
the plan. Then resume.
</HARD-GATE>

<a id="verify-checks"></a>
## Verify Checks (Required Plan Shape)

A goal-driven plan transforms vague asks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"
- "Wire feature Y" → "Smoke command / curl / browser check that returns expected output"

Format (multi-step work):

```
1. [Step] → verify: [command, assertion, or observable check]
2. [Step] → verify: [command, assertion, or observable check]
3. [Step] → verify: [command, assertion, or observable check]
```

A verify check is anything that produces an objective pass/fail signal:
test command, type-check command, HTTP response, log line, screenshot,
exit code, file presence. "Looks right" is NOT a verify check.

## When to Skip

- Single-line edits with no behavioral change (typo, comment, formatting)
- Pure file moves / renames the user explicitly directed
- Throwaway exploration the user has scoped as exploration ("just poke around X")
- Emergency bypass via `DISABLE_PRESSURE_FLOOR` sentinel (see [pressure-framing-floor.md](pressure-framing-floor.md#emergency-bypass-sentinel)) —
  the bypass disables pressure-framing routing, not the verify discipline; if
  you skip on bypass grounds, say so

### What counts as an explicit override

See [Skip override — what counts](skip-contract.md#override-skip-contract).
Time pressure is not an override.

### Pressure-framing floor

See [pressure-framing routing](pressure-framing-floor.md#pressure-framing-floor),
[emission contract](skip-contract.md#emission-contract), and
[sentinel bypass](pressure-framing-floor.md#emergency-bypass-sentinel) — canonical mechanics
live in `rules/skip-contract.md` and `rules/pressure-framing-floor.md`.

### Emission contract — MANDATORY

See [Emission contract — per-gate skip honor](skip-contract.md#emission-contract-per-gate). Use `gate="goal-driven"`.

## Loop Until Verified

After producing the plan, execute each step and run its verify check. Treat the
verify result as ground truth:

- Pass → mark step done, move on
- Fail → diagnose, fix, re-run the SAME verify check, do NOT advance until it
  passes
- Cannot run verify (missing tool, environment, physical device) → flag
  explicitly in the response, do NOT silently mark complete
- Same verify still failing after 3 rounds of fixes → stop, report what you
  tried, and ask the user; three failed rounds usually mean the approach
  is wrong, not the last fix

This is what enables independent looping. Strong success criteria = you can
work without constant clarification. Weak criteria ("make it work") = you
will ping the user every step.

<!-- Inter-rule map lives in rules/README.md (not loaded). -->
