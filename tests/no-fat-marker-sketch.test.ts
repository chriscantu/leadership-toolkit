import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// The fat marker sketch skill and gate were replaced by the visual-before-build
// gate. No live file may route Claude back to the old skill. Only history and
// the bake-off grader, which still blinds old transcripts, may name it.

const REPO = resolve(import.meta.dir, "..");

const ALLOWED = [
  /^adrs\//, // decision history
  /^\.claude\/memory\//, // dated memory notes
  /^docs\/superpowers\//, // dated design history
  /^docs\/research\//, // dated research
  /^docs\/rules-reduction-rollback-triggers\.md$/, // recorded measurements
  /^tests\/results\//, // recorded eval transcripts
  /^rules-evals\/deepen-task\/grade\.ts$/, // blinds old transcripts
  /^tests\/deepen-decide\.test\.ts$/, // pins that blinding
  /^tests\/no-fat-marker-sketch\.test\.ts$/, // this guard
];

// git grep skips files it can't read (sandboxed .env fixtures) instead of throwing.
function filesNamingTheOldSketch(): string[] {
  const out = spawnSync("git", ["grep", "-l", "-i", "-E", "fat[- ]marker"], { cwd: REPO, encoding: "utf8" });
  const noMatches = out.status === 1 && out.stdout === "";
  if (noMatches) return [];
  if (out.status !== 0) throw new Error(`git grep failed: ${out.stderr}`);
  return out.stdout.split("\n").filter(Boolean).sort();
}

describe("fat marker sketch is gone", () => {
  test("no live file outside history names it", () => {
    const offenders = filesNamingTheOldSketch().filter((f) => !ALLOWED.some((re) => re.test(f)));
    expect(offenders).toEqual([]);
  });
});
