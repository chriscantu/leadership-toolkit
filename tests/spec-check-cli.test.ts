import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Tests for bin/spec-check.ts: the on-demand command and the --hook mode the
// PostToolUse hook calls. Each test writes specs into a throwaway folder.

const CLI = resolve(import.meta.dir, "..", "bin", "spec-check.ts");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "spec-check-cli-"));
  dirs.push(dir);
  return dir;
};

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};

const deepen = (check: string) =>
  `# F\n\n## Requirements\n| ID | Requirement | Check |\n|---|---|---|\n| R1 | req | ${check} |\n`;

const run = (...args: string[]) => {
  const result = spawnSync("bun", [CLI, ...args], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

describe("spec-check command", () => {
  test("a clean SPEC.md exits 0 with no output", () => {
    const spec = write(join(tempDir(), "SPEC.md"), deepen("`bun test -t R1`"));
    const result = run(spec);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  test("a vague SPEC.md exits 1 with one line naming the file and R1", () => {
    const spec = write(join(tempDir(), "SPEC.md"), deepen("verify it works"));
    const result = run(spec);
    expect(result.status).toBe(1);
    const lines = result.stdout.trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(spec)).toBe(true);
    expect(lines[0]).toContain("R1");
    expect(lines[0].split("SPEC.md")).toHaveLength(2);
  });

  test("a folder reports only the spec files with gaps", () => {
    const dir = tempDir();
    write(join(dir, "SPEC.md"), deepen("`bun test -t R1`"));
    const design = write(join(dir, "docs/superpowers/specs/x-design.md"), "# X\n\n## Approach\n\n- thing\n");
    write(join(dir, "notes.md"), "# Notes\n\n- vague\n");
    const result = run(dir);
    expect(result.status).toBe(1);
    const lines = result.stdout.trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(design)).toBe(true);
  });

  test("two runs over the same folder print identical output", () => {
    const dir = tempDir();
    write(join(dir, "b/SPEC.md"), deepen("vague b"));
    write(join(dir, "a/SPEC.md"), deepen("vague a"));
    expect(run(dir).stdout).toBe(run(dir).stdout);
    expect(run(dir).stdout.indexOf("/a/SPEC.md")).toBeLessThan(run(dir).stdout.indexOf("/b/SPEC.md"));
  });

  test("a missing path exits 2 and names the path", () => {
    const missing = join(tempDir(), "nope", "SPEC.md");
    const result = run(missing);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(missing);
  });
});

describe("spec-check --hook", () => {
  test("a vague SPEC.md prints PostToolUse JSON naming R1", () => {
    const spec = write(join(tempDir(), "SPEC.md"), deepen("verify it works"));
    const result = run("--hook", spec);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(payload.hookSpecificOutput.additionalContext).toContain("R1");
    expect(result.stderr).toContain("verdict=gaps gap_count=1");
  });

  test("a non-spec file prints nothing and reports ignored", () => {
    const result = run("--hook", join(tempDir(), "src", "foo.ts"));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("verdict=ignored");
  });

  test("a missing SPEC.md says the check did not run", () => {
    const result = run("--hook", join(tempDir(), "gone", "SPEC.md"));
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.hookSpecificOutput.additionalContext.startsWith("spec-check did not run:")).toBe(true);
    expect(result.stderr).toContain("verdict=error");
  });
});
