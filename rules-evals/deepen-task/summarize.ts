#!/usr/bin/env bun
/**
 * Summarizes a finished deepen-task run (tests/results/deepen-task/<arm>/run-<k>/*.md):
 *   1. mechanical pass rates per arm × scenario (required-tier assertions)
 *   2. token usage per arm (from each transcript's stream-json result event)
 *   3. blind grading packets: per scenario, all arms' plans shuffled by a fixed
 *      seed with arm labels removed; the id→arm key is written separately.
 *
 * Usage: bun run rules-evals/deepen-task/summarize.ts [--seed 20261206]
 * Writes: tests/results/deepen-task/summary.json, blind/<scenario>.md, blind-key.json (kept outside blind/)
 * For the bake-off, use summarize-bakeoff.ts.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ARMS } from "./arms.ts";
import { extractUsage, type Usage } from "./grade.ts";
import { DEFAULT_SEED, assertionResults, dedupeRepeatedReply, formatMedian, section, writeBlindPackets, type AssertionResult } from "./results-io.ts";

export interface Row {
  arm: string;
  run: string;
  scenario: string;
  required: AssertionResult[];
  diagnostic: AssertionResult[];
  skills: string;
  usage: Usage | null;
  plan: string;
}

function parseRun(arm: string, run: string, file: string): Row {
  const md = readFileSync(file, "utf8");
  return {
    arm,
    run,
    scenario: file.split("/").pop()!.replace(/^deepen-task(-meta)?-/, "").replace(/-v2-.*$/, ""),
    required: assertionResults(md, "required"),
    diagnostic: assertionResults(md, "diagnostic"),
    skills: (md.match(/^skills_invoked: (.*)$/m) ?? [])[1] ?? "",
    usage: extractUsage(md),
    plan: dedupeRepeatedReply(section(md, "## Final text", "\n## Metadata")),
  };
}

function readRows(root: string): Row[] {
  return ARMS.flatMap((arm) =>
    readdirSync(join(root, arm))
      .sort()
      .flatMap((run) => {
        const dir = join(root, arm, run);
        return readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => parseRun(arm, run, join(dir, f)));
      }),
  );
}

function printPassRates(rows: Row[], scenarios: string[]): void {
  console.log("Required-tier pass (runs passing all required checks / runs)\n");
  console.log(["scenario", ...ARMS].join(" | "));
  for (const s of scenarios) {
    const cells = ARMS.map((a) => {
      const rs = rows.filter((r) => r.arm === a && r.scenario === s);
      return `${rs.filter((r) => r.required.length > 0 && r.required.every((x) => x.ok)).length}/${rs.length}`;
    });
    console.log([s, ...cells].join(" | "));
  }
}

function printTokens(rows: Row[]): void {
  console.log("\nTokens per scenario run (median; input includes cache)\n");
  for (const a of ARMS) {
    const us = rows.filter((r) => r.arm === a && r.usage).map((r) => r.usage!);
    console.log(`${a}: input ${formatMedian(us.map((u) => u.input))}  output ${formatMedian(us.map((u) => u.output))}  (n=${us.length})`);
  }
}

function printSkills(rows: Row[]): void {
  console.log("\nSkills invoked (count of runs)\n");
  for (const a of ARMS) {
    const counts: Record<string, number> = {};
    const skills = rows.filter((r) => r.arm === a).flatMap((r) => r.skills.split(", ").filter((x) => x && x !== "(none)"));
    for (const s of skills) counts[s] = (counts[s] ?? 0) + 1;
    console.log(`${a}: ${JSON.stringify(counts)}`);
  }
}

function main(): void {
  const { values } = parseArgs({ options: { seed: { type: "string", default: String(DEFAULT_SEED) } } });
  const seed = Number(values.seed);
  const root = join(resolve(dirname(import.meta.path), "../.."), "tests/results/deepen-task");
  const rows = readRows(root);
  const scenarios = [...new Set(rows.map((r) => r.scenario))].sort();

  printPassRates(rows, scenarios);
  printTokens(rows);
  printSkills(rows);

  const blindDir = join(root, "blind");
  const packeted = writeBlindPackets(blindDir, rows, { seed, intro: "", render: (r) => r.plan });
  const key = Object.fromEntries(Object.entries(packeted).map(([id, r]) => [id, { arm: r.arm, run: r.run, scenario: r.scenario }]));
  writeFileSync(join(root, "blind-key.json"), JSON.stringify(key, null, 2));
  writeFileSync(join(root, "summary.json"), JSON.stringify({ seed, rows: rows.map(({ plan, ...r }) => r) }, null, 2));
  console.log(`\nwrote ${rows.length} rows; blind packets in ${blindDir}`);
}

if (import.meta.main) main();
