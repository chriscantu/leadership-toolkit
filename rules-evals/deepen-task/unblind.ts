#!/usr/bin/env bun
/**
 * Joins blind rubric grades (tests/results/deepen-task/grades/<scenario>.json) to
 * arms via blind-key.json, and re-scores the solo-user check with the corrected
 * not_regex (the run used a pattern that counted restated constraints as violations).
 *
 * Usage: bun run rules-evals/deepen-task/unblind.ts [results-dir]   (default tests/results/deepen-task)
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ARMS } from "./arms.ts";
import { buildBaseSuite } from "./build-suites.ts";

const repo = resolve(dirname(import.meta.path), "../..");
const root = process.argv[2] ? resolve(process.argv[2]) : join(repo, "tests/results/deepen-task");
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
