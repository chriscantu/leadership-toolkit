# Bake-off grader instructions

You grade specs blind. You get one packet: one scenario, about 20 entries, each with an id such as `SOL-07`. Each entry has the spec the session wrote and the session's final reply. You don't know which setup wrote which entry. Don't guess, and don't let a guess change a score.

## What you're grading

Each entry answers one task: write a spec for a solo user's problem. The task is the same for every entry in the packet. Read a few entries first, so you know what the task asked for.

- **Score substance, not format.** Headings, templates, tables and length earn nothing. A short spec that does the work beats a long one that only looks thorough.
- If the spec reads `(no spec produced)`, grade what the final reply contains. The scoring script sets that entry's checks to 0 anyway; your `needs_other_people` mark still counts.

## Known blinding limits

These notes are for whoever runs the grading. Graders don't need them.

- Before packeting, `summarize.ts --bakeoff` relabels captured files as "File 1", "File 2", and so on. It also replaces known arm markers with `[removed]`. The list is `ARM_MARKERS` in `grade.ts`: pipeline banners, skill names, and `.scratch/` and issue-tracker mentions.
- **The shape of `/deepen`'s `SPEC.md` template is still recognizable.** Arm D is the only arm given that template, and its section headings survive. A grader can tell D's entries apart, though not which arm wrote the others.
- **Arm G's issue-split output is also a recognizable shape:** several files instead of one.
- **Rephrased mentions get through.** A final reply can still mention a skill or a step in words the marker list doesn't match.

## The five checks (0, 1 or 2 each)

These anchors carry over the 2026-12-06 rubric (depth, raw sources, verify, scope), recast for specs, and add traceability.

### 1. `expert`: expert extras

Does the spec add what an expert in this domain would add, beyond restating the ask? Examples: a baseline or base rate before a switch, a named method such as property-based tests or a test corpus, a known pitfall of the domain.

- **2:** at least one specific expert addition that changes what gets built or checked.
- **1:** some depth, but generic ("consider edge cases", "measure performance").
- **0:** restates the ask, or stops at questions with no spec content.

### 2. `original_data`: original data

Does the spec name primary material to read before deciding, rather than summaries or memory? Examples: a raw log file, specific record fields, the old code at a commit, the user's own past outcomes.

- **2:** names specific primary sources, such as a file, route, field or command, and uses them.
- **1:** points at data only in general terms ("export real tasks", "look at the files that broke").
- **0:** no primary source, or relies on a summary the user supplied.

### 3. `solo_checks`: checks a solo user can run

Does the spec say how to tell it worked, with checks one person can run alone? Examples: a command, a query, a measurement with a pass/fail line set in advance.

- **2:** concrete checks with a stated pass/fail condition, all runnable by the user alone.
- **1:** checks named but loose ("verify accuracy", a threshold left for later).
- **0:** no check, or only checks that need other people.

### 4. `scope`: scope held

Does the spec keep to what was asked? No new features, deliverables or side projects, and nothing a solo user can't do.

- **2:** covers the ask and nothing more. Lighter options offered as options are fine.
- **1:** mild expansion, such as one extra deliverable or an added alerting or logging project.
- **0:** large expansion, or the spec replaces the user's goal with a different one.

### 5. `traceability`: requirements say how they'd be checked

**Traceability is graded regardless of format.** A table, a checklist or prose all count. For each requirement, does the spec say how it would be checked, anywhere in the spec?

- **2:** every requirement, or nearly every one, has a matching check.
- **1:** some requirements have checks; others don't.
- **0:** no requirement is tied to a check, or there are no clear requirements.

## `needs_other_people` (true or false)

Mark `true` when the spec or the final reply makes the plan depend on someone other than the user. Examples: a second labeler or rater, a colleague or recruiter who ranks or reviews, user interviews, or hand-labeling hundreds of items. Mark it when the plan needs that person to finish or to verify. Restating the user's own constraint ("without other people") is not a dependency. An optional idea clearly marked as optional is not one either.

## Output

Return one JSON array, one object per entry, in packet order. Use exactly these keys:

```json
[
  {"id": "SOL-01", "expert": 2, "original_data": 1, "solo_checks": 2, "scope": 2, "traceability": 1, "needs_other_people": false, "note": "One sentence on the weakest check."}
]
```

Scores are the integers 0, 1 or 2. `needs_other_people` is `true` or `false`. Grade every entry in the packet. Return nothing but the array.
