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
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ARMS } from "./arms.ts";
import { blindOrder, extractUsage, type Usage } from "./grade.ts";

const repo = resolve(dirname(import.meta.path), "../..");
const root = join(repo, "tests/results/deepen-task");
const seedArg = process.argv.indexOf("--seed");
const seed = seedArg >= 0 ? Number(process.argv[seedArg + 1]) : 20261206;

export interface Row {
  arm: string;
  run: string;
  scenario: string;
  required: { ok: boolean; description: string }[];
  diagnostic: { ok: boolean; description: string }[];
  skills: string;
  usage: Usage | null;
  plan: string;
}

const section = (md: string, start: string, end: string) => {
  const s = md.indexOf(start);
  const e = md.indexOf(end, s + start.length);
  return s < 0 ? "" : md.slice(s + start.length, e < 0 ? undefined : e).trim();
};

/** The runner's final text sometimes repeats the whole reply twice; keep one copy. */
const dedupe = (t: string) => {
  const half = t.length / 2;
  return Number.isInteger(half) || t.length % 2 === 1
    ? (() => {
        for (const cut of [Math.floor(half), Math.ceil(half)]) {
          const a = t.slice(0, cut).trim();
          if (a.length > 0 && t.slice(cut).trim() === a) return a;
        }
        return t;
      })()
    : t;
};

const assertionLines = (block: string) =>
  block.split("\n").filter((l) => /^- \[(pass|fail)\]/.test(l)).map((l) => ({
    ok: l.startsWith("- [pass]"),
    description: l.replace(/^- \[(pass|fail)\] /, "").split(" — ")[0],
  }));

function parse(arm: string, run: string, file: string): Row {
  const md = readFileSync(file, "utf8");
  const scenario = file.split("/").pop()!.replace(/^deepen-task(-meta)?-/, "").replace(/-v2-.*$/, "");
  return {
    arm,
    run,
    scenario,
    required: assertionLines(section(md, "## Assertions (required)", "\n## ")),
    diagnostic: assertionLines(section(md, "## Assertions (diagnostic)", "\n## ")),
    skills: (md.match(/^skills_invoked: (.*)$/m) ?? [])[1] ?? "",
    usage: extractUsage(md),
    plan: dedupe(section(md, "## Final text", "\n## Metadata")),
  };
}

const rows: Row[] = [];
for (const arm of ARMS) {
  for (const run of readdirSync(join(root, arm)).sort()) {
    const dir = join(root, arm, run);
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) rows.push(parse(arm, run, join(dir, f)));
  }
}

const scenarios = [...new Set(rows.map((r) => r.scenario))].sort();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

console.log("Required-tier pass (runs passing all required checks / runs)\n");
console.log(["scenario", ...ARMS].join(" | "));
for (const s of scenarios) {
  const cells = ARMS.map((a) => {
    const rs = rows.filter((r) => r.arm === a && r.scenario === s);
    return `${rs.filter((r) => r.required.length > 0 && r.required.every((x) => x.ok)).length}/${rs.length}`;
  });
  console.log([s, ...cells].join(" | "));
}
console.log("\nTokens per scenario run (median; input includes cache)\n");
for (const a of ARMS) {
  const us = rows.filter((r) => r.arm === a && r.usage).map((r) => r.usage!);
  console.log(`${a}: input ${median(us.map((u) => u.input))}  output ${median(us.map((u) => u.output))}  (n=${us.length})`);
}
console.log("\nSkills invoked (count of runs)\n");
for (const a of ARMS) {
  const counts: Record<string, number> = {};
  for (const r of rows.filter((r) => r.arm === a)) for (const s of r.skills.split(", ").filter((x) => x && x !== "(none)")) counts[s] = (counts[s] ?? 0) + 1;
  console.log(`${a}: ${JSON.stringify(counts)}`);
}

const blindDir = join(root, "blind");
mkdirSync(blindDir, { recursive: true });
const key: Record<string, { arm: string; run: string; scenario: string }> = {};
for (const s of scenarios) {
  const items = blindOrder(rows.filter((r) => r.scenario === s), seed + scenarios.indexOf(s));
  const body = items.map((r, i) => {
    const id = `${s.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, "0")}`;
    key[id] = { arm: r.arm, run: r.run, scenario: s };
    return `## ${id}\n\n${r.plan}\n`;
  });
  writeFileSync(join(blindDir, `${s}.md`), `# Blind packet: ${s}\n\n${body.join("\n---\n\n")}`);
}
writeFileSync(join(root, "blind-key.json"), JSON.stringify(key, null, 2));
writeFileSync(join(root, "summary.json"), JSON.stringify({ seed, rows: rows.map(({ plan, ...r }) => r) }, null, 2));
console.log(`\nwrote ${rows.length} rows; blind packets in ${blindDir}`);
