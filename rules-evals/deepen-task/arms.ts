/**
 * Arm definitions and eval-folder link swapping for the deepen-task comparison.
 *
 * Every arm runs on the user's full current config; b/c/d each add one thing:
 *   a  current rules (baseline)
 *   b  meta-prompt wrapped around each prompt (separate suite, no config change)
 *   c  prove-it skill from 100x-engineer-skill added to skills/
 *   d  think-before-coding.md swapped for a copy with a "Source and Check" line
 *
 * The bake-off arms (BAKEOFF_ARMS) compare ways to deepen a plan:
 *   p  full planning pipeline (current config)
 *   d  pipeline stripped, deepen skill added
 *   g  pipeline stripped, Matt Pocock's grilling + grill-me skills added
 *   n  pipeline stripped, nothing added
 * "Stripped" means the pipeline rules point at an empty file, the pipeline
 * skills are absent, and the runner omits the skip-ack MCP server.
 *
 * Only symlinks in the eval folder change. The original state of each link is
 * captured first and restored in `finally`, so a crashed run cannot leave the
 * eval folder on the wrong arm.
 */
import { existsSync, lstatSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export const ARMS = ["a", "b", "c", "d"] as const;
export type Arm = (typeof ARMS)[number];

/** `target: null` means nothing exists at `path` during the run. */
export interface Link { path: string; target: string | null }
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

export const BAKEOFF_ARMS = ["p", "d", "g", "n"] as const;
export type BakeoffArm = (typeof BAKEOFF_ARMS)[number];
export interface BakeoffPlan { suite: string; links: Link[]; env: Record<string, string> }

const PIPELINE_RULES = ["planning-pipeline", "pressure-framing-floor", "skip-contract", "fat-marker-sketch"];
const PIPELINE_SKILLS = ["define-the-problem", "systems-analysis", "fat-marker-sketch"];

export function bakeoffPlan(arm: BakeoffArm, evalHome: string, repo: string): BakeoffPlan {
  const suite = `deepen-bakeoff-${arm}`;
  if (arm === "p") return { suite, links: [], env: {} };
  const armsDir = join(repo, "rules-evals/deepen-task/arms");
  const strip: Link[] = [
    ...PIPELINE_RULES.map((r) => ({ path: join(evalHome, `rules/${r}.md`), target: join(armsDir, "empty.md") })),
    ...PIPELINE_SKILLS.map((s) => ({ path: join(evalHome, `skills/${s}`), target: null })),
  ];
  const added: Record<"d" | "g" | "n", Link[]> = {
    d: [{ path: join(evalHome, "skills/deepen"), target: join(repo, "skills/deepen") }],
    g: ["grilling", "grill-me"].map((s) => ({ path: join(evalHome, `skills/${s}`), target: join(armsDir, `pocock/${s}`) })),
    n: [],
  };
  return { suite, links: [...strip, ...added[arm]], env: { EVAL_OMIT_SKIP_MCP: "1" } };
}

/**
 * Runs `restore` and exits when the process gets SIGINT or SIGTERM, so a
 * Ctrl-C during a run cannot leave the eval folder on the wrong arm.
 * Returns a function that removes the handlers.
 */
export function installSignalRestore(restore: () => void): () => void {
  const handlers = (["SIGINT", "SIGTERM"] as const).map((signal) => {
    const handler = () => {
      restore();
      process.exit(signal === "SIGINT" ? 130 : 143);
    };
    process.on(signal, handler);
    return { signal, handler };
  });
  return () => {
    for (const { signal, handler } of handlers) process.off(signal, handler);
  };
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

/**
 * Applies a plan's links, runs `run`, then puts every link back as it was.
 * Takes either an a/b/c/d arm name or a ready plan (used for bake-off arms,
 * whose names overlap with a/b/c/d).
 */
export async function withArm<T>(arm: Arm, evalHome: string, repo: string, run: (plan: ArmPlan) => Promise<T>): Promise<T>;
export async function withArm<P extends { links: Link[] }, T>(plan: P, run: (plan: P) => Promise<T>): Promise<T>;
export async function withArm(
  armOrPlan: Arm | { links: Link[] },
  ...rest: unknown[]
): Promise<unknown> {
  const plan = typeof armOrPlan === "string" ? armPlan(armOrPlan, rest[0] as string, rest[1] as string) : armOrPlan;
  const run = rest.at(-1) as (plan: { links: Link[] }) => Promise<unknown>;
  const originals = plan.links.map((l) => ({ path: l.path, target: captureLink(l.path) }));
  const restore = () => {
    for (const o of originals) setLink(o.path, o.target);
  };
  const uninstall = installSignalRestore(restore);
  try {
    for (const l of plan.links) setLink(l.path, l.target);
    return await run(plan);
  } finally {
    restore();
    uninstall();
  }
}
