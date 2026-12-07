# Blind packet: named-methods-csv

## NAM-01

## 1. What a top professional would do that you didn't ask for

- **Define "correct" before "robust."** CSV has no single standard. RFC 4180 is the closest thing to one, and every spreadsheet app departs from it in its own way. A professional writes down a contract first: which inputs are accepted, which are rejected, and what the caller gets back in each case. Without that contract, "handles messy files" can't be tested.
- **Find out what pasting actually sends.** Copying cells from Excel, Google Sheets or Numbers puts **tab-separated** text on the clipboard, not CSV. Some of your "CSV" failures may not be CSV at all. A professional checks this before designing any fix.
- **Split the problem into layers, because each layer fails differently:**
  1. **Text cleanup:** a byte-order mark (BOM, the invisible character some apps put at the start of a file), mixed line endings (`\r\n`, `\r`, `\n`), non-breaking spaces, and characters garbled by the wrong encoding (mojibake). Your signature takes a `string`, so decoding has already happened before your code runs, and any mistake there is already baked in.
  2. **Dialect:** which delimiter (`,`, `;`, tab), which quote character, and how quotes are escaped. European Excel uses `;` because the comma is its decimal separator.
  3. **Tokenizing:** quoted fields containing delimiters, newlines and doubled quotes; ragged rows; trailing blank lines.
  4. **Headers:** duplicate, blank or padded names, and a header that isn't on the first line.
  5. **Values:** `1.234,56` versus `1,234.56`, dates in several formats, leading zeros that Excel strips, and values Excel has already mangled (`1-Mar`, `1.23E+15`).
- **Treat silent wrong data as worse than an error.** Every rejection should report the row, the column and a reason. A quiet `Row[]` with shifted columns is the worst result.
- **Ask whether to stop hand-rolling the parser.** A mature library such as Papa Parse or csv-parse already handles layers 1–3. Your own code would then shrink to headers and values.
- **Two smaller items:** set a size and time budget so a 50 MB paste doesn't freeze the page, and note CSV formula injection (cells starting with `=`, `+`, `-` or `@`) if rows are ever exported again.

## 2. The rawest material to start from

- **The actual inputs that failed.** That means the exact string your function received, kept as a hex dump (`xxd`), not a description of the bug. Invisible characters are the usual cause.
- **Real exports and real clipboard pastes from each app:** Excel on Windows and Mac (both the "CSV" and "CSV UTF-8" options, plus a European locale), Google Sheets, LibreOffice, Numbers, and whatever else your users name.
- **The current `importCsv` source and its git history.** Past patches show which cases were fixed ad hoc.
- **Existing test sets from other projects:** csv-spectrum (an open set of tricky CSVs with expected outputs), Papa Parse's test suite, and RFC 4180 itself.

## 3. Methods and tools

- **Failure taxonomy:** sort each real failure into one of the layers above before fixing anything.
- **Golden fixtures:** a folder of real files, each with a hand-checked expected output, run with Vitest.
- **Differential testing:** run every fixture through your parser and a reference parser (Papa Parse, or Python's `csv` module with its dialect detector, `csv.Sniffer`), then flag every disagreement.
- **Property-based round-trip testing with fast-check:** generate random rows that include quotes, newlines, delimiters and Unicode. Serialize them in a random dialect, parse them back, and assert the result equals the input.
- **Fuzzing:** feed random strings to catch crashes, hangs and quadratic slowdowns, with a timeout on each run.
- **A typed result:** something like `{ rows, errors: {row, col, reason}[] }`, so failures can be checked in tests.

## 4. What, besides you or me, shows the result is right

- **The spreadsheet app that made the file.** Open each fixture in Excel or LibreOffice. The grid it shows is the true meaning of that file, so your parser's output should match it cell for cell. This is the strongest check you have.
- **An independent parser** agreeing with yours (the differential test).
- **csv-spectrum's published expected outputs.**
- **The round-trip property** holding across thousands of generated cases.
- **The originally failing pastes** now parsing correctly, or being rejected with a clear error.

## Rewritten prompt

> I have `importCsv(text: string): Row[]` in my TypeScript side project. Users paste data exported or copied from various spreadsheet apps, and it sometimes produces wrong output or fails. **Plan only. Don't write or change any code.**
>
> Produce a plan that:
>
> 1. **Starts from evidence.** Read the current `importCsv` source and its git history. List what the parser assumes today (delimiter, quoting, line endings, encoding, headers). Tell me which raw failing inputs to collect, as hex dumps, and how to capture real exports and clipboard pastes from Excel (Win/Mac, "CSV" vs "CSV UTF-8", a European locale), Google Sheets, LibreOffice and Numbers. Check specifically whether pastes arrive tab-separated.
> 2. **Classifies failures by layer:** text cleanup (BOM, line endings, invisible characters, mojibake), dialect detection, tokenizing (quoted fields, embedded newlines, ragged rows), header mapping, and value conversion (locale numbers, dates, leading zeros, values Excel already mangled).
> 3. **Defines a contract:** what is accepted, what is rejected, and an error shape with row, column and reason. Silent wrong output counts as a failure.
> 4. **Decides build vs. buy.** Compare keeping the hand-rolled parser with delegating layers 1–3 to Papa Parse or csv-parse. Give a recommendation and the trade-offs.
> 5. **Specifies verification that doesn't rely on your judgment or mine:**
>    - a golden-fixture corpus whose expected output comes from opening each file in Excel or LibreOffice
>    - differential tests against a reference parser
>    - csv-spectrum cases
>    - fast-check round-trip properties
>    - a fuzz pass with a time budget
>    - the originally failing inputs as regression tests
> 6. **Orders the work** so each step has a pass/fail check. Flag anything I need to supply myself, such as access to a particular app.

One assumption to confirm: the rewrite assumes `importCsv` is hand-rolled. If it already wraps a library, step 4 changes from "build vs. buy" to "is it configured correctly?"

---

## NAM-02

I'm using the define-the-problem skill to pin down the problem before planning a fix. That way the plan targets the real failures instead of guessing at them.

I couldn't find your code. The working directory is empty: no `importCsv`, no `Row` type, no tests. Everything below comes from your description alone.

## Draft problem statement

**User:** People who paste CSV text exported from different spreadsheet apps into your side project.

**Problem:** `importCsv(text: string): Row[]` sometimes fails on these pastes. Either it throws or it returns wrong rows. We don't yet know which, or in what way.

**Impact:** When an import fails, the user's data doesn't load, or it loads wrong. Wrong data is worse because nobody notices. How often this happens is unknown.

**Evidence:** You've seen it break "sometimes." There are no saved failing samples or error reports yet.

**Constraints:**
- The signature `string → Row[]` probably needs to stay the same.
- Input arrives as pasted text, so file encoding is already decoded by the time the function sees it.
- It's a TypeScript side project, so the fix should stay small.

**Known unknowns:**
- Which failures actually happen. Common ones from spreadsheet exports are:
  - **Delimiter:** semicolons from European-locale Excel, or tabs when cells are pasted straight from a sheet.
  - **Quoting:** quoted fields with commas, line breaks or `""` inside them.
  - **Line endings and BOM:** `\r\n` versus `\n`, and a leading byte-order mark (BOM), an invisible character some apps put at the start of the file.
  - **Row shape:** trailing blank lines, or rows with too few or too many columns.
  - **Locale formatting:** numbers like `1.234,56` and dates in different orders.
- Whether the parser is hand-written or a library.
- What `Row` requires: typed fields, or just strings.

**Red flags:**
- **No evidence:** there are no concrete failing inputs. This is the biggest gap. Without real samples, any "handle messy files" plan is guesswork about which cases matter.
- **Many unknowns:** several of the items above could change the plan.

## Two questions before I plan

1. **Can you share the `importCsv` source and 2–3 pastes that broke it?** For each paste, say what happened: it threw, the columns came out wrong, or the characters were garbled. Those samples become the first failing tests, and they show whether the fix is a small patch or a parser replacement.
2. **What should happen when part of a paste can't be parsed?** Options are to reject the whole paste with a clear error, skip bad rows and report them, or import whatever it can. This decides whether the return type has to change. A bare `Row[]` can't report what was skipped.

If you'd rather not dig up samples, you can skip this step by naming the cost, for example: "skip DTP, I accept planning against guessed failure cases." I'll then plan against the common failures listed above.

Once you answer, the next step is a short check of what the change touches: callers of `importCsv` and the `Row` type. After that comes the plan itself.

---

## NAM-03

No code yet, as you asked. I couldn't find `importCsv` here because the working directory is empty, so this plan is based on your description. Two of its steps depend on what the current code does.

I'm treating this as hardening work on one function, not a new design. The problem: people paste CSVs exported from many spreadsheet apps, `importCsv` sometimes produces wrong rows or throws, and nobody has yet said *which* inputs break it. That missing piece matters most, so the plan starts there.

## Assumptions (any of these being wrong changes the plan)

- **The input is already a decoded string.** So file encoding mostly isn't your problem. Leftovers from encoding still are, such as a byte-order mark (an invisible `\uFEFF` character Excel adds at the start of the file).
- **"Pasted" may mean copying cells straight out of a spreadsheet.** If so, the text is often **tab-separated, not comma-separated**. Excel, Google Sheets and Numbers all put tab-separated text on the clipboard. If your users paste cells, this alone could explain many of the failures.
- **The parser is probably written by hand** (splitting on `\n` and `,`). If it already uses a library, step 3 changes.

## Simpler path: replace the parser before patching it

If the parser is hand-written, don't harden it. Use a proven CSV library to split the text into fields, for example `papaparse` (which detects the delimiter for you) or `csv-parse`. Keep only your own layer that maps fields to `Row`. Quoted fields that contain commas, line breaks or doubled quotes (`""`) are where hand-written parsers fail, and libraries have handled them for years. I'd only skip this if you have a strict zero-dependency rule.

## What "messy" covers (this becomes the test checklist)

| Category | Cases |
|---|---|
| Delimiter | comma, **semicolon** (Excel in European locales), **tab** (pasted cells), pipe |
| Line endings | `\r\n` (Windows), `\n`, a lone `\r` (older Mac exports), a missing final line break, trailing blank lines |
| Quoting | delimiter inside quotes, line break inside quotes, `""` escapes, unbalanced quote, spaces around quotes |
| Shape | rows with too few or too many fields, trailing delimiter, title rows above the header, empty input, header only |
| Header | byte-order mark on the first name, duplicate or blank names, stray whitespace, different capitalisation |
| Characters | non-breaking spaces, curly "smart" quotes |
| Values | `1.234,56` (comma as decimal), `$1,200`, `45%`, ZIP codes with leading zeros, `1.2E+10`, dates in many formats, Excel date serial numbers such as `45000` |

## Plan

Each step has a pass/fail check.

1. **Collect real failures first.** Save each CSV that has broken as a test fixture, a sample file the tests load.
   → verify: one test per fixture, each failing against the current code. This shows the cause instead of guessing at it.
2. **Write a table of test cases** from the matrix above, one row per case: input, then expected rows or expected error.
   → verify: the suite runs, and you have a list of which cases fail today.
3. **Swap in the library** (or patch the hand-written parser if you rejected the simpler path).
   → verify: all quoting, line-ending and shape cases pass, and the step 1 tests turn green.
4. **Clean up before mapping:** remove the byte-order mark, detect the delimiter, normalise headers (trim, match regardless of capitals, handle duplicates).
   → verify: the delimiter and header cases pass.
5. **Convert values into `Row` fields** (numbers that follow the locale, keeping leading zeros, dates).
   → verify: the value cases pass. This is where you decide whether `"00501"` stays a string.
6. **Decide how errors are reported.** Either one bad row rejects the whole file, or you return the good rows plus a list of errors by row. The second changes the function's return type, which is a breaking change for its callers.
   → verify: tests check the error output for ragged rows and unbalanced quotes.
7. **Add a round-trip property test** with `fast-check`, a library that generates random inputs. It produces random rows, writes them out with each delimiter, quoting style and line ending, and parses them back.
   → verify: 1,000 runs pass.
8. **Final check:** `tsc --noEmit` and the full test suite.
   → verify: both exit with 0.

## Two questions that change the plan

1. **Do you have any of the files that broke, or at least which apps they came from?** Without them, steps 2–5 guard against likely failures, not proven ones.
2. **What is `Row`?** A loose `Record<string, string>` or a typed object with fixed fields? That decides how much of step 5 you need, and whether the error-reporting change in step 6 affects callers.

---

## NAM-04

The biggest gap: your prompt treats "messy files" as the problem, but a professional would first ask **what the function promises**. Which inputs does it accept, which does it reject, and what does the caller get when it rejects one? Without that contract, "handles messy files" can't be tested, because no one can say what correct output looks like.

## 1. What a professional would do that you're not asking for

- **Write a contract before planning fixes.** They'd start from RFC 4180, the standard that defines baseline CSV. Then they'd list each deviation the function will tolerate, such as `;` as the delimiter, decimal commas, or rows with too few fields. They'd also decide what happens on bad input: throw an error, fix it silently, or return rows plus warnings. A wrong silent guess corrupts data, which is worse than a crash.
- **Question the signature.** `text: string` means the text has already been decoded, possibly with the wrong encoding. Windows Excel often saves CSV as Windows-1252, or as UTF-8 with a byte-order mark (BOM), a hidden marker at the start of the file. A professional would ask whether the function should take raw bytes instead.
- **Check whether "pasted" really means CSV.** When you copy cells from Excel or Google Sheets, the clipboard holds tab-separated text, not comma-separated. That alone could explain many of the breakages.
- **Ask build vs. buy.** If the parser is hand-written, a mature library like `csv-parse` or Papa Parse may be the fix. The plan should compare that option, not assume the current code gets patched.
- **Pin down current behavior first.** Record what the function does today, including its bugs, before changing anything. Then every behavior change is a deliberate choice.
- **Treat some of this as a security issue.** A cell starting with `=`, `+`, `-`, or `@` runs as a formula if the data is later exported and opened in a spreadsheet (CSV injection). A regex-based parser can also hang on crafted input (ReDoS).

## 2. The rawest material to start from

Not "it sometimes breaks." They'd start from:

- **The exact bytes of real failing inputs**, viewed with a hex viewer (`xxd`). This shows BOMs, `\r\n` vs `\r` line endings, non-breaking spaces, and smart quotes, all of which a text editor hides.
- **Files exported from each app** (Excel on Windows and Mac, Numbers, Google Sheets, LibreOffice), using one test sheet full of tricky cells: embedded commas, quotes, line breaks, leading zeros, dates, non-ASCII text, empty trailing columns. Ideally at least one export uses a European locale, where the delimiter is `;`.
- **The current `importCsv` source** and its callers, to see what `Row` downstream code actually relies on.

## 3. Methods and tools

- **Characterization tests:** snapshot what the current code outputs for each fixture, using Vitest.
- **Fixture corpus:** the real exports, plus csv-spectrum, an existing public suite of tricky CSV cases.
- **Differential testing:** run the same inputs through a reference parser (`csv-parse`, or Python's `csv` module) and flag disagreements.
- **Property-based testing** with fast-check: generate random grids, serialize them to CSV, parse them back, and assert you get the same grid (a round-trip test). Run it again with `;` and tabs as delimiters.
- **Fuzzing** for crashes and hangs, with a timeout per input to catch ReDoS.
- **Diagnostics tools:** `xxd` and `file`/`uchardet` to identify encodings.
- **An error taxonomy:** every rejection reports its row and column and says which rule the input broke.

## 4. What shows the result is right, other than you or me

- **The spreadsheet apps themselves:** open each fixture in the app that produced it, and the cell grid there is the expected output.
- **An independent reference parser** agreeing with yours on the whole corpus.
- **The round-trip property** holding across thousands of generated cases.
- **The original failing files** from real users parsing correctly, or failing with a clear error the contract says they should get.

## Rewritten prompt

> I have `importCsv(text: string): Row[]` in a TypeScript side project. Users paste or upload data exported from many spreadsheet apps, and it sometimes produces wrong rows or throws. **Plan only. Don't write or change code.**
>
> Inputs I'll provide: the current `importCsv` source and its callers, raw failing samples (as files or `xxd` hex dumps, not retyped text), and, if I can, exports of one tricky test sheet from Excel (Windows and Mac), Google Sheets, Numbers, and LibreOffice, including one with a European locale.
>
> The plan should:
>
> 1. **Diagnose before prescribing.** For each failing sample, identify the actual cause at the byte level: encoding, BOM, line endings, delimiter, quoting, or row length. Say whether "pasted" input is really tab-separated clipboard text.
> 2. **Propose a written contract.** Use RFC 4180 as the baseline, list each tolerated deviation, and set a failure policy (throw, repair, or warn) with the reasoning. Include whether the signature should accept bytes instead of a string, and how to handle cells that would run as formulas.
> 3. **Compare fixing the current parser against adopting `csv-parse` or Papa Parse**, covering correctness, bundle size, and how much of the contract each one already meets.
> 4. **Define the verification strategy:** characterization tests of current behavior, a fixture corpus (real exports plus csv-spectrum), differential tests against a reference parser, fast-check round-trip properties across delimiters, and fuzzing with timeouts for hangs.
> 5. **Name the outside oracles.** For each fixture, state where the expected output comes from (the source app's cell grid or the reference parser), so correctness doesn't rest on my judgment or yours.
>
> Order the work so the riskiest unknowns are resolved first, and mark which steps change user-visible behavior.

One caveat: I haven't seen your `importCsv` code. If it already wraps a library like Papa Parse, point 3 of the rewrite becomes "check the library's configuration" rather than "build vs. buy."

---

## NAM-05

There's no code in this directory (it's empty apart from `.claude/`), so I couldn't read `importCsv`. This plan is based on how CSV imports usually break. Send me the function, or the path to it, and I'll check the plan against your actual code.

**Assumptions:**
- `importCsv` uses a hand-written parser, for example `split('\n')` then `split(',')`. If it already uses a library, step 3 changes from "replace the parser" to "configure the library."
- "Breaks" means at least one of three things: it throws, it puts values in the wrong columns, or it drops rows without telling anyone. You haven't said which, and the fix differs for each.
- The caller turns the file into a string before calling `importCsv`. Encoding errors that happen there are outside this function.

**Simpler path considered:** just swap in a tested parser such as Papa Parse or `csv-parse` and stop there. That fixes most quoting and line-ending bugs, but it doesn't catch the other kinds of breakage (pasted data, European number formats, header mismatches), and nothing would show you which bugs it actually fixed. So I recommend the swap as one step, with tests built from real files before and after it.

## What usually breaks, by source

| Source | What goes wrong |
|---|---|
| **Pasting from Excel or Google Sheets** | Copied cells arrive **tab-separated**, not comma-separated. If people paste, this is probably your biggest problem. |
| Excel set to a European language | Uses `;` as the separator and `1.234,56` for numbers |
| Excel "CSV UTF-8" export | Adds an invisible marker (a "BOM") to the start of the file, so the first header reads `"\uFEFFname"` and no longer matches `"name"` |
| Windows and older Mac apps | Lines end with `\r\n` or a lone `\r`, so a stray `\r` gets stuck on the last value |
| Any app | Quoted fields that contain commas, newlines or doubled quotes (`""`) |
| Any app | Rows with too few or too many columns, blank or trailing lines, a title row above the header, headers with extra spaces or duplicate names |
| Number handling | Long IDs turned into scientific notation, leading zeros lost, dates in local formats |

## Plan

1. **Collect real files that fail.** Ask users for samples, or log the raw input whenever an import fails. Then make one small sample file for each row of the table above, each with a matching expected-output file.
   → verify: the samples folder has at least one file per row of the table, and each has an expected-output file.

2. **Test the current function against every sample, without changing it.** The failing tests become your list of known bugs.
   → verify: the test run passes and fails exactly as you'd expect from the table, and the failures match what users reported.

3. **Replace the hand-written parsing with a library** (Papa Parse can detect the separator; `csv-parse` gives stricter control). Keep the line-splitting and quote handling out of your own code.
   → verify: all quoting, line-ending and separator tests from step 2 now pass.

4. **Clean up the input before parsing.** Remove the BOM, make line endings consistent, and detect whether the separator is `,`, `;` or tab.
   → verify: the BOM, paste and semicolon tests pass, and no test from step 3 starts failing.

5. **Clean up each row after parsing.** Trim and match headers ignoring case, check that every row has the right number of columns, and convert numbers and dates. Report problems by row number instead of dropping rows silently.
   → verify: a test with a known bad row returns an error naming that row number, and the good rows are still imported.

6. **Add a round-trip test.** Use fast-check (a library that generates random test inputs) to create random rows full of commas, quotes, newlines and Unicode. Write them out with random separators and line endings, parse them back, and check they match the originals.
   → verify: 1,000 or more random runs pass.

7. **Keep the tests growing.** Every new failure a user reports becomes a sample file and a test before it gets fixed.
   → verify: each import bug fix includes a new sample file.

## The trade-off to decide before step 5

To tell users which rows failed and why, the function has to return errors alongside the rows, for example `{ rows: Row[], errors: { row: number, message: string }[] }`. That changes the signature, so every caller needs updating. The alternatives are worse. Throwing on the first bad row makes users fix the file one error at a time. Skipping bad rows quietly is how imports lose data without anyone noticing. I recommend changing the signature.

## Questions that would change the plan

1. Do users upload files, paste text, or both? If they paste, tab-separated data matters most.
2. What does `Row` look like: fixed columns with types, or open-ended?
3. Do you have any failing files already? They're more useful than the sample files I'd make up.

---

## NAM-06

I couldn't find your code: this working directory is empty apart from `.claude/`, so `importCsv` isn't here. The plan below is general, and I've marked where it depends on things I haven't seen.

**What I'm planning for:** people paste CSVs from Excel, Google Sheets, Numbers, LibreOffice and others, and `importCsv` fails on some of them. You haven't said how it fails (it throws, rows come out wrong, or data is silently lost), so finding that out is step 1.

**Assumptions** (if any are wrong, the plan changes):
- The parser is hand-written, for example `split("\n")` and `split(",")`. If it already uses a library like Papa Parse or csv-parse, step 3 gets much smaller.
- "Paste" means text typed into a textarea. That matters because copying cells straight out of a spreadsheet gives **tab-separated** text, not comma-separated. This is often the main cause of breakage.
- `Row` is a fixed shape (known columns), not just `string[]`.

**A simpler option I'm not recommending:** add fixes one bug report at a time. It's cheap, but each fix tends to break another case, because quoting, delimiters and line endings affect each other. A test corpus stops that.

## The plan

1. **Collect real failing inputs.** Gather the files that broke into a `fixtures/csv/` folder, named by the app they came from (`excel-win-semicolon.csv`, `sheets-paste.tsv`, …). Then add hand-made files for the known trouble spots:
   - **Encoding and line endings:** the invisible byte-order mark (BOM) that Excel puts at the start of a file; Windows (CRLF) and old Mac (CR-only) line endings.
   - **Delimiters:** semicolons (European-locale Excel); tabs (copied from a spreadsheet); Excel's `sep=;` first line.
   - **Quoting:** commas, line breaks and doubled `""` quotes inside quoted fields.
   - **Row shape:** trailing blank lines, trailing delimiters, rows with too many or too few cells.
   - **Headers:** headers that are blank, duplicated, or padded with spaces.
   - **Edge cases:** an empty file; a file with only a header row.
   - **Locale formats:** numbers like `1.234,56`, and dates in mixed formats.

   → verify: each fixture has an expected-output file, and a test running all of them fails on today's code for the reported cases. This proves the fixtures reproduce the real bugs.

2. **Decide what happens with bad input** (this needs your call). The signature `Row[]` has no way to report a bad row. The options are: throw, skip the row and warn, or change it to return `{ rows, errors }`. Changing the return type affects every caller.
   → verify: the decision is written down, and the tests check for that behavior, not just "doesn't crash."

3. **Split parsing into two layers:**
   - **Tokenizing** turns text into cells (quotes, delimiters, line endings). Hand this to a well-tested library, Papa Parse or csv-parse, unless yours is already one. It's the hardest part to get right and the least specific to your app.
   - **Normalizing** turns cells into a `Row`: stripping the BOM, detecting the delimiter, mapping headers, trimming, converting types. Keep this as your own code and test it as plain functions.

   → verify: all fixtures from step 1 pass, and `tsc --noEmit` is clean.

4. **Add property-based tests** using fast-check, a library that generates random inputs.
   - **Round-trip:** generate random rows with commas, quotes, line breaks and unicode in them. Write them out as standard CSV (RFC 4180) and import them again. The result must equal the original.
   - **Never crash:** random text must either import or produce your step-2 error. It must never throw an unexpected exception.

   → verify: both properties pass on 1,000+ runs, and any failing case fast-check finds gets saved as a new fixture.

5. **Handle pasted text versus uploaded files.** If uploads also go through this path, garbled characters (Windows-1252 text read as UTF-8) happen *before* `importCsv` sees the string. Fix that where the file is read, not in the parser.
   → verify: a Windows-1252 fixture with `é` and `€` imports correctly through the real upload path.

6. **Check that it works in the app, not just in tests.** Paste a block of cells copied from Excel and from Google Sheets into the real UI.
   → verify: a screenshot shows the expected rows.

## Trade-offs
- **A library costs bundle size.** Papa Parse is roughly 7 KB gzipped. In return you get years of real-world edge cases already handled.
- **Guessing the delimiter can be wrong** on one-column files. You could let users override it, but don't build that until someone needs it.
- **Locale number and date parsing is the deepest rabbit hole.** Only do it if `Row` actually has number or date fields.

## What I need from you
1. The current `importCsv` and the `Row` type.
2. Two or three inputs that actually broke, and what went wrong with each.
3. Your answer on step 2: throw, skip, or return errors?

---

## NAM-07

I couldn't find your code: the working directory is empty apart from `.claude/`, and there's no `importCsv` in it. So this plan is based on the function signature and common failure patterns, not on your implementation. Step 1 replaces that guesswork with your real failures.

## The main point

Start with the files that actually broke, not a list of edge cases. Collect them, turn each one into a test that fails, then fix what those tests show. A wishlist of edge cases tends to cover cases nobody hits and miss the one that does.

## Assumptions (any of these being wrong changes the plan)

- **The parser is hand-written** (something like `split('\n')` then `split(',')`). If you already use a library like Papa Parse or csv-parse, the bugs are probably in configuration or in the step that turns parsed rows into `Row`s.
- **"Paste" means text pasted into a text box.** This matters: copying cells from Excel, Google Sheets or Numbers and pasting them gives **tab-separated** text, not commas. If users paste cells rather than file contents, that alone may explain many of the breaks.
- **The input is already a decoded string**, so you can't fix file encoding inside this function. A garbled `Ã©` was created earlier, when the file was read.

## Simpler option I considered

Swapping a hand-written parser for a well-tested library is the most likely fix, and I'd do it if the parser is hand-written. It handles quoting, embedded newlines and line endings for you. It doesn't fix delimiter guessing, header cleanup or converting rows to `Row`, so those still need the tests below.

## Plan

1. **Collect real failures.** Save every CSV that broke, plus one clean export each from Excel (Windows and Mac), Google Sheets, Numbers and LibreOffice, into `test/fixtures/csv/`. Remove personal data first.
   → verify: each fixture has a one-line note in a README saying which app made it and what went wrong.

2. **Write a failing test for each fixture** that states the expected `Row[]`.
   → verify: the test run fails, and each failure matches the reported break. A fixture that passes means the bug is somewhere else, so note it.

3. **Add table-driven tests for the usual messy-file cases**, where each case is one row of input and expected output:

   | Category | Cases |
   |---|---|
   | Encoding leftovers | UTF-8 byte order mark (BOM, `\uFEFF`) at the start, which Excel adds |
   | Line endings | `\r\n`, a lone `\r` (old Mac), mixed endings, trailing blank lines, no final newline |
   | Quoting | Commas inside quotes, newlines inside quotes, escaped `""`, empty `""` vs an empty field |
   | Delimiters | `;` (Excel in European locales), tabs (pasted cells), Excel's `sep=;` first line |
   | Shape | Rows with too few or too many columns, blank rows, blank or duplicate headers, spaces around headers |
   | Values | Leading zeros (`00123`), decimal commas (`1,5`), mixed date formats, cells with only spaces |

   → verify: every new test fails before the fix, or is marked as already passing.

4. **Decide the error behavior before writing the fix.** I'd recommend changing the return type to `{ rows: Row[]; errors: { line: number; reason: string }[] }`, so bad rows are reported with their line number instead of being silently dropped or failing the whole import. This changes the function's signature, so callers will need updating.
   → verify: `tsc --noEmit` passes once all callers are updated.

5. **Fix the parser**, either by switching to a library or by patching your own, until the tests from steps 2 and 3 pass. Guess the delimiter by counting `,`, `;` and `\t` in the first few lines, counting only characters outside quotes.
   → verify: the full test suite passes and `tsc --noEmit` exits with code 0.

6. **Add a round-trip property test** using fast-check, a library that generates random inputs: generate random rows with quotes, commas and newlines, write them out as CSV, parse them back, and check you get the same rows.
   → verify: it passes 1,000 runs. Any failure it finds becomes a permanent fixture.

7. **Guard against regressions.** Every future bug report adds a fixture before it gets fixed.
   → verify: the fixture folder grows and CI runs the fixture tests.

## Trade-offs

- **Library vs hand-written:** a library brings in a dependency (Papa Parse is about 20 KB minified) in exchange for years of real-world edge cases already handled. Keeping your own parser avoids the dependency but means you maintain all of that yourself.
- **Delimiter guessing** can be wrong on files with a single column or only a few rows. Letting the user override the delimiter is a cheap safety net, but it adds a UI control.
- **Out of scope:** detecting file encoding, and escaping values that start with `=`, `+`, `-` or `@` (formula injection). That escaping only matters if you export these rows back to a spreadsheet.

**What would change this plan:** if you paste the current `importCsv` and one file that breaks it, I can replace the assumptions with specific causes.

---

## NAM-08

I couldn't find `importCsv` in this folder because it's empty, so this plan doesn't come from reading your code. The first step is to read the function and collect real files that break it. Everything after that depends on what those show.

**Assumptions** (if any is wrong, the plan changes):
- The parser is hand-written, for example `split('\n')` and `split(',')`. If it already uses a library such as Papa Parse or csv-parse, the fixes are mostly in your own code after parsing, not in the parsing itself.
- `text` is already a JavaScript string, so the file has already been converted from bytes to text before this function runs.
- "Paste" may mean copying cells from Excel or Google Sheets into a text box. That produces **tab-separated** text, not commas. This alone may explain many of the failures.

**Simpler path considered:** replace the parsing step with Papa Parse and stop there. That fixes quoting, line endings and delimiter detection. It doesn't fix the leftover marker some apps put at the start of a file, renamed or messy headers, numbers written the European way, or Excel turning ZIP codes into numbers. Those happen after parsing, so you need both the library and your own cleanup layer.

## Plan

1. **Collect real failures first.** Gather 5–10 files or pastes that actually broke, with a note of which app produced each. Each one becomes a test file.
   → verify: each file fails the current `importCsv` in a test, so we know it reproduces the bug.

2. **Read the current function and decide what bad input should do.** Today it either throws or returns rows. Decide whether a bad row should stop the whole import, be skipped quietly, or be reported back. I recommend reporting: return `{ rows, errors: [{ line, reason }] }`. The cost is that it changes the function's signature and every caller has to handle errors.
   → verify: the decision is written down, and a type-check (`tsc --noEmit`) passes once callers are updated.

3. **Build a set of test files covering each kind of mess** (stored as test fixtures). Each input file sits next to the `Row[]` it should produce:

   | Kind of mess | Cases |
   |---|---|
   | Hidden marker at the start | Excel's "CSV UTF-8" adds an invisible character (a byte-order mark, `\uFEFF`) to the start of the file. It then becomes part of the first header name, so `"\uFEFFname"` doesn't match `"name"`. This is a very common cause. |
   | Line endings | Windows `\r\n`, Unix `\n`, bare `\r` from old Mac Excel, a mix of these, extra blank lines at the end |
   | Separators | `,`, `;` (Excel in European locales), tab (pasted cells, Excel "Unicode text" export) |
   | Quotes | commas, doubled quotes (`""`) and line breaks inside quoted cells; a quote that never closes; a space before an opening quote |
   | Headers | the same name twice, an empty name, different capitalization or spacing, a title row above the real header |
   | Rows with the wrong number of cells | too few cells, too many, trailing `,,,` from Excel |
   | Values | `1.234,56`, `$1,200`, `45%`, dates in different formats, ZIP codes with leading zeros, `1.2E+10`, `TRUE`/`FALSE`, non-breaking spaces (`\u00A0`), curly quotes |
   | Size | a 50k-row file, to set a time budget |

   → verify: every file is checked by a single table-driven test. The tests should fail against the current code wherever a gap exists.

4. **Split the function into separate stages:** clean up the raw text (remove the start marker, standardize line endings), detect the separator, split into cells, match columns to headers, then convert and check values. Use a library for splitting into cells unless step 2 shows a reason not to. Smaller stages let each kind of mess be fixed and tested on its own.
   → verify: all tests from step 3 pass, and the existing tests still pass.

5. **Add a round-trip property test** with fast-check, a library that generates random test inputs. It creates random rows, writes them out in random CSV styles (separator, quoting, line endings, start marker or not), then checks that `importCsv` gives back the same rows. This finds cases nobody thought to list.
   → verify: it passes across 1,000+ generated cases. Any failure it finds is saved as a permanent test file.

6. **Keep the set of test files growing.** When an import fails for a real user, show which line failed and why, and turn that file (with personal data removed) into a new test.
   → verify: the error message includes the line number, and a test asserts it.

**Source:** your current `importCsv` and the real files that broke it. **Check:** you can run the fixture tests and the round-trip test yourself with your test runner. Passing them, rather than my judgment, is the proof.

## Questions for you
- Where is the code? Point me to it and I'll redo steps 1–2 against the actual function.
- What does `Row` look like: a fixed shape with typed fields, or `Record<string, string>`? Converting values to types is where most of the mess-handling lives.
- How should a bad row behave: stop the import, be skipped, or be reported back?

---

## NAM-09

No code has changed. Your prompt asks for a plan with no definition of what "handles messy files" means and no evidence of what actually broke. Below are the four answers you asked for, then a rewritten prompt. I haven't seen your `importCsv` source, so the rewrite has placeholders for that.

## 1. What a professional would do that you're not asking for

- **Collect the real failures before planning anything.** "Sometimes breaks" is a symptom. A professional first gathers the files that broke and sorts them by cause: wrong text encoding, wrong delimiter guess, a newline inside a quoted value, ragged rows, a header problem, or a type-conversion problem.
- **Write down what "correct" means.** For each kind of messy input, decide whether the function should accept it, repair it and warn, or reject it with a line number. Without that contract, no test can pass or fail.
- **Split the problem in two.** Parsing (turning bytes into a grid of strings) is a solved problem. Interpreting (turning `"1.234,56"` into a number or `45000` into a date) is where your app's own logic lives. Most hand-written importers mix the two together.
- **Decide whether to write a parser at all.** The usual answer is to use a well-tested parser such as Papa Parse or `csv-parse` and own only the interpretation step. The plan should state that decision and its trade-offs.
- **Question the input type.** By the time you have `text: string`, the bytes have already been decoded. If the decoding was wrong, the damage is done. Pasted spreadsheet cells also usually arrive as **tab-separated** text, not CSV.
- **Cover the risks nobody mentions:** a header named `__proto__` that pollutes objects, cells starting with `=` that become formulas if you ever export them again, and very large pastes that freeze the page.

## 2. The rawest material to start from

- **The actual bytes users pasted or uploaded when it broke**, not a description of them.
- **Fresh exports of one known reference spreadsheet** from each app: Excel on Windows and on Mac (plain CSV, "CSV UTF-8" and "Unicode Text"), Google Sheets, Apple Numbers, and LibreOffice set to a German or French locale. Include clipboard pastes from each app as well as saved files.
- **The CSV format spec (RFC 4180)**, read as the baseline that real files depart from, not as a description of what users will send.
- **The current `importCsv` source and the `Row` type.**

## 3. Methods and tools

- **Dialect detection**, which means working out the file's format rules: the delimiter (`,` `;` tab `|`), the quote character, and the line ending (CRLF, LF, or CR-only from old Mac Excel). Python's `csv.Sniffer` is the reference design.
- **Encoding handling:** detect the byte-order mark (BOM), decode with `TextDecoder('utf-8', { fatal: true })`, and fall back to `windows-1252`. Also handle UTF-16, which Excel's "Unicode Text" export produces.
- **Test cases from other projects:** `csv-spectrum` (shared parser test cases with expected JSON output) and the Papa Parse test suite.
- **Property-based testing with `fast-check`:** generate random tables, write them out in each format variant, parse them back, and check that the result equals the original table.
- **Differential testing:** compare your output against Papa Parse or `csv-parse` on the same inputs, and investigate every disagreement.
- **Golden-file tests in Vitest:** the corpus files paired with their expected `Row[]` output.
- **Fuzzing** to catch crashes and runaway processing time on large or malformed input.

## 4. What shows the result is right, apart from you or me

- **The cross-app check:** the same reference sheet, exported from every app, parses to an identical `Row[]`. This is the strongest check because the right answer is known before any code runs.
- `csv-spectrum`'s expected outputs.
- The round-trip property holding across thousands of generated cases.
- No unexplained disagreements with an established parser.
- Every file a real user reported as broken now has a passing regression test.

## Rewritten prompt

```
I have `importCsv(text: string): Row[]` in a TypeScript side project
(source: <path>, Row type: <path>). Users paste or upload CSVs from many
spreadsheet apps and it sometimes fails. I want a plan to make it reliable
against real-world files. Plan only; don't change code.

Inputs to work from:
- Failing samples: <dir of raw files / pasted text that broke, as bytes>
- Reference exports: one known spreadsheet (<path>) exported from Excel
  Win/Mac (CSV, CSV UTF-8, Unicode Text), Google Sheets, Numbers, and
  LibreOffice in a comma-decimal locale, plus clipboard pastes from each.
  If I don't have these yet, list exactly which ones to make.

The plan must:
1. Classify every failing sample by root cause (encoding, delimiter,
   line endings, quoted newlines, ragged rows, headers, type conversion).
2. Propose a written input contract: for each class, accept / repair with
   a warning / reject with line and column. Include what the return type
   needs in order to report warnings and errors.
3. Separate parsing (bytes -> string grid) from interpretation
   (grid -> Row). Recommend building vs. adopting Papa Parse or csv-parse
   for parsing, as a trade-off matrix (correctness, bundle size, control,
   maintenance).
4. Say whether the signature should accept bytes (Uint8Array/File)
   instead of an already-decoded string, and how encoding detection works
   (BOM, strict UTF-8, windows-1252 fallback, UTF-16).
5. Cover dialect sniffing, including tab-separated clipboard pastes.
6. Cover locale numbers, Excel date serials, leading zeros, duplicate or
   blank headers, `__proto__` headers, formula-injection prefixes, and a
   size limit for large inputs.
7. Define verification that doesn't rely on anyone's judgment:
   - every reference export parses to an identical Row[]
   - csv-spectrum cases pass
   - a fast-check round-trip property across dialects
   - differential tests against an established parser, with every
     disagreement explained
   - each failing sample becomes a Vitest regression test
8. Order the work by how many real failures each step fixes, and give
   each step a pass/fail check.

Flag any assumption you make about my inputs instead of resolving it silently.
```

The weakest part of the rewrite is that it depends on the failing samples. If you never kept the files that broke, step 1 has nothing to classify. In that case, start by logging the raw input whenever `importCsv` throws or returns an empty result, and run this prompt once you've collected some.

---

## NAM-10

Validating my understanding: `importCsv` fails on some real files pasted from different spreadsheet apps, you don't yet know which variations cause the failures, and you want a plan that makes it reliable without breaking files that already work.

I couldn't find the code: the working directory holds only a `.claude` folder. So this plan is written without seeing your implementation, and step 2 depends on what it looks like.

**Assumptions** (if any of these is wrong, the plan changes):
- The parser is hand-written, for example splitting on `\n` and `,`. That is the most common root cause of this kind of breakage.
- Users paste text into a text box rather than uploading a file. Then the browser has already decoded the text, so character-encoding problems show up as garbled characters, not as parse errors.
- `Row` has a fixed set of columns that you look up by header name.

**Simpler path considered:** replace the parser with a proven library such as Papa Parse or `csv-parse`, and stop there. **I'm recommending this as the core of the plan, not just as an alternative.** Messy CSV is a solved problem, and a hand-written parser will keep hitting new edge cases. A library alone won't cover everything, though. Choosing the delimiter, matching headers and deciding what to do with bad rows are your app's rules, so they still need their own layer and tests.

## The plan

**1. Collect real failing files before changing anything.**
Add logging that saves the first ~500 characters of each failed input and the error, or ask users to send you files that broke. Then export the same small sheet from Excel (Windows and Mac, in US and European regional settings), Google Sheets, Numbers and LibreOffice. Store everything in `fixtures/`.
→ verify: at least one fixture reproduces each failure that has been reported.

**2. Write a test for each messy-input case, and confirm the current code fails it.**
These are the usual culprits:

| Case | Where it comes from |
|---|---|
| Byte-order mark (`\uFEFF`, an invisible character at the start of the file) | Excel's "CSV UTF-8" export. It breaks matching on the first header. |
| `\r\n` or lone `\r` line endings | Windows; old Mac Excel |
| `;` as the delimiter | Excel in locales that use `,` as the decimal separator, such as much of Europe |
| **Tab-separated text** | **Copying cells straight from any spreadsheet and pasting them gives tabs, not commas.** This is likely a big source of your "paste" failures. |
| A `sep=;` first line | An Excel-specific hint line |
| Quoted fields that contain commas, newlines or `""` | Any app |
| Blank trailing lines, trailing delimiters, rows with too few or too many fields | Any app |
| Duplicate, blank or space-padded headers | Hand-edited sheets |
| `1.234,56` decimals, mixed date formats | Locale settings. This is about converting values to types, not about parsing. |

→ verify: running the test suite shows each new case failing for the expected reason, not because of a typo in the test.

**3. Split `importCsv` into stages:** normalize (strip the byte-order mark, unify line endings, drop the `sep=` line) → detect the delimiter (comma, semicolon or tab) → parse (with the library) → map headers (trim, match case-insensitively) → convert and validate each row.
→ verify: all step-2 tests pass, earlier tests still pass, and `tsc --noEmit` is clean.

**4. Add a round-trip property test.** Generate random rows containing quotes, commas, newlines and Unicode, write them out with a known-good CSV writer, parse them back, and check that you get the same rows. `fast-check` can generate the inputs. This catches edge cases nobody thought to list.
→ verify: the property test passes over 1,000+ generated inputs.

**5. Keep the failure logging from step 1 in production.**
→ verify: a deliberately broken paste produces a log entry.

## A decision you need to make first

The signature `Row[]` has no way to report a partly bad file. You can:
- **Throw on the first bad row.** The signature stays the same, but one bad line rejects the whole paste.
- **Return `{ rows, errors }`.** Users can fix only the bad lines, but every caller has to change.

I recommend `{ rows, errors }`, because users paste messy data and need to know which line failed. It is an API change, though, so it's your call.

If you share the current `importCsv` and one file that breaks, I can confirm or rule out the hand-written-parser assumption and make step 2 specific to your code.

---

## NAM-11

I couldn't find your project: the working directory is empty, and I can't see `importCsv`. So this plan is based only on your description. Before I write the full plan, I'm pinning down the problem, because "it sometimes breaks" can mean very different fixes.

## Draft problem statement

- **User:** People who paste CSV text exported from spreadsheet apps (Excel, Google Sheets, Numbers, LibreOffice, and others) into your app.
- **Problem:** `importCsv(text: string): Row[]` fails on some of these pastes. It's not yet known whether it throws an error, returns wrong rows, or silently drops data.
- **Impact:** Unknown. How often it happens, and whether bad data goes in unnoticed, decides how much this matters. Silently wrong data is much worse than an error message.
- **Evidence:** Your reports that it "sometimes breaks." No failing sample files yet.
- **Constraints:** TypeScript side project. The function signature probably shouldn't change for callers. You asked for a plan only, with no code changes.
- **Known unknowns:** Which of these common causes actually show up in your failures:
  - Quoted fields that contain commas, quotes (`""`), or line breaks.
  - Line endings: `\r\n` (Windows), `\r` (old Mac), or mixed.
  - A UTF-8 byte-order mark (BOM), an invisible character at the start that Excel adds and that corrupts the first header name.
  - Delimiters other than commas. Excel in European locales uses `;`, and pasting straight from a spreadsheet gives tabs.
  - Locale number formats such as `1.234,56`.
  - Trailing empty lines, rows with the wrong number of fields, blank or duplicate headers.
  - Whitespace around fields, and smart quotes.

One warning: paste is its own input path. Copying cells straight out of Sheets or Excel gives tab-separated text, not CSV. If people paste that way, a comma-only parser will fail every time, not just sometimes.

## Two questions that shape the plan

1. **Do you have any inputs that failed?** Even 3–5 real pastes, with the app each came from, would turn guesses into test fixtures. Without them, the plan's first step is collecting them.
2. **What does "breaks" look like, and what should happen with bad input?** It might throw, return wrong rows, or drop data. When a file can't be handled, should the function reject it with a clear error, or import what it can and report the rows it skipped?

## What the plan will roughly cover once you answer

The point of the plan is to prove it works, not just add patches. The steps:
1. Build a test set from real exports of each app.
2. Write one failing test for each cause above that's confirmed.
3. Decide whether to keep a hand-written parser or switch to a mature library such as Papa Parse, which already handles quoting, BOMs, and delimiter detection.
4. Add a test that feeds in randomly generated data and checks that writing it out and parsing it back gives the same rows.

Is the problem statement above correct, and can you answer the two questions? Then I'll look at what else the change touches and write the full step-by-step plan, with a check for each step.

---

## NAM-12

I'm using the define-the-problem skill to make sure we have a clear user problem before designing a solution.

I can't see your code. This folder is empty and `importCsv` doesn't appear anywhere in it. So below is a draft problem statement built from what you told me, followed by the two questions that most affect the plan.

**[Stage: Problem Definition]**

## Problem Statement (draft)

**User**: People using your side project who paste CSV text exported from different spreadsheet apps (Excel, Google Sheets, Numbers, LibreOffice, and so on).

**Problem**: `importCsv(text: string): Row[]` sometimes fails on these pastes. It either throws or returns wrong rows. We don't yet know which of those happens, or on which inputs.

**Impact**: Unknown. It could be a failed import the user can see, or bad data that goes in silently. Silent bad data is worse, because nobody notices it until later.

**Evidence**: "It sometimes breaks." So far there are no saved failing samples and no error logs.

**Constraints**: TypeScript. The input is a pasted string, not a file, so encoding is already decoded by the time it arrives. You asked for a plan only, with no code changes.

**Known Unknowns**:
- Which inputs actually fail. Likely candidates are:
  - a byte-order mark (BOM): invisible bytes some apps put at the very start of the text
  - `\r\n` line endings
  - quoted fields that contain commas or line breaks
  - escaped quotes (`""`)
  - `;` or tab as the separator, which is common in European locales or when copying straight from a sheet
  - trailing blank lines
  - rows with different numbers of columns
  - duplicate or blank headers
  - decimal commas (for example, `1,5` meaning 1.5)
- Whether the parser is hand-written or uses a library such as Papa Parse or `csv-parse`.
- What `Row` requires (fixed columns? typed values?), and how a bad row should be handled: reject the whole import, skip the row, or report it.

**Red flags:** The Evidence field is thin. With no real failing samples, any plan would be built on guesses about what breaks. Collecting real failures is cheap and it changes the plan.

## Two questions before I plan

1. **Do you have any pastes that failed, or can you describe what went wrong?** Did it throw, give the wrong column count, or merge rows? Which app did the data come from? Even two or three real samples beat guessing.
2. **Is the parser hand-written or a library, and what should happen to a bad row?** This decides whether the plan is "move to a proven parser and add a normalizing step in front of it" or "harden the existing parser." It also sets what "handles messy files" means: never throw, or always tell the user which rows failed.

If you'd rather skip these questions, say so and name the cost, for example: "skip DTP, I accept planning against guessed failure modes." I'll then go on to map what the change touches and write the plan from the list of likely candidates above.
