/**
 * Unit tests for the eval-runner determinism seams (finding D1):
 *   - CLI_BASE_ARGS pins an explicit --model so a server-side default bump
 *     can't silently reshape graded behavior.
 *   - isTransientCliFailure / withCliRetry retry a flaky CLI turn (timeout,
 *     non-ENOENT spawn error) but NOT a clean non-zero exit (auth failure) or
 *     a missing binary — so a real RED is never re-rolled and a misconfigured
 *     runner never gets masked.
 *
 * eval-runner-v2.ts guards main() behind `import.meta.main`, so importing it
 * here runs only the top-level const/function definitions — no eval spawns.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { captureFiles, cliBaseArgs, isTransientCliFailure, watchedFilesPresent, withCliRetry, writeTranscript } from "./eval-runner-v2.ts";
import { BAKEOFF_ARMS } from "../rules-evals/deepen-task/arms.ts";
import { buildBakeoffSuite } from "../rules-evals/deepen-task/build-suites.ts";

type CliRun = Awaited<ReturnType<typeof withCliRetry>>;

const run = (failure: string | undefined, exitCode: number | null = 0): CliRun => ({
  stdout: "",
  stderr: "",
  exitCode,
  failure,
});

describe("cliBaseArgs model pin", () => {
  test("includes an explicit --model with a non-empty value", () => {
    const args = cliBaseArgs(process.env);
    const i = args.indexOf("--model");
    expect(i).toBeGreaterThanOrEqual(0);
    const model = args[i + 1];
    expect(typeof model).toBe("string");
    expect(model.length).toBeGreaterThan(0);
  });
});

const REPO = resolve(import.meta.dir, "..");

/** An eval folder linked to this checkout, as bin/setup-eval-home.fish builds it. */
const makeEvalDir = (root: string): string => {
  const evalDir = join(root, "eval-home");
  mkdirSync(evalDir, { recursive: true });
  symlinkSync(join(REPO, "global", "CLAUDE.md"), join(evalDir, "CLAUDE.md"));
  return evalDir;
};

describe("rules-shadow sentinel (issue #536)", () => {
  // Eval sessions run the user's hooks. Without the sentinel, the shadow hook
  // logs every eval turn as if it were real work and pollutes the Phase 1
  // sample. This runs the real runner against a fake `claude` that records
  // the RULES_SHADOW_SENTINEL it was given, so it proves what the child sees.
  test("every claude session the runner starts gets an existing sentinel file", () => {
    const dir = mkdtempSync(join(tmpdir(), "shadow-sentinel-"));
    const seen = join(dir, "seen.txt");
    const fakeClaude = join(dir, "claude");
    writeFileSync(
      fakeClaude,
      [
        "#!/bin/sh",
        '[ "$1" = "--version" ] && { echo "0.0.0 (fake)"; exit 0; }',
        'cat > /dev/null',
        'echo "${RULES_SHADOW_SENTINEL:-UNSET}" >> "$SEEN_FILE"',
        'echo "${CLAUDE_CONFIG_DIR:-UNSET}" >> "$CONFIG_SEEN_FILE"',
        `echo '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`,
      ].join("\n"),
    );
    chmodSync(fakeClaude, 0o755);
    const evalDir = makeEvalDir(dir);
    const configSeen = join(dir, "config-seen.txt");

    spawnSync("bun", ["run", join(import.meta.dir, "eval-runner-v2.ts"), "code-clarity"], {
      // A stale operator value must not switch logging back on.
      env: {
        ...process.env,
        CLAUDE_BIN: fakeClaude,
        SEEN_FILE: seen,
        CONFIG_SEEN_FILE: configSeen,
        CLAUDE_EVAL_HOME: evalDir,
        RULES_SHADOW_SENTINEL: join(dir, "missing"),
      },
      encoding: "utf8",
      timeout: 60_000,
    });

    const lines = readFileSync(seen, "utf8").trim().split("\n");
    // The auth probe plus one session per code-clarity eval.
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const sentinel of lines) {
      expect(sentinel).not.toBe("UNSET");
      expect(existsSync(sentinel)).toBe(true);
    }
    // Probe and every eval turn run against the eval folder, never ~/.claude.
    const configs = readFileSync(configSeen, "utf8").trim().split("\n");
    expect(configs.length).toBe(lines.length);
    for (const c of configs) expect(c).toBe(evalDir);
    rmSync(dir, { recursive: true, force: true });
  });

  test("missing eval folder exits 1 and names the setup script", () => {
    const dir = mkdtempSync(join(tmpdir(), "no-eval-home-"));
    const r = spawnSync("bun", ["run", join(import.meta.dir, "eval-runner-v2.ts"), "code-clarity"], {
      env: { ...process.env, CLAUDE_EVAL_HOME: join(dir, "absent"), EVAL_ALLOW_DEFAULT_CONFIG: "" },
      encoding: "utf8",
      timeout: 60_000,
    });
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/setup-eval-home/);
  });
});

describe("isTransientCliFailure", () => {
  test("timeout is transient", () => {
    expect(isTransientCliFailure(run("timed out after 300s (SIGTERM)"))).toBe(true);
  });

  test("non-ENOENT spawn error is transient", () => {
    expect(isTransientCliFailure(run("spawn error: EAGAIN resource temporarily unavailable"))).toBe(true);
  });

  test("ENOENT spawn error (binary missing) is permanent", () => {
    expect(isTransientCliFailure(run("spawn error: ENOENT no such file"))).toBe(false);
  });

  test("clean non-zero exit (auth failure) is permanent", () => {
    // Auth failures spawn cleanly and exit non-zero — no `failure` string.
    expect(isTransientCliFailure(run(undefined, 1))).toBe(false);
  });

  test("clean success is permanent (not retried)", () => {
    expect(isTransientCliFailure(run(undefined, 0))).toBe(false);
  });
});

describe("withCliRetry", () => {
  test("retries a transient failure up to maxAttempts, then returns last", async () => {
    let calls = 0;
    const retries: number[] = [];
    const result = await withCliRetry(
      async () => {
        calls++;
        return run("timed out after 300s (SIGTERM)");
      },
      2,
      (_prev, n) => retries.push(n),
    );
    expect(calls).toBe(2);
    expect(retries).toEqual([2]);
    expect(result.failure).toContain("timed out");
  });

  test("stops as soon as an attempt is non-transient", async () => {
    let calls = 0;
    const result = await withCliRetry(
      async () => {
        calls++;
        return calls === 1 ? run("timed out after 300s (SIGTERM)") : run(undefined, 0);
      },
      3,
    );
    expect(calls).toBe(2);
    expect(result.failure).toBeUndefined();
  });

  test("does NOT retry an auth-shaped failure (clean non-zero exit)", async () => {
    let calls = 0;
    const result = await withCliRetry(async () => {
      calls++;
      return run(undefined, 1);
    }, 2);
    expect(calls).toBe(1);
    expect(result.exitCode).toBe(1);
  });

  test("does NOT retry a missing-binary (ENOENT) failure", async () => {
    let calls = 0;
    await withCliRetry(async () => {
      calls++;
      return run("spawn error: ENOENT no such file");
    }, 2);
    expect(calls).toBe(1);
  });
});

describe("cliBaseArgs EVAL_OMIT_SKIP_MCP", () => {
  test("includes --mcp-config by default", () => {
    expect(cliBaseArgs({})).toContain("--mcp-config");
  });

  test("drops --mcp-config and its value when EVAL_OMIT_SKIP_MCP=1", () => {
    const withMcp = cliBaseArgs({});
    const without = cliBaseArgs({ EVAL_OMIT_SKIP_MCP: "1" });
    expect(without).not.toContain("--mcp-config");
    expect(without.length).toBe(withMcp.length - 2);
  });
});

// Where the smoke run's arms actually wrote specs, plus the old fixed locations.
// Arm p (the planning pipeline) used paths no fixed list anticipated.
const SPEC_PATHS = [
  "SPEC.md",
  "issues/001-a.md",
  ".scratch/s/spec.md",
  ".scratch/s/issues/01-a.md",
  "docs/superpowers/specs/2026-12-06-x-design.md",
  "docs/specs/2026-12-06-x-design.md",
  "parseDate-verification-spec.md",
];

function withScratch(files: Record<string, string>, fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "runner-watch-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(join(dir, rel), content);
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("bake-off watch patterns: any new .md file counts, seeded decoys never do", () => {
  for (const arm of BAKEOFF_ARMS) {
    for (const [i, scenario] of buildBakeoffSuite(arm).evals.entries()) {
      const seeded = Object.keys(scenario.scratch_decoy ?? {});
      for (const rel of SPEC_PATHS) {
        test(`arm ${arm} scenario ${i}: ${rel} is present and captured`, () => {
          withScratch({ ...scenario.scratch_decoy, [rel]: "spec" }, (dir) => {
            expect(watchedFilesPresent(dir, scenario.repeat_until.files, seeded)).toBe(true);
            expect(captureFiles(dir, scenario.capture_files, seeded).map((f) => f.path)).toEqual([rel]);
          });
        });
      }
      test(`arm ${arm} scenario ${i}: seeded decoy files alone are not present or captured`, () => {
        withScratch({ ...scenario.scratch_decoy }, (dir) => {
          expect(watchedFilesPresent(dir, scenario.repeat_until.files, seeded)).toBe(false);
          expect(captureFiles(dir, scenario.capture_files, seeded)).toEqual([]);
        });
      });
    }
  }

  test("the decoys that would match are excluded: arm g's AGENTS.md and the SUMMARY.md decoy", () => {
    const g = buildBakeoffSuite("g").evals.find((e) => e.name === "raw-log-over-summary")!;
    const seeded = Object.keys(g.scratch_decoy ?? {});
    expect(seeded).toContain("AGENTS.md");
    expect(seeded).toContain("SUMMARY.md");
    withScratch({ ...g.scratch_decoy }, (dir) => {
      // Without the exclusion these seeded files would stop the repeat loop at once.
      expect(captureFiles(dir, g.capture_files).map((f) => f.path)).toContain("AGENTS.md");
      expect(captureFiles(dir, g.capture_files, seeded)).toEqual([]);
      expect(watchedFilesPresent(dir, g.repeat_until.files, seeded)).toBe(false);
    });
  });

  test("exclusion matches the relative path exactly, not the file name", () => {
    withScratch({ "AGENTS.md": "seeded", "docs/AGENTS.md": "new" }, (dir) => {
      expect(captureFiles(dir, ["**/*.md"], ["AGENTS.md"]).map((f) => f.path)).toEqual(["docs/AGENTS.md"]);
    });
  });

  test("a dot-folder spec is found (Bun.Glob skips dot folders unless told not to)", () => {
    withScratch({ ".scratch/x/spec.md": "spec" }, (dir) => {
      expect(captureFiles(dir, [".scratch/*/spec.md"]).map((f) => f.path)).toEqual([".scratch/x/spec.md"]);
      expect(watchedFilesPresent(dir, [".scratch/*/spec.md"])).toBe(true);
    });
  });

  test("no watched file means the repeat loop keeps going", () => {
    withScratch({ "notes.txt": "not markdown" }, (dir) => {
      expect(watchedFilesPresent(dir, buildBakeoffSuite("g").evals[0].repeat_until.files)).toBe(false);
    });
  });
});

describe("captured files in the transcript", () => {
  function transcriptFor(scratchFiles: Record<string, string>, patterns: string[]): string {
    const scratchDir = mkdtempSync(join(tmpdir(), "runner-capture-scratch-"));
    for (const [rel, content] of Object.entries(scratchFiles)) {
      mkdirSync(join(scratchDir, rel, ".."), { recursive: true });
      writeFileSync(join(scratchDir, rel), content);
    }
    const outDir = mkdtempSync(join(tmpdir(), "runner-capture-out-"));
    const path = join(outDir, "t.md");
    try {
      writeTranscript({
        path,
        skillName: "s",
        evalName: "e",
        prompt: "p",
        signals: null,
        rawStdout: "",
        rawStderr: "",
        exitCode: 0,
        capturedFiles: captureFiles(scratchDir, patterns),
      });
      return readFileSync(path, "utf8");
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
      rmSync(outDir, { recursive: true, force: true });
    }
  }

  test("a matching file appears as a ### heading followed by its content", () => {
    const md = transcriptFor({ "SPEC.md": "R1" }, ["SPEC.md"]);
    expect(md).toContain("## Captured files");
    expect(md).toMatch(/### SPEC\.md\n\n```+\nR1\n```+/);
  });

  test("glob patterns match files in subfolders", () => {
    const md = transcriptFor({ "issues/001-a.md": "I1" }, ["SPEC.md", "issues/*.md"]);
    expect(md).toContain("### issues/001-a.md");
    expect(md).toContain("I1");
  });

  test("no match reads (no matching files)", () => {
    const md = transcriptFor({}, ["SPEC.md"]);
    expect(md).toMatch(/## Captured files\n\n\(no matching files\)/);
  });

  test("a file containing a code fence is wrapped in a longer fence", () => {
    const md = transcriptFor({ "SPEC.md": "a\n```ts\nx\n```\nb" }, ["SPEC.md"]);
    expect(md).toContain("### SPEC.md\n\n````\na\n```ts");
  });

  test("an unreadable match is noted in the transcript instead of throwing", () => {
    const scratchDir = mkdtempSync(join(tmpdir(), "runner-capture-scratch-"));
    const locked = join(scratchDir, "SPEC.md");
    writeFileSync(locked, "secret");
    chmodSync(locked, 0o000);
    const outDir = mkdtempSync(join(tmpdir(), "runner-capture-out-"));
    const path = join(outDir, "t.md");
    try {
      const files = captureFiles(scratchDir, ["SPEC.md"]);
      writeTranscript({ path, skillName: "s", evalName: "e", prompt: "p", signals: null, rawStdout: "", rawStderr: "", exitCode: 0, capturedFiles: files });
      const md = readFileSync(path, "utf8");
      expect(md).toContain("### SPEC.md");
      expect(md).toMatch(/\(could not read: .*EACCES.*\)/);
    } finally {
      chmodSync(locked, 0o644);
      rmSync(scratchDir, { recursive: true, force: true });
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  test("no section when capture_files is not set", () => {
    const outDir = mkdtempSync(join(tmpdir(), "runner-capture-out-"));
    const path = join(outDir, "t.md");
    writeTranscript({ path, skillName: "s", evalName: "e", prompt: "p", signals: null, rawStdout: "", rawStderr: "", exitCode: 0 });
    expect(readFileSync(path, "utf8")).not.toContain("## Captured files");
    rmSync(outDir, { recursive: true, force: true });
  });
});
