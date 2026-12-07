#!/usr/bin/env bun
/**
 * Runs the deepen-task comparison: each arm N times through tests/eval-runner-v2.ts,
 * swapping eval-folder links per arm (see arms.ts) and filing each run's
 * transcripts under tests/results/deepen-task/<arm>/run-<k>/.
 *
 * With --bakeoff it runs the bake-off arms (p,d,g,n) instead, filing under
 * tests/results/deepen-bakeoff/<arm>/run-<k>/, and passes each arm's env
 * (EVAL_OMIT_SKIP_MCP) to the runner.
 *
 * Usage:
 *   bun run rules-evals/deepen-task/run-arms.ts [--bakeoff] [--runs 3] [--arms a,b,c,d] [--dry-run]
 *
 * Live runs use the subscription, not API credits (ANTHROPIC_API_KEY is removed
 * from the child env, matching bin/redgreen.fish). The eval folder's CLAUDE.md
 * must link to this checkout: run `fish bin/setup-eval-home.fish` from here first.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ARMS, BAKEOFF_ARMS, type Arm, type BakeoffArm, armPlan, bakeoffPlan, withArm } from "./arms.ts";

export interface ChildResult { status: number | null; stdout: string; stderr: string }

/**
 * Runs a command and collects its output. Asynchronous on purpose: a blocking
 * spawn keeps withArm's SIGINT/SIGTERM handler from running until the child
 * exits, by which time the handler is gone and the signal is dropped.
 */
export function runChild(cmd: string[], opts: { cwd: string; env: Record<string, string | undefined> }): Promise<ChildResult> {
  return new Promise((done, fail) => {
    const child = spawn(cmd[0], cmd.slice(1), { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
    child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr += d; });
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

async function main(): Promise<void> {
  const repo = resolve(dirname(import.meta.path), "../..");
  const resultsDir = join(repo, "tests/results");
  const evalHome = process.env.CLAUDE_EVAL_HOME ?? join(homedir(), ".claude-eval");

  const { values } = parseArgs({
    options: {
      bakeoff: { type: "boolean", default: false },
      runs: { type: "string", default: "3" },
      arms: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const bakeoff = values.bakeoff;
  const allArms: readonly string[] = bakeoff ? BAKEOFF_ARMS : ARMS;
  const prefix = bakeoff ? "deepen-bakeoff" : "deepen-task";
  const planFor = (arm: string) =>
    bakeoff ? bakeoffPlan(arm as BakeoffArm, evalHome, repo) : { ...armPlan(arm as Arm, evalHome, repo), env: {} };

  const runs = Number(values.runs);
  const arms = (values.arms ?? allArms.join(",")).split(",");
  const dryRun = values["dry-run"];

  const unknown = arms.filter((a) => !allArms.includes(a));
  if (unknown.length > 0 || !Number.isInteger(runs) || runs < 1) {
    console.error(`usage: [--bakeoff] --runs <n≥1> --arms <subset of ${allArms.join(",")}>  (got runs=${runs}, bad arms=${unknown.join(",")})`);
    process.exit(2);
  }

  const suiteFiles = () => new Set(readdirSync(resultsDir).filter((f) => f.startsWith(prefix) && f.endsWith(".md")));

  mkdirSync(resultsDir, { recursive: true });
  const baseEnv: Record<string, string | undefined> = { ...process.env, EVAL_SKIP_AUTH_PROBE: "1" };
  delete baseEnv.ANTHROPIC_API_KEY;

  const summary: string[] = [];
  for (const arm of arms) {
    for (let k = 1; k <= runs; k++) {
      const before = suiteFiles();
      const status = await withArm(planFor(arm), async (plan) => {
        console.log(`\n=== arm ${arm} · run ${k}/${runs} · suite ${plan.suite}${dryRun ? " · dry-run" : ""}`);
        const r = await runChild(["bun", "run", join(repo, "tests/eval-runner-v2.ts"), plan.suite, "--concurrency", "1", ...(dryRun ? ["--dry-run"] : [])], {
          cwd: repo,
          env: { ...baseEnv, ...plan.env },
        });
        const outDir = join(resultsDir, prefix, arm, `run-${k}`);
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, "runner.log"), `${r.stdout}\n--- stderr ---\n${r.stderr}`);
        for (const f of suiteFiles()) if (!before.has(f)) renameSync(join(resultsDir, f), join(outDir, f));
        return r.status;
      });
      summary.push(`arm ${arm} run ${k}: runner exit ${status}`);
      console.log(summary.at(-1));
    }
  }
  console.log(`\n${summary.join("\n")}\ntranscripts: ${join(resultsDir, prefix)}`);
}

if (import.meta.main) await main();
