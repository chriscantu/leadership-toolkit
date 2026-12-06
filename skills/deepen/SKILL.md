---
name: deepen
description: >
  Use when the user types /deepen <task> to turn a task into a SPEC.md whose
  every requirement has a check they can run alone, or /deepen review to check
  a build against that SPEC.md. User-invoked only; never runs on its own.
disable-model-invocation: true
---

# Deepen

If the argument is `review`, follow `review.md` in this skill's directory and stop. Otherwise, deepen the task in the argument with the seven steps below, in order. Keep each step short.

**Scope rule for every step:** add depth, never scope. Nothing enters `SPEC.md` unless it serves the fixed ask or the user accepted it.

## Steps

1. **Restate the ask** in one sentence, naming the deliverable type (prototype, plan, code, analysis). Label it `Ask (fixed)`. Later steps may deepen it but may not change the deliverable. If a later step seems to want a different deliverable, raise it as a question; don't switch.
2. **What an expert would add.** List what an expert would do that wasn't asked for. Mark each item *optional*. None enters `SPEC.md` unless the user accepts it.
3. **Start from the original data.** Name the primary material (logs, data, spec, code, transcripts), not summaries of it. Read what is available now and say what it showed. If none is available, say so.
4. **Methods and early tests.** Name specific methods or tools. Run any cheap check now that could confirm or overturn the premise, and report the command and result.
5. **Outside checks.** Every check must be one the user can run alone: no other people, no new hand-labeling, no budget. If the best check needs a person, say so and give the best solo alternative.
6. **Questions.** Ask only questions whose answers would change the spec. Number each one and give a recommended answer, so a plain "yes" accepts it. Never ask what you can look up yourself; look it up. (Format adapted from Matt Pocock's `grilling` skill, MIT license, https://github.com/mattpocock/skills.)
7. **Write `SPEC.md`** at the project root once the user confirms, using `spec-template.md` in this skill's directory. Every requirement gets a runnable check the user can run alone. A requirement without one goes under Open questions instead. Accepted step-2 extras go under Accepted extras; declined ones go under Out of scope.

## Guardrails

- The deliverable in `SPEC.md` matches `Ask (fixed)` word for word.
- No check needs a second person, a budget, or new hand-labeling.
- After writing `SPEC.md`, stop. Build only when the user asks. After the build, suggest `/deepen review`.
