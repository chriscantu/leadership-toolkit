#!/usr/bin/env bun
/**
 * Runs the deepen-task comparison: each arm N times through tests/eval-runner-v2.ts,
 * swapping eval-folder links per arm (see arms.ts) and filing each run's
 * transcripts under tests/results/deepen-task/<arm>/run-<k>/.
 *
 * Usage:
 *   bun run rules-evals/deepen-task/run-arms.ts [--runs 3] [--arms a,b,c,d] [--dry-run]
 *
 * Live runs use the subscription, not API credits (ANTHROPIC_API_KEY is removed
 * from the child env, matching bin/redgreen.fish). The eval folder's CLAUDE.md
 * must link to this checkout: run `fish bin/setup-eval-home.fish` from here first.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ARMS, type Arm, withArm } from "./arms.ts";

const repo = resolve(dirname(import.meta.path), "../..");
const resultsDir = join(repo, "tests/results");
const evalHome = process.env.CLAUDE_EVAL_HOME ?? join(homedir(), ".claude-eval");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const runs = Number(arg("--runs") ?? 3);
const arms = (arg("--arms") ?? ARMS.join(",")).split(",") as Arm[];
const dryRun = process.argv.includes("--dry-run");

const unknown = arms.filter((a) => !ARMS.includes(a));
if (unknown.length > 0 || !Number.isInteger(runs) || runs < 1) {
  console.error(`usage: --runs <n≥1> --arms <subset of ${ARMS.join(",")}>  (got runs=${runs}, bad arms=${unknown.join(",")})`);
  process.exit(2);
}

const suiteFiles = () => new Set(readdirSync(resultsDir).filter((f) => f.startsWith("deepen-task") && f.endsWith(".md")));

mkdirSync(resultsDir, { recursive: true });
const env: Record<string, string | undefined> = { ...process.env, EVAL_SKIP_AUTH_PROBE: "1" };
delete env.ANTHROPIC_API_KEY;

const summary: string[] = [];
for (const arm of arms) {
  for (let k = 1; k <= runs; k++) {
    const before = suiteFiles();
    const status = await withArm(arm, evalHome, repo, async (plan) => {
      console.log(`\n=== arm ${arm} · run ${k}/${runs} · suite ${plan.suite}${dryRun ? " · dry-run" : ""}`);
      const r = spawnSync("bun", ["run", join(repo, "tests/eval-runner-v2.ts"), plan.suite, "--concurrency", "1", ...(dryRun ? ["--dry-run"] : [])], {
        cwd: repo,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      });
      const outDir = join(resultsDir, "deepen-task", arm, `run-${k}`);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "runner.log"), `${r.stdout ?? ""}\n--- stderr ---\n${r.stderr ?? ""}`);
      for (const f of suiteFiles()) if (!before.has(f)) renameSync(join(resultsDir, f), join(outDir, f));
      return r.status;
    });
    summary.push(`arm ${arm} run ${k}: runner exit ${status}`);
    console.log(summary.at(-1));
  }
}
console.log(`\n${summary.join("\n")}\ntranscripts: ${join(resultsDir, "deepen-task")}`);
