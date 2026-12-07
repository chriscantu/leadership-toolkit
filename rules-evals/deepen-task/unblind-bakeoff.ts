#!/usr/bin/env bun
/**
 * Joins bake-off grades (grades/<scenario>.json, BakeoffGrade[]) to arms, fills
 * every expected run (arms × --runs × scenarios) that has no transcript or no
 * spec with 0 on every check, and prints decide()'s output. A packeted chain
 * with no grade stops the run with an error naming the ids.
 *
 * Usage: bun run rules-evals/deepen-task/unblind-bakeoff.ts [results-dir] [--runs 5]   (default tests/results/deepen-bakeoff)
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BAKEOFF_ARMS } from "./arms.ts";
import { buildBakeoffSuite } from "./build-suites.ts";
import { CHECKS, decide, fillSlots, scoreArms, type ArmScores, type BakeoffGrade } from "./decide.ts";
import { BOOTSTRAP, bootstrapDiffInterval, type BakeoffKeyEntry } from "./grade.ts";
import { formatMean, readGrades } from "./results-io.ts";

function isValidGrade(g: BakeoffGrade): boolean {
  return CHECKS.every((c) => g[c] === 0 || g[c] === 1 || g[c] === 2) && typeof g.needs_other_people === "boolean";
}

function readValidGrades(root: string, key: Record<string, BakeoffKeyEntry>): Map<string, BakeoffGrade> {
  const grades = readGrades<BakeoffGrade>(root, key);
  const invalid = grades.find((g) => !isValidGrade(g));
  if (invalid) throw new Error(`grade ${invalid.id} has a score outside 0–2 or a non-boolean needs_other_people`);
  return new Map(grades.map((g) => [g.id, g]));
}

/** Key entries the decision ignores: runs past --runs, or scenarios not in the suite. */
function outsideExpectedRuns(key: Record<string, BakeoffKeyEntry>, runs: number, scenarios: string[]): BakeoffKeyEntry[] {
  return Object.values(key).filter((k) => !/^run-\d+$/.test(k.run) || Number(k.run.slice(4)) > runs || !scenarios.includes(k.scenario));
}

function printScores(scores: Record<(typeof BAKEOFF_ARMS)[number], ArmScores>, runs: number, scenarioCount: number): void {
  console.log(`Bake-off blind rubric, mean 0–2 per check (${runs} runs × ${scenarioCount} scenarios = ${runs * scenarioCount} per arm; gaps count as 0)\n`);
  console.log(["arm", ...CHECKS, "total/10", "needs_other_people", "median input tokens", "n"].join(" | "));
  for (const arm of BAKEOFF_ARMS) {
    const s = scores[arm];
    console.log([arm, ...CHECKS.map((c) => formatMean(s.byCheck[c])), formatMean(s.totals), s.needsOtherPeople, s.medianInputTokens, s.totals.length].join(" | "));
  }
  console.log("\nΔ vs p (mean total), bootstrap 90% interval\n");
  for (const arm of BAKEOFF_ARMS.filter((a) => a !== "p")) {
    const [lo, hi] = bootstrapDiffInterval(scores[arm].totals, scores.p.totals, BOOTSTRAP);
    console.log(`${arm}: [${lo.toFixed(2)}, ${hi.toFixed(2)}]`);
  }
}

function main(): void {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { runs: { type: "string", default: "5" } } });
  const runs = Number(values.runs);
  const root = positionals[0] ? resolve(positionals[0]) : join(resolve(dirname(import.meta.path), "../.."), "tests/results/deepen-bakeoff");
  const key: Record<string, BakeoffKeyEntry> = JSON.parse(readFileSync(join(root, "blind-key.json"), "utf8"));
  const scenarios = buildBakeoffSuite("p").evals.map((e) => e.name);
  const { slots, filled } = fillSlots(key, readValidGrades(root, key), runs, scenarios);
  const scores = scoreArms(slots);

  printScores(scores, runs, scenarios.length);
  console.log(`\nFilled as 0 (${filled.length}):${filled.length ? "\n" + filled.map((f) => `- ${f}`).join("\n") : " none"}`);
  const extra = outsideExpectedRuns(key, runs, scenarios);
  if (extra.length) console.log(`\nIgnored key entries outside the expected runs (${extra.length}): ${extra.map((k) => `${k.arm}/${k.run}/${k.scenario}`).join(", ")}`);
  const result = decide(scores);
  console.log(`\nDecision (spec §4): winner ${result.winner}; qualified [${result.qualified.join(", ")}]`);
  for (const arm of BAKEOFF_ARMS) console.log(`- ${arm}: ${result.reasons[arm].join("; ") || "qualifies"}`);
}

if (import.meta.main) main();
