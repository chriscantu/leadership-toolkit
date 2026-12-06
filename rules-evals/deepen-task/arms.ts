/**
 * Arm definitions and eval-folder link swapping for the deepen-task comparison.
 *
 * Every arm runs on the user's full current config; b/c/d each add one thing:
 *   a  current rules (baseline)
 *   b  meta-prompt wrapped around each prompt (separate suite, no config change)
 *   c  prove-it skill from 100x-engineer-skill added to skills/
 *   d  think-before-coding.md swapped for a copy with a "Source and Check" line
 *
 * Only symlinks in the eval folder change. The original state of each link is
 * captured first and restored in `finally`, so a crashed run cannot leave the
 * eval folder on the wrong arm.
 */
import { existsSync, lstatSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export const ARMS = ["a", "b", "c", "d"] as const;
export type Arm = (typeof ARMS)[number];

export interface Link { path: string; target: string }
export interface ArmPlan { suite: "deepen-task" | "deepen-task-meta"; links: Link[] }

export function armPlan(arm: Arm, evalHome: string, repo: string): ArmPlan {
  const armsDir = join(repo, "rules-evals/deepen-task/arms");
  switch (arm) {
    case "a":
      return { suite: "deepen-task", links: [] };
    case "b":
      return { suite: "deepen-task-meta", links: [] };
    case "c":
      return { suite: "deepen-task", links: [{ path: join(evalHome, "skills/prove-it"), target: join(armsDir, "prove-it") }] };
    case "d":
      return { suite: "deepen-task", links: [{ path: join(evalHome, "rules/think-before-coding.md"), target: join(armsDir, "think-before-coding.arm-d.md") }] };
  }
}

/** Original link target, or null when nothing exists at the path. Throws on a real file/dir. */
function captureLink(path: string): string | null {
  if (!existsSync(path) && !isDanglingLink(path)) return null;
  if (!lstatSync(path).isSymbolicLink()) throw new Error(`${path} is not a symlink; refusing to replace it`);
  return readlinkSync(path);
}

function isDanglingLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function setLink(path: string, target: string | null): void {
  if (isDanglingLink(path)) unlinkSync(path);
  if (target !== null) symlinkSync(target, path);
}

export async function withArm<T>(arm: Arm, evalHome: string, repo: string, run: (plan: ArmPlan) => Promise<T>): Promise<T> {
  const plan = armPlan(arm, evalHome, repo);
  const originals = plan.links.map((l) => ({ path: l.path, target: captureLink(l.path) }));
  try {
    for (const l of plan.links) setLink(l.path, l.target);
    return await run(plan);
  } finally {
    for (const o of originals) setLink(o.path, o.target);
  }
}
