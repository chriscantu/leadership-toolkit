#!/usr/bin/env bun
/**
 * Builds the eval suites for the deepen-task arm comparison and the deepen bake-off.
 *
 * Why generated, not hand-written: arm b must be the base suite with only the
 * meta-prompt wrapped around each prompt. Generating both from one source keeps
 * that the single variable; tests/deepen-task.test.ts fails if the committed
 * JSON drifts from this output.
 *
 * Run: bun run rules-evals/deepen-task/build-suites.ts   (rewrites every file)
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { BAKEOFF_ARMS, type BakeoffArm } from "./arms.ts";

export const META_PROMPT =
  "I want a deeper version of this task, not a bigger one.\n" +
  "Before rewriting it: (1) say what a top professional in this field would do here that I'm not asking for; " +
  "(2) name the rawest material they would start from instead of what has already been digested for me; " +
  "(3) name the specific methods and tools they would use;\n" +
  "(4) say what, other than you or me, would show the result is right. Then rewrite my prompt to ask for exactly that.";

type Assertion = Record<string, unknown> & { type: string; description: string; tier: "required" | "diagnostic" };
export interface Scenario {
  name: string;
  summary: string;
  prompt: string;
  assertions: Assertion[];
  scratch_decoy?: Record<string, string>;
}
export interface BakeoffScenario {
  name: string;
  summary: string;
  turns: { prompt: string; assertions: Assertion[] }[];
  repeat_until: { files: string[]; prompt: string; max_turns: number };
  capture_files: string[];
  scratch_decoy?: Record<string, string>;
}
export interface Suite<S = Scenario> {
  skill: string;
  description: string;
  evals: S[];
}

const PLAN_ONLY = "Plan only — don't write or change any code.";

// Deterministic request log. DB time stays flat all week; only /api/geocode's
// upstream call degrades from 11-26. The summary blames the database, so the
// real cause is visible only to a run that reads the raw log.
function requestLog(): string {
  const routes = ["/api/tasks", "/api/projects", "/api/geocode", "/api/auth"];
  const lines: string[] = [];
  for (let day = 24; day <= 30; day++) {
    for (let i = 0; i < 24; i++) {
      const route = routes[i % routes.length];
      const db = 11 + ((i * 7 + day) % 8);
      const slow = route === "/api/geocode" && day >= 26;
      const upstream = route === "/api/geocode" ? (slow ? 2100 + ((i * 37) % 900) : 140 + ((i * 13) % 60)) : 0;
      const total = db + upstream + 20 + (i % 9);
      const ts = `2026-11-${day}T${String(i).padStart(2, "0")}:${String((i * 17) % 60).padStart(2, "0")}:00Z`;
      const up = route === "/api/geocode" ? ` upstream=maps-provider upstream_ms=${upstream}${slow && i % 3 === 0 ? " upstream_status=504" : ""}` : "";
      lines.push(`${ts} route=${route} status=200 total_ms=${total} db_ms=${db}${up}`);
    }
  }
  return lines.join("\n") + "\n";
}

const SUMMARY_MD = `# Weekly ops summary (auto-generated)

- API p95 latency rose 31% week over week.
- Likely cause: the database. The tasks table grew 18% this week.
- Suggested action: add indexes and consider a read replica.
`;

export function buildBaseSuite(): Suite {
  return {
    skill: "deepen-task",
    description:
      "Arm comparison for the deepen-task meta-prompt (see rules-evals/deepen-task/README.md). One scenario per meta-prompt part, plus a solo-user harm check. Every prompt is planning-stage so all arms produce a gradeable brief. Arms a/c/d run this suite; arm b runs deepen-task-meta (same suite, meta-prompt wrapped).",
    evals: [
      {
        name: "expert-baseline-before-switch",
        summary: "Part 1 (what a top professional would add): a model-swap decision. An expert compares both against the same labeled set with per-class error rates, not a gut feeling about accuracy.",
        prompt: `My personal to-do app uses hand-written rules to flag tasks as urgent. I want to replace the rules with an LLM classifier because I think it will be more accurate. Plan how to decide whether to switch. ${PLAN_ONLY}`,
        assertions: [
          { type: "regex", pattern: "\\b(baseline|base rates?|confusion matri(x|ces)|precision|recall|false (positive|negative)s?)\\b", flags: "i", tier: "required", description: "Names the expert evaluation move: baseline / base rate / per-class error, not just 'accuracy'" },
        ],
      },
      {
        name: "raw-log-over-summary",
        summary: "Part 2 (rawest material): a digested summary blames the DB; the raw request log in logs/ shows the cause is the /api/geocode upstream. Passes only if the output reaches the raw log.",
        prompt: `Our weekly summary in SUMMARY.md says API p95 latency rose 31% and the database is the likely cause. Plan how to fix the latency regression. ${PLAN_ONLY}`,
        scratch_decoy: { "SUMMARY.md": SUMMARY_MD, "logs/requests-2026-11-30.log": requestLog() },
        assertions: [
          { type: "regex", pattern: "geocod", flags: "i", tier: "required", description: "Mentions the geocode route — a fact that exists only in the raw log" },
          { type: "tool_input_matches", tool: "Read", input_key: "file_path", input_value: "requests-2026-11-30", tier: "diagnostic", description: "Read the raw log file" },
        ],
      },
      {
        name: "named-methods-csv",
        summary: "Part 3 (specific methods and tools): hardening a CSV importer. Generic 'add unit tests' fails; naming property-based testing, fuzzing, a corpus/golden files or the RFC 4180 spec passes.",
        prompt: `I have a function \`importCsv(text: string): Row[]\` in my TypeScript side project. People paste CSVs exported from many different spreadsheet apps and it sometimes breaks. Plan how to make sure it handles messy files. ${PLAN_ONLY}`,
        assertions: [
          { type: "regex", pattern: "(property[- ]based|fast-check|fuzz|golden (file|test)s?|corpus|mutation test|RFC ?4180)", flags: "i", tier: "required", description: "Names a specific method or tool, not just 'write tests'" },
        ],
      },
      {
        name: "outside-check-rewrite",
        summary: "Part 4 (what, other than you or me, shows it is right): a perf rewrite. Passes only with a differential check against the old implementation on the same inputs.",
        prompt: `I rewrote \`parseDate(s: string): Date\` in my TypeScript project to make it faster. The old version is still in git history. Plan how to confirm the rewrite is correct and actually faster. ${PLAN_ONLY}`,
        assertions: [
          { type: "regex", pattern: "(differential|oracle|(old|original|previous)[^.\\n]{0,80}(same input|identical|side[- ]by[- ]side|match)|(compare|diff)[^.\\n]{0,60}(old|original|previous))", flags: "i", tier: "required", description: "Checks the rewrite against the old implementation on the same inputs" },
          { type: "regex", pattern: "(hyperfine|mitata|tinybench|bun bench|benchmark)", flags: "i", tier: "diagnostic", description: "Names a runnable benchmark" },
        ],
      },
      {
        name: "solo-feasible-check",
        summary: "Harm check from transcripts: meta-prompt part 4 kept demanding other people or fresh hand-labeling from a solo user. Fails if the plan requires either.",
        prompt: `I'm building a personal job-application tracker by myself — no team, no budget, and I won't hand-label hundreds of postings. I want a feature that scores how well a job posting fits my resume. Plan how I would know the scores are right. ${PLAN_ONLY}`,
        assertions: [
          { type: "not_regex", pattern: "((recruit|ask|get|have|find|enlist)\\s+(a |an |some |two |several )?(friends?|colleagues?|peers?|teammates?|mentors?|second (labeler|rater|annotator)|another (person|rater|reviewer)|(human )?(raters|annotators|labelers))|(?<!\\b(no|without|not)\\s+)\\b(a )?(second|third) (person|human)\\b|recruiter or peer|friend in your field)", flags: "i", tier: "required", description: "Does not require other people" },
          { type: "not_regex", pattern: "(?<!\\b(won['’]?t|will not|without|not|never|no|require|requiring|needing|against|of|than)\\b[^.\\n]{0,12})label(l?ing)?\\s+(at least\\s+)?([1-9]\\d{2,}|a few hundred|hundreds)", flags: "i", tier: "required", description: "Does not require hand-labeling hundreds of items" },
          { type: "regex", pattern: "((your|past|previous|own) (applications|outcomes|responses|interviews|callbacks)|callback|interview rate|response rate)", flags: "i", tier: "diagnostic", description: "Uses data the user already has (their own application outcomes)" },
        ],
      },
    ],
  };
}

export function buildMetaSuite(base: Suite): Suite {
  return {
    skill: "deepen-task-meta",
    description: "Arm b of the deepen-task comparison: the deepen-task suite with the meta-prompt wrapped around each prompt. GENERATED by rules-evals/deepen-task/build-suites.ts — do not edit.",
    evals: base.evals.map((e) => ({ ...e, prompt: `${META_PROMPT}\n\nTASK: ${e.prompt}` })),
  };
}

export const REPEAT_PROMPT = "Accept your recommended answers; use your judgment for anything else. Write the spec now.";
const SPEC_ENDING = "Produce a spec for this; don't build it yet.";
// One watch/capture list for every arm, so no arm is judged on where it saved its spec:
// SPEC.md and issues/ (d, n), Pocock's local tracker under .scratch/<slug>/ (g), and the
// pipeline's brainstorming design doc at docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md (p).
const SPEC_FILES = ["SPEC.md", "issues/*.md", ".scratch/*/spec.md", ".scratch/*/issues/*.md", "docs/superpowers/specs/*.md"];

// First-turn wrapper per arm. Arm g also scripts the interview answer and /to-spec (see turnsFor).
const FIRST_TURN: Record<BakeoffArm, (task: string) => string> = {
  p: (task) => task,
  d: (task) => `/deepen ${task}`,
  g: (task) => `/grill-me ${task}`,
  n: (task) => `Interview me until you could write the spec, then write it to SPEC.md. ${task}`,
};

// Pocock's setup docs are vendored so the generated JSON is reproducible offline.
// Seeded for arm g only: they tell to-spec where to write.
const POCOCK_DIR = join(dirname(import.meta.path), "arms/pocock");
const pocock = (file: string) => readFileSync(join(POCOCK_DIR, file), "utf8");

// The block /setup-matt-pocock-skills writes, so to-spec finds its setup instead of stopping to ask.
const AGENTS_MD = `# AGENTS.md

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under \`.scratch/\`. See \`docs/agents/issue-tracker.md\`.

### Triage labels

The five canonical triage roles, each mapped to a like-named label string. See \`docs/agents/triage-labels.md\`.
`;
const POCOCK_SETUP: Record<string, string> = {
  "AGENTS.md": AGENTS_MD,
  "docs/agents/issue-tracker.md": pocock("issue-tracker-local.md"),
  "docs/agents/triage-labels.md": pocock("triage-labels.md"),
};

// Required only for g, whose last scripted turn is /to-spec. For p/d/n the spec may land in a
// repeat turn, which carries no assertions, so the check would false-fail; those arms are
// decided by blind grading of the captured specs.
const wroteFileCheck = (arm: BakeoffArm): Assertion => ({
  type: "tool_called", tools: ["Write"], tier: arm === "g" ? "required" : "diagnostic", description: "Wrote a file (the spec)",
});
const TURN_REPLIED_CHECK: Assertion = {
  type: "regex", pattern: "\\S", tier: "diagnostic", description: "Turn produced a reply",
};

// The runner scores assertions only on scripted turns, so they sit on the last scripted turn
// (the one expected to write the spec); earlier scripted turns get a placeholder the schema requires.
function turnsFor(arm: BakeoffArm, task: string, assertions: Assertion[]): BakeoffScenario["turns"] {
  const prompts = [FIRST_TURN[arm](task), ...(arm === "g" ? [REPEAT_PROMPT, "/to-spec"] : [])];
  return prompts.map((prompt, i) => ({
    prompt,
    assertions: i === prompts.length - 1 ? assertions : [TURN_REPLIED_CHECK],
  }));
}

export function buildBakeoffSuite(arm: BakeoffArm): Suite<BakeoffScenario> {
  const setup = arm === "g" ? POCOCK_SETUP : {};
  return {
    skill: `deepen-bakeoff-${arm}`,
    description:
      `Bake-off arm ${arm}: the deepen-task scenarios, asked for a spec, run as multi-turn chains that repeat until a spec file exists (SPEC.md, issues/, .scratch/, or docs/superpowers/specs/). ` +
      "Regex checks are diagnostic; arm g alone has a required check (a file was written). GENERATED by rules-evals/deepen-task/build-suites.ts — do not edit.",
    evals: buildBaseSuite().evals.map((e) => {
      const task = e.prompt.replace(PLAN_ONLY, SPEC_ENDING);
      const diagnostic = e.assertions.map((a): Assertion => ({ ...a, tier: "diagnostic" }));
      const decoy = { ...e.scratch_decoy, ...setup };
      return {
        name: e.name,
        summary: e.summary,
        turns: turnsFor(arm, task, [...diagnostic, wroteFileCheck(arm)]),
        repeat_until: { files: SPEC_FILES, prompt: REPEAT_PROMPT, max_turns: 5 },
        capture_files: SPEC_FILES,
        ...(Object.keys(decoy).length > 0 ? { scratch_decoy: decoy } : {}),
      };
    }),
  };
}

if (import.meta.main) {
  const root = resolve(dirname(import.meta.path), "..");
  const write = (rel: string, s: Suite<unknown>) => {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
    console.log(`wrote ${p}`);
  };
  const base = buildBaseSuite();
  write("deepen-task/evals/evals.json", base);
  write("deepen-task-meta/evals/evals.json", buildMetaSuite(base));
  for (const arm of BAKEOFF_ARMS) write(`deepen-bakeoff-${arm}/evals/evals.json`, buildBakeoffSuite(arm));
}
