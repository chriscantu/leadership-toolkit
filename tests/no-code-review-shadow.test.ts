import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The vendored two-axis review skill was renamed from `code-review` to
// `standards-review` so it stops shadowing Claude Code's built-in `/code-review`,
// which `/ship` runs. The skill is vendored from mattpocock/skills, so an upstream
// update can bring back the old folder or the old references. These checks make
// that regression fail CI instead of silently breaking `/code-review` again.

const REPO = resolve(import.meta.dir, "..");
const SKILL_DIRS = ["skills", ".claude/skills"];

// Matches `code-review` and `/code-review` as a name, but not
// `requesting-code-review` or `code-reviewer`.
const OLD_NAME = /(?<![-\w])\/?code-review(?![-\w])/;

function trackedSkillFiles(): string[] {
  const out = spawnSync("git", ["ls-files", "-z", "--", ...SKILL_DIRS], { cwd: REPO, encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git ls-files failed: ${out.stderr}`);
  return out.stdout.split("\0").filter(Boolean).sort();
}

describe("the vendored review skill doesn't shadow the built-in /code-review", () => {
  test("no skill folder is named code-review", () => {
    const shadowing = trackedSkillFiles().filter((f) => /(^|\/)skills\/code-review\//.test(f));
    expect(shadowing).toEqual([]);
  });

  test("no skill file refers to the old code-review skill name", () => {
    const offenders = trackedSkillFiles().filter((f) => OLD_NAME.test(readFileSync(join(REPO, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  test("the name pattern ignores look-alike names", () => {
    expect(OLD_NAME.test("superpowers:requesting-code-review")).toBe(false);
    expect(OLD_NAME.test("pr-review-toolkit:code-reviewer")).toBe(false);
    expect(OLD_NAME.test("see the `code-review` skill")).toBe(true);
    expect(OLD_NAME.test("use /code-review to review")).toBe(true);
  });
});
