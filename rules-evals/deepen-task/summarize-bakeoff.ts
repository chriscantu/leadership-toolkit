#!/usr/bin/env bun
/**
 * Summarizes a finished bake-off (tests/results/deepen-bakeoff/<arm>/run-<k>/*.md, or --root <dir>).
 * Builds blind packets from each chain's captured spec plus its final turn text,
 * both scrubbed of arm markers (ARM_MARKERS in grade.ts), with files relabeled
 * "File 1", "File 2"…; real paths stay in blind-key.json. A chain with no captured
 * file gets "(no spec produced)". It prints tokens, turns and the regex checks,
 * which are diagnostics only and never feed the decision.
 *
 * Usage: bun run rules-evals/deepen-task/summarize-bakeoff.ts [--root <dir>] [--seed 20261206]
 * Writes: <root>/summary.json, blind/<scenario>.md, blind-key.json (kept outside blind/)
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BAKEOFF_ARMS } from "./arms.ts";
import { extractChainUsage, fenced, finalTurnText, parseCapturedFiles, scrubArmMarkers, specForPacket, type BakeoffKeyEntry } from "./grade.ts";
import { DEFAULT_SEED, assertionResults, dedupeRepeatedReply, formatMedian, writeBlindPackets, type AssertionResult } from "./results-io.ts";

type Chain = BakeoffKeyEntry & { diagnostic: AssertionResult[]; spec: string; finalText: string; chainFailure: string | null };

function parseChain(arm: string, run: string, file: string): Chain {
  const md = readFileSync(file, "utf8");
  const files = parseCapturedFiles(md);
  const usage = extractChainUsage(md);
  return {
    arm,
    run,
    scenario: file.split("/").pop()!.replace(`deepen-bakeoff-${arm}-`, "").replace(/-v2-.*$/, ""),
    hasSpec: files.length > 0,
    inputTokens: usage?.input ?? null,
    outputTokens: usage?.output ?? null,
    turns: Number(md.match(/^turns_run: (\d+)\//m)?.[1] ?? 0),
    diagnostic: assertionResults(md, "diagnostic"),
    spec: specForPacket(files),
    finalText: scrubArmMarkers(dedupeRepeatedReply(finalTurnText(md))),
    files: files.map((f) => f.path),
    chainFailure: md.match(/^chain_failure: (.*)$/m)?.[1] ?? null,
  };
}

function readChains(root: string): Chain[] {
  return BAKEOFF_ARMS.filter((arm) => existsSync(join(root, arm))).flatMap((arm) =>
    readdirSync(join(root, arm))
      .filter((r) => r.startsWith("run-"))
      .sort()
      .flatMap((run) => {
        const dir = join(root, arm, run);
        return readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => parseChain(arm, run, join(dir, f)));
      }),
  );
}

const known = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);

function printArmTotals(chains: Chain[]): void {
  console.log("Chains per arm (spec captured / chains; chain failures; median turns; median input / output tokens summed over turns)\n");
  for (const arm of BAKEOFF_ARMS) {
    const cs = chains.filter((c) => c.arm === arm);
    console.log(
      `${arm}: spec ${cs.filter((c) => c.hasSpec).length}/${cs.length}; failures ${cs.filter((c) => c.chainFailure).length}; ` +
        `turns ${formatMedian(cs.map((c) => c.turns))}; input ${formatMedian(known(cs.map((c) => c.inputTokens)))}; output ${formatMedian(known(cs.map((c) => c.outputTokens)))}`,
    );
  }
}

function printDiagnostics(chains: Chain[], scenarios: string[]): void {
  console.log("\nRegex checks (DIAGNOSTIC ONLY, not used by decide): passing checks / checks\n");
  console.log(["scenario", ...BAKEOFF_ARMS].join(" | "));
  for (const s of scenarios) {
    const cells = BAKEOFF_ARMS.map((a) => {
      const ds = chains.filter((c) => c.arm === a && c.scenario === s).flatMap((c) => c.diagnostic);
      return `${ds.filter((d) => d.ok).length}/${ds.length}`;
    });
    console.log([s, ...cells].join(" | "));
  }
}

function keyEntry({ arm, run, scenario, hasSpec, inputTokens, outputTokens, turns, files }: Chain): BakeoffKeyEntry {
  return { arm, run, scenario, hasSpec, inputTokens, outputTokens, turns, files };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      root: { type: "string" },
      seed: { type: "string", default: String(DEFAULT_SEED) },
    },
  });
  const seed = Number(values.seed);
  const root = values.root ? resolve(values.root) : join(resolve(dirname(import.meta.path), "../.."), "tests/results/deepen-bakeoff");
  const chains = readChains(root);
  const scenarios = [...new Set(chains.map((c) => c.scenario))].sort();

  printArmTotals(chains);
  printDiagnostics(chains, scenarios);

  const blindDir = join(root, "blind");
  const packeted = writeBlindPackets(blindDir, chains, {
    seed,
    intro: "Grade each entry with GRADER.md.\n\n",
    render: (c) => `### Spec\n\n${c.spec}\n\n### Final reply\n\n${fenced(c.finalText)}`,
  });
  const key = Object.fromEntries(Object.entries(packeted).map(([id, c]) => [id, keyEntry(c)]));
  writeFileSync(join(root, "blind-key.json"), JSON.stringify(key, null, 2));
  writeFileSync(join(root, "summary.json"), JSON.stringify({ seed, chains: chains.map(({ spec, finalText, ...c }) => c) }, null, 2));
  console.log(`\nwrote ${chains.length} chains; blind packets in ${blindDir}`);
}

if (import.meta.main) main();
