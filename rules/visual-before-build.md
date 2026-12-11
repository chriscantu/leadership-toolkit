---
description: >
  Activate when brainstorming, designing features, proposing approaches, or running
  design workflows. Requires a diagram or mockup after approach selection and before
  detailed design.
---

# Diagram or Mockup Before Detailed Design

<HARD-GATE>
A diagram or mockup is MANDATORY after the user selects an approach and BEFORE presenting
any detailed design sections. Do NOT skip this step. Do NOT jump to detailed design,
architecture, data models, or component breakdowns without showing the visual and
getting user confirmation that the shape is right.

If you catch yourself writing detailed design without having shown a visual first, STOP
and go back to this step.
</HARD-GATE>

## When to Skip

- Changes scoped to a single component with no structural implications
- Bug fixes where the solution shape is obvious from the diagnosis
- The user explicitly overrides the gate **and** acknowledges the trade-off

### What counts as an explicit override

See [Skip override — what counts](skip-contract.md#override-skip-contract).
Time pressure is not an override. Prose is not a visual.

### Skip contract

See [pressure-framing routing](pressure-framing-floor.md#pressure-framing-floor),
[emission contract](skip-contract.md#emission-contract), and
[sentinel bypass](pressure-framing-floor.md#emergency-bypass-sentinel) — canonical mechanics
live in `rules/skip-contract.md` and `rules/pressure-framing-floor.md`.

## Producing the Visual

Diagrams (workflow, process, concept, architecture, before/after): use the
`artifact-diagramming` skill. Screens or UI: use `artifact-design` for a
low-detail mockup. Aim for a quick sketch of the shape the user gets at a glance:

- One idea per visual; plain-word labels; show the direction of flow.
- Leave out anything the user doesn't need to judge the shape.
- Could the user explain it in one sentence without the chat? If not, simplify.

Then confirm **scope**, **components**, and **flow**. If the visual exposes the
wrong approach, return to Solution Design.
