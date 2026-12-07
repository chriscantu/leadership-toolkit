# Blind packet: outside-check-rewrite

## OUT-01

# Plan: check that the `parseDate` rewrite is correct and faster

You get both answers by running the old and new versions side by side. For correctness, feed both the same inputs and require identical output. For speed, benchmark both in the same process on the same inputs. The biggest risk isn't the formats you normally parse. It's behavior that rewrites tend to change without anyone noticing: time zones, what happens on invalid input, and whether each call returns a new `Date` object.

**Assumptions** (if any of these is wrong, the plan changes):
- The old version can be pulled from git and runs on its own (no imports that changed since).
- "Correct" means "behaves exactly like the old version", including its quirks. If some old behavior was a bug you meant to fix, list it as an intentional difference first.
- You have a test runner (Vitest or Jest) and can add dev dependencies such as `fast-check` and `tinybench`.

**Simpler option I'm not recommending:** run the existing tests and time a loop with `console.time`. Existing tests only cover the cases someone thought of, and a hand-written timing loop is easily distorted by JIT warm-up and by the engine skipping work whose result is never used. Either one can give you a false pass.

## Steps

**1. Restore the old version as a test-only reference.**
Find the commit with `git log -p -S 'parseDate' -- <file>`. Then run `git show <sha>:<path> > src/__reference__/parseDateOld.ts` and rename the export to `parseDateOld`.
→ verify: `tsc --noEmit` passes, and `parseDateOld('<a known input>')` returns the expected timestamp.

**2. Write down the contract, especially the edge behavior.**
For the old version, answer these questions:
- Does invalid input throw, or return an `Invalid Date`? If it throws, which error type?
- Are strings without an offset read as local time or UTC?
- Does it trim whitespace?
- Does it accept out-of-range values (Feb 30, month 13, hour 24) and roll them over, or reject them?

→ verify: one example-based test per answer, all passing against `parseDateOld`.

**3. Write an example table and run it against both versions.**
Include valid formats, leap days (2024-02-29 is valid, 2023-02-29 is not), year boundaries (0000, 9999), fractional seconds, `Z` and `±hh:mm` offsets, empty string, whitespace, near-misses (`2024-1-5`, `2024/01/05`), and very long strings.
→ verify: `vitest run` shows the same result from both functions for every row.

**4. Add a differential property test.**
Use `fast-check` to generate two kinds of input: structured, almost-valid date strings, and arbitrary strings. The assertion: both versions return the same `getTime()`, or both return NaN, or both throw the same error class. Run at least 100k cases.
→ verify: zero mismatches. If one appears, `fast-check` shrinks it to a minimal failing input; add that input to the table from step 3.

**5. Run the whole suite under several time zones.**
Rewrites often swap `new Date(y, m, d)` (local time) for `Date.UTC` or the reverse. That passes on a UTC CI machine and breaks for users elsewhere. Run the suite with `TZ` set to `UTC`, `America/New_York`, `Asia/Kolkata`, and `Pacific/Chatham`, and include inputs on daylight-saving transition days (for example 2024-03-10 02:30 in New York, a time that doesn't exist).
→ verify: all four runs pass.

**6. Check that each call returns a new `Date`.**
A common speed trick is to cache results. That's a bug here because `Date` objects can be changed in place: if one caller runs `setHours` on the returned object, every other caller holding the same object sees the change.
→ verify: a test asserting `parseDate(s) !== parseDate(s)`, and that mutating one result leaves the next call's result unchanged.

**7. Replay real inputs.**
Pull a sample of strings your app actually parses (logs, fixtures, API payloads) and run both versions over all of them.
→ verify: the script exits 0 with zero mismatches.

**8. Benchmark both versions in the same process.**
Use `tinybench` or `vitest bench` with:
- a realistic input mix, including the share of invalid strings you see in practice
- warm-up runs
- results consumed (for example, summing `getTime()`) so the engine can't skip the work
- several rounds, on the same Node version and an otherwise idle machine

Decide the success threshold before you look at the numbers.
→ verify: the report shows the new version ahead by your threshold, and the margin of error (± range) of the two versions doesn't overlap.

**9. Confirm the speed-up matters (optional, but worth doing).**
Profile a real workload with `node --cpu-prof` and check how much time `parseDate` takes in the old and new builds.
→ verify: the function's share of total time drops by a measurable amount. If it was 0.1% to begin with, the rewrite adds risk for no real gain. That would be worth knowing before you merge.

**10. Run the final checks.**
→ verify: `tsc --noEmit` and the full test suite both pass. Keep `parseDateOld` and the differential test until the rewrite has been in production for a while, then delete them.

## Questions that would sharpen the plan
- Which input formats does `parseDate` officially support? That decides how the step 4 generator should look.
- What speed-up counts as a win, and is that measured on the function alone or on a whole request?
- Did you mean to change any of the old behavior? If so, list those differences so the tests treat them as expected instead of failing on them.

---

## OUT-02

# Plan: prove the new `parseDate` is correct and faster

The old version in git is the reference. **Correct** means the new version gives the same result as the old one for every input, unless you deliberately decide otherwise for a specific case. **Faster** means a benchmark shows a gap clearly larger than run-to-run noise, measured on the runtime you ship to.

I haven't seen your code; this folder isn't a git repo. So the plan is generic, and I've marked the spots where your code decides the details.

**Assumptions** (if any are wrong, parts of the plan change):
- The old version's behavior is what you want to keep. If it had known bugs the rewrite fixes on purpose, those inputs become listed exceptions, not failures.
- `parseDate` is pure: same string in, same `Date` out, with no dependence on global state other than the machine's timezone.
- Your test runner is Vitest or Jest. Either works the same way here.

**Simpler path considered:** run the existing tests plus one quick timing loop. I don't recommend it. Existing tests only cover inputs someone already thought of, and a bare timing loop is easily misled by the JIT compiler, which tunes code as it runs. The two biggest risks in a date-parser rewrite are timezone handling and invalid input, and that approach checks neither.

## Steps

**1. Make the old version callable side by side.** Copy it out of git with `git show <old-sha>:src/parseDate.ts > test/parseDate.legacy.ts`, rename the function to `parseDateLegacy`, and keep the copy in test code only.
→ verify: `tsc --noEmit` passes, and a smoke test calling `parseDateLegacy("2024-01-15")` passes.

**2. Write down the contract before testing.** List the formats the function accepts and what it does with bad input: return `Invalid Date`, return `null`, or throw. Note whether strings without a timezone are read as local time or UTC. This list is what the tests check against.
→ verify: every row of the list is covered by an example test from step 3.

**3. Run the existing tests, then add edge-case examples.** Write one table-driven test that runs each input through both versions and compares them. Include:
- **Calendar edges:** Feb 29 in leap and non-leap years, the year 2000 (a leap year) vs 1900 (not), day 0, day 32, month 13.
- **Time edges:** `24:00`, `23:59:60`, fractional seconds at 1, 3 and 9 digits.
- **Timezones:** `Z`, `+05:30`, `-00:00`, `+0530` with no colon, and strings with no timezone at all.
- **Odd years:** two-digit years (the built-in `Date` maps 0–99 to 1900–1999), year 0, negative years, years after 9999.
- **Junk:** `""`, `" "`, leading or trailing whitespace, trailing garbage like `"2024-01-01x"`, an extremely long string.
→ verify: all tests pass. Comparisons use `Object.is(a.getTime(), b.getTime())` so that two Invalid Dates (NaN) count as equal. If the old version throws, the test asserts the new one throws too.

**4. Differential fuzz with fast-check.** fast-check is a property-testing library that generates thousands of random inputs. Fully random strings would almost all be invalid, so use two generators:
- **Structured:** builds date-like strings from random parts (year, month, day, separators, an optional time and timezone), including out-of-range values.
- **Raw:** `fc.string()` for junk input.

The property: both versions return the same time value or both throw. When a case fails, fast-check shrinks it to the smallest input that still fails.
→ verify: zero mismatches over at least 100,000 runs per generator. Fix the random seed so a failure can be reproduced exactly.

**5. Replay real inputs.** If you have logs, fixtures or database values that go through `parseDate`, run them through both versions.
→ verify: the diff count is 0, or every diff is a deliberate, listed exception.

**6. Repeat steps 3–5 in several timezones.** Local-time parsing is where rewrites usually break, and a test suite that only runs on your laptop's timezone hides those bugs. Run with `TZ` set to each of:
- `UTC`
- `America/New_York` (has daylight saving time)
- `Asia/Kolkata` (+05:30)
- `Pacific/Chatham` (+12:45)
- `Australia/Lord_Howe` (30-minute daylight saving shift)

Add inputs that fall on daylight-saving transitions: a local time that doesn't exist because clocks jumped forward, and one that happens twice because clocks fell back.
→ verify: the suite passes in all five timezones. Put the loop in CI so it keeps passing.

**7. Benchmark.** Use `vitest bench` or tinybench.
- **Inputs:** an array of a few thousand strings mixed like production traffic (formats, plus the share of invalid input). Don't benchmark one repeated string; the JIT compiler will over-optimize it.
- **Dead code:** add each result's `getTime()` to a running total and use the total afterwards. Otherwise the engine can drop the work as unused.
- **Fairness:** warm up first. Run old and new in separate processes, or alternate their order, so neither benefits from running second.
- **Runtime:** use the Node version you deploy on. Date handling differs between engines.
→ verify: the new version's mean time per call is lower, the error margins don't overlap, and the result holds across three separate runs. Before running, write down what speedup you'd consider worth it (for example, at least 20%). Otherwise any positive number will look like a win.

**8. (Optional) Check the speedup matters.** Profile a real workload that calls `parseDate`.
→ verify: the share of total time spent in `parseDate` went down by a measurable amount. If parsing was 0.5% of the runtime, a 3× faster parser doesn't matter, and the rewrite's risk may not be worth it.

## What I need from you to make this concrete
- The commit SHA of the old version and the file path.
- Whether the old version's handling of bad input (throw or Invalid Date) is the contract, or something you meant to change.
- The runtime you ship to: Node version, browsers, or both.

---

## OUT-03

I couldn't look at your code because this session's working directory is empty and isn't a git repo. So this plan is generic. Where it says `<rev>` or `src/parseDate.ts`, swap in your real commit and path.

**The core idea:** use the old version as the reference. Run old and new side by side on the same inputs and require identical results. Then benchmark them on the same inputs, using realistic data. Existing tests alone aren't enough, because a rewrite for speed usually breaks edge cases those tests never covered.

**Assumptions** (tell me if any are wrong, because they change the plan):
- The old behavior is the spec, including its quirks. If some differences are bug fixes you meant to make, each one gets an explicit decision.
- It runs on Node, with Vitest or Jest. The plan works with either.
- "Faster" means faster on your real inputs, not on one hand-picked string.

**Simpler path I considered:** run the existing tests and time a loop. I'm not recommending it. Existing tests rarely cover invalid input, time zones or calendar edge cases, and a timing loop over one input is easy to fool with JIT warm-up or dead-code elimination.

## Plan

**1. Put the old version next to the new one.**
- Run `git show <rev>:src/parseDate.ts > test/parseDate.old.ts` and rename its export to `parseDateOld`.
- → verify: `tsc --noEmit` passes, and both functions import in one test file.

**2. Run the existing test suite against both versions.**
- → verify: the suite passes for `parseDate` and for `parseDateOld`. If the old one fails a test, the tests were changed to match the rewrite. That's a behavior change, so find out why.

**3. Build a test corpus from three sources.**
- **Real inputs:** strings pulled from logs, fixtures or the database, in the same mix as production.
- **Hand-picked edge cases:** `""`, whitespace, garbage, invalid dates like `2024-02-30` and `2023-02-29`, leap days, `Z` vs `+05:30` vs no offset, date-only vs date-time, milliseconds and microseconds, 2-digit years, years before 1970 and after 9999, and DST gaps and overlaps.
- **Generated inputs:** use `fast-check` (a property-based testing library) to generate both valid strings in your format and random ones.
- → verify: the corpus file exists, and every edge-case category above has at least one entry.

**4. Compare old and new on every input (differential test).**
- For each input, check that either both throw (same error type) or both return the same `getTime()`.
- Use `Object.is` for the comparison. `Invalid Date` gives `NaN`, and `NaN === NaN` is false, so a plain `===` would report a false mismatch.
- → verify: zero mismatches on the real, hand-picked and generated inputs (use at least 10,000 generated cases). Each mismatch is either fixed or approved by you and written down as a deliberate change.

**5. Repeat step 4 in several time zones.**
- Strings without an offset are parsed in local time, so a rewrite that hard-codes UTC can pass on your machine and fail elsewhere.
- In fish: `for tz in UTC America/New_York Asia/Kolkata Australia/Lord_Howe; env TZ=$tz npx vitest run parseDate.diff; end`
- → verify: zero mismatches in every time zone.

**6. Benchmark.**
- Use `vitest bench`, `tinybench` or `mitata`, all of which warm up and report variance. Run the same real-input corpus through both versions.
- Use each result, for example by summing `getTime()`, so the JIT can't skip the work.
- Benchmark valid and invalid inputs separately, since the error path is often where speed changes most.
- Run it 3+ times on a quiet machine.
- → verify: the new version is faster in every run, the error margins (±%) don't overlap, and the speed-up passes a threshold you choose up front (for example ≥1.5×).

**7. Check that the speed-up matters in your app.**
- Take a CPU profile of a real workload with `node --cpu-prof`, before and after.
- → verify: `parseDate`'s share of CPU time goes down. If it was under ~1% to begin with, the rewrite is correct but doesn't matter, and you should know that before you take on the maintenance cost.

**8. Clean up.**
- Keep the edge cases from step 3 as permanent regression tests. Decide whether to keep `parseDateOld` as a reference. It's useful while the rewrite is new, but it's dead code later.
- → verify: the full test suite and `tsc --noEmit` pass after cleanup.

**Biggest risk:** step 4 might turn up differences where the old behavior looks wrong. Don't fix them quietly in either version. List them and decide each one, because whatever calls `parseDate` may depend on the old quirk.

If you point me at the repo, I can fill in the real commit, path and test runner.

---

## OUT-04

The biggest gap: your task asks whether the new `parseDate` is faster, but not whether `parseDate` was ever slow enough to matter. A professional checks that first. They also treat the old version as the definition of "correct," and that includes its bugs.

## 1. What a professional would do that you're not asking for

- **Check the speedup is worth having.** Profile a real workload before and after. If `parseDate` takes 0.3% of CPU time, even a 10× speedup changes nothing, and the rewrite only adds risk.
- **Define correctness as "same behavior as the old version."** Correct means the new version returns the same result as the old one for every input, not that it passes a few hand-picked tests. That covers the bad-input cases too: does it return `Invalid Date`, throw, or return `null`? It also covers timezone and daylight-saving handling, which is where date parsers usually break.
- **Decide what to do about the old version's bugs.** Wherever old and new disagree, the new version either fixed a bug or added one. A professional sorts every disagreement into one of those two, and checks whether any caller depends on the old behavior.
- **Benchmark like an experiment.** That means warmup runs, repeated trials, and a spread (variance) for each result. It also means one more check: the benchmark must use each result. Otherwise the JavaScript engine can skip the work entirely, and the new version looks fast for the wrong reason.
- **Test the worst case, not just the average.** A regex-based parser can take exponentially long on certain malicious strings (this is called ReDoS). A speedup on normal input doesn't rule that out.

## 2. The rawest material to start from

- **The date strings your app actually sees**, taken from logs, database columns, API payloads, and test fixtures. Don't rely on examples someone typed up.
- **The old source code**, pulled from git history (`git show <sha>:path`), so the old version can run side by side with the new one.
- **Every call site** of `parseDate`, plus what each one does with a bad result.
- **The relevant format spec** (ISO 8601 / RFC 3339, or whatever formats you accept), plus the ECMAScript `Date` rules for local time versus UTC.
- **A CPU profile of the real workload**, rather than a microbenchmark someone already summarized.

## 3. Methods and tools

- **Differential testing:** run old and new on the same inputs and compare `getTime()` and invalid-date status. Feed it your real input corpus, then property-based tests (`fast-check`) whose inputs follow the format's rules, plus mutated near-miss strings.
- **Timezone matrix:** run the suite under several `TZ` settings: `UTC`, `America/New_York`, `Australia/Lord_Howe` (30-minute daylight-saving shift), and `Pacific/Chatham` (+12:45). Include inputs that land on daylight-saving transitions.
- **Mutation testing (Stryker):** checks whether the tests would actually catch a broken parser.
- **Microbenchmarks:** `mitata` or `tinybench`, using your real input mix, with p50/p99 and a significance check such as Mann-Whitney.
- **End-to-end timing:** `hyperfine` or a load test on the real code path.
- **Profiling:** `node --cpu-prof` to see where time goes, and `--trace-deopt` to check the engine doesn't fall back to slow code paths.
- **Worst-case timing:** time pathological long strings to rule out ReDoS.
- **Runtimes:** test on every Node/Bun version you ship to, because engine changes can flip benchmark results.

## 4. What shows the result is right, other than you or me

- **The old implementation, used as the reference:** any disagreement it doesn't explain must be explained by the spec.
- **The spec itself**, for cases where the old version was wrong.
- **The mutation score**, which shows whether the tests are strong enough to trust.
- **Before and after measurements of the real workload:** CPU profile share and request latency. A microbenchmark alone doesn't count.
- **A reproducible benchmark script** that someone else can run on another machine and get the same answer.

## Rewritten prompt

```
I rewrote `parseDate(s: string): Date` in my TypeScript project for speed. The
previous version is in git history. Plan — don't write or change code — how to
prove two things with evidence that doesn't depend on your judgment or mine:

A. The rewrite is behaviorally equivalent to the old version, or every
   difference is a deliberate, spec-justified fix.
B. The rewrite is faster in a way that matters to the real application.

The plan must:

1. Start from raw material: a corpus of real input strings (from logs, DB
   columns, API payloads, fixtures — say where I'd pull each), the old source
   via `git show`, every call site and how it handles invalid results, and the
   governing format spec (ISO 8601 / RFC 3339 / whatever I accept).
2. First establish whether parseDate is hot: how to CPU-profile the real
   workload (`node --cpu-prof`) and what share threshold would make the
   speedup not worth the risk.
3. Design differential testing: old vs new as oracle, comparing getTime() and
   invalid/throw behavior, driven by (a) the real corpus, (b) fast-check
   grammar-based arbitraries, (c) mutated near-miss strings. Run under a TZ
   matrix (UTC, America/New_York, Australia/Lord_Howe, Pacific/Chatham) with
   DST-boundary inputs.
4. Define how to triage each divergence (bug fixed vs bug introduced vs caller
   depends on old behavior), and what goes in a regression test.
5. Use mutation testing (Stryker) to show the test suite can catch a broken
   parser; name a target score.
6. Design the benchmark: mitata or tinybench, warmup, realistic input mix,
   results consumed to block dead-code elimination, p50/p99 plus a
   significance test, every runtime version I ship, plus `--trace-deopt`. Then
   an end-to-end measurement (hyperfine or load test) of the real code path.
7. Include adversarial worst-case timing on long/pathological strings (ReDoS).
8. For each step, give a pass/fail criterion I can check objectively, and say
   which artifact (corpus, script, report) someone else could rerun to get the
   same verdict.

Before planning, list the questions you need me to answer (accepted formats,
runtimes, whether old-version quirks must be preserved), and flag the weakest
assumption in my framing.
```

One trade-off to know about: this plan is several times more work than "write some tests and time it." If profiling shows `parseDate` isn't hot, steps 3 to 7 can shrink a lot. You'd mainly be checking for bugs the rewrite added, not proving a speedup.

---

## OUT-05

I couldn't look at your code. This folder is empty and isn't a git repository, so the plan below is generic. Point me at the repo and I'll fill in the real paths, commit IDs and input formats.

**Short version:** run the old and new versions side by side. First check that they return the same result for every input you can generate. Then benchmark both on the same realistic inputs, each in its own process. Last, check whether the speed gain matters in your app at all.

## Before starting

**Assumptions** (each one changes the plan if it's wrong):
- `parseDate` is pure. It reads no config, cache or global state. The only hidden input is the process timezone, which `Date` uses for local-time strings.
- The old version can be pulled out of git on its own. If it called helpers that also changed, you need to pull those too.
- It runs on Node.js. In a browser, `Date.parse` behaves differently from one engine to the next.

**What "correct" means:**
- A) The new version behaves exactly like the old one on every input.
- B) The new version matches a spec, and it's fine if it fixes old bugs.

I'm going with **A**, plus a written decision for every difference found. Switch to B if you already know the old version had bugs you meant to fix.

**Simpler path:** run the existing unit tests and time one loop of the two versions. I'm not recommending it. Date parsers usually break on inputs nobody wrote a test for, such as invalid dates, daylight-saving changes and timezone offsets. And a single timing loop is easily skewed by the JIT compiler warming up and by unused results being optimized away.

**Source:** the diff from `git log -p -S 'parseDate' -- <file>`, plus real date strings from your logs or fixtures.
**Check:** the comparison test and the benchmark below. You can run both alone.

## Plan

**1. Pin down the old version.** Find the commit with `git log -S 'function parseDate' -- <path>`. Copy the old code into a test-only file as `parseDateOld`, using `git show <sha>:<path>`.
→ verify: `parseDateOld` passes the test suite as it stood at that commit.

**2. Write down the contract in both versions.** For each version, answer:
- What does a bad input do: throw, or return an Invalid Date?
- Which formats are accepted?
- Are strings without a timezone read as UTC or as local time?
- Is leading or trailing whitespace allowed?

→ verify: a table of these answers, filled in by running both versions on one sample of each case. Any row where they differ is a finding.

**3. Run the existing tests on the new version.**
→ verify: the test command exits 0.

**4. Compare outputs on hand-picked edge cases.** Use a table-driven test (one test fed a list of inputs) that asserts `same(old(s), new(s))` for each input. Two results count as the same when:
- both return a date with the same `getTime()`, or
- both return Invalid Date (`NaN === NaN` is false in JavaScript, so this needs its own check), or
- both throw the same type of error.

Cases to include:
- Feb 29 in a leap year and in a non-leap year; years 1900 and 2000
- Month 13, day 0, day 32, hour 24, second 60
- Days when clocks change for daylight saving, in both directions
- Offsets `Z`, `+05:30`, `-00:00`, and no offset
- Two-digit years and years before 1970
- Empty string, whitespace only, extra characters at the end, very long strings, non-ASCII digits
- Every format seen in your real data

→ verify: the test passes.

**5. Compare outputs on generated inputs.** Use fast-check, a library that generates random test inputs. Feed it:
- well-formed date strings assembled from random parts
- near-miss strings (well-formed strings with one character changed)
- completely random strings

Assert `same(old, new)`. When a case fails, fast-check shrinks it to the smallest failing input, which is what you'd debug from.
→ verify: 0 failures at `numRuns: 100_000` or more.

**6. Repeat steps 4 and 5 in several timezones.** Run with `TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Kolkata` (half-hour offset) and `TZ=Australia/Lord_Howe` (half-hour daylight-saving shift). Local-time bugs only show up away from your own timezone.
→ verify: all four runs pass.

**7. Prove the comparison can catch a bug.** On a scratch branch, plant an off-by-one in the new version (for example, wrong month index or wrong leap-year check). The comparison should fail.
→ verify: steps 4 and 5 go red, then green again once the change is reverted. A comparison that can't catch a planted bug proves nothing.

**8. Benchmark both versions on identical inputs.** Use tinybench, mitata or `vitest bench`.
- Feed both versions the same corpus of real-world strings, in the same mix as production, including the share of invalid inputs.
- Use the result of every call (for example, add up `getTime()`). Otherwise the JIT can skip the work and the numbers mean nothing.
- Warm up first, then run 5 or more rounds. Run each version in its own process, in alternating order, so one version's JIT state doesn't affect the other.
- Report a separate number for each format and for invalid input. A rewrite can speed up the common case and slow down a rare one.

→ verify: median ops/sec for the new version beats the old one, the error margins don't overlap, and no format got slower. Decide the minimum speedup that counts before you run it, for example 1.2×.

**9. Check that the speedup matters.** Profile the real workload with `node --cpu-prof` on the operation that calls `parseDate`, once with each version.
→ verify: `parseDate`'s share of CPU time goes down, and the end-to-end time improves by more than the run-to-run variation. If `parseDate` was under about 1% of runtime, the rewrite isn't worth its correctness risk, and you should know that before shipping.

**10. Decide on every difference.** For each one found in steps 2–6, either fix the new version or record it as an intended behavior change and add a test for it.
→ verify: the comparison test passes, and any input left out of it has a written reason.

## Trade-offs

- **Cost:** about a day of test-only code (the comparison harness, generators and benchmark). It doesn't ship.
- **Gain:** you can show the rewrite is both correct and faster, with numbers.
- **What it doesn't cover:** inputs your generators never produce, and engines other than Node. If browsers also run this code, repeat steps 6 and 8 there.

The biggest risk is step 9. A faster `parseDate` that doesn't change any measurement the user sees is all risk and no benefit.

---

## OUT-06

## 1. What a top professional would do that you aren't asking for

- **Treat the old version as the spec.** "Correct" means "returns the same result as the old `parseDate` for every input callers can send." That includes the ugly cases: invalid input (does it throw, return `Invalid Date`, or return `null`?), leading or trailing whitespace, missing time zones, and leap seconds. A pro decides up front which old behaviors are bugs worth fixing. They don't let the rewrite change behavior quietly.
- **Test time zone and DST behavior on purpose.** Date parsing that passes on a laptop in one time zone often fails on a CI server set to UTC, or at a daylight-saving transition. A pro runs the tests under several `TZ` settings.
- **Ask whether the speed matters before measuring it.** Is `parseDate` a meaningful share of CPU time in a real workload? A 5× win on a function that uses 0.1% of runtime is noise. A pro profiles first and then states the speedup as an end-to-end effect.
- **Measure speed with statistics.** That means warmup, several runs, confidence intervals, and inputs shaped like real traffic. It also means guarding against the JIT compiler removing work whose result is never used. One `console.time` loop is not evidence.
- **Check that the tests can actually catch a bug.** Tests that pass on both versions prove nothing if they would also pass on a broken version.

## 2. The rawest material to start from

- **The old implementation**, taken straight from git (`git show <old-sha>:path/to/file.ts`), not your memory of what it did.
- **Real input strings**: production logs, database columns, API payloads, fixtures. These show which formats actually occur and how often.
- **The format specs the function claims to follow**: ECMAScript's Date Time String Format, ISO 8601, or RFC 3339, whichever applies.
- **Every call site** (`grep parseDate`), to learn what callers do with invalid results.
- **A CPU profile of a real workload**, not a microbenchmark.

## 3. Methods and tools

| Goal | Method | Tool |
|---|---|---|
| Behavioral equivalence | Differential testing: run old and new on the same input, compare `getTime()` (treating NaN as equal) and compare any thrown errors | Vitest/Jest + old version imported from a git-extracted file |
| Unknown edge cases | Property-based testing with generators for valid, near-valid and garbage strings | `fast-check` |
| Real-world coverage | Replay the production input corpus through both versions | Script + corpus file |
| Time zone safety | Run the suite under `TZ=UTC`, `America/New_York`, `Australia/Lord_Howe` (30-minute DST shift), `Pacific/Chatham` (+12:45 offset) | `TZ=… npx vitest` |
| Test strength | Mutation testing on the new implementation | Stryker |
| Microbenchmark | Warmed-up benchmark, input mix sampled from the corpus, results consumed so the JIT can't skip the work, confidence intervals reported | `mitata` or `tinybench` |
| Real-world impact | CPU profile before and after; share of time spent in `parseDate` | `node --cpu-prof`, `0x` flame graphs |
| Runtime sensitivity | Repeat the benchmark on each Node version you ship on | `nvm`/`fnm` |

## 4. What, besides you or me, shows the result is right

- **The old implementation as an oracle.** Zero differences across the generated inputs and the production corpus, with every intended difference listed and justified.
- **An independent reference parser** (`Temporal`, `date-fns/parseISO`, or Luxon) for spec conformance, in places where the old version may itself be wrong.
- **The mutation score.** It shows the tests would have caught a broken rewrite.
- **Benchmark statistics.** The confidence intervals for old and new don't overlap, and the result holds across Node versions.
- **Production or end-to-end metrics** (latency or CPU of the code path that calls `parseDate`) before and after deployment.

## Rewritten prompt

> I rewrote `parseDate(s: string): Date` in my TypeScript project to make it faster. The previous implementation is in git at `<old-sha>:<path>`. **Plan only; don't write or change code.** Produce a verification plan that proves two claims with evidence that doesn't depend on my judgment or yours:
>
> **Claim A: the rewrite is behaviorally equivalent to the old version** (or differs only in ways I explicitly approve).
> - Treat the old implementation, extracted from git, as the oracle. Plan a differential test comparing old and new on `getTime()` (NaN treated as equal) and on thrown errors.
> - Plan property-based tests with `fast-check` covering valid, near-valid and garbage inputs, derived from the formats the function claims to support (name the spec: ECMAScript Date Time String Format, ISO 8601 or RFC 3339).
> - Plan a replay of real input strings from `<logs / DB column / fixtures>` through both versions.
> - Run everything under several `TZ` values, including UTC, a US zone, `Australia/Lord_Howe` and `Pacific/Chatham`, plus inputs that fall on DST transitions.
> - Where the old version looks wrong, check it against an independent parser (`Temporal` or `date-fns`) and list each case for me to decide on. Don't silently preserve or fix it.
> - List every call site and what it does with invalid results, so the plan covers the behavior callers depend on.
> - Plan mutation testing (Stryker) to show the tests would catch a broken rewrite, and state a target score.
>
> **Claim B: the rewrite is faster in a way that matters.**
> - First, plan a CPU profile (`node --cpu-prof`) of a realistic workload to find out what share of time `parseDate` takes. If it's negligible, say so.
> - Plan a microbenchmark (`mitata` or `tinybench`) with warmup, an input mix sampled from real data, protection against dead-code elimination, and confidence intervals. Run it on every Node version we ship on.
> - Define the pass condition in advance: non-overlapping confidence intervals and a minimum speedup of `<X>`, plus a measurable end-to-end improvement.
>
> For each step, give the exact command or check and its objective pass/fail criterion. List the assumptions the plan depends on and any information you need from me, such as the corpus location, supported formats and target Node versions.

Two things only you can fill in, and they change the plan most: where real input strings live, and whether `parseDate` is on a hot path. Without the first, differential testing relies on generated inputs alone. Without the second, "faster" may not be worth measuring beyond a sanity check.

---

## OUT-07

This is a plan only. I didn't change anything. Your project isn't in this session's working directory, which is empty and isn't a git repo, so I haven't read either version of `parseDate`. The plan is written so you can run it against the real code.

**The main risk:** "correct" here means "returns the same result as the old version for every input that matters." Hand-written example tests won't show that. The core of the plan is a **differential test**: run old and new on the same inputs and require identical results. On speed, a micro-benchmark can easily show a gain that doesn't exist in the real app, so step 6 checks that too.

**Assumptions** (if any is wrong, the plan changes):
- The old version's behavior is the spec, including its quirks. If you meant the rewrite to fix some old behavior, list those differences up front so the tests can allow them on purpose.
- Some inputs are read as **local time** (no `Z` or offset, or a bare `YYYY-MM-DD` string handled by hand). If so, the server's timezone setting changes the output, so tests must cover several timezones.
- Speed matters on your actual runtime (a specific Node version or browser), measured on inputs shaped like production data.

**Simpler option I rejected:** run your existing unit tests and time a loop of `parseDate` calls. Existing tests only cover cases someone thought of, and a timing loop over one constant string flatters both versions because the JavaScript engine optimizes the repeated input. That can work as a quick sanity check, not as proof.

## Plan

1. **Get the old version back as a test-only copy.** Use `git log -p --follow -- <path>` to find the last commit before the rewrite, then `git show <sha>:<path>` into something like `test/oracle/parseDate.old.ts`. The "oracle" is the trusted reference the new version gets compared against.
   → verify: `tsc --noEmit` passes, and the old copy returns the same result as the new one for one known string.

2. **Define what "same result" means**, as a single comparison helper:
   - Both return a valid Date with the same `getTime()`. Don't compare Date objects with `===`. They're never equal.
   - Or both return an Invalid Date. Check with `Number.isNaN(d.getTime())`, because `NaN !== NaN`.
   - Or both throw. Decide up front whether the error type and message also have to match.

   → verify: tests of the helper itself pass for all three cases, plus a "one throws, the other doesn't" case that must fail.

3. **Build a fixed list of inputs and compare old vs new on each.** Include:
   - **Real data:** a sample of strings from production logs, fixtures, or API payloads. This finds bugs that matter more than anything else on the list.
   - **Edge cases:**
     - Feb 29 in leap and non-leap years, and years 1900 and 2000 (only 2000 is a leap year)
     - Month 13, day 0, day 32
     - Years below 100 (`Date` treats them as 19xx) and negative years
     - Offsets like `+05:45` and `-00:00`, with and without `Z`
     - Milliseconds with 1, 3, and 6 digits
     - Leading or trailing whitespace, empty string, a very long string
     - Lowercase `t`/`z`
     - Times that don't exist or happen twice because of daylight saving changes

   → verify: the comparison passes for 100% of the list, and every difference is either fixed or listed as intentional.

4. **Add randomized tests** with [fast-check](https://github.com/dubzzz/fast-check), a library that generates many random inputs:
   - (a) Generate random valid dates, format them in every format you support, and require old and new to match.
   - (b) Feed random strings and near-valid mutations (one character changed or removed) to check error handling.

   Run at least 10k cases per property.
   → verify: no counterexample in the passing run. Any counterexample fast-check finds goes into the fixed list from step 3.

5. **Repeat steps 3–4 under several timezones** by running the suite with `TZ=` set to `UTC`, `America/New_York`, `Australia/Lord_Howe` (half-hour daylight saving shift), and `Asia/Kathmandu` (+5:45 offset).
   → verify: all four runs pass. If your CI only uses UTC, local-time bugs stay hidden there.

6. **Check that `parseDate` actually matters for speed** before benchmarking it. Profile a realistic workload on the old build (`node --cpu-prof`) and see what share of time `parseDate` takes.
   → verify: you have a percentage written down. If it's around 1% or less, even a 10× faster function barely changes the app, and correctness should decide whether to keep the rewrite.

7. **Micro-benchmark old vs new** with [mitata](https://github.com/evanwashere/mitata) or [tinybench](https://github.com/tinylibs/tinybench), on your target runtime:
   - Use a realistic mix of inputs, rotated through an array, not one repeated constant.
   - Benchmark valid and invalid inputs separately. Error paths are often where rewrites get slower.
   - Use the result (for example, add up the `getTime()` values) so the engine can't skip the call as dead code.
   - Allow a warm-up period, run at least 5 rounds, and report the median and spread, not a single number.

   → verify: the new version's median is faster on every input group, and the gap is larger than the round-to-round noise. If the timing ranges overlap, call it "no measurable difference."

8. **Measure the speedup inside the real app.** Repeat step 6's profile with the new build on the same workload.
   → verify: end-to-end time or `parseDate`'s share of the profile drops by roughly what step 6 predicted. If it doesn't, the micro-benchmark was misleading.

9. **Keep the protection going.** Freeze the fixed list plus every counterexample into a table of known input → output pairs. Then either delete the oracle copy or keep it with an expiry note.
   → verify: the full suite and `tsc --noEmit` pass without the oracle file.

**Trade-off in step 9:** keeping the old copy as an oracle catches more future regressions, but it locks in the old version's bugs and leaves dead code in the repo. A fixed table is cheaper to keep but only covers the inputs you wrote down. I'd keep the oracle until the rewrite has run in production for one release cycle, then switch to the table.

Two answers would let me tighten this plan: which string formats does `parseDate` officially accept, and what is the target runtime?

---

## OUT-08

## 1. What a top professional would do that you aren't asking for

- **Pin down the contract first.** "Correct" isn't defined yet. You need answers to questions like these: which formats does `parseDate` accept? What does it return on bad input: an Invalid Date, a thrown error, or `null`? Is a bare `2024-03-10` read as UTC or local time? Without a written contract, "matches the old version" is the only test you can run, and that also preserves the old version's bugs.
- **Use the old version as a test oracle, but sort out every difference.** Running old and new on the same inputs and comparing results is called differential testing. Some differences will be the rewrite fixing old bugs, and some will be new regressions. Each one needs a recorded decision.
- **Check whether speed matters at all before measuring it.** Profile the real workload first. If `parseDate` takes 0.3% of CPU time, a 5× speedup is invisible to users and only adds risk.
- **Treat time zones as part of the input.** Date bugs hide in the machine's time zone, DST transitions, and half-hour offsets. They don't show up on a developer laptop set to one zone.
- **Treat "faster" as a statistical claim.** Report it as a distribution with a confidence interval, on realistic inputs, on the runtime you actually ship. Look at memory allocation and slow outliers too, not just average time.
- **Keep the result from rotting.** Leave behind a regression test and a benchmark baseline so the next change can't quietly undo this one.

## 2. The rawest material to start from

- **Real input strings from production**: logs, database columns, API payloads, user-entered fields. Use these instead of hand-written test cases, which reflect what you *think* callers send.
- **The old implementation itself**, pulled straight from git history and runnable side by side with the new one, rather than your memory of how it behaved.
- **The call sites**: what each caller does with the result, and especially how each handles failure.
- **The format specs**: ISO 8601 / RFC 3339, RFC 2822 if relevant, and the ECMAScript `Date.parse` rules if the old code relied on them.
- **A CPU profile of the real workload**, before and after.

## 3. Methods and tools

| Concern | Method | Tools |
|---|---|---|
| Behavioral equivalence | Differential testing: old vs new on the production corpus plus generated inputs. Compare `getTime()` with `Object.is` so that NaN equals NaN and throws match throws. | `git show <sha>:path > parseDate.old.ts`, Vitest |
| Unknown edge cases | Property-based testing: generate valid and near-valid date strings, then assert old ≡ new and that round-trips hold | fast-check |
| Time zone sensitivity | Run the whole suite under a TZ matrix | `TZ=UTC`, `America/Sao_Paulo` (DST at midnight), `Australia/Lord_Howe` (30-min DST), `Asia/Kathmandu` (+5:45) |
| Test-suite strength | Mutation testing: does the suite catch deliberately broken variants of the new parser? | StrykerJS |
| Speed | Microbenchmark with warmup and many samples. Report the median and the 95% interval, on a realistic mix of inputs (not one string), on the Node version you ship. | mitata or tinybench |
| Real-world impact | Profile before and after on a representative workload | `node --cpu-prof`, Clinic.js / 0x flame graphs |
| Hidden costs | Allocation and deoptimization checks | `--trace-deopt`, heap snapshots, `process.memoryUsage()` deltas |

## 4. What, besides you or me, shows the result is right

- **The old implementation's output on real inputs**, with every difference written down and classified as an intended fix or a regression.
- **An independent reference parser** for the formats the spec defines, such as `Temporal.Instant.from` or date-fns `parseISO`. This catches cases where old and new are wrong in the same way.
- **The spec text** for any disputed case.
- **The mutation score**, which shows whether the tests can actually catch a wrong parser.
- **Benchmark intervals that don't overlap**, plus a production profile in which `parseDate`'s share of CPU time visibly drops.

## Rewritten prompt

> I rewrote `parseDate(s: string): Date` in my TypeScript project to make it faster. The previous version is in git history at `<commit-sha>`. Plan, but do not write or change any code, how to establish with external evidence that the rewrite is (a) behaviorally correct and (b) meaningfully faster. The plan should cover:
>
> 1. **Contract.** List the questions I must answer to define "correct": accepted formats, UTC vs local time for date-only and offset-less strings, and invalid-input behavior (Invalid Date, throw, or null). Show how to infer the current contract from the call sites and the old implementation.
> 2. **Raw inputs.** Explain how to build a test corpus from real production strings (logs, DB columns, API payloads), and how to load the old implementation from git so it runs side by side with the new one.
> 3. **Differential testing.** Describe old-vs-new comparison on the corpus plus fast-check-generated inputs, comparing `getTime()` with `Object.is` and matching throw behavior. Include a process for triaging each difference as an intended fix or a regression, and a ledger to record the decisions.
> 4. **Independent oracle.** For spec-defined formats (ISO 8601 / RFC 3339), cross-check both versions against a reference parser such as `Temporal.Instant.from` or date-fns `parseISO`, to catch bugs both versions share.
> 5. **Time zones.** Run everything under a TZ matrix that includes UTC, a zone with DST at midnight, a 30-minute-DST zone, and a +5:45 zone.
> 6. **Test strength.** Use mutation testing (StrykerJS) to show the suite would catch a wrong parser, and set a target score.
> 7. **Is it worth it.** Before benchmarking, profile the real workload to measure `parseDate`'s share of CPU time, and state the speedup that would matter.
> 8. **Performance.** Plan a microbenchmark (mitata or tinybench) using a realistic input mix, warmup, and the production Node version. Report the median with a 95% interval and check allocations and deopts. Then run a before/after profile of the real workload.
> 9. **Acceptance criteria.** Define concrete pass/fail thresholds for every step above, and say which result would make me revert.
> 10. **Regression guards.** Say what to keep in CI afterward: the differential corpus test, property tests, and a benchmark baseline.
>
> For each step, name the tool, the command shape, and the objective signal that counts as passing.

One question to settle before you run this: if the old version had bugs that callers now depend on, is matching the old behavior the goal, or is matching the spec? The plan forks on that answer.

---

## OUT-09

# Plan: check that the `parseDate` rewrite matches the old version and is actually faster

The strongest check here is a **differential test**: run the old and new `parseDate` on the same inputs and require identical results. A normal test suite only checks the cases someone thought to write down. Comparing against the old version checks every input you can generate. For speed, a micro-benchmark only matters if `parseDate` actually takes noticeable time in your app, so the plan checks that too.

**Assumptions** (if any of these are wrong, the plan changes):
- The new version should behave **exactly** like the old one, including invalid inputs, thrown errors and local-time handling. If you meant to fix bugs along the way, those differences need to be listed as allowed exceptions.
- The project already has a test runner (Vitest or Jest). The steps below assume Vitest; Jest works the same way.
- I couldn't see your code. This directory isn't a git repo, so file paths and commands are placeholders.

**Simpler option I considered:** just run your existing tests and time a loop. I don't recommend relying on that alone. Existing tests probably skip the edge cases where date parsers usually break (time zones, daylight-saving changes, invalid input). And a hand-written timing loop is easy to fool: the JIT compiler can optimize away unused results, and there's no warm-up.

**Where to start:** `git log -p -- <path/to/parseDate.ts>` to see exactly what changed. Every branch the old code had and the new one dropped is a likely bug.

## Steps

| # | Step | Verify (pass/fail) |
|---|------|--------------------|
| 1 | **Read the diff and list the behaviors.** Note the formats accepted, how input without a time zone is treated (local time or UTC), what happens on bad input (Invalid Date, throw, or `null`), and how trailing text and whitespace are handled. | A written list where each old branch maps to a new branch or is marked "dropped". |
| 2 | **Bring back the old version as a test-only file.** `git show <old-sha>:src/parseDate.ts > test/parseDate.legacy.ts`. Keep it out of the production build. | `tsc --noEmit` passes, and the test can import both versions. |
| 3 | **Run the existing tests against the new version.** | `npx vitest run parseDate` passes. |
| 4 | **Add a comparison test with hand-picked edge cases.** For each input, require both versions to give the same result. "Same" means: both throw the same error type, both return Invalid Date (`NaN !== NaN`, so check `isNaN` on each), or both return the same `getTime()`. Inputs to cover: `""`, whitespace, trailing junk, Feb 29 in leap and non-leap years, month 13, day 0, `Z` vs `+05:30` vs no offset, fractional seconds (3, 6 and 9 digits), two-digit years, year 0 and negative years, and times inside a daylight-saving gap or overlap. | The test passes. Plant a deliberate one-line bug in the new version and confirm the test fails, which proves the test can catch a difference. |
| 5 | **Add random (property-based) testing** with `fast-check`. Use two kinds of generated input: properly shaped date strings and completely random strings. Same comparison rule as step 4, at least 100k runs. | Passes. If it fails, fast-check shrinks the failing input to a minimal example. Turn each one into a fixed case in step 4. |
| 6 | **Replay real inputs.** Pull a sample of actual strings from logs, fixtures or the database and compare both versions on them. | Zero differences, with the sample size written down. |
| 7 | **Repeat steps 4–6 in several time zones.** Inputs without a time zone parse differently depending on the machine's zone. Run with `TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Kolkata` and `TZ=Pacific/Chatham` (unusual 45-minute offset). | All four runs pass. |
| 8 | **Check whether `parseDate` is worth speeding up.** Profile a realistic workload (`node --cpu-prof`, or the app's own profiler) and see what share of time `parseDate` takes. | A number, such as "parseDate is 0.4% of CPU". If it's tiny, the speedup doesn't matter to users, whatever the benchmark says. |
| 9 | **Benchmark both versions on the same inputs** using `vitest bench`, `tinybench` or `mitata`. Feed them the real sample from step 6, not one repeated string. Use the results so the compiler can't skip the work, include a warm-up, and benchmark valid and invalid inputs separately. | The new version is faster in 5 separate process runs, and the ranges (mean ± margin) don't overlap. If they overlap, the speedup isn't proven. |
| 10 | **Check end-to-end impact,** if step 8 showed `parseDate` matters. Rerun the step 8 workload with the new version. | The measured time drops by an amount you can see outside run-to-run noise. |

## When to stop and decide

- **Any difference in steps 4–7:** either it's a bug (fix it and add it as a fixed test case) or an intentional change (write it down as an allowed exception in the test). Don't let it pass silently.
- **Faster in the benchmark but not in step 10:** the rewrite is extra risk for no real gain. Then you need to decide whether keeping the simpler old code is better.

The time-zone run (step 7) and the real-input replay (step 6) are the two steps most likely to find something the existing tests miss.

---

## OUT-10

I haven't seen your code. This directory isn't a git repo and doesn't contain your project, so the plan below is generic. Tell me where the project lives and I can tailor it to your test runner and input formats.

**Assumptions:**
- "Correct" means the new version behaves exactly like the old one on every input, including invalid ones. If the rewrite deliberately fixes old bugs, those cases need an explicit allow-list instead of strict matching.
- `parseDate` is a pure function. Its result can depend on the machine's timezone, but not on other hidden state.
- "Faster" means faster on the inputs your app actually sees, not just on one sample string.

**Simpler option I considered:** run the existing unit tests and time a loop. I don't recommend it alone. Existing tests only cover cases someone thought of, and naive timing loops often mislead (more on that in step 7).

## Plan

**1. Bring back the old version as a reference.** Find the commit with `git log -p -- <file>`. Copy the old function into a test-only file as `parseDateOld`, either with `git show <sha>:<path>` or by pasting it.
→ verify: both versions import into one test file, and `tsc --noEmit` passes.

**2. Decide what "same result" means.** Write one comparison helper used by every test:
- Two valid dates match when `getTime()` is equal. Compare timestamps, not objects: two `Date` objects are never `===`.
- Two invalid dates match when both `getTime()` values are `NaN`. You have to check this with `Number.isNaN`, because `NaN !== NaN`.
- Errors match when both versions throw. Compare the error type and message too if callers depend on them.
→ verify: the helper's own tests show it reports a match for two equal dates, two invalid dates, and two throws, and a mismatch for each mixed pair.

**3. Hand-picked edge cases** (a table of inputs, each run through both versions):
- Leap years: Feb 29 in 2024, 2023, 1900 and 2000.
- Out-of-range values: month 13, day 0, hour 24.
- Empty string, surrounding whitespace, garbage text.
- Timezone suffixes: `Z`, `+05:30`, `-00:00`, and no suffix at all.
- Fractional seconds with 0, 3 and 9 digits.
- Years below 100. The built-in `Date` treats two-digit years specially, and a rewrite often loses that behavior.
- Daylight-saving gaps and overlaps, e.g. 2:30 AM on the US spring-forward day.

→ verify: the test suite passes with 0 mismatches.

**4. Randomized comparison against the old version.** This step carries most of the confidence. Use a property-based testing library such as `fast-check`, which generates thousands of random inputs and checks a rule on each:
- One generator builds well-formed date strings in every format you support. This finds wrong answers.
- A second generator produces arbitrary strings, plus near-misses made by mutating valid ones. This finds inputs where one version rejects and the other accepts.
- Run about 100k cases per generator. `fast-check` shrinks any failure to the smallest input that still fails.

→ verify: 0 mismatches. Record the seed so any failure can be replayed.

**5. Run steps 3 and 4 in several timezones.** Most date-parsing bugs only appear outside the developer's own timezone. Run the suite with `TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Kolkata` (a +5:30 offset) and `TZ=Pacific/Chatham` (+12:45, with daylight saving). In fish: `env TZ=Asia/Kolkata npx vitest run`.
→ verify: all four runs pass.

**6. Replay real inputs, if you have any.** Pull a sample of real strings from logs, fixtures or a database export and compare both versions on each.
→ verify: 0 mismatches. Save any difference as a new case in step 3.

**7. Micro-benchmark.** Use a benchmarking library such as `tinybench`, `mitata` or `vitest bench`, not a hand-written `Date.now()` loop:
- Feed both versions the same inputs, mixed in roughly the proportions your app sees, including invalid ones.
- Keep or use each result. Otherwise the JavaScript engine may skip the work entirely and report a meaningless speed.
- Warm up before measuring, run each version several times in alternating order, and use the same Node version on a quiet machine.
- Report the median and spread for each version, not a single number.

→ verify: the new version's median is faster by a margin you choose in advance (say ≥20%), and the two versions' spreads don't overlap. Also check that it isn't slower on any single input type; fast-path rewrites sometimes regress the rare formats.

**8. Check that it matters in the real workload.** Time something that actually calls `parseDate`, such as a CSV import or an API handler, using the old version and then the new one. A 3× micro-speedup is irrelevant if parsing takes 0.1% of request time.
→ verify: a measurable end-to-end difference. If there isn't one, the rewrite's added complexity may not be worth keeping.

## What could change this plan

- **Equivalence is the wrong goal if the old version had bugs.** Step 4 will report every fixed bug as a mismatch. List the intended behavior changes up front so you can tell fixes apart from regressions.
- **Rewrites that drop `new Date(...)`/`Date.parse` change rules quietly.** If the new code parses by hand, look first at two-digit years, missing timezone suffixes, and lenient rollover (the built-in parser can turn "Feb 30" into March 2).

When you're ready to build this, the order I'd suggest is: steps 1–2, then 4 (most value), then 3 and 5, then 7–8.

---

## OUT-11

I can't see your code; this working directory isn't a git repo. So this plan is generic, and the paths and commands are placeholders for you to fill in.

**One question first:** do you know `parseDate` is slow where it's actually used? If a profile showed it as a hotspot, step 6 confirms the gain is real. If not, a 3× faster micro-benchmark may save nothing that matters, while a behavior change in date parsing can quietly corrupt data. In that case, correctness is the main risk and speed is the smaller question.

## Before the plan

**Assumptions** (any of these being wrong changes the plan)
- `parseDate` is a pure function: same string in, same `Date` out. Its only hidden input is the host time zone.
- The rewrite should match the old version exactly, including on bad input. That covers what it returns, whether it returns `Invalid Date`, and whether it throws. If some changes were intended, such as rejecting `2024-02-30` instead of rolling it to March 1, list them up front so they don't count as failures.
- You use Vitest or Jest, or can add one.

**Simpler path I considered:** run the existing tests and time a loop with `console.time`. I'm not recommending it. Existing tests were written for the old code's happy paths and rarely cover the edge cases a rewrite breaks. A bare timing loop is also unreliable: JIT warm-up and the engine skipping unused results can produce speedups that aren't real.

**Source to read first:** the old implementation (`git log -p -- path/to/parseDate.ts`). The shortcuts it took, such as falling back to `Date.parse`, handling local time vs UTC, or allowing two-digit years, show where the new one is likely to differ.

**Check you can run yourself:** a script that runs the old and new versions on the same large set of inputs and prints the number of mismatches. Pass means zero mismatches under every time zone you test.

## Plan

**Correctness: compare old and new directly**

1. **Get the old version back as a separate module.** Run `git show <old-sha>:src/parseDate.ts > test/parseDate.old.ts`. It stays a test-only file and is never imported by production code.
   → verify: the file type-checks with `tsc --noEmit`, and `parseDateOld('2024-01-15')` returns a `Date`.

2. **Define what "same result" means.** Compare `a.getTime()` with `Object.is`, so two `Invalid Date` results (both `NaN`) count as equal. If either version throws, both must throw, with the same error class.
   → verify: unit tests on the comparison helper itself pass: two `Invalid Date`s are equal, a throw vs a return is unequal, and timestamps 1 ms apart are unequal.

3. **Build the input set from three sources:**
   - **Real inputs:** strings from logs, fixtures, API samples, and every call site (`grep -rn "parseDate(" src`).
   - **Hand-picked edge cases:** Feb 29 in leap and non-leap years; impossible dates like `2024-02-30`, `2024-13-01`, and `24:00`; DST gaps and overlaps (e.g. `2024-03-10T02:30` in New York); offsets `Z`, lowercase `z`, `+05:30`, `+0530`, and `-00:00`; fractional seconds with 0, 1, 3, and 9 digits; years before 1970, years below 100, and negative years; date-only vs date-time strings (JavaScript treats `"2024-01-15"` as UTC but `"2024-01-15T00:00"` as local time); empty, whitespace-only, and leading/trailing-space strings; and very long strings.
   - **Generated cases:** property-based tests with `fast-check`. Generate both well-formed dates in your formats and random strings, and assert the old and new versions agree.
   → verify: a coverage report shows every branch of the **new** version was hit (`vitest --coverage`).

4. **Run the comparison under several time zones.** Date results depend on the host's zone, so a single run can hide differences. Run with `TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Kolkata` (half-hour offset), and `TZ=Pacific/Chatham` (45-minute offset). Run on your production Node version too, if it differs from your local one.
   → verify: the comparison suite reports 0 mismatches in all four runs. For each mismatch, decide whether it's a bug or an intended change, and write the intended ones down.

5. **Lock in behavior with tests that don't depend on the old file.** Convert the agreed results into ordinary tests with fixed expected values, so the old file can eventually be deleted.
   → verify: the new tests pass against both versions. Point the import at the old file once to confirm. A test that fails on the old version is recording a behavior change.

**Performance: measure it properly**

6. **Check whether it matters.** Profile the real caller with `node --cpu-prof` on a realistic workload, once with each version.
   → verify: `parseDate`'s share of total CPU time is recorded for both runs. If the old version was under about 1–2%, the end-to-end gain is at most that much. Say so plainly.

7. **Benchmark the function alone.** Use `tinybench`, `mitata`, or `vitest bench`, with these controls:
   - Same machine, same Node version, laptop on power, nothing else heavy running.
   - Warm-up runs before measuring, and alternate which version runs first.
   - Use the results (sum the timestamps), so the engine can't skip the work.
   - Report separately for each input type: common format, unusual formats, and invalid input. Rewrites often speed up the common case and slow down the rest.
   → verify: the new version's mean time is lower and the margins of error don't overlap. A gain within noise (roughly under 5%) counts as "not faster."

8. **Check worst-case input.** Time both versions on 10 KB and 100 KB strings, especially if the rewrite uses regular expressions, since a badly written pattern can take exponentially long.
   → verify: time grows roughly in proportion to input length, and the new version is never worse than the old.

## What "done" means

- 0 mismatches across all inputs and all 4 time zones, or each one written down as an intended change.
- Fixed-value tests pass on both versions, and `tsc --noEmit` is clean.
- Benchmark speedup is clearly beyond noise, with no slowdown on any input type, and a profile shows the end-to-end effect.

The trade-off: steps 3–4 are most of the work, but date parsing is where small behavior changes do the most damage. If you have to cut something, cut step 8 before cutting the time-zone runs.

---

## OUT-12

No code was written or changed. Your project isn't in this session's directory, so this plan is general: it doesn't refer to your actual files. The core idea is to keep the old version beside the new one, run both on the same inputs, and require identical results before measuring speed.

**Assumptions** (any of these being wrong changes the plan):
- The old `parseDate` is a pure function: it has no side effects, and the same string always gives the same Date when the timezone is the same.
- You want exactly the old behavior, including how it handles bad input. If the rewrite was also meant to fix bugs, each intended difference needs to be listed.
- `parseDate` actually matters for performance somewhere. If it doesn't, a faster version gains little and adds risk.

**Simpler path considered:** run your existing tests and one quick benchmark. I don't recommend stopping there. Existing tests were written against the old code's known cases, and rewrites tend to break the cases nobody wrote tests for: timezones, invalid input and rollover. A single benchmark run can be off by 10–20% just from noise.

## Plan

**1. Restore the old version beside the new one.**
`git log -L '/function parseDate/,+40:src/<file>.ts'` finds the last commit before the rewrite. Then `git show <sha>:src/<file>.ts > test/parseDate.old.ts` saves that version as a test-only file.
→ verify: `tsc --noEmit` passes, and a smoke test that imports both versions runs.

**2. Write a `same(a, b)` comparison helper first.** A plain `===` gives false results here for two reasons:
- Compare `getTime()` values, and count two Invalid Dates as equal. An Invalid Date's time is `NaN`, and `NaN !== NaN`.
- Compare how each version fails: returns Invalid Date, throws, or returns `null`. The new version must fail in the same way as the old one.

→ verify: unit tests for `same` itself pass on valid-valid, invalid-invalid, throw-throw and mixed pairs.

**3. Compare the two versions on a hand-picked list of edge cases** (inputs where the expected answer is known):
- **Date-only vs date-time strings.** Per the ECMAScript spec, `"2024-03-10"` parses as UTC, but `"2024-03-10T00:00"` parses as local time. Rewrites often get this wrong.
- **Calendar rules.** Leap days (`2024-02-29`, `1900-02-29`, `2000-02-29`), year and month boundaries, and two-digit years if you accept them.
- **Out-of-range values.** For example `2024-13-01` or `2024-02-30`: does the old code roll over to the next month or reject the input?
- **Formatting.** Surrounding whitespace, lowercase `t`/`z`, offsets like `+05:30`, `+0530` and `Z`, fractional seconds with 1–9 digits, an empty string, and garbage input.

→ verify: zero differences between the two versions.

**4. Run step 3 under several timezones.** Use `TZ=UTC`, `TZ=America/New_York` (a daylight-saving gap and overlap), `TZ=Asia/Kolkata` (a half-hour offset) and `TZ=Pacific/Chatham` (a 45-minute offset). Include inputs that fall inside a daylight-saving transition, for example `2024-03-10T02:30` in New York.
→ verify: zero differences in all four test runs.

**5. Random input testing with fast-check.** fast-check is a property-based testing library: it generates thousands of random inputs and reports the smallest one that breaks a rule. Use two input generators: structured date strings built from random parts, and completely arbitrary strings. The rule to check is `same(old(s), new(s))`.
→ verify: 10k+ runs with no failure. If anything fails, add the shrunk failing input to step 3 permanently.

**6. Replay real inputs, if you have any.** Logs or fixture data show the input formats that actually occur.
→ verify: zero differences across the whole set.

**7. Check for shared Date objects.** This applies if the rewrite caches results. A Date can be modified after it's returned, so a shared one lets one caller corrupt another caller's result.
→ verify: two calls with the same input return different objects (`parseDate(s) !== parseDate(s)`), and changing one doesn't affect the other.

**8. Benchmark** with `vitest bench`, tinybench or mitata. Each of these warms up the code and reports variance.
- Use a realistic mix of inputs from step 6, not one string repeated. Repeating one string lets the JavaScript engine optimize for that single case and makes the new code look faster than it is.
- Use the return values, for example by summing `getTime()`. Otherwise the engine may skip work whose result is never used.
- Run the old and new versions in alternating order, over several separate processes.

→ verify: the new version's confidence interval doesn't overlap the old one's, and the speedup is at least a threshold you set in advance. I'd suggest at least 10%.

**9. Check whether the speedup matters in practice.** Profile a real workload with `node --cpu-prof` before and after the change.
→ verify: `parseDate`'s share of CPU time drops measurably. If it was under about 1% to begin with, the rewrite isn't worth its risk, and you should decide whether to keep it.

**Pass criteria:** steps 3–7 show zero unexplained differences, and step 8 shows a speedup that's larger than the run-to-run noise. Any difference you choose to accept, because the old code was wrong, becomes an explicit test that documents the new behavior.

## Questions for you
- When `parseDate` gets bad input, does it throw or return Invalid Date? Steps 2 and 3 depend on this.
- Which input formats does `parseDate` officially accept? Inputs outside that list can be allowed to differ.
- Where does the speed matter: one hot loop, or general use? This decides whether step 9 is required or optional.
