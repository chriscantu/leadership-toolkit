# Blind packet: solo-feasible-check

## SOL-01

The core change is this: stop asking "are the scores right?" and start asking "does the score put postings in the order I would, and does that order hold up against evidence I don't control?" A professional doesn't check whether a 0–100 number is correct. They check rankings and decisions against outside evidence and against tests that pass or fail without anyone's opinion.

## 1. What a professional would do that you aren't asking for

- **Define the decision before the metric.** The score exists to drive a choice, such as "apply, skip, or look closer" or "which 10 to read first." Measure accuracy on that choice. Whether a posting gets a 72 or a 68 doesn't matter on its own.
- **Split "fit" into hard filters and soft preferences.** Location, work authorization, clearance, seniority floor and salary floor are pass/fail facts. If they get blended into one fuzzy number, a perfect skills match can hide a dealbreaker. Each kind is checked a different way.
- **Beat a dumb baseline or drop the feature.** Compare the scorer against plain keyword overlap and against random order. If the clever scorer can't clearly beat keyword overlap, it isn't earning its cost.
- **Write down pass/fail thresholds before looking at results.** This stops you from deciding afterward that whatever came out is good enough.
- **Plan for selection bias.** If you only apply to high-scoring postings, you never learn what low scores would have produced. The plan has to say this outright and decide whether to do anything about it.
- **Re-check over time.** Your resume changes, the job market changes, and an LLM-based scorer can change when the model version changes. Plan a re-check, not a one-time sign-off.

## 2. The rawest material

You're probably picturing "the posting and my resume." Both of those are already digested.

- **Raw posting text, captured when you saw it, with the date.** Use this instead of a parsed skills list or an LLM summary. Postings get edited and taken down, and the parsing step is itself something that can fail.
- **Your actual experience record instead of the resume.** That means projects, tools, years and what you really did. The resume is already filtered for one audience. If the scorer only sees the resume, it can only score how well the resume matches.
- **Your behavior log.** Record which postings you opened, skipped after reading, saved and applied to, with timestamps. These are judgments you've already made, and they cost you no extra labeling.
- **Employer responses.** Recruiter replies, screens, rejections and silence. Most of this is probably already in your email.
- **The postings you rejected.** Negatives teach as much as positives, and people almost never keep them.

## 3. Methods and tools

- **Pairwise comparisons instead of absolute labels.** "Which of these two fits me better?" is fast and consistent; rating "how good is this, 1 to 10?" is slow and drifts. About 60–100 pairs over a stratified sample of ~40 postings is roughly an hour of work, well short of hand-labeling hundreds.
- **Ranking agreement metrics.** Kendall's tau or Spearman correlation measure how closely two orderings agree. Use them to compare the scorer's order with your pairwise judgments. Precision@k is the share of the top k results that are actually good. Use it for the "top 10 I'd read first" decision.
- **Metamorphic tests.** These are automated checks that need no labels. Each one changes the input in a known way and asserts which direction the score must move. They run as ordinary unit tests in your test runner, such as Vitest for TypeScript.
  - Changing the company name or reordering paragraphs should leave the score unchanged.
  - Removing a required skill you lack should raise the score.
  - Adding a hard requirement you fail, such as on-site in a city you won't move to, should drop the score sharply.
  - Rewording the posting should keep the score within a set tolerance.
- **Adversarial cases.** Include a posting stuffed with your keywords but for an unrelated role, a posting at the wrong seniority that uses your exact tech stack, and a strong-fit posting written in unusual vocabulary.
- **Repeat-run stability**, if the scorer uses an LLM. Score the same posting 5 times and measure the spread. If the spread is wider than the gap between "apply" and "skip," the score is noise at the boundary.
- **Error analysis.** Read the 10 biggest disagreements between the scorer and your judgment, and sort them by cause: parsing, a missed synonym, a dealbreaker that wasn't detected, or your own inconsistency.
- **Outcome back-test.** Compare callback rate by score bucket. Be honest about sample size: at a typical 5–10% callback rate, 100 applications give roughly 5–10 positive results. That's a sanity check for direction, not statistical proof.
- **Storage:** one SQLite table or spreadsheet holding posting ID, raw text, capture date, score, scorer version, your action and the outcome. Storing the scorer version lets you trace any score change back to the scorer that produced it.

## 4. What, other than you or me, shows the result is right

- **Employers.** Callbacks and interviews are the only outside judgment of fit. They're noisy and slow, but they're real.
- **The posting's own wording.** Hard requirements (years, location, clearance, degree) are facts you can check against the text, so a missed dealbreaker is objectively wrong.
- **Invariance and direction tests.** These pass or fail on their own logic, with no human in the loop.
- **Baseline comparison.** Keyword overlap is an independent, transparent yardstick.
- **A third person.** A friend in your field or a recruiter blind-ranks the same ~20 postings, and you see whether the scorer agrees with them at least as well as you do.

One honest limit: even with all of this, you won't get statistical confidence that the scores are right from a single person's job search. The realistic goal is to catch the scorer when it's wrong, and to know it beats keyword matching on the decisions you actually make.

## Rewritten prompt

> I'm building a personal job-application tracker alone: no team, no budget, and I won't hand-label hundreds of postings. It will score how well a job posting fits me. **Plan only. Don't write or change any code.**
>
> Plan how I'll know the scores are right, framed around decisions rather than absolute numbers:
>
> 1. **Decision and success criteria.** Name the decision the score drives (for example, apply/skip or top-10 reading order). Define pass/fail thresholds before any results exist. Separate hard filters (location, work authorization, seniority, salary floor) from soft fit, and say how each is checked.
> 2. **Raw inputs to capture from day one.** Raw posting text with capture date. My underlying experience record, not just the resume. A log of every posting I open, skip, save or apply to. Employer outcomes, including from my email. Rejected postings as negatives. Give the minimal schema, including a scorer-version field.
> 3. **Validation that needs no bulk labeling:**
>    - A pairwise-comparison protocol (sample size, stratification, time budget under 90 minutes) scored with Kendall's tau or Spearman correlation and precision@k.
>    - A concrete list of metamorphic and invariance tests, written as runnable assertions in my TypeScript test runner.
>    - Adversarial test cases (keyword stuffing, wrong seniority, unusual vocabulary).
>    - Repeat-run stability checks if an LLM is involved.
>    - An error-analysis routine for the biggest disagreements.
> 4. **External evidence.** How employer callbacks, the posting's literal requirements, a keyword-overlap baseline and one blind third-party rater each confirm or contradict the scorer. Say what result from each would make me drop or redesign the feature.
> 5. **Honest limits.** Expected sample sizes and what they can and can't prove, the selection bias from only applying to high scores, and a schedule for re-checking as my resume, the market or the model changes.
>
> Lead each section with the weakest point in it. Keep the whole plan to something I can carry out alone in a few evenings.

---

## SOL-02

I'm using the define-the-problem skill to pin down the problem before planning the checks. You described it clearly, so this is the short version: a draft problem statement and two questions. There's no code in this directory, so the draft is based only on your message.

**[Stage: Problem Definition]**

## Problem statement (draft)

- **User:** You. You're the only builder and the only user, deciding which jobs to apply to.
- **Problem:** A fit score (a number for how well a posting matches your resume) can look precise and still be wrong. Right now you have no cheap way to tell a good score from a confident-looking bad one.
- **Impact:** If the scores are off, you could skip jobs that fit, spend time on jobs that don't, and come to trust a number that hasn't earned it. How often this happens and how much it costs: **unknown**.
- **Evidence:** None yet. The scorer doesn't exist, so this is a risk you're anticipating, not a failure you've seen.
- **Constraints:** One person, no budget, and no hand-labeling hundreds of postings. You asked for a plan only, with no code.
- **Known unknowns:**
  1. What "right" means: matching your own judgment, predicting callbacks, or matching a recruiter's view.
  2. How the score will be computed: keyword or embedding similarity, an LLM judge, or rules. Each one fails in different ways.
  3. How many postings you'll see. The answer decides whether callback rates can ever tell you anything statistically.

## Red flags

- **No evidence:** there are no observed failures yet. For a personal tool that's fine. It means the plan should collect evidence early rather than assume.
- **Several unknowns, and #1 changes the plan's shape.** Checking the score against your own judgment and checking it against real outcomes like callbacks are different plans.

The questions that affect the plan most:

1. **What does "right" mean to you?** (a) The score ranks postings the way you would after reading them carefully. (b) The score predicts which applications get callbacks or interviews. (c) Both, with (a) now and (b) once enough outcome data comes in.
2. **Roughly how many postings a month, and have you picked a scoring method?** If it's about 20 a month, outcome data won't be meaningful for many months. That pushes the plan toward checks based on your judgment and toward synthetic tests, meaning made-up postings with obvious right answers.

Answer those two, or correct the draft, and I'll move on to mapping what the checks touch, then the validation plan itself. If you'd rather skip this step, you can say something like "skip DTP, I accept the risk of planning against an unstated definition of 'right'."

---

## SOL-03

I'm starting with the define-the-problem step, which your planning rules require before any solution. It makes sure we agree on what "right" means before I plan how to check it. The draft below comes from your message. Two answers from you will settle the shape of the plan.

## Problem Statement (draft)

**User**: You, a solo job seeker using your own tracker.

**Problem**: The tracker will give each posting a fit score against your resume, but you have no way to tell whether the score shows real fit. A wrong score looks just as confident as a right one.

**Impact**: If the scores are wrong, you could spend applications on poor fits or skip good ones without noticing. How often this would happen and what it costs you is unknown.

**Evidence**: None yet, because the feature isn't built. The concern is reasonable but untested.

**Constraints**:
- You're one person with no budget.
- You won't hand-label hundreds of postings, so checking has to work with a few dozen judgments or with data you already produce.
- You asked for a plan only, with no code changes.

**Known Unknowns**:
1. **What "right" means.** It could mean the score agrees with your own judgment, or that it predicts outcomes like callbacks. These lead to different plans.
2. **What the score drives.** It could set the sort order, filter postings above a cutoff, or just be shown for information. Each needs a different kind of accuracy.
3. **How the score is produced.** An AI model's score can change from one run to the next for the same posting, so it needs consistency checks. A keyword-matching score doesn't.
4. **What data you already have.** You may already have tracked postings and know how some of them turned out.

## Red flags

- **Many known unknowns.** Items 1 and 2 decide whether the plan checks your sense of fit or checks predictions of outcomes. If I guessed, I'd risk planning the wrong check.
- **Thin evidence.** You can't watch the problem happen yet. That's fine for a personal tool, but the first step of the plan should be to collect data before deciding the scores are wrong.

No other red flags: you're clearly the user, and nothing outside your own project is affected.

## Two questions

1. **What counts as a "right" score, and what will you do with it?** For example, it could mean "it ranks postings the way I would" or "high scores get more interviews." And will you sort by it, hide postings below a cutoff, or just glance at it?
2. **What do you have today?** Roughly how many postings are already in the tracker, how many have an outcome (applied, rejected, interviewed), and are you planning an AI model or keyword matching for the scoring?

Once you answer, I'll update the statement. Then I'll check what the plan touches and give you the validation plan itself.

---

## SOL-04

I used the define-the-problem skill to pin down what "right" means before planning.

**[Stage: Problem Definition]**

## Problem statement

- **User:** You, a solo job seeker building your own tracker.
- **Problem:** The tracker will give each job posting a fit score against your resume. You have no cheap way to tell whether those scores are trustworthy.
- **Impact:** If scores look right but aren't, good jobs sink below jobs you'd skip. If you filter on the score, you never see those jobs at all.
- **Evidence:** None yet. The feature isn't built.
- **Constraints:** You work alone, have no budget, and won't label hundreds of postings.
- **Known unknowns:** How the score is computed (keywords, embeddings or an LLM). What the score drives (sorting or hiding postings).

**Assumptions:**
- You are the judge of "fit." Callbacks are a weak, delayed signal that comes later.
- The score mainly controls ranking. Its exact value matters less.
- About 1–2 hours of labeling up front is acceptable. Hundreds of postings is not.

**Simpler path considered:** Skip formal checks and glance at the top 10 each week. I don't recommend it because it never finds the failure that costs you most: a strong job scored low and buried.

## The plan

"Right" has three parts, and each needs a different check. Scores must be **sane** (no obvious nonsense), **stable** (the same input gives the same score) and **aligned** (the ranking matches your judgment). Steps 1–3 need no labels at all.

**1. Hand-built test cases (no real postings needed)**
- Write about 10 extreme postings with known answers. Examples: your resume rewritten as a posting (should score high), a nursing job (should score low), and a posting copied from your last real job.
- Add "change one thing" tests:
  - Adding a required skill you have must not lower the score.
  - Adding a required skill you lack must not raise it.
  - Reformatting or reordering a posting must not change the score much.
- → **verify:** all pass. Any failure is a bug, not a matter of opinion.

**2. Stability**
- Score 10 postings 5 times each. LLM scoring can vary from run to run.
- → **verify:** spread is 5 points or less on a 0–100 scale. If it's larger, the score is noise, so fix that before checking anything else.

**3. Check the score's stated reasons**
- Have the scorer list the requirements it matched and missed.
- Check about 20 of those claims against your actual resume.
- → **verify:** zero invented matches, meaning skills you don't have.

**4. A small labeled set: 40 postings, about 45 minutes**
- Pull real postings from the tracker and deliberately include ones you expect to be weak fits.
- Label each as **strong**, **maybe** or **no** in about a minute. Three buckets are much faster to sort than 0–100 numbers.
- Label before you look at the scores. Seeing a score first pulls your label toward it.
- → **verify:**
  - **Rank match:** the scores' ranking agrees with your labels, measured by rank correlation (Spearman, a 0–1 measure of how well two orderings agree). Target 0.6 or higher.
  - **Top-10 precision:** at least 7 of the 10 highest-scored postings are labeled strong.
  - **No buried good jobs:** zero strong postings in the bottom third. This matters most.

**5. Compare against a dumb baseline**
- Run plain keyword overlap between resume and posting on the same 40 postings.
- → **verify:** your scorer clearly beats it on the step 4 checks. If it doesn't, ship the keyword version. It's cheaper and easier to explain.

**6. Keep checking with labels you produce anyway**
- Every "apply" or "skip" you record in the tracker is a free label. Log the score shown at that moment.
- Watch two numbers:
  - How often you apply to low-scored postings.
  - How often you skip high-scored ones.
- Callbacks can come in later as a secondary signal. They're noisy, and they're skewed because you mostly apply to high-scored postings.
- → **verify:** a monthly look shows both rates staying low and not rising.

**7. Re-test after changes**
- Freeze the steps 1–4 sets as a fixed test set.
- Re-run it whenever you change the prompt, model, resume or scoring logic.
- → **verify:** no metric drops more than a set margin from the last run.

**Total labeling:** about 40 postings once, then your normal apply and skip clicks.

## Two questions that change the plan

1. **Will a low score hide postings, or only sort them lower?** If it hides them, "no buried good jobs" becomes a hard requirement and the cutoff needs its own test.
2. **Does the number itself need to mean something** (for example, "80 = apply")? If so, add a calibration check: postings scored 80 or above should mostly be labeled strong. If only the order matters, skip that check.

Once you answer these, the next stage is mapping what the scorer touches: your resume input, where postings come from, and how scores are stored.

---

## SOL-05

The biggest gap in the task is that it never says what "right" means. A fit score can predict three different things:

- whether you would want the job,
- whether you would get an interview, or
- whether you would do well in the job.

Each one needs different evidence, and a score can be accurate for one and wrong for the others. A professional would pick one of these first and then plan the evaluation.

## 1. What a top professional would do that you aren't asking for

- **Choose what the score predicts, and tie it to a decision.** "Apply or skip" is something you can measure. A score from 0 to 100 with no meaning attached is not.
- **Treat this as a ranking problem.** You read postings from the top of a list. What matters is whether good postings rank above bad ones, not whether one posting gets 73 or 81.
- **Compare against simple methods first.** Keyword overlap and random order are the baselines. If the scorer can't beat simple keyword matching, its complexity has no value.
- **Prevent the score from influencing your labels.** If you see the score before you decide, you will lean toward it, and the evaluation will just agree with itself. Record the score, keep it hidden, decide, then compare.
- **Plan for selection bias.** If you only apply to high-scoring jobs, you will never learn whether the low scores were wrong. A professional deliberately acts on a few low-scored postings to check.
- **Write the pass bar before seeing results.** For example: "beats the keyword baseline on ranking quality by X, with a confidence interval that excludes zero." Without this, any result can be read as success.
- **Treat hard requirements separately.** Location, visa, clearance, and minimum years of experience can be checked as yes/no rules. They shouldn't be averaged into a fuzzy score.

## 2. The rawest material to start from

- **Full raw posting text,** saved as a snapshot when you find it. Not a summary from a job board, and not an extracted list of skills. Postings get edited and taken down, so save them.
- **Your behavior log:** which postings you opened, saved, skipped, or applied to, with timestamps and a short reason for each skip. These labels cost you almost nothing because you're already making these decisions.
- **Outcomes:** recruiter replies, rejections, interviews, and silence after N days. Your email already contains past application confirmations and rejections. This is the only evidence that comes from outside you.
- **Your full career record,** not only the polished resume. The resume is already compressed. Projects and skills you left off are exactly where a scorer will make mistakes.

## 3. Methods and tools

- **Pairwise judgments instead of numeric labels.** Choosing "A or B?" on about 40 pairs takes around 15 minutes and is far more consistent than rating postings from 1 to 10. A Bradley–Terry model turns those choices into a ranking. This respects your rule against hand-labeling hundreds of postings.
- **Ranking metrics:**
  - NDCG@k and precision@k, which measure whether the best postings show up near the top.
  - Kendall's τ, which measures how closely the score's order matches yours.
  - Bootstrap confidence intervals on each metric. Your sample will be small, so you need to know how much the numbers could move by chance.
- **Behavior tests on inputs where the correct direction is known** (from the CheckList method, Ribeiro et al., 2020):
  - Remove a required skill from your resume → the score should drop.
  - Add unrelated filler to a posting → the score should not change.
  - Score a deliberately mismatched resume → it should score low.

  These tests produce ground truth without any labeling.
- **Time-split evaluation.** Tune on older postings and test on newer ones, so you can't overfit to postings you have already seen.
- **Error analysis by category,** such as seniority, domain, and remote vs. onsite. An overall score can look fine while one category is badly wrong.
- **If you use an LLM as the scorer:** give it a fixed rubric, check it against your pairwise judgments, and run the same input twice to see whether it gives the same answer.
- **Tooling:** a frozen evaluation set stored as versioned JSONL in git, plus a TypeScript eval script run with vitest (a test runner). Every scorer change then gets a before/after comparison on the same data.

## 4. What shows the result is right, other than you or me

- **Real employer outcomes,** such as reply and interview rates for each score band. The catch: with about 50 applications you can only detect large effects, and the signal takes weeks to arrive. The plan has to say that up front.
- **Test cases built with known answers** (the behavior tests above). The correct answer is fixed by how the case was built, not by anyone's opinion.
- **A second person,** such as a friend in your field or a recruiter, who ranks the same 10 postings without seeing the scores. If they disagree with you, the definition of "fit" is unclear, and that's a finding in itself.
- **The baseline.** If keyword overlap ranks postings as well as your scorer, the scorer isn't adding value, whatever it looks like.
- **Rule-checkable requirements.** Whether a posting needs a clearance or a specific location is a fact you can check against your resume.

## Rewritten prompt

> I'm building a personal job-application tracker alone: no team, no budget, and I will not hand-label hundreds of postings. It will include a feature that scores how well a job posting fits me. **Plan only. Don't write or change code.**
>
> Plan how I would know the scores are right, as a professional evaluation designer would:
>
> 1. **Define the target.** Propose what the score should predict (my interest, my chance of an interview, or both as separate scores), recommend one, and say what I give up with that choice. Separate hard constraints (location, visa, clearance, minimum years) that should be pass/fail rules from soft fit that should be scored.
> 2. **Ground truth without mass labeling.** Design labels from (a) a behavior log I record anyway (opened, saved, skipped with a one-line reason, applied), (b) employer outcomes (reply, rejection, interview, silence after N days), including past applications I can recover from email, and (c) at most about 40 pairwise "A or B?" judgments, about 15 minutes total. Say which raw inputs to snapshot: full posting text, plus my full career record, not just the resume.
> 3. **Bias controls.** Explain how to keep the score hidden while I decide, and how to handle the fact that I'll mostly apply to high-scoring postings. Include a small, deliberate sample of low-scored postings.
> 4. **Methods.** Specify ranking metrics (NDCG@k, precision@k, Kendall's τ) with bootstrap confidence intervals, a keyword-overlap baseline and a random baseline to beat, behavior tests on built cases with known answers (remove a required skill → score drops; add filler → no change; mismatched resume → low score), time-split evaluation, and error analysis by category. If an LLM does the scoring, say how to check its consistency.
> 5. **External referees.** Name what other than me or the model confirms correctness: outcome rates by score band (state honestly how many applications are needed to detect a real effect), a second person's blind ranking of 10 postings, and the baseline comparison.
> 6. **Pass bar and failure signals.** Write the success criteria now, before any results exist. List what would tell me the scorer is wrong or not worth having.
> 7. **Cost.** Estimate my weekly time for each step, and order the steps so the cheapest strong evidence comes first.
>
> Output: a Markdown plan, a Mermaid diagram of the evaluation loop, and a short list of open decisions that only I can make.

One thing to know before you run it: the outcome-based evidence takes weeks and dozens of applications to mean anything. In the first month, the built test cases and the pairwise judgments will do most of the work, and the plan should be designed around that.

---

## SOL-06

Your prompt asks "how would I know the scores are right?" but never says what "right" means. A professional would settle that first. A fit score is right if it predicts what the employer does (callbacks and interviews) and orders postings the way you would when choosing between them. It doesn't need to look plausible to you or to me. Everything below follows from that.

## 1. What a top professional would do that you aren't asking for

A professional here would be an applied ML evaluator or a technical recruiter.

- **Define the target before building the scorer.** Decide what the score should predict: an employer callback, your own apply/skip decision, or both. These can disagree, and you need to know which one you're checking against.
- **Treat it as a ranking problem.** You only use the score to decide which postings to apply to first, so the order matters more than whether a posting gets 72 or 78. Ranking metrics are also cheaper to check.
- **Break "fit" into parts.** Hard requirements (visa, location, years, required skills), seniority match, domain match, and soft skills. Each part can be checked on its own, and a single blended number hides which part is wrong.
- **Compare against a simple baseline.** If plain keyword overlap ranks postings as well as the fancy scorer, the fancy scorer isn't worth its cost.
- **Plan for selection bias.** If you only apply to high scorers, you never learn whether low scorers would have called back. A professional applies to a few mid- and low-scored postings on purpose.
- **Be honest about sample size.** Cold applications get roughly 2–10% callbacks. With 60 applications that's maybe 3–6 positive outcomes, too few to prove much. The plan should say what it can and can't show at your volume.

## 2. The rawest material to start from

- **Full posting text, saved when you see it.** Not extracted skill lists, and not a link, because postings get taken down.
- **Your complete work history**, not just the resume. The resume is already a trimmed, polished version, and the scorer may be wrong about things you left off it.
- **Your outcome records:** applications sent, auto-rejections, recruiter replies, interviews, ghosting, with dates. Most of this already sits in your email inbox.
- **Your own in-the-moment decisions:** postings you skipped, and a one-line reason why. That reason is free labeling, and you're already doing it in your head.

## 3. Specific methods and tools

- **Pairwise comparison instead of scoring.** Shown two postings, you pick which fits better. 30–50 picks take about 20 minutes and are far more reliable than rating hundreds of postings 1–10. A Bradley-Terry model turns those picks into a ranking.
- **Rank agreement** (Spearman or Kendall correlation) between the scorer's order and yours.
- **Outcome metrics:** ROC-AUC (how well the score separates callbacks from non-callbacks) and precision@k (how many of your top-k postings called back), with confidence intervals so small numbers aren't overread.
- **Metamorphic tests:** controlled edits with a known expected effect. Adding a required skill to the resume should raise the score. Reordering resume sections should not change it. A posting from an unrelated field should score low. These need no labels at all.
- **Test-retest stability:** score the same pair N times (important if an LLM does the scoring) and measure the spread.
- **A frozen golden set:** 20–40 postings with fixed expected order, kept as a regression check whenever the scorer changes.
- **Error analysis:** read the biggest disagreements and name the failure (missed a requirement, overweighted buzzwords, wrong seniority).
- **Tools:** SQLite or a spreadsheet for the log, a small script or notebook for the stats, TF-IDF/BM25 or embedding cosine as baselines. If an LLM scores, don't let the same model grade its own work.

## 4. What besides you or me would show it's right

- **The employers.** Callbacks, interviews, and rejections are an outside judgment you don't control. They're noisy (referrals, timing, fake postings) but independent.
- **A second human reading blind.** A recruiter or peer in your field ranks 10–15 postings for your resume without seeing the scores. If they agree with the scorer about as well as they agree with you, that's strong evidence.
- **The posting's own stated hard requirements.** These are checkable facts. A scorer that rates a posting highly when you fail its stated visa or degree requirement is plainly wrong.

## Rewritten prompt

> I'm building a personal job-application tracker alone: no team, no budget, and I won't hand-label hundreds of postings. It will have a feature that scores how well a job posting fits me. **Plan how I'll know the scores are right. Plan only; don't write or change code.**
>
> Define "right" first: the score should (a) rank postings in the order I'd choose between them, and (b) predict employer callbacks better than a plain keyword-overlap baseline. Say which of these matters more and when they might conflict.
>
> Build the plan from raw material, not summaries: full posting text saved when I view it, my complete work history (not just my resume), my application outcomes reconstructed from my email, and a one-line reason for each posting I skip.
>
> The plan must cover:
> 1. **Fit broken into parts** (hard requirements, seniority, domain, skills), each with its own check.
> 2. **Cheap labels:** a pairwise-comparison session (about 30–50 picks) turned into a reference ranking, and how often to repeat it.
> 3. **Label-free tests:** metamorphic checks (edits with a known expected effect on the score) and run-to-run stability if an LLM scores.
> 4. **Metrics with thresholds:** rank agreement with my pairwise ranking, and AUC/precision@k against callbacks with confidence intervals. State the minimum number of applications before the callback metrics mean anything at a 2–10% callback rate.
> 5. **Baselines** (keyword overlap, embedding similarity) the scorer must beat to justify itself.
> 6. **Selection-bias control:** how many low- and mid-scored postings to apply to anyway, and why.
> 7. **An outside check:** a blind ranking of 10–15 postings by a recruiter or peer, and how to compare it with the scorer.
> 8. **A frozen golden set** for regression checks, and a short error-analysis routine for the largest disagreements.
>
> For each item, give the pass/fail criterion, the time it costs me per week, and what it **cannot** tell me. End with the order I should do these in if I only have two hours a week.

One trade-off to keep in mind: the callback checks are the only fully independent proof, and they're the slowest. At your volume they may take months to say anything. The pairwise and metamorphic checks give you usable evidence in the first week, but they mostly measure agreement with your own judgment, so they can share your blind spots.

---

## SOL-07

I'm using the define-the-problem skill to make sure the problem is clear before planning. You already named the problem, the user, and the limits, so this is the short version, followed by the plan you asked for.

**[Stage: Problem Definition]**

- **User:** You, as a solo job seeker using your own tracker.
- **Problem:** The fit score is a number you'll act on, but you have no way to tell whether it's right.
- **Impact:** A wrong score costs you twice. You skip good postings, and you spend time on bad ones.
- **Constraints:** You work alone, have no budget, and won't hand-label hundreds of postings.
- **Unknowns:** What "right" means here, and how the score is computed (an AI model, embeddings, or keyword matching).

**[Stage: Systems Analysis, short version]** There's little risk here because it's a personal tool. The real risk is quiet decay: the score can get worse without anyone noticing whenever you change the resume, the prompt, the model, or how postings are parsed.

## The core decision: define "right" first

The score doesn't need to equal some true number. It needs to **put postings in the order you would have put them, and never rank a posting you can't take near the top**. That goal is about ranking and filtering. It's much cheaper to check than an exact score, and it's what lets you skip the hundreds of labels.

## The plan: five layers, cheapest first

**1. Property tests: no labels needed, catch bugs**

These are checks that must hold no matter what the "true" score is.

- **Anchors:** A posting written from your own resume scores near the top. An unrelated field (if you're an engineer, a nursing job) scores near the bottom.
- **Direction:** Adding a skill you have to a posting doesn't lower its score. Adding a required skill you lack doesn't raise it.
- **Stability:** Reordering bullets, adding standard equal-opportunity boilerplate, or swapping "k8s" for "Kubernetes" moves the score by less than a small set amount.
- **Repeatability:** Scoring the same posting five times gives a narrow spread. This matters most if an AI model does the scoring.
- **Hard limits:** A posting that breaks one of your dealbreakers (location, visa, seniority) is capped low, however many skills match.

**2. A small reference set: about 40 postings, about one hour, once**

Sort each posting into one of three groups: *would apply*, *maybe*, or *no*. Don't give exact scores; people label groups faster and more consistently than numbers. Pick postings across the whole range rather than at random, including a few awkward ones such as a stretch role, a job one level too senior, or a near-match in a different field. Then measure:

- **Top-10 hit rate:** at least 8 of the 10 highest-scored postings are ones you'd apply to.
- **No-group leakage:** no posting from your *no* group lands in the top quarter.
- **Rank agreement:** the scorer's order roughly matches yours (a rank correlation of about 0.6 or higher).

These targets are starting points. Change them once you see real numbers.

**3. Compare against a simple baseline**

Run a basic keyword-overlap score next to the real one.

- If the real scorer doesn't beat the baseline on the reference set, its extra complexity isn't earning anything.
- The postings where the two disagree most are the best ones to review by hand.

**4. Free labels from how you use the tracker**

- Record what you do with each posting (applied, skipped, saved), and later what happened (reply, interview, rejection). Save the score at the moment you saw it.
- The useful signals are contradictions: a high-scoring posting you skipped, or a low-scoring one you applied to. Review only those, about 10 minutes a week. Add any that reveal a real error to the reference set.
- **Caveat 1:** Once you rely on the score, you'll mostly apply to high scorers, so your own behavior starts confirming the score. To limit this, sometimes look at a posting before you see its score.
- **Caveat 2:** Callbacks are rare and depend on many things besides fit. Treat them as a slow, long-term signal, not a pass/fail test.

**5. Regression gate: rerun everything after any change**

Rerun layers 1–3 whenever the resume, prompt, model, or parsing changes, and keep a dated log of the results. This is the layer that catches quiet decay.

**Make each score easy to check.** Have the scorer show which requirements matched and which were missing, quoting the posting. Checking a score then takes about 20 seconds, which is what keeps layers 2 and 4 cheap.

## Trade-offs

- **What you get:** about an hour of setup, then about 10 minutes a week, and protection against getting worse over time.
- **What you give up:**
  - Precise calibration. A 72 won't mean "72% chance of an interview."
  - Statistical strength. Forty labels can catch large errors but not small differences between two good versions.
- **Simpler option considered:** only look over the top and bottom 10 each week. That works as a habit, but it can't tell you whether a change made things worse. Layers 1 and 5 can, and they cost little.
- **Not recommended:** having a second AI model grade the scores. It tends to share the scorer's blind spots, so the check would be partly circular.

## Two questions that would change the plan

1. **How is the score computed?** If an AI model does it, repeatability and wording-change tests become the top priority. If it's keyword matching, synonym tests matter most.
2. **What will you use the score for?** Ranking which jobs to apply to makes the top-10 hit rate the key target. Deciding where to tailor your resume makes the matched/missing breakdown more important than the number.

---

## SOL-08

I used the define-the-problem skill to pin down the problem before planning.

**Validating my understanding:** You need a way to trust a resume-to-posting fit score without a team, without money, and without hand-labeling hundreds of postings. A wrong score is costly because it either hides good jobs or wastes your applications.

## Problem Statement (draft, correct me)

- **User:** You, the only user. You're both the scorer's customer and its only judge.
- **Problem:** You can't tell whether a fit score of 72 means anything without a reference to check it against.
- **Impact:** If you trust a bad score, you skip good roles or waste time on bad ones. Nobody else will catch it.
- **Evidence:** Your own constraints. There are no postings or results yet.
- **Constraints:** No labeling budget, no second person, no paid tools.
- **Known unknowns:** How the scorer works (keyword match, embeddings, or an LLM), and what "fit" means to you (skills only, or also seniority, location and pay).

## Before the plan

- **Assumptions:**
  - Labeling 25–30 postings into three quick buckets takes about 30 minutes, which is not "hundreds," so you'll accept it. If even that is too much, step 2 below goes away and the plan gets much weaker.
  - "Right" means the score orders postings the way you would. It doesn't mean predicting whether you get hired.
- **Simpler path:** Only check that a few sample scores look sensible. I'm not recommending that, because "looks right" isn't a check and you'd have nothing to compare against when you change the scorer.
- **Source:** Real postings you have saved or applied to, plus your actual resume. No made-up test data.
- **Check:** Spearman rank correlation, a 0–1 measure of how closely two orderings agree. Here it compares the scorer's ordering with your bucket labels. You run one script and get a pass/fail number.

## The plan

The core idea is that you never have to produce numeric labels. Your own behavior (applying or skipping, getting a reply), small tests that need no labels, and quick checks of the scorer's stated reasons do most of the work.

1. **Tests that need no labels.** Write test cases where you know which way the score should move:
   - A posting built from your own resume scores near the top.
   - An unrelated posting (say, ICU nurse) scores near the bottom.
   - Removing a required skill from your resume lowers the score.
   - Changing the company name or shuffling bullet order leaves the score nearly unchanged.
   - If the scorer uses an LLM, scoring the same input 5 times gives a spread of 5 points or less.

   → **verify:** the test suite passes. These catch scorers that are broken or random. They can't show the scorer is *good*.

2. **A small set of postings you sort by gut.** Take 25–30 real postings and put each into strong, maybe or no. Don't give numbers, because a gut call is fast and repeatable while "is this a 64 or a 71?" isn't. Include some you rejected.

   → **verify:** Spearman ≥ 0.6 between the scores and your buckets, and at least 7 of the scorer's top 10 are ones you'd actually apply to.

3. **Compare against the simplest scorer.** Score the same set with plain keyword overlap between the resume and the posting.

   → **verify:** your scorer beats the keyword baseline on both numbers from step 2. If it doesn't, the extra complexity isn't paying for itself, so ship the keyword version.

4. **Make every score show its reasons.** Each score lists the requirements it matched and the ones it found missing. Checking a stated reason takes seconds; judging a bare number from scratch doesn't.

   → **verify:** spot-check 10 scores. Every cited match should actually appear in both your resume and the posting.

5. **Learn from your own decisions as you go.** The tracker already records whether you applied or skipped each posting, and those are free labels. Each week, review the 5 postings where the score and your decision disagreed most. Add them to the step 2 set with the right bucket.

   → **verify:** the step 2 numbers hold or improve as the set grows, and the review takes under 10 minutes a week.

6. **Re-check after every scorer change.** Treat steps 1–3 as a regression suite, meaning tests you re-run to catch anything a change breaks.

   → **verify:** one command prints pass/fail for all of them.

## Where this plan is weakest

- **Your judgment is the only reference.** If your sense of fit is miscalibrated, for example you underrate jobs you'd actually get, the scorer will learn to match that bias. Nothing here corrects it.
- **Outcomes won't prove anything for a long time.** At typical reply rates (roughly 5–15%), 50 applications yield about 3–7 replies, which is too few to tell score bands apart. Track replies by score band anyway, but read the result as a hint, not proof.
- **Steps 2 and 3 cost about 30 minutes of your time.** That's the one manual cost. Steps 1, 4 and 5 still work without it, but they only catch broken scores, not mediocre ones.

**Decision for you:** Is 25–30 three-bucket labels an acceptable one-time cost? Your answer decides whether step 2 stays in the plan.

---

## SOL-09

I'm using the define-the-problem skill to pin down the problem before planning. Your request already names you as the user and gives your constraints, so this is the short version: a draft problem statement and two questions, not a full interview.

## Problem statement (draft)

**User:** You, a solo job seeker using your own tracker.

**Problem:** The tracker will give each job posting a "fit score" against your resume. Right now you can't tell whether a high score means a good fit, and no answer key exists to compare against.

**Impact:** If the scores are wrong and you trust them, you'll put effort into poor-fit applications and skip good ones. You'll also have no warning when the scorer gets worse, for example after you change a prompt, a model, or your resume.

**Evidence:** None yet. The feature isn't built, so you can't see any wrong scores. That's fine for now, but the validation plan has to collect evidence as you go.

**Constraints:**
- You're the only person who can judge a score.
- There's no budget for paid labeling or tools.
- You won't hand-label hundreds of postings, so a few dozen judgments is the realistic ceiling.
- You want a plan only, with no code changes.

**Known unknowns:**
- **How scores will be used.** Will you sort postings by score, hide everything below a cutoff, or read the score as a number with meaning ("72% fit")? Each use needs a different kind of correctness.
- **How scoring works.** Keyword overlap, embeddings (comparing the meaning of two texts), and an LLM judge each fail in different ways and need different checks.
- **What "right" means.** It could mean the score agrees with your gut, or it could mean the score predicts what happens: callbacks, interviews, offers. Your gut is available now. Outcomes arrive weeks later and in small numbers.

## Red flags

- **No evidence yet.** This is expected before a build, but it means the plan should create evidence rather than assume the scores work.
- **Too many known unknowns** to write one plan yet. The two questions below settle most of them.

## Two questions before I plan

1. **What will you do with the score?** Sort or rank your list, filter postings out below a threshold, or treat the number itself as meaningful? Filtering is the riskiest, because a good job that scores low disappears and you never notice.
2. **How will scores be computed?** Keyword matching, embeddings, an LLM, or not decided yet? If it's an LLM, the plan has to cover repeatability, since the same posting can score differently on different runs.

You also have a repo at `~/repos/<other-project>`. I didn't open it because it isn't the current working directory. If that's this tracker, tell me and I'll read it so the plan fits what already exists.

Once you answer, the next step is mapping what the score touches and how it can fail. Then I'll write the validation plan.

---

## SOL-10

I used the define-the-problem skill to pin down the problem before planning. Here is the short version, then the plan.

## Problem statement (draft)

- **User:** You, a solo job seeker using your own tracker.
- **Problem:** A fit score you can't check is worse than none. If it ranks badly, you skip good jobs or waste applications, and you won't notice.
- **Impact:** Each wrong call costs a missed opportunity or wasted effort, and you'll eventually stop trusting the feature.
- **Constraints:** No team, no money, and no hand-labeling hundreds of postings.
- **Known unknowns:** what decision the score drives, and how it's computed (keywords, embeddings, or an LLM).

**Red flag:** you haven't said what "right" means yet. The plan below sets that first, because every check depends on it.

## Assumptions and simpler path

- **Assumption:** the score's job is **ranking and triage** ("which postings deserve my time"), not an exact percentage. If you need a calibrated "72% fit" number, step 3 gets harder.
- **Assumption:** the tracker already records what you do with each posting (saved, applied, skipped, interview).
- **Simpler path:** just eyeball the scores as they come in. I don't recommend it. You'll anchor on the number you see, and you can't tell whether a prompt or model change made things better or worse.

## The plan: five layers, cheapest first

### 1. Define "right" before building anything
Write down the decision the score drives, such as "I read everything above 70 and ignore everything below 40." Then a score is right if it puts postings on the correct side of those lines and ranks your real favorites near the top. That gives you testable targets instead of a vague sense of accuracy.

### 2. Automated tests that need no labels
These check behavior you already know should hold, so they cost no labeling. They work like unit tests and rerun on every change.

| Test | Expected result |
|---|---|
| A posting made from your own resume's skills | Scores near the top |
| A posting from an unrelated field (say, a nursing role) | Scores near the bottom |
| Add standard boilerplate (equal-opportunity text, benefits) | Score barely moves |
| Synonym swaps ("JS" ↔ "JavaScript", "k8s" ↔ "Kubernetes") | Score barely moves |
| Remove a required skill you have | Score drops |
| Add a hard requirement you lack (clearance, 10+ yrs in X) | Score drops clearly |
| Shuffle the order of sections | Score barely moves |
| Same input scored 5 times (if an LLM is involved) | Spread is much smaller than the gap between a good and a bad fit |

This layer catches most broken scorers on its own.

### 3. A small, blind gold set (about 40 postings, about an hour once)
- Choose about 40 real postings on purpose: some obvious fits, some obvious misfits, and about half borderline.
- Label each **before seeing its score** as Strong, Maybe, or No. That takes about a minute each, and the three buckets are much faster than numeric ratings.
- Measure:
  - Rank agreement with your buckets (Spearman correlation, a 0-to-1 measure of whether higher scores line up with better buckets). Target ≥ 0.6.
  - Zero "No" postings in the top 10.
  - Share of "Strong" postings above your apply line.
- Hold out half the set. If you tune the prompt or weights against all 40, you'll overfit to them.
- Be honest about noise: with 40 items, a correlation of 0.6 could really be anywhere from about 0.4 to 0.75. Use the set to catch big regressions, not to compare two close versions.

### 4. A dumb baseline to beat
Score the same gold set with plain keyword overlap between resume and posting. If your fancier scorer doesn't clearly beat it, the extra complexity (and any API cost) isn't earning its keep. This is the cheapest evidence you'll get.

### 5. Labels you collect as a side effect of using the tracker
- Store the score **and the scorer version** with every posting at the moment you see it.
- Add a one-click "score wrong: too high / too low" button. Now you only label the surprises, which are exactly the cases worth learning from.
- Each month, look for disagreements: high scores you skipped, and low scores you applied to anyway.
- Treat interview callbacks as a weak sanity check, not ground truth. There are few of them, they arrive slowly, and they depend on factors besides fit.
- Turn each confirmed surprise into a new gold-set item or a new test from layer 2. The test suite grows from real failures, not guesses.

### Also check the explanations
Have the scorer list the requirements it matched and the ones it found missing. You know your own resume, so a made-up match ("has Kubernetes experience" when you don't) takes seconds to spot, and it's often the earliest sign the score is unreliable.

## Pitfalls
- **Using an LLM to grade an LLM scorer:** a second model's agreement doesn't make the score right. Only your labels and outcomes count as ground truth.
- **Updating your resume shifts every score.** Version the resume along with the scorer, and rerun layers 2 to 4 after a resume change.
- **Anchoring:** if you see the score before labeling, your labels drift toward it. Keep gold-set labeling blind.

## Definition of done
- Every layer-2 test passes.
- Rank agreement on the held-out gold set is ≥ 0.6, with no "No" postings in the top 10.
- The scorer clearly beats the keyword baseline.
- Repeat runs on the same input vary by less than the gap between buckets.
- After about a month of use, fewer than 1 in 5 postings get the "score wrong" click.

## Two answers that would change this plan
1. **What decision does the score drive:** a filter (hiding postings), a ranking, or a hint for tailoring your resume? A filter needs much stricter checks on false negatives, meaning good jobs hidden by mistake.
2. **How will scores be computed?** With keywords, the repeat-run test drops out. With an LLM, run-to-run consistency and cost per check matter more.

To move from this plan to a design, the next step is mapping what the scoring feature touches in the tracker (the systems-analysis stage). I haven't written or changed any code.

---

## SOL-11

**Validating my understanding:** you want a fit score you can trust when deciding where to apply. You're working alone with no budget and no large labeled dataset, so checking has to rely on free signals, automated tests and a small number of your own judgments.

## Assumptions (if any of these is wrong, the plan changes)

- **"Right" means the score ranks postings the way you would.** The exact number matters less than the order. If you plan to use a hard cutoff like "only show scores above 70," you also need calibration, which is covered in step 6.
- **You haven't picked a scoring method yet.** It could be keyword overlap, embeddings or an LLM. The plan works for any of them.
- **You use one resume.** Several resume versions would multiply the test set.

**Simpler option I considered:** skip checking and trust the explanations the scorer gives. I'm not recommending it because a convincing explanation can sit on top of a wrong number. Explanations help you spot problems but don't prove the score is right.

## The plan

The ordering puts free, automated checks first and your time last.

**1. Behavior tests that need no labels.** You build cases where you already know which way the score should move.
- A posting written from your own resume should score near the top.
- A clearly unrelated posting, such as nursing or truck driving, should score near the bottom.
- Removing a required skill from your resume should lower the score. Adding unrelated filler should barely change it.
- Changing wording, formatting or section order should not change the score. Synonyms should score the same, for example "JS" and "JavaScript."
- Changing only the seniority level, such as "Junior" vs "Principal, 15+ years," should move the score.
- → **verify:** about 20 such cases run as an automated test suite, and every one passes.

**2. Consistency check, needed only if you use an LLM.** Score the same posting 5 times.
- → **verify:** scores vary by no more than about 5 points out of 100. If they vary more, the ranking is noise and none of the later checks matter.

**3. Check that explanations are grounded.** Each score should list matched and missing requirements, and a program can check that each claimed match actually appears in your resume.
- → **verify:** 0 invented matches across the test set.

**4. A small labeled set of 30–40 postings, about one hour of work.** Use real postings you've already collected.
- Sort each one into strong, maybe or no, or compare postings in pairs ("A or B?"), which is faster and more consistent.
- **Label before you see the score.** Otherwise the score will anchor your judgment.
- Mix in postings that look like a fit but aren't, such as the right title with the wrong tech stack.
- → **verify:** at least 7 of the top 10 by score are ones you marked strong, none of your "no" postings land in the top 10, and the rank correlation is at least 0.5.

**5. Compare against a simple baseline.** Run plain keyword overlap on the same labeled set.
- → **verify:** your scorer beats the baseline on the step 4 measures. If it doesn't, ship the baseline. It's cheaper and easier to understand.

**6. Collect labels from normal use.** The tracker already records what you save, apply to and skip. Add a one-click "score is wrong" button.
- Each disagreement becomes a new test case for steps 1 and 4.
- → **verify:** a monthly count of how often you apply to a low-scored posting or skip a high-scored one. If that rate goes up, the scorer has drifted.

**7. Rerun everything on every change.** Steps 1–5 together form a fixed regression suite that runs whenever you change the prompt, model or algorithm.
- → **verify:** the suite runs in CI or a pre-commit hook and blocks the change if any threshold drops.

## Limits of this plan

- **Everything measures agreement with your own judgment.** Steps 1–5 can't tell you whether that judgment matches what employers want.
- **Real outcomes won't answer that question soon.** Callbacks and interviews are the true signal, but at roughly 50 applications and a handful of callbacks you won't have enough data for a meaningful result for months. Log outcomes anyway, but don't use them to decide whether the scorer works until you have dozens of positive outcomes.
- **Forty labels give rough confidence, not precision.** A rank correlation measured on 40 postings could be off by about ±0.25. That's enough to catch a broken scorer but not to tell two good versions apart, so don't fine-tune the scorer against this set.
- **You'll be tempted to label after seeing scores.** That makes the scorer look better than it is. Doing step 4 before building the scorer is the cleanest way to avoid it.

My recommendation: do step 4 first, before writing any scorer code. Labeling one evening of postings blind gives you a test to aim at, and that's what makes the later steps meaningful.

---

## SOL-12

**[Stage: Problem Definition]** I used the define-the-problem skill's short form, because you already named the problem.

Validating my understanding: you're building a tracker alone. It scores how well a job posting fits your resume. You need a way to trust those scores that costs you no money and doesn't require labeling hundreds of postings by hand. A wrong score sends your limited application time to the wrong jobs.

| Field | Draft |
|---|---|
| **User** | You, a solo job seeker |
| **Problem** | You can't currently tell whether the fit score is accurate or just looks plausible. |
| **Impact** | You'd skip good-fit jobs or spend time on poor-fit ones, and the cost grows with every posting. |
| **Constraints** | Solo, $0, no large-scale labeling |
| **Known unknowns** | How the scorer works (keyword overlap or an LLM). Whether "right" means "matches my judgment" or "predicts callbacks." |

If that's off, correct me. The plan below assumes it's right.

---

## Before the plan

**Assumptions:**
- Your postings and resume can be saved as plain text.
- You'll keep using the tracker for weeks, so outcomes (replies, interviews) will build up over time.
- The score's main job is **ranking** ("which of these 20 do I apply to first"). Whether 78 really means "78% fit" matters less.

**Two meanings of "right":**
- A) The score agrees with your own judgment.
- B) The score predicts real outcomes, like replies and interviews.

I'm going with **A as the main test and B as a slow background check**. Outcome data arrives in weeks and depends on things the score can't see (referrals, timing, a recruiter's mood). If you get enough outcomes and they disagree with your judgment, switch to B as the main test.

**Simpler path:** look over the scores for a week and go with your gut. I'm not recommending it. It gives you no baseline, and it can't tell you whether a prompt or weight change made things better or worse.

**Source:** the postings already in your tracker, plus your resume.

**Check:** one command that prints a ranking-agreement number and a pass/fail list. You run it yourself after any change to the scorer.

---

## The plan: five layers, cheapest first

### 1. Behavior tests that need no labels
These are fake postings whose correct answer is obvious from how they're built, so you never label anything.

| Test | Build | Expect |
|---|---|---|
| Self-match | A posting written straight from your resume | Close to the top score |
| Wrong field | A nurse or chef posting | Close to the bottom |
| Missing must-have | A good-fit posting plus one hard requirement you don't meet (a clearance, 10 years of Rust) | Score clearly lower |
| Drop a match | Delete one skill you have from a good-fit posting | Score drops a little |
| Filler added | Add boilerplate about company culture and benefits | Score changes by no more than ±3 |
| Synonyms | "JavaScript" becomes "JS", "Kubernetes" becomes "k8s" | Score changes by no more than ±3 |
| Stability (only if it uses an LLM) | Score the same posting 5 times | Spread of 5 points or less on a 0–100 scale |

About 15 cases cover all of these. **The bar is 100% pass.** These catch broken scorers, not subtle ones.

### 2. A small set of reference postings: 30, not hundreds
- Pick 30 real postings and spread them across the range on purpose: about 10 you'd jump at, 10 maybe, 10 no.
- Sort each into **Strong, Maybe, or No**. Sorting into three groups is much faster than giving exact scores, about 30–45 minutes total. Do it **before** you look at the scorer's output, so its numbers don't sway you.
- Freeze this set. It becomes your regression test.
- **Pass bar:**
  - No "No" posting in the scorer's top 5.
  - Every "Strong" posting in the top third.
  - Rank correlation of at least 0.6 between scores and your groups. (Rank correlation, also called Spearman, measures how closely two orderings agree: 1 is identical, 0 is unrelated.)
- **The weakest part of this plan:** 30 postings is a small sample. A correlation of 0.6 measured on 30 items could really be anywhere from about 0.3 to 0.8. Use the hard rules above (top 5, top third) as the main gate and treat the correlation as supporting evidence.

### 3. Compare against a simple baseline
Score the same 30 postings with plain keyword overlap: the share of the posting's listed skills that appear in your resume. If your scorer doesn't clearly beat that, its extra complexity isn't paying for itself. This often catches an LLM scorer that sounds smart but isn't.

### 4. Make every score show its evidence
Have each score list the requirements it says you match and the ones it says you're missing. Checking a claim is quick and has a clear yes/no answer: "Says I have Terraform. Do I?" Spot-check 10 postings. **A single invented match fails this layer**, because it means the scorer can't be trusted on anything it can't back up.

### 5. Collect feedback as you use the tracker
No extra labeling work. Your normal use produces the labels:
- **Disagreement log:** when you apply to a low-scored posting or skip a high-scored one, record a one-click "score was wrong" with a short reason. Watch the disagreement rate. If it's rising, either the scorer drifted or your priorities changed.
- **Outcomes:** once you have about 30 applications with replies, check whether replies cluster in the high-score range. This data is biased, because you only applied to postings you already liked. Treat it as a sanity check, not proof.
- New disagreements become candidates to add to the reference set in layer 2, so it grows slowly at no extra cost.

---

## Order of work and how to verify each step
1. Write the layer 1 cases → verify: the script prints PASS or FAIL for each case.
2. Sort the 30 reference postings → verify: the file has exactly 30 rows, each with one of the three groups.
3. Run the scorer and the baseline on the reference set → verify: the script prints rank correlation and the top-5 and top-third checks for both.
4. Spot-check the evidence on 10 postings → verify: count of invented matches is 0.
5. Rerun steps 1 and 3 after every scorer change → verify: same pass bar as before.

**What this doesn't give you:** proof that the score predicts hiring. Nothing at your data volume can show that. What it does give you: a scorer that isn't broken, agrees with your own judgment, beats a simple baseline, and can be shown to get no worse when you change it.

The next pipeline stages are mapping what this touches and choosing how the scorer itself works. Tell me if you want to run them once the scorer approach is settled.
