import { spawnSync } from "node:child_process";

// Lists git-tracked files, so repo-wide guard tests skip untracked scratch
// files and node_modules. Sorted so failure output is stable across runs.
export function trackedFiles(repo: string, pathspecs: string[] = []): string[] {
  const out = spawnSync("git", ["ls-files", "-z", "--", ...pathspecs], { cwd: repo, encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git ls-files failed: ${out.stderr}`);
  return out.stdout.split("\0").filter(Boolean).sort();
}
