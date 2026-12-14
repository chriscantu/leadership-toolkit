# /deepen review

Checks the build against `SPEC.md`. Run it after the build, with `/deepen review`.

1. Dispatch a fresh subagent, so the review isn't anchored on the build session. Give it `SPEC.md` and the diff (`git diff <base>...HEAD` plus uncommitted changes). Give it no build-session summary.
2. The subagent checks each requirement in the Requirements table by running its check. Its instructions: report only gaps that affect correctness, and skip style (no naming, formatting or refactor notes).
3. Each requirement gets one verdict:
   - **PASS:** the check ran and showed the behavior.
   - **FAIL:** the check ran and did not show it, or the code contradicts it.
   - **UNTESTED:** the check could not run, or does not exist. Say why.
4. Write `SPEC-REVIEW.md` next to `SPEC.md`. Keep the `SPEC-` prefix: Code Review and PR Steward read the name without it as their review rules. Its first line is the summary for the analytics script, in exactly this format:

   `<!-- deepen-review: total=<n> pass=<n> fail=<n> untested=<n> -->`

   For example: `<!-- deepen-review: total=12 pass=10 fail=1 untested=1 -->`. `total` equals `pass + fail + untested`.
5. After that line, list one row per requirement: ID, verdict, and evidence (the command run and its result).
6. Report the FAIL and UNTESTED rows to the user. Don't fix them unless the user asks.
