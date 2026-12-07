#!/usr/bin/env bun
/**
 * Joins blind rubric grades (tests/results/deepen-task/grades/<scenario>.json) to
 * arms via blind-key.json, and re-scores the solo-user check with the corrected
 * not_regex (the run used a pattern that counted restated constraints as violations).
 *
 * Usage: bun run rules-evals/deepen-task/unblind.ts [results-dir]   (default tests/results/deepen-task)
 * For the bake-off, use unblind-bakeoff.ts.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ARMS } from "./arms.ts";
import { buildBaseSuite } from "./build-suites.ts";
import { formatMean, readGrades } from "./results-io.ts";

const CRITERIA = ["depth", "raw_sources", "verify", "scope"] as const;
type Grade = { id: string } & Record<(typeof CRITERIA)[number], number>;
type Key = Record<string, { arm: string; scenario: string }>;
type ArmGrade = Grade & { arm: string; scenario: string };

const total = (g: Grade) => CRITERIA.reduce((s, c) => s + g[c], 0);

function printRubric(grades: ArmGrade[]): void {
  console.log(`Blind rubric, mean 0–2 per criterion (n=${grades.length})\n`);
  console.log(["arm", ...CRITERIA, "total/8", "n"].join(" | "));
  for (const arm of ARMS) {
    const gs = grades.filter((g) => g.arm === arm);
    console.log([arm, ...CRITERIA.map((c) => formatMean(gs.map((g) => g[c]))), formatMean(gs.map(total)), gs.length].join(" | "));
  }
  const scenarios = [...new Set(grades.map((g) => g.scenario))].sort();
  console.log("\nTotal/8 by scenario\n");
  console.log(["scenario", ...ARMS].join(" | "));
  for (const s of scenarios) {
    console.log([s, ...ARMS.map((a) => formatMean(grades.filter((g) => g.arm === a && g.scenario === s).map(total)))].join(" | "));
  }
}

/** Re-scores solo-feasible-check with the corrected required patterns, on the blind packet text. */
function printSoloRescore(root: string, key: Key): void {
  const solo = buildBaseSuite().evals.find((e) => e.name === "solo-feasible-check")!;
  const required = solo.assertions.filter((a) => a.tier === "required");
  const packet = readFileSync(join(root, "blind", "solo-feasible-check.md"), "utf8");
  const plans = packet.split(/^## (SOL-\d+)$/m);
  const passByArm: Record<string, number[]> = {};
  for (let i = 1; i < plans.length; i += 2) {
    const [id, text] = [plans[i], plans[i + 1]];
    const ok = required.every((a) => {
      const hit = new RegExp(a.pattern as string, a.flags as string).test(text);
      return a.type === "not_regex" ? !hit : hit;
    });
    (passByArm[key[id].arm] ??= []).push(ok ? 1 : 0);
  }
  const cells = ARMS.map((a) => `${a} ${passByArm[a].filter(Boolean).length}/${passByArm[a].length}`);
  console.log(`\nsolo-feasible-check re-scored with the pattern fixed AFTER seeing results (post-hoc): ${cells.join("  ")}`);
}

function main(): void {
  const { positionals } = parseArgs({ allowPositionals: true });
  const root = positionals[0] ? resolve(positionals[0]) : join(resolve(dirname(import.meta.path), "../.."), "tests/results/deepen-task");
  const key: Key = JSON.parse(readFileSync(join(root, "blind-key.json"), "utf8"));
  const grades = readGrades<Grade>(root, key).map((g) => ({ ...g, ...key[g.id] }));
  printRubric(grades);
  printSoloRescore(root, key);
}

if (import.meta.main) main();
