# Blind packet: expert-baseline-before-switch

## EXP-01

## Before the rewrite: what's weak in the current prompt

The prompt assumes the answer. "I think it will be more accurate" is a guess, and it hasn't been tested. No one has measured how accurate the current rules are, or decided what counts as "urgent." A plan built on this prompt will probably end up justifying the switch instead of testing whether it's worth making.

### 1. What a professional would do that you're not asking for

An applied ML or evaluation engineer would:

- **Measure the current rules first.** Right now you can't say whether the LLM is "more accurate," because the rules have no score to compare against.
- **Define "urgent" so it can be checked.** For example: "needed action within 48 hours, or a real cost if missed." Without a definition, both systems get graded by gut feel.
- **Price the two kinds of error separately.** Missing a truly urgent task usually costs much more than a false alarm. Too many false alarms also cost something, because you learn to ignore the flag. The decision should use a weighted cost, not plain accuracy.
- **Write the switching rule before running the test.** For example: "Switch only if urgent-task recall improves by at least X, precision doesn't drop by more than Y, and cost stays under $Z a month." Setting this in advance stops you from moving the goalposts once you see results.
- **Include the cheaper options.** Fix the rules using an error analysis, or use a hybrid where the rules handle clear cases and the LLM handles only ambiguous ones. Switching outright is one option, not the only one.
- **Count costs beyond accuracy.** Every task's text gets sent to a third party. You add latency, a per-call cost, and an outage risk. Results can vary between runs, and they can shift when the provider updates the model.
- **Check whether the flag matters.** If you ignore or override flags today, a better classifier won't change anything.

### 2. The rawest material

Use your own task history, not your impression that "the rules feel wrong." That means:

- **Task records:** text, created date, due date, completion time, how often each task was rescheduled, and whether it went overdue.
- **Rule logs:** which rule fired on which task. If these aren't logged, reconstruct them by re-running the rules over the history.
- **Your behavior:** what you actually did first, and what you missed. This shows what was really urgent to you, which beats a label you assign today with hindsight.

### 3. Methods and tools

- **Error analysis on the current rules.** Build a confusion matrix (a table of correct flags, false alarms, misses, and correct passes) from history. Group the misses by cause.
- **A labeled ground-truth set.** Label tasks blind, without seeing either system's output. Oversample likely-urgent tasks, because they're rare. Re-label a subset a week later to check that your own labels are consistent.
- **A split between development and test data.** Tune the LLM prompt on one set and score it once on a held-out set. Otherwise the prompt gets fitted to the test.
- **The right metrics.** Precision and recall on the urgent class, a cost-weighted score, and bootstrap confidence intervals (resampling to show how much the numbers could move by chance). McNemar's test is a standard check for whether two classifiers differ on the same items.
- **A sample-size check.** A personal app may have only a few dozen urgent tasks. With fewer than about 50, only large differences will show up, and the plan should say that.
- **A consistency check.** Run the LLM several times on the same inputs and see how often its answer changes.
- **Shadow mode.** Run the LLM alongside the rules for 2 to 4 weeks, logging its output without showing it, then compare.
- **Tooling.** A spreadsheet or notebook for labeling and analysis, an eval harness such as promptfoo, and the LLM API with structured output.

### 4. What would show the result is right, apart from you or me

- A held-out set you labeled **before** seeing either system's predictions.
- Real outcomes from the shadow-mode period: which tasks went overdue, slipped, or caused trouble, and which system had flagged them.
- The switching rule you wrote in advance. The data either meets it or it doesn't.

---

## Rewritten prompt

```
My personal to-do app flags tasks as "urgent" using hand-written rules. I'm
considering replacing them with an LLM classifier. My hypothesis is that it
would be more accurate, but I haven't measured that. Plan how to decide
whether to switch. Plan only: don't write or change any code.

The plan must:

1. Define "urgent" so it can be checked (e.g., "needed action within N hours,
   or a real cost if missed"), and say how I settle borderline cases.

2. Start from raw data, not my impressions: my task history (text, created,
   due, completed, rescheduled, overdue) and which rule fired on each task.
   Say what to export, and how to reconstruct rule firings if they weren't
   logged.

3. Measure the current rules first: build a confusion matrix from history
   and group the misses and false alarms by cause.

4. Build a ground-truth set: how many tasks, how to sample them
   (oversampling likely-urgent ones), labeling blind to both systems, and a
   repeat-labeling check on my own consistency. Split it into a dev set for
   prompt tuning and a held-out test set that gets scored once.

5. Set the switching rule before any testing: precision and recall on the
   urgent class, a cost weighting for misses vs. false alarms, and limits on
   monthly API cost and latency. Report results with confidence intervals
   and a paired significance test (e.g., McNemar). If my data has too few
   urgent tasks to detect a meaningful difference, say so up front.

6. Compare at least three options: (a) improved rules based on the error
   analysis, (b) a hybrid where the rules decide clear cases and the LLM
   handles ambiguous ones, (c) an LLM-only classifier. Include a check of
   how often the LLM's answer changes across runs on the same input.

7. Cover the non-accuracy costs: privacy (task text sent to a third party),
   cost per month, latency, outage fallback, and drift when the provider
   updates the model.

8. Validate outside the lab: a 2-4 week shadow-mode run where the LLM logs
   its predictions without showing them, judged by real outcomes (tasks
   that went overdue or caused problems) and not by my opinion afterward.

9. Check whether the flag changes my behavior at all. If I ignore it, say
   that the classifier isn't the bottleneck.

Output: the steps in order, each with its pass/fail check, the decision
rule, and what result would make me keep the current rules.
```

One trade-off to be aware of: this turns an afternoon decision into a few hours of labeling plus a few weeks of shadow mode. If the cost of a missed urgent task is low, a quick version is enough: label about 100 tasks blind, score both systems, and apply a written switching rule. That keeps most of the rigor for much less effort.

---

## EXP-02

I'm starting with the define-the-problem step, which pins down the problem before any plan for solving it. Your request has a gap at the very start: **nothing shows yet that the rules are inaccurate.** "More accurate" can't be tested until two things exist: examples of the rules getting it wrong, and a set of your own tasks labeled urgent or not urgent by you. Without that set, any comparison between the rules and an LLM is guesswork.

## Draft problem statement

**User**: You, as the only user of your personal to-do app.
**Problem**: The hand-written rules that flag tasks as urgent may be getting it wrong, either by missing urgent tasks or by flagging ones that aren't. *No specific failure has been named yet.*
**Impact**: Unknown. A missed urgent task can mean a missed deadline. Too many false flags train you to ignore the flag. How often either happens hasn't been measured.
**Evidence**: "I think it will be more accurate." This is a belief, not an observation.
**Constraints**: Unknown. Likely candidates: what each API call costs, delay when you add a task, whether the app must work offline, and whether you're willing to send your task text to an outside provider.
**Known unknowns**:
- Which way the rules fail: missed urgent tasks or false alarms. Each one calls for a different fix.
- What "urgent" means to you. If it depends on hidden context, like who the task is for, an LLM can't see that context either.
- Whether some ground truth already exists, such as tasks you manually flagged or unflagged, or completion dates compared with due dates.
- Whether adjusting the rules would close the gap at much lower cost.

## Red flags

- **No evidence.** The case for switching rests on "I think." This is the flag that matters most.
- **Many known unknowns.** Four of them, and the first two could change the answer completely. For example, if the rules only miss tasks with no due date, a single new rule might fix it.
- **Solution stated before the problem.** "Use an LLM" came before "here's what goes wrong." That's fine as a guess to test, but the decision plan has to be free to conclude "keep the rules."

## Two questions before I continue

1. **What has the urgency flag gotten wrong recently?** Two or three real examples would help, such as "the dentist reschedule wasn't flagged" or "every task with 'email' in it gets flagged."
2. **Does your app keep any history** you could use as ground truth? For example: tasks you manually re-flagged, completion dates versus due dates, or tasks that became overdue.

Once the problem is settled, the next steps are a check of what the switch would affect, then the decision plan itself. Its core will be a labeled set of your past tasks, scored against both the rules and the LLM, with a pass bar you set in advance. That bar covers how many errors each makes and what the LLM costs, how long it takes, and what it means for privacy. I'll keep it to a plan and won't touch any code.

If you'd rather skip this step, name what you're giving up, for example: "skip DTP, I accept the risk of building on an unstated problem."

---

## EXP-03

The biggest gap in the current prompt is that it never says what "accurate" means. In a personal app, the only judge of "urgent" is you, and your own judgment shifts from week to week. If your labels agree with themselves only about 80% of the time, no classifier can measurably beat 80%. Without measuring that first, you can't tell a real improvement from noise.

## 1. What a professional would do that you're not asking for

- **Define the label before choosing a model.** Write down what "urgent" means to you: a deadline within N days? Consequences if it slips? Someone waiting on it? Disagreements about meaning often look like classifier errors.
- **Measure the current rules before replacing them.** Read through the tasks the rules got wrong and group the mistakes by type. If most fall into one fixable pattern, such as missing "EOD" as a deadline cue, fixing one rule may beat switching to an LLM.
- **Count both kinds of mistake, and weigh them differently.** A missed urgent task usually costs more than a false alarm. Decide how much more before comparing the two systems.
- **Fix the decision rule in advance.** Before seeing any results, write down: "Switch only if the LLM misses at least X fewer urgent tasks, and nothing else gets worse past a set limit." This stops you from reading the results to fit the answer you hoped for.
- **Count the costs that aren't accuracy:**
  - Privacy: your task text gets sent to an API.
  - Speed, money, and offline use.
  - Consistency: the same task can get different answers.
  - Model updates can change behavior without warning.
  - Time handling: an LLM needs today's date passed in, while rules handle dates exactly.
- **Consider a mix.** Keep rules for clear-cut cases like explicit deadlines and send only ambiguous tasks to the LLM.

## 2. The rawest material to start from

Your gut sense that "the rules miss things" is already a summary. A professional would start from:

- **Your full task history:** text, creation time, due date, completion time, edits, snoozes, re-prioritizations, and tasks that went overdue or were dropped.
- **What actually happened:** which tasks you did first, which ones slipped and hurt, and which flagged tasks you ignored.
- **The rule source code,** so you can see what each rule was meant to catch.

## 3. Methods and tools

- **A labeled "gold set":** 150–300 past tasks you label yourself, without seeing either classifier's output. Include hard cases on purpose.
- **A consistency check on yourself:** relabel 50 of them about a week later and measure how well you agree with your past self (Cohen's kappa, an agreement score that corrects for chance). That sets the ceiling for any classifier.
- **Separate tuning and test sets:** adjust the prompt on one set and score it once on the other. Otherwise the prompt gets tuned to the test.
- **Standard scoring:** a confusion matrix (a table of right and wrong calls for each class), precision and recall on "urgent", and a cost-weighted error score.
- **McNemar's test** on the cases where the two systems disagree. It shows whether the difference is bigger than chance at your sample size.
- **Repeated runs:** run the LLM at temperature 0 (its least random setting), 3 times per task, to measure how often its answer changes.
- **Tooling:** a small eval script or promptfoo, plus a spreadsheet for labeling.
- **Shadow mode:** run both systems side by side for 2–4 weeks, log both outputs, and act only on the rules.

## 4. What shows the result is right, other than you or me

- **Your past labels,** saved with timestamps before either system ran, so they can't drift to match the outputs.
- **What happens during shadow mode:** missed deadlines and tasks you escalated by hand that one system flagged and the other didn't.
- **Your self-agreement score** as the reference: a gap smaller than your own inconsistency doesn't count.
- **The McNemar p-value,** checked against the decision rule you wrote down before seeing results.

## Rewritten prompt

```
My personal to-do app flags tasks as urgent using hand-written rules. I suspect
an LLM classifier would be more accurate. I want a plan for testing that belief
before I switch. Plan only — don't write or change any code.

The plan should cover:

1. Defining "urgent": help me write a definition I can apply the same way every
   time, and say how much a missed urgent task costs compared with a false alarm.

2. Raw data: say what to export from my task history (text, created/due/completed
   times, edits, snoozes, overdue or dropped tasks) and how to use what actually
   happened to those tasks as evidence about urgency.

3. Checking the current rules: a way to sort the rules' mistakes by type, and a
   checkpoint where I decide whether fixing the rules is enough and stop there.

4. A gold set: how to pick and label 150–300 tasks without seeing either system's
   output, how to relabel a subset later to measure my own consistency (Cohen's
   kappa), and how to split the tasks into a tuning set and a test set.

5. Comparison: the scoring (confusion matrix, precision and recall on "urgent",
   cost-weighted error), McNemar's test on the cases where the systems disagree,
   how much the LLM's answers change across repeated runs, and whether
   date-relative urgency needs today's date passed in.

6. Costs besides accuracy: privacy of sending task text to an API, speed, money,
   offline behavior, and model updates changing behavior. Also consider a mix
   where rules handle clear cases and the LLM handles ambiguous ones.

7. A decision rule written before I see any results: the exact conditions that
   mean switch, mix, or keep the rules. Then a 2–4 week shadow-mode run as the
   final real-world check.

Challenge my assumption that the LLM will be more accurate, and tell me if my
sample size is too small to detect a difference.
```

The main trade-off: the rewrite asks for several hours of labeling you could skip. Without it, though, "more accurate" is just a belief, and switching gives up the predictability and privacy the rules give you now.

---

## EXP-04

**[Stage: Problem Definition]** I'm using the define-the-problem skill to pin down the problem before planning.

The biggest gap: there's no evidence yet that the current rules are inaccurate. "I think it will be more accurate" is a guess to test, not a finding. So the plan starts by measuring how often the rules get it wrong. If they rarely miss, there's nothing to switch for. (The working directory is empty, so this plan isn't based on your code.)

## Problem statement (draft)

- **User:** You, the only user of the app.
- **Problem:** The rules may flag the wrong tasks as urgent, either missing truly urgent ones or flagging ones that aren't. Neither has been measured.
- **Impact:** Unknown. A missed urgent task costs much more than a false alarm.
- **Evidence:** None yet, only a hunch.
- **Constraints:** It's a personal app, so cost, privacy and upkeep are all yours to carry.
- **Known unknowns:** How often the rules are wrong, which way they're wrong, and whether a small rule tweak would fix it.

**Red flag:** no evidence. That's why the plan below measures before it decides.

## Plan for deciding

1. **Define "urgent" in one sentence** (for example, "needs action within 48 hours or something bad happens"). Without this, neither approach can be graded.
   → verify: you can label 10 tasks using it without hesitating.

2. **Build a hand-labeled test set.** Export 150–300 real tasks, past and current. Label each one urgent or not, with the rule output hidden so it can't bias you. Also use what actually happened as a check: tasks that went overdue and hurt were urgent.
   → verify: a file of labeled tasks with at least 25 urgent ones. Fewer than that makes the comparison mostly noise.

3. **Measure the rules first.** Count how many urgent tasks they missed and how many they flagged wrongly. Then sort the mistakes by cause, for example "no due date", "vague wording" or "depends on another task".
   → verify: you have the two error counts and a list of error causes.
   - **Decision point:** if the rules make few mistakes, or the mistakes come from one or two fixable causes, fix the rules and stop. This simpler path is likely cheaper, and you only skip it if the errors are spread across many causes that rules can't easily express.

4. **Set the bar to switch before you test the LLM.** You already expect the LLM to win, and writing the bar down first keeps that expectation from bending how you read the results. An example bar: "Switch only if the LLM misses at least 50% fewer urgent tasks, adds no more than N false alarms, and costs under $X a month."
   → verify: the bar is written down and dated before step 5 runs.

5. **Test the LLM on the same labeled set**, outside the app with no app changes. Give it your step 1 definition. Run each task three times, because the same task can get different answers.
   → verify: you have the same counts as step 3, plus how often the three runs disagree.

6. **Compare against the bar, and judge on more than accuracy.**

| What you'd gain with the LLM | What you'd give up |
|---|---|
| It handles vague, free-text tasks | The same task can get a different answer on different runs |
| No rules to maintain | It's harder to explain why a task was flagged |
| | Your task text goes to an outside service, unless you run a local model |
| | You pay per call, add delay, and need a plan for when the service is down or you're offline |

   → verify: each row of the bar from step 4 is marked pass or fail.

7. **Consider a hybrid.** The rules decide the clear cases and the LLM handles only the ones the rules can't settle. This often captures most of the gain at a fraction of the cost.
   → verify: re-score step 5's results on just the tasks the rules can't settle.

## Two questions that would change the plan

1. **When the rules have been wrong, was it mostly missed urgent tasks or false alarms?** That decides which error count the bar in step 4 should focus on.
2. **Are you willing to send your task text to a cloud API?** If not, the LLM option means a local model, which shifts both accuracy and setup cost.

Once you confirm or correct the problem statement, the next step is a short check of what the switch would touch in the app.

---

## EXP-05

The real question is whether the rules are actually wrong, and how. You don't have that evidence yet, and "I think the LLM will be more accurate" is a guess to test before acting on it. So the plan measures first and decides second. It also gives the cheapest fix, improving the rules, a fair chance to win.

## Problem statement (draft)

- **User:** you, as the only user of your to-do app.
- **Problem:** the rules may flag the wrong tasks as urgent. Unconfirmed: we don't know whether they miss urgent tasks, flag too many, or both.
- **Impact:** unknown. A missed urgent task costs more than a false alarm, but how often does either happen?
- **Evidence:** a hunch. **This is the main gap.**
- **Constraints:** a personal project, so cost, upkeep and privacy count more than they would for a team.
- **Unknowns:** how often the rules fail, why they fail, and whether you're willing to send task text to an outside API.

## Decision plan

**1. Decide what "accurate" means before measuring anything.**
Pick which error matters more to you: missing an urgent task (recall, the share of truly urgent tasks that get flagged) or false alarms (precision, the share of flagged tasks that really are urgent). Write the switch rule down now, so you can't adjust it after seeing results. For example: "Switch only if the LLM catches at least 3 more truly urgent tasks per 100, adds no more false alarms, costs under $2 a month, and I'm comfortable with the privacy trade."
→ *Done when:* the rule is written down.

**2. Build an answer key from your real tasks.**
Export about 150–300 past tasks. Label each one urgent or not urgent from what you know in hindsight. Hide the rules' verdict while you label, so it doesn't sway you. Set aside a third of them as a test set and don't look at it until step 5.
→ *Done when:* you have a labeled file and a separate test set.

**3. Score the current rules and sort their mistakes.**
Measure recall and precision on the labeled tasks. Then group every mistake by cause: a missing keyword, a date the rules didn't parse, context the rules can't see (like "taxes" in April), or a task you couldn't label consistently yourself.
→ *Done when:* you have numbers plus a count of mistakes per cause.

**4. Check the cheaper fix first.**
If most mistakes come from fixable causes like keywords or dates, patch the rules and score them again. Only mistakes that need judgment (context, implied deadlines, vague wording) are the kind an LLM is likely to fix better.
→ *Done when:* you've scored the improved rules. If they now meet the step 1 rule, stop here.

**5. Score the LLM on the same tasks.**
Tune the prompt on the non-test tasks only, then run it once on the test set. Run it 3 times, because an LLM can give different answers to the same task, and record how often it disagrees with itself. Also record cost per task and response time.
→ *Done when:* you have LLM numbers next to the rules' numbers.

**6. Apply the step 1 rule, accounting for noise.**
With about 100 test tasks of which maybe 15 are urgent, a difference of 1–2 tasks is chance. Count only gaps bigger than that.
→ *Done when:* the outcome is switch, stay, or hybrid, with the numbers behind it.

## Trade-offs beyond accuracy

| | Rules | LLM |
|---|---|---|
| Cost | Free | Charged per task |
| Works offline | Yes | No |
| Privacy | Task text stays on your machine | Task text goes to an API provider |
| Explains its decision | Yes, you can see which rule fired | Only an explanation it generates, which may not reflect why it decided |
| Same answer every time | Yes | No |
| Upkeep | You edit the rules | You maintain the prompt, and model updates can change its behavior |

A hybrid is also possible: keep the rules for clear cases like due-today items and ask the LLM only about tasks the rules can't decide.

**Simpler path considered:** just try the LLM for a week and see how it feels. I don't recommend it, because without an answer key you'd be comparing impressions, and both systems will look fine on most tasks.

Two questions would change this plan the most:
1. Does it bother you more when urgent tasks get missed, or when unimportant ones get flagged?
2. Are you willing to send your task text to a third-party API? If not, the comparison changes to a local model or improved rules.

---

## EXP-06

I'm using the define-the-problem skill to pin down the problem before planning. The app's code isn't in this directory, so everything below comes from your message alone.

**The main gap:** you *think* the LLM will be more accurate, but nothing yet shows the current rules are inaccurate. So the first part of the plan is to measure whether there's a problem at all. Comparing the two approaches comes after that.

## Draft problem statement

- **User:** You, as the only user of your to-do app.
- **Problem:** The hand-written rules may flag the wrong tasks as urgent. That means false alarms (non-urgent tasks flagged) or misses (urgent tasks not flagged).
- **Impact:** Unknown. A miss could mean a deadline slips. A false alarm adds noise and teaches you to ignore the flag.
- **Evidence:** None yet. "I think it will be more accurate" is a guess.
- **Constraints:** It's a personal app, so cost, response time, privacy (task text would go to an API) and upkeep all fall on you.
- **Known unknowns:** How often the rules are wrong today, and whether misses or false alarms cost you more.

**Red flags:** no evidence, and the cost of doing nothing is unknown. Both mean measure first, decide second.

## Plan for deciding

1. **Build a labeled set of tasks.** Take about 100–200 real tasks, including old ones. Mark each one urgent or not by hand, without looking at what the rules said. → *verify:* the file exists, every task has your label, and both classes are present (at least ~20 urgent).
2. **Score the current rules on that set.** Count misses and false alarms. → *verify:* a 2×2 table of results and a recall/precision number. Recall is the share of truly urgent tasks that got flagged. Precision is the share of flagged tasks that are truly urgent. **Decision point:** if the rules almost never fail where it matters to you, stop here. You have no problem worth an API dependency.
3. **Look at why the rules failed.** Sort each error into a cause, such as missing keyword, date-parsing gap or context the rules can't see. → *verify:* every error has a cause. If most causes are cheap rule fixes, try fixing the rules first. That's the simpler option, and the LLM has to beat it.
4. **Run the LLM on the same set.** Use a fixed prompt. Write the prompt using a few tasks, then score it on the rest, so you don't tune it to the answers. → *verify:* the same 2×2 table, plus run it twice to check that the answers don't change between runs.
5. **Compare against criteria you set before step 4.** For example: "switch only if misses drop by at least X, false alarms don't rise by more than Y, cost per month stays under $Z, and the app still works when the API is down." → *verify:* the criteria were written down before you saw the LLM's results, and each one gets a yes or no.
6. **Optional: a trial period.** Run both side by side for 2–4 weeks and log the cases where they disagree. → *verify:* the disagreement log, with your label on each case.

**Trade-offs to weigh:** the LLM may handle wording the rules can't. In exchange, you give up predictability (you can't easily explain a flag), working offline, privacy and zero cost. A middle option is to keep the rules and ask the LLM only about tasks the rules don't flag. That limits the cost and still catches what the rules miss.

## Two questions before I continue

1. **Which hurts you more:** an urgent task that doesn't get flagged, or noise from false alarms? The answer decides which number in step 5 matters most.
2. **Can you remember specific tasks the rules got wrong?** If yes, that's your first evidence. If no, that's a hint the current rules may already be good enough.

Once you've answered, the next step is mapping what the switch would touch in the app: dependencies, failure modes and privacy.

---

## EXP-07

The weakest part of the current task is its premise. "I think it will be more accurate" can't be tested yet, because "accurate" has no definition and the rules have never been measured. A professional would measure the rules first and decide afterward.

## 1. What a top professional would do that you're not asking for

- **Define "urgent" so it can be checked.** For example: "if this task isn't done within 48 hours, something bad happens." Without a definition you can check against, neither the rules nor an LLM can be scored.
- **Measure the rules before replacing them.** Find where they fail. If most misses come from one rule (say, it ignores tasks without due dates), fixing that rule may beat switching to an LLM.
- **Treat the two kinds of error differently.** Missing a truly urgent task costs more than a false alarm. Too many false alarms also cost something: you learn to ignore the flag. So they'd pick a weighted metric, not plain accuracy.
- **Fix the decision rule before running anything.** For example: "switch only if the LLM catches at least 10 points more urgent tasks, false alarms rise by no more than 5 points, and it costs less than $X a month." Setting this in advance stops you from rationalizing the result you hoped for.
- **Count the costs that aren't about accuracy.** The LLM adds per-call cost and latency, gives different answers to the same input, may change behavior when the provider updates the model, and sends your personal tasks to a third party.
- **Consider a hybrid.** Keep the rules for clear cases and send only ambiguous tasks to the LLM.

## 2. The rawest material to start from

Not your impression of how the rules perform, and not the rules' flags. Start with:

- **The full task history:** text, created and due timestamps, every edit, snooze and re-prioritization, and the completion timestamp.
- **What actually happened to each task:** done late, deadline missed, manually bumped up, done the same day it was created. This is how your past behavior shows which tasks were really urgent.
- **The rules' source code,** to see which signals they use and which they ignore.
- **Your own labels, given blind.** You label a sample of tasks as urgent or not without seeing what the rules said.

## 3. Methods and tools

- **A labeled test set:** about 200–300 past tasks, sampled to include enough borderline and rare cases. You label them blind.
- **A check on your own consistency:** relabel about 50 of them two weeks later and measure agreement with Cohen's kappa, a standard agreement score. If you only agree with yourself 80% of the time, no classifier can meaningfully beat 80%.
- **Reconstructing what was known at the time:** give each classifier only what existed when the task was created. If the LLM sees "now" or the final edits, it gets clues the rules never had.
- **A held-out split:** tune the prompt on one portion of the data. Score once, at the end, on a portion you never looked at.
- **Comparing results:**
  - A confusion matrix (counts of hits, misses and false alarms) for each classifier.
  - Recall on urgent tasks (the share of truly urgent tasks it caught), precision (the share of its flags that were right) and a recall-weighted F-score.
  - Bootstrap confidence intervals, because with 300 tasks a 5-point difference may be noise.
  - McNemar's test, which compares two classifiers on the same tasks.
- **Error analysis:** sort every disagreement and every miss into categories.
- **LLM consistency:** run each task 3–5 times and measure how often the answers agree. Record cost and latency per call.
- **Tooling:** a small evaluation script in TypeScript (matching your stack) or promptfoo, a tool for running prompts against test sets. A CSV of labels is enough storage. Version every prompt.
- **Shadow mode before switching:** run both classifiers live for 2–4 weeks, show only the rules' flag, and log every disagreement.

## 4. What, other than you or me, would show the result is right

- **Real outcomes.** Over the shadow period, check whether the tasks each classifier flagged were the ones that later went overdue or got bumped by hand.
- **A test set nobody tuned against,** scored once, against the threshold you wrote down in advance.
- **Your agreement with yourself.** This sets the ceiling. A "win" above that ceiling means the result is overfit to the test set, not real.
- **After switching, a lower missed-deadline rate than before,** measured from the task log.

## Rewritten prompt

```
My personal to-do app flags tasks as urgent using hand-written rules. I suspect
an LLM classifier would do better, but I haven't measured either one. Plan an
evaluation that decides whether to switch, keep the rules, improve the rules,
or use a hybrid (rules for clear cases, LLM for ambiguous ones). Plan only —
don't write or change any code.

The plan must cover:

1. Definition: propose a checkable definition of "urgent" (e.g., "bad
   outcome if not done within N hours") and explain how I would apply it
   when labeling.

2. Ground truth from raw data: specify which fields to pull from my task
   history (text, created/due/completed timestamps, edits, snoozes, manual
   priority changes) and how to turn outcomes (missed deadlines, late
   completions, manual bumps) into behavioral urgency labels. Pair these with
   ~200–300 tasks that I label blind, without seeing the rule output. The
   sample should include enough borderline and rare cases.

3. Label reliability: have me relabel ~50 tasks after two weeks and compute
   Cohen's kappa. Treat my self-agreement as the ceiling any classifier can
   reach.

4. Baseline first: score the current rules, run error analysis on their
   misses, and estimate what targeted rule fixes alone would gain.

5. Fair comparison: give each classifier only the information available when
   the task was created. Tune the prompt on one split; score once on a
   held-out split.

6. Metrics and statistics: confusion matrices, recall on urgent tasks,
   precision, and a recall-weighted F-score. Justify the weighting by the cost
   of a missed urgent task versus a false alarm. Add bootstrap confidence
   intervals, McNemar's test for the paired comparison, and LLM
   self-consistency across 3–5 runs.

7. Non-accuracy costs: dollars per month at my task volume, latency,
   behavior changes when the provider updates the model, and the privacy cost
   of sending personal tasks to an API.

8. Decision rule, set before any results: exact thresholds for switch, keep,
   improve rules, or hybrid.

9. Shadow mode: 2–4 weeks with both classifiers running live and only the
   rules shown to me. Log every disagreement, then check which classifier's
   flags matched what actually went overdue or got bumped.

10. Post-switch check: which metric from the task log (e.g., missed-deadline
    rate) would confirm the decision a month later, and what result would
    make me roll back.

Present the plan as numbered steps. Give each step an objective pass/fail
check and an estimate of my time cost.
```

I assumed your app keeps timestamps for when tasks are completed and edited. If it only stores the current state of each task, outcome-based labels (part 2 above) won't work. In that case, start logging those events now, and rely on blind labeling until you have a few weeks of data.

---

## EXP-08

**[Stage: Problem Definition]**

The weakest part of the plan is its premise. You *think* an LLM will be more accurate, but nothing yet shows the rules are inaccurate, or in which direction they fail. So deciding whether to switch starts with measuring the rules you already have. (The working directory is empty, so this plan is based only on your description, not your code.)

## Draft problem statement

- **User:** You, as the only user of your to-do app.
- **Problem:** The hand-written rules flag tasks as urgent wrongly. It's unknown whether they miss urgent tasks or flag too many.
- **Impact:** Unknown. A missed urgent task costs more than a false alarm, but how often either happens hasn't been measured.
- **Evidence:** A hunch so far. No logged misclassifications.
- **Constraints:** It's a personal app, so cost, latency and maintenance effort matter more than at scale.
- **Known unknowns:**
  - What is your error rate today?
  - Can the failing cases be fixed with one more rule?
  - Are you OK sending task text to an outside API?

**Red flag:** there's no evidence yet. The plan below is mostly about getting it.

## Plan: how to decide

1. **Define "urgent" and pick the error you care about most.** Write a one-paragraph definition. Decide which hurts more: a missed urgent task or a false alarm.
   → verify: the definition lets you label 10 sample tasks without hesitating.

2. **Build a labeled test set.** Export 150–300 real tasks and label each one *urgent* or *not urgent* yourself. Hide the rules' output while you label, so it can't bias you.
   → verify: a file with one label per task; spot-check that both classes have at least 30 tasks each.

3. **Score the rules first.** Run the rules on the set. Record:
   - precision: of the tasks flagged urgent, the share that really are
   - recall: of the truly urgent tasks, the share that got flagged

   Then sort each error by cause.
   → verify: a table of both numbers plus the error categories.
   **Decision point:** if most errors share one or two fixable causes (for example, "ignores the word 'today'"), add rules and stop. That is the simpler path, and it may well win.

4. **Set the switch criteria before testing the LLM.** For example: switch only if the LLM fixes at least 10 of the rules' errors, adds no more than 3 new ones, and makes no new errors of the type you care about most. With about 200 tasks, a difference of 2–3 tasks is noise. Compare per task: count the tasks where one classifier is right and the other wrong.
   → verify: the thresholds are written down before step 5 runs.

5. **Test the LLM on the same set.** Use the same definition from step 1. Any few-shot examples (sample tasks shown in the prompt) must not come from the test set. Run it 3 times to check that it gives the same answer each time.
   → verify: the same metrics table as step 3, plus the share of tasks where its answer changed between runs.

6. **Weigh what accuracy doesn't capture:**
   - **Urgency changes over time.** A task becomes urgent as its due date approaches. Rules re-check that for free; an LLM needs a new call, or a rule for dates anyway.
   - **Outages and offline use.** What happens when the API is down or you have no connection?
   - **Cost and speed** of each call.
   - **Privacy.** Your task text goes to a third party.
   - **Debugging.** Rules tell you why a task was flagged; an LLM doesn't.

   → verify: each item has a written answer or a mitigation.

7. **Run both in parallel for 2 weeks before switching.** The rules stay in charge; the LLM's answers are only logged. Review every task where the two disagree.
   → verify: the disagreement log supports the step 4 decision on fresh tasks, not just the test set.

**Likely outcome to test for:** a hybrid. Rules handle the clear signals (due dates, overdue tasks), and the LLM judges only what the text says. That keeps the time-based behavior cheap and predictable.

## Two questions that change the plan

1. What has actually gone wrong with the rules? Missed urgent tasks, false alarms, or both? A couple of real examples would let me sharpen step 3.
2. Is sending task text to a hosted API acceptable, or would you need a local model? That changes the cost, privacy and offline answers in step 6.

Once you've answered, the next stage is a short scan of what the switch would touch: storage, when classification runs, and failure behavior. I haven't written or changed any code.

---

## EXP-09

I'm using the define-the-problem skill to pin down what's wrong with the current rules before planning the evaluation. Your request names a system (the urgency rules) but gives no evidence yet that they're inaccurate, so I've drafted a short problem statement with the gaps marked.

**[Stage: Problem Definition]**

## Problem Statement (draft)

**User**: You, as the only user of your to-do app.
**Problem**: The hand-written rules may flag tasks as urgent wrongly. They may mark tasks urgent that aren't (false alarms), miss tasks that are (misses), or both. *Which of these happens, and how often, is unknown.*
**Impact**: Unknown. A miss could mean a deadline slips. False alarms teach you to ignore the flag. How often either happens decides whether a switch is worth it.
**Evidence**: Only a belief so far: "I think it will be more accurate." Nothing yet shows how accurate the rules are today or how accurate an LLM would be.
**Constraints**: It's a personal app, so you need little scale but care about cost per call, latency, and privacy (your task text would go to an outside API). You also give up rules that are deterministic and easy to debug.
**Known Unknowns**:
- How accurate the current rules are, measured against what you actually consider urgent.
- Whether the rules' errors come from missing context in the task text (an LLM could help) or from information the app doesn't have (no classifier can help).
- Whether "urgent" means the same thing to you week to week. If it doesn't, no classifier can be scored consistently.
- How much call cost, latency, offline behavior, and sending task text to a provider matter to you.

## Red flags

- **No evidence (main flag).** "More accurate" is a guess about both sides. That is the right thing for this plan to settle. The core of the decision plan will be: build a labeled set from your own tasks, score both classifiers on it, and decide against a threshold you set in advance. Fixing the threshold first keeps you from rationalizing whatever result comes back.
- **Low cost of inaction (possible).** If the rules are only wrong now and then, a cheaper fix may exist, such as patching the few rules that misfire.

## Two questions before I map out the plan

1. **What made you think the rules are inaccurate?** Do they miss urgent tasks, flag too many, or both? Can you name one or two recent tasks they got wrong? The kind of error decides what the evaluation measures: misses point to recall (catching every urgent task), false alarms point to precision (flagging only the urgent ones).
2. **Do you have past tasks you could label?** About 100–200 tasks you could mark urgent or not urgent by hand, ideally ones you've already completed, so you know in hindsight what was urgent. Without a labeled set, there's nothing to measure either approach against.

Once you answer, I'll update the statement and move on to mapping what a switch would affect (cost, privacy, failure modes, what happens when the API is down). Then I'll write the decision plan itself.

To skip this step, name the cost, for example: "skip DTP, I accept the risk of building on an unstated problem."

---

## EXP-10

I'm using the define-the-problem skill to pin down the problem before planning. The working directory is empty, so I can't see your app or its rules. This plan is general and doesn't depend on your code.

## The main gap

Nothing shows yet that the rules are inaccurate, or by how much. "I think it will be more accurate" is the claim the plan needs to test. To test it, you need a measured baseline and an agreed meaning of "urgent." Without those, any comparison comes down to impressions.

## Draft problem statement

- **User:** You, the only user of your to-do app.
- **Problem:** The hand-written rules may flag the wrong tasks as urgent, or miss urgent ones. Which kind of error happens, and how often, is unknown.
- **Impact:** Unknown. Missing an urgent task probably costs more than a false alarm, but that needs confirming.
- **Evidence:** None yet. It's a hunch.
- **Constraints:** It's a personal app. Cost, delay and privacy matter more than scale.
- **Known unknowns:** What "urgent" means to you, the current error rate, and whether you're OK sending task text to an outside API.

**Red flags:** no evidence, and an unclear cost of doing nothing. Those two drive the plan below, which settles them before you build anything.

## Plan for deciding whether to switch

1. **Define "urgent" as something you can check.** For example: "I needed to act on it within 48 hours." Decide which mistake is worse, a missed urgent task or a false flag.
   → verify: one written sentence you can apply to any past task and get a yes or no.

2. **Build a labeled test set of 100–200 past tasks.** Label each one by hand without looking at the app's flag. Pull from your real history, and include tasks you completed, tasks that went overdue, and tasks you flagged or unflagged yourself.
   → verify: a file of tasks with your labels, containing at least 20 urgent ones (fewer won't give stable numbers).

3. **Measure the current rules on that set.** Two numbers matter. Precision: of the tasks flagged urgent, how many really were? Recall: of the truly urgent tasks, how many got flagged? Then sort the misses by cause.
   → verify: precision and recall figures, plus a list of failure causes with counts.

4. **Check the simpler fix first.** If most misses come from two or three fixable causes (a missing keyword, a wrong date cutoff), fix those rules and measure again. If that closes the gap, you don't need an LLM.
   → verify: new rule scores on the same set.

5. **Test the LLM offline on the same set.** Give it exactly what the rules see (title, notes, due date) plus today's date, since it can't work out deadlines without it. Run it three times to check that it gives consistent answers.
   → verify: precision and recall, plus how often its answer changes between runs.

6. **Decide using thresholds you set before seeing the results.** For example, switch only if recall improves by 10 or more points without precision dropping by more than 5. The LLM must also pass these checks:
   - **Delay:** a few hundred milliseconds or more per task, compared with near-instant rules.
   - **Cost:** the cost per task multiplied by your monthly task volume.
   - **Privacy:** your task text goes to an outside provider.
   - **Offline and failure behavior:** you need a fallback for when the API is down.
   → verify: a pass or fail on each criterion.

7. **If the LLM passes, run both side by side for about two weeks before switching.** Keep the rules in charge, have the LLM classify every new task in the background, log every task where they disagree, and judge those cases yourself.
   → verify: a disagreement log with a count of which method was right.

## The simpler options I'd weigh first

- **Fixed rules (step 4)** may be enough on their own.
- **A hybrid** may beat both: rules for anything based on dates, and the LLM only for urgency hidden in the wording ("before the landlord calls"). Dates are what rules handle reliably and LLMs handle least reliably.

## Two questions that would change the plan

1. **What's going wrong with the rules now?** Can you give two or three recent examples where a task was flagged wrong or missed?
2. **Is sending your task text to an outside LLM provider acceptable?** If not, the options narrow to a local model or improving the rules.

Once you've answered, the next step is to map what the switch would touch: dependencies, failure modes and how to roll it back.

---

## EXP-11

I used the define-the-problem skill first, to pin down what "more accurate" would mean before planning how to test it.

## The main gap: no evidence yet that the rules are inaccurate

"I think it will be more accurate" is a guess, not an observed failure. You haven't said whether the rules miss urgent tasks, flag too many, or both, or how often. That matters because the fix depends on it. If the misses follow a pattern, adjusting a few rules is cheaper than adding an LLM. So the plan starts by measuring the rules, then checks whether an LLM beats them. The working directory is empty, so I couldn't read your actual rules. This plan is generic.

**Problem statement (draft)**
- **User:** you, the only user of the app.
- **Problem:** the rules may be flagging the wrong tasks as urgent. The kind of error isn't known yet.
- **Impact:** unknown. A missed urgent task costs more than a false alarm, but how often each happens hasn't been measured.
- **Evidence:** a belief so far, with no examples.
- **Constraints:** it's a personal app, so cost, privacy and upkeep fall on you.
- **Known unknowns:** how often the rules are wrong, which errors hurt most, whether better rules would be enough, and whether sending task text to a model provider is acceptable.

## Plan for deciding

1. **Write down what "urgent" means to you** in 2–3 sentences, for example "needs action within 48h, or something bad happens."
   → Done when: you can label any task with it without hesitating.
2. **Build a labeled test set.** Export about 150 recent tasks and label each urgent or not by hand, without looking at what the rules said. Add any tasks you remember the rules getting wrong. A week later, re-label 30 of them blind.
   → Done when: the set exists, and your two labelings agree on at least 90% of those 30. If you disagree with yourself more than that, no classifier can do better than your own consistency. The real problem is then a fuzzy definition, so go back to step 1.
3. **Split the set into two halves.** Use one half to tune things and keep the other untouched for the final comparison.
   → Done when: the untouched half is saved separately and you haven't looked at it while tuning.
4. **Measure the rules on the tuning half.** Count missed urgent tasks and false alarms, and sort each error by cause.
   → Done when: you have both counts and a list of error causes.
5. **Try the simpler fix first.** Change the rules to cover the error causes from step 4, using the tuning half only.
   → Done when: the improved rules have their own counts on the tuning half.
6. **Test an LLM.** Write one fixed prompt containing your definition from step 1 and tune it on the tuning half. Run it three times per task to check it gives the same answer each time.
   → Done when: you have its counts and the share of tasks where its three answers matched.
7. **Set the switch rule before scoring the untouched half.** Write it down first, so a close result can't be read as a win after the fact. For example:
   - The LLM misses at least 5 fewer urgent tasks than the improved rules, out of about 75.
   - It doesn't raise false alarms by more than 3.
   - The price, wait time and privacy of sending your tasks to a provider are acceptable to you.

   With only about 75 tasks, a gap of 1–2 is noise.
   → Done when: the rule is written down with a date.
8. **Score all three classifiers on the untouched half** (original rules, improved rules, LLM) and apply the rule from step 7.
   → Done when: you have a yes or no, with the counts behind it.

**Things accuracy won't show:**
- **Privacy:** every task's text goes to the model provider.
- **Cost:** each new task costs money.
- **Wait time:** a task gets its urgency flag only after the API answers.
- **Outages:** if the API is down or offline, you need a fallback, probably the rules.
- **Inconsistency:** the same task can get different answers on different runs.
- **Explainability:** a rule tells you why it flagged a task; an LLM doesn't.

A middle option is to keep the rules and ask the LLM only about tasks no rule matches. It's worth scoring in step 8 too.

## Two questions that would change the plan

1. **Which way are the rules wrong?** Can you name 2–3 specific tasks they got wrong, and were those missed urgent tasks or false alarms?
2. **Is sending your task text to a cloud API acceptable?** If not, the comparison becomes rules versus a model that runs on your machine, which changes step 6.

Once you've answered, the next step is to map what the switch would affect: where classification runs, the fallback, and storage.

---

## EXP-12

I'm using the define-the-problem skill to make sure we have a clear problem before planning the switch.

**[Stage: Problem Definition]**

There's a gap to close first. "I think it will be more accurate" is a guess, and the whole decision depends on it. So the first step is to measure how often the current rules get it wrong. Here's a draft problem statement:

## Problem Statement (draft)

- **User:** You, as the only user of your personal to-do app.
- **Problem:** The hand-written rules may mark tasks as urgent when they aren't (false alarms) or miss tasks that are urgent. Neither kind of error has been measured.
- **Impact:** Unknown. If the rules miss urgent tasks, deadlines slip. If they raise false alarms, you learn to ignore the urgent flag. The size of either cost isn't stated.
- **Evidence:** Your belief that an LLM would do better. No logged misclassifications yet.
- **Constraints:** Personal project with a budget of one person's time. An LLM adds cost per call, network latency, a dependency on outside availability, and sends your task text to a third party.
- **Known Unknowns:** How often the rules are wrong today. Which kind of error happens more. Whether fixing the rules would solve it more cheaply. Whether you're comfortable with task text leaving your device.

**Red flags:**
- **No evidence.** This is the main one. The switch is justified only if the rules have a real accuracy problem that an LLM fixes. Neither part has been shown yet.
- **Low cost of inaction (possibly).** For a single-user app, a few wrong flags may cost little. That's worth confirming before you build anything.

## Two questions that change the plan

1. **What made you think the rules are inaccurate?** Can you name two or three recent tasks the rules flagged wrong, or failed to flag? If those misses share a pattern, such as relative dates like "before Mom's visit", a rule tweak may be enough. If they're truly fuzzy judgment calls, the case for an LLM gets stronger.
2. **Which error hurts more: a missed urgent task or a false alarm?** That decides what "more accurate" means. It shapes how the two options get scored: catching every urgent task (recall) versus flagging only truly urgent ones (precision).

## Where the decision plan is heading

Once the problem statement is confirmed, the plan will roughly be:

1. **Build a labeled set.** Take about 100–200 of your real tasks and mark each one urgent or not yourself. Label them before you see what either classifier says, so neither side influences you.
2. **Score the current rules** on that set, counting misses and false alarms separately.
3. **Try the cheap fix first.** Improve the rules for the patterns they miss, then score them again.
4. **Score an LLM classifier** on the same set. Also record cost per task, latency, and whether it gives the same answer when run twice on the same task.
5. **Set the switch threshold before seeing results.** For example: switch only if the LLM cuts the error type you care about by at least X%, after accounting for its cost, privacy exposure, and outages.

Any one of these steps could end the evaluation early. For example, step 2 might show the rules are already about 95% right.

Please answer the two questions or correct the draft. Then I'll move to systems analysis, which maps what the switch would touch, and turn the outline above into a full plan. No code has been written or changed.
