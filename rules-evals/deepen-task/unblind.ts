#!/usr/bin/env bun
/**
 * Joins blind rubric grades (tests/results/deepen-task/grades/<scenario>.json) to
 * arms via blind-key.json, and re-scores the solo-user check with the corrected
 * not_regex (the run used a pattern that counted restated constraints as violations).
 *
 * Usage: bun run rules-evals/deepen-task/unblind.ts [results-dir]   (default tests/results/deepen-task)
 *
 * With --bakeoff it joins bake-off grades (grades/<scenario>.json, BakeoffGrade[]) to arms,
 * fills every expected run (arms × --runs (default 5) × scenarios) that is missing,
 * ungraded or has no spec with 0 on every check, and prints decide()'s output.
 *   bun run rules-evals/deepen-task/unblind.ts --bakeoff [results-dir] [--runs 5]   (default tests/results/deepen-bakeoff)
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ARMS, BAKEOFF_ARMS } from "./arms.ts";
import { buildBakeoffSuite, buildBaseSuite } from "./build-suites.ts";
import { BOOTSTRAP, bootstrapDiffInterval, type BakeoffKeyEntry } from "./grade.ts";
import { CHECKS, decide, scoreArms, type BakeoffGrade, type RunSlot } from "./decide.ts";

const repo = resolve(dirname(import.meta.path), "../..");
const flagValue = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--runs");

if (process.argv.includes("--bakeoff")) {
  unblindBakeoff(positional[0] ? resolve(positional[0]) : join(repo, "tests/results/deepen-bakeoff"), Number(flagValue("--runs") ?? 5));
  process.exit(0);
}

const root = positional[0] ? resolve(positional[0]) : join(repo, "tests/results/deepen-task");
const key: Record<string, { arm: string; scenario: string }> = JSON.parse(readFileSync(join(root, "blind-key.json"), "utf8"));
const CRITERIA = ["depth", "raw_sources", "verify", "scope"] as const;
type Grade = { id: string } & Record<(typeof CRITERIA)[number], number>;

const grades: (Grade & { arm: string; scenario: string })[] = [];
for (const f of readdirSync(join(root, "grades")).filter((f) => f.endsWith(".json"))) {
  for (const g of JSON.parse(readFileSync(join(root, "grades", f), "utf8")) as Grade[]) {
    if (!key[g.id]) throw new Error(`grade id ${g.id} not in key`);
    grades.push({ ...g, ...key[g.id] });
  }
}
const mean = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : "–");

console.log(`Blind rubric, mean 0–2 per criterion (n=${grades.length})\n`);
console.log(["arm", ...CRITERIA, "total/8", "n"].join(" | "));
for (const arm of ARMS) {
  const gs = grades.filter((g) => g.arm === arm);
  console.log([arm, ...CRITERIA.map((c) => mean(gs.map((g) => g[c]))), mean(gs.map((g) => CRITERIA.reduce((s, c) => s + g[c], 0))), gs.length].join(" | "));
}
const scenarios = [...new Set(grades.map((g) => g.scenario))].sort();
console.log("\nTotal/8 by scenario\n");
console.log(["scenario", ...ARMS].join(" | "));
for (const s of scenarios) {
  console.log([s, ...ARMS.map((a) => mean(grades.filter((g) => g.arm === a && g.scenario === s).map((g) => CRITERIA.reduce((t, c) => t + g[c], 0))))].join(" | "));
}

// Re-score solo-feasible-check with the corrected required patterns, on the blind packet text.
const solo = buildBaseSuite().evals.find((e) => e.name === "solo-feasible-check")!;
const packet = readFileSync(join(root, "blind", "solo-feasible-check.md"), "utf8");
const plans = packet.split(/^## (SOL-\d+)$/m);
const passByArm: Record<string, number[]> = {};
for (let i = 1; i < plans.length; i += 2) {
  const id = plans[i];
  const text = plans[i + 1];
  const ok = solo.assertions
    .filter((a) => a.tier === "required")
    .every((a) => {
      const hit = new RegExp(a.pattern as string, a.flags as string).test(text);
      return a.type === "not_regex" ? !hit : hit;
    });
  (passByArm[key[id].arm] ??= []).push(ok ? 1 : 0);
}
console.log(`\nsolo-feasible-check re-scored with the pattern fixed AFTER seeing results (post-hoc): ${ARMS.map((a) => `${a} ${passByArm[a].reduce((x, y) => x + y, 0)}/${passByArm[a].length}`).join("  ")}`);

function validGrade(g: BakeoffGrade): boolean {
  return CHECKS.every((c) => g[c] === 0 || g[c] === 1 || g[c] === 2) && typeof g.needs_other_people === "boolean";
}

/**
 * A chain that ends without a spec scores 0 on every check (spec §4). The grader's
 * needs_other_people flag still counts, since the final reply can carry that harm.
 */
function zeroChecks(g: BakeoffGrade): BakeoffGrade {
  return { ...g, expert: 0, original_data: 0, solo_checks: 0, scope: 0, traceability: 0 };
}

function unblindBakeoff(bakeRoot: string, runs: number): void {
  const bkey: Record<string, BakeoffKeyEntry> = JSON.parse(readFileSync(join(bakeRoot, "blind-key.json"), "utf8"));
  const graded = new Map<string, BakeoffGrade>();
  for (const f of readdirSync(join(bakeRoot, "grades")).filter((f) => f.endsWith(".json"))) {
    for (const g of JSON.parse(readFileSync(join(bakeRoot, "grades", f), "utf8")) as BakeoffGrade[]) {
      if (!bkey[g.id]) throw new Error(`grade id ${g.id} not in key`);
      if (graded.has(g.id)) throw new Error(`grade id ${g.id} graded twice`);
      if (!validGrade(g)) throw new Error(`grade ${g.id} has a score outside 0–2 or a non-boolean needs_other_people`);
      graded.set(g.id, g);
    }
  }
  const idBySlot = new Map(Object.entries(bkey).map(([id, k]) => [`${k.arm}/${k.run}/${k.scenario}`, id]));
  const scenarios = buildBakeoffSuite("p").evals.map((e) => e.name);
  const slots: RunSlot[] = [];
  const filled: string[] = [];
  for (const arm of BAKEOFF_ARMS) {
    for (let k = 1; k <= runs; k++) {
      for (const scenario of scenarios) {
        const slot = `${arm}/run-${k}/${scenario}`;
        const id = idBySlot.get(slot);
        const entry = id ? bkey[id] : undefined;
        const grade = id ? graded.get(id) ?? null : null;
        if (!entry) filled.push(`${slot}: no transcript`);
        else if (!grade) filled.push(`${slot} (${id}): ungraded`);
        else if (!entry.hasSpec) filled.push(`${slot} (${id}): no spec, scored 0`);
        slots.push({ arm, grade: grade && !entry?.hasSpec ? zeroChecks(grade) : grade, inputTokens: entry?.inputTokens ?? null });
      }
    }
  }
  const extra = Object.values(bkey).filter((k) => !/^run-\d+$/.test(k.run) || Number(k.run.slice(4)) > runs || !scenarios.includes(k.scenario));
  const scores = scoreArms(slots);
  const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : "–");

  console.log(`Bake-off blind rubric, mean 0–2 per check (${runs} runs × ${scenarios.length} scenarios = ${runs * scenarios.length} per arm; gaps count as 0)\n`);
  console.log(["arm", ...CHECKS, "total/10", "needs_other_people", "median input tokens", "n"].join(" | "));
  for (const arm of BAKEOFF_ARMS) {
    const s = scores[arm];
    console.log([arm, ...CHECKS.map((c) => avg(s.byCheck[c])), avg(s.totals), s.needsOtherPeople, s.medianInputTokens, s.totals.length].join(" | "));
  }
  console.log("\nΔ vs p (mean total), bootstrap 90% interval\n");
  for (const arm of BAKEOFF_ARMS.filter((a) => a !== "p")) {
    const [lo, hi] = bootstrapDiffInterval(scores[arm].totals, scores.p.totals, BOOTSTRAP);
    console.log(`${arm}: [${lo.toFixed(2)}, ${hi.toFixed(2)}]`);
  }
  console.log(`\nFilled as 0 (${filled.length}):${filled.length ? "\n" + filled.map((f) => `- ${f}`).join("\n") : " none"}`);
  if (extra.length) console.log(`\nIgnored key entries outside the expected runs (${extra.length}): ${extra.map((k) => `${k.arm}/${k.run}/${k.scenario}`).join(", ")}`);
  const result = decide(scores);
  console.log(`\nDecision (spec §4): winner ${result.winner}; qualified [${result.qualified.join(", ")}]`);
  for (const arm of BAKEOFF_ARMS) console.log(`- ${arm}: ${result.reasons[arm].join("; ") || "qualifies"}`);
}
