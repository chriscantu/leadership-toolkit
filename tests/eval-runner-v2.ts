#!/usr/bin/env bun
/**
 * Stream-json CLI eval runner.
 *
 * Spawns `claude --print --output-format stream-json`, parses the NDJSON event
 * stream, and runs assertions against *structured signals* (final text, tool
 * uses, skill invocations) instead of raw prose.
 *
 * Why this substrate (vs. v1 plain `claude --print`):
 *   - v1 only sees stdout text: regex-on-prose is brittle and can't tell a
 *     "Skill invoked" block from a model describing a skill in prose.
 *   - stream-json surfaces tool-use blocks directly from the CLI transport, so
 *     assertions can target structural facts ("did the Skill tool fire?")
 *     instead of the model's narration about what it did.
 *
 * Usage:
 *   bun run tests/eval-runner-v2.ts                      # all skills with evals
 *   bun run tests/eval-runner-v2.ts define-the-problem   # one skill
 *   bun run tests/eval-runner-v2.ts --dry-run            # validate JSON + skills only
 *   env CLAUDE_BIN=/path/to/claude bun run tests/eval-runner-v2.ts
 *
 * Transcripts land in tests/results/ with a `-v2` suffix so v1 and v2 runs can
 * coexist during side-by-side comparison.
 */

import { execSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EvalConfigError, evalConfigEnv } from "./eval-config.ts";
import {
  type EvalFile,
  type EvalTally,
  type MetaDecision,
  type RepeatUntil,
  type Signals,
  type ValidatedAssertion,
  type ValidatedEval,
  type ValidatedScratchDecoy,
  ScratchDecoySeedError,
  aggregateChainSignals,
  buildChildEnv,
  STUB_MARKER_ENV,
  stubBypassReason,
  stubCommandNames,
  createTeardownTracker,
  discoverSkills,
  evaluate,
  evaluateChain,
  extractSessionId,
  extractSignals,
  extractStreamErrorReason,
  streamHasSuccessfulResult,
  loadEvalFile,
  metaCheck,
  nextTurnPrompt,
  parseStreamJson,
  runLifecycleAsync,
  runPool,
  seedScratchDecoy,
  suiteExit,
  tallyEval,
  tallyReliability,
} from "./evals-lib.ts";

const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Eval JSONs reference repo-relative fixtures via the `$CLAUDE_PROJECT_DIR`
// token instead of a committed absolute username path (e.g.
// `$CLAUDE_PROJECT_DIR/tests/fixtures/...`). Resolve it to this repo's root
// before a `setup` command is shelled out or a prompt is sent to the CLI —
// prompts are not shell-expanded, so the substitution can't be left to sh.
const resolveProjectDir = (s: string): string =>
  s.replaceAll("$CLAUDE_PROJECT_DIR", repoDir);

const skillsDir = join(repoDir, "skills");
const rulesEvalsDir = join(repoDir, "rules-evals");
const resultsDir = join(repoDir, "tests", "results");
const claudeBin = process.env.CLAUDE_BIN ?? "claude";
/** Temp dir prefix for one eval's CLAUDE_ENV_FILE and stub call log. */
const EVAL_ENV_DIR_PREFIX = "claude-eval-env-";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const textNonblocking = args.includes("--text-nonblocking") || process.env.EVAL_TEXT_NONBLOCKING === "1";

/**
 * Parse `--concurrency N` or `--concurrency=N`. Returns the parsed value
 * (default 1) and a residual arg list with both the flag and its value
 * stripped, so downstream consumers (skillFilter detection) don't pick
 * up the bare number as a positional.
 */
function parseConcurrencyFlag(input: readonly string[]): { concurrency: number; rest: string[] } {
  const rest: string[] = [];
  let concurrency = 1;
  let consumed = false;
  for (let i = 0; i < input.length; i++) {
    const a = input[i];
    if (a.startsWith("--concurrency=")) {
      const n = Number.parseInt(a.slice("--concurrency=".length), 10);
      if (!Number.isFinite(n) || n < 1) {
        throw new Error(`invalid --concurrency value: ${a}`);
      }
      concurrency = n;
      consumed = true;
      continue;
    }
    if (a === "--concurrency") {
      const v = input[i + 1];
      const n = Number.parseInt(v ?? "", 10);
      if (!Number.isFinite(n) || n < 1) {
        throw new Error(`invalid --concurrency value: ${v ?? "(missing)"}`);
      }
      concurrency = n;
      i++; // skip the value
      consumed = true;
      continue;
    }
    rest.push(a);
  }
  if (!consumed && process.env.EVAL_CONCURRENCY) {
    const raw = process.env.EVAL_CONCURRENCY;
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n >= 1) {
      concurrency = n;
    } else {
      console.warn(
        `[eval-runner] ignoring invalid EVAL_CONCURRENCY=${JSON.stringify(raw)} (must be integer >= 1); using default ${concurrency}`,
      );
    }
  }
  return { concurrency, rest };
}

const { concurrency, rest: argsAfterConcurrency } = parseConcurrencyFlag(args);
const skillFilter = argsAfterConcurrency.find((a) => !a.startsWith("--"));

/**
 * `exitCode` is null when the process was killed by signal or never started
 * (spawn error). Keep it nullable instead of coercing to -1 so the transcript
 * can distinguish "exited cleanly with code N" from "no exit code available."
 */
interface CliRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly failure?: string;
}

interface ChainRun {
  readonly turns: readonly CliRun[];
  /** The prompt sent on each run turn, repeat turns included. */
  readonly prompts: readonly string[];
  readonly sessionId: string | null;
  /** Set when the chain could not proceed — e.g. turn 1 failed or yielded no session_id. */
  readonly chainFailure?: string;
  readonly capturedFiles?: readonly CapturedFile[];
}

/** A file copied out of the scratch folder before it is deleted. */
export interface CapturedFile {
  /** Path relative to the scratch folder, with `/` separators. */
  readonly path: string;
  readonly content: string;
}

/**
 * Relative paths under `dir` matching any of `patterns`, sorted. Paths in
 * `seeded` (the eval's `scratch_decoy` keys) are dropped: a file the runner
 * planted is never the model's output, even when a broad `.md` glob matches it.
 */
function globMatches(dir: string, patterns: readonly string[], seeded: readonly string[]): string[] {
  const skip = new Set(seeded.map((p) => posix.normalize(p)));
  const found = new Set<string>();
  for (const pattern of patterns) {
    // dot: true — specs can live under dot folders such as .scratch/, which Bun.Glob skips by default.
    for (const rel of new Bun.Glob(pattern).scanSync({ cwd: dir, onlyFiles: true, dot: true })) {
      if (!skip.has(rel)) found.add(rel);
    }
  }
  return [...found].sort();
}

/** True when any file under `dir` matches one of `patterns`, seeded files aside: the repeat loop's stop check. */
export function watchedFilesPresent(dir: string, patterns: readonly string[], seeded: readonly string[] = []): boolean {
  return globMatches(dir, patterns, seeded).length > 0;
}

/**
 * Read every file under `dir` that matches one of `patterns`, sorted by path,
 * skipping the paths in `seeded`. A file that can't be read gets an error note
 * as its content instead of throwing: a throw here would abort every remaining
 * eval in the run.
 */
export function captureFiles(dir: string, patterns: readonly string[], seeded: readonly string[] = []): CapturedFile[] {
  return globMatches(dir, patterns, seeded).map((rel) => {
    try {
      return { path: rel, content: readFileSync(join(dir, rel), "utf8") };
    } catch (err) {
      return { path: rel, content: `(could not read: ${(err as Error).message})` };
    }
  });
}

/** The relative paths an eval's `scratch_decoy` seeds; excluded from watch and capture. */
const seededPaths = (decoy: ValidatedScratchDecoy | undefined): string[] => Object.keys(decoy ?? {});

/**
 * Render the `## Captured files` section. Each file's fence is one backtick
 * longer than the longest backtick run in its content, so a captured spec
 * with its own code blocks can't close the fence early.
 */
function renderCapturedFiles(body: string[], files: readonly CapturedFile[] | undefined): void {
  if (!files) return;
  body.push("", "## Captured files", "");
  if (files.length === 0) {
    body.push("(no matching files)");
    return;
  }
  for (const f of files) {
    const longestRun = Math.max(0, ...(f.content.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(3, longestRun + 1));
    body.push(`### ${f.path}`, "", fence, f.content, fence, "");
  }
}

/**
 * Per-eval outcome returned by `runSingleTurnEval` / `runMultiTurnEval`.
 *
 * Replaces the old pattern where each eval mutated shared `tallies`,
 * `allDecisions`, and counters mid-loop. Concurrent evals must not race
 * on those counters — collect locally, reduce after.
 *
 * `logLines` carries the per-eval console output as buffered strings so
 * the main loop can flush each eval's block atomically. Under
 * --concurrency N, this prevents interleaved stdout from racing evals.
 */
interface EvalResult {
  readonly tally: EvalTally;
  readonly decisions: readonly MetaDecision[];
  readonly logLines: readonly string[];
}

const TURN_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * MCP config for the named-cost-skip-ack server.
 *
 * Passed via --mcp-config on every turn. Stdio MCP servers registered in
 * `~/.claude.json` are not connected by `--print` sessions (they sit at
 * `"status": "pending"`), so the runner must pass the config explicitly.
 *
 * Why this matters for correctness: if the MCP server fails to start (missing
 * file, `bun` not on PATH, syntax error in the server), Claude exits 0 with
 * the tool simply unavailable — and every `not_regex` / `not_skill_invoked`
 * assertion in the suite trivially passes against empty signals. A pre-flight
 * check at runner startup (see `main`) catches these before spawning any
 * eval turn.
 */
const NAMED_COST_SKIP_MCP_SERVER_PATH = join(repoDir, "mcp-servers", "named-cost-skip-ack.ts");
const NAMED_COST_SKIP_MCP_CONFIG = JSON.stringify({
  mcpServers: {
    "named-cost-skip-ack": {
      type: "stdio",
      command: "bun",
      args: [NAMED_COST_SKIP_MCP_SERVER_PATH],
    },
  },
});

/**
 * Model the eval CLI runs against. Determinism, not preference: if the graded
 * `claude` picks up whatever the account default is, a server-side default
 * bump silently reshapes every graded behavior and turns the suite into a
 * moving baseline. Pinning `--model` makes the graded model an explicit,
 * reviewable input.
 *
 * Precedence: `EVAL_MODEL` (eval-specific override) → `ANTHROPIC_MODEL` (the
 * machine's existing CLI model env — respected, not clobbered) → the pinned
 * default. The pin adds a floor; it does not lock out an operator's override.
 */
const DEFAULT_EVAL_MODEL = "claude-opus-5-5";
const evalModel = process.env.EVAL_MODEL ?? process.env.ANTHROPIC_MODEL ?? DEFAULT_EVAL_MODEL;

/**
 * Base args for every `claude` call. `EVAL_OMIT_SKIP_MCP=1` drops the
 * named-cost-skip MCP server, for evals that compare workflows on a host
 * that doesn't ship it.
 */
export function cliBaseArgs(env: NodeJS.ProcessEnv): string[] {
  const args = ["--print", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions", "--model", evalModel];
  if (env.EVAL_OMIT_SKIP_MCP === "1") return args;
  return [...args, "--mcp-config", NAMED_COST_SKIP_MCP_CONFIG];
}

/**
 * Environment for every `claude` session the runner starts. Those sessions
 * load the user's hooks, so without this the rules-shadow hook logs eval turns
 * as real work and pollutes the Phase 1 sample (issue #536). The hook skips
 * logging when RULES_SHADOW_SENTINEL names an existing file. An operator value
 * is overridden on purpose: a stale one that points nowhere would switch
 * logging back on.
 */
// main() adds CLAUDE_CONFIG_DIR (the eval folder) to this object before any
// session starts. The lookup can fail, so it cannot run at import time.
const CLI_CHILD_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  RULES_SHADOW_SENTINEL: join(repoDir, "tests", "fixtures", "rules-shadow-off"),
};

/**
 * Stdout/stderr ceiling for `spawnClaudeCliAsyncOnce`. Node's `spawn`
 * (unlike `spawnSync`) does NOT cap stdout/stderr. Without the cap, a
 * runaway claude process could OOM the runner. Overflow is classified as a
 * failure.
 */
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/** Max total attempts (initial + retries) for a single CLI turn. */
const MAX_CLI_ATTEMPTS = 2;

/**
 * Whether a CliRun failure is transient — worth a retry — versus permanent.
 *
 * Transient: a timeout, or a spawn error that is NOT ENOENT (a process/OS
 * flake). Permanent and NOT retried:
 *   - `!failure` — the process spawned and exited cleanly. A non-zero exit
 *     (an auth failure prints its error and exits 1) carries no `failure`
 *     string, so it falls here: retrying an auth error just burns wall-time,
 *     and a RED assertion is a real result, not a flake to re-roll.
 *   - ENOENT spawn error — `claude` is not on PATH; retrying never fixes it.
 *
 * Keeping auth failures a hard error is deliberate: a silently-retried and
 * then-passed auth turn would mask a misconfigured runner.
 */
export function isTransientCliFailure(run: CliRun): boolean {
  const f = run.failure;
  if (!f) return false;
  if (f.includes("timed out")) return true;
  if (f.startsWith("spawn error:") && !f.includes("ENOENT")) return true;
  return false;
}

/**
 * Run an async CLI `attempt` up to `maxAttempts` times, re-attempting only
 * while the result is a transient failure. Returns the first non-transient
 * result, or the last attempt if every attempt was transient. `onRetry` fires
 * before each re-attempt (logging / test observation).
 *
 * A false RED on a structural assertion caused by a one-off CLI flake is the
 * failure this closes: without a retry, a single timeout turns a passing
 * assertion red and corrupts the run's verdict.
 */
export async function withCliRetry(
  attempt: () => Promise<CliRun>,
  maxAttempts: number = MAX_CLI_ATTEMPTS,
  onRetry?: (prev: CliRun, nextAttempt: number) => void,
): Promise<CliRun> {
  let last = await attempt();
  for (let n = 2; n <= maxAttempts && isTransientCliFailure(last); n++) {
    onRetry?.(last, n);
    last = await attempt();
  }
  return last;
}

/**
 * Bounded-retry wrapper over `spawnClaudeCliAsyncOnce`. Both live call sites
 * (single-turn and chain-resume) go through here, so retry policy lives in one
 * place. Only transient failures re-attempt (see `isTransientCliFailure`).
 */
function spawnClaudeCliAsync(
  args: readonly string[],
  prompt: string,
  cwd: string,
  env: NodeJS.ProcessEnv = CLI_CHILD_ENV,
): Promise<CliRun> {
  return withCliRetry(
    () => spawnClaudeCliAsyncOnce(args, prompt, cwd, env),
    MAX_CLI_ATTEMPTS,
    (prev, n) =>
      console.error(`[eval-runner] transient CLI failure (${prev.failure}); retry ${n}/${MAX_CLI_ATTEMPTS}`),
  );
}

function spawnClaudeCliAsyncOnce(
  args: readonly string[],
  prompt: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<CliRun> {
  return new Promise((resolve) => {
    const child = spawn(claudeBin, [...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let overflow = false;
    let timedOut = false;
    let spawnError: NodeJS.ErrnoException | null = null;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, TURN_TIMEOUT_MS);

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      let failure: string | undefined;
      if (spawnError) {
        failure = `spawn error: ${spawnError.code ?? ""} ${spawnError.message}`.trim();
      } else if (overflow) {
        failure = `stdout/stderr exceeded ${MAX_BUFFER_BYTES}-byte cap`;
      } else if (timedOut) {
        failure = `timed out after ${TURN_TIMEOUT_MS / 1000}s (SIGTERM)`;
      } else if (signal) {
        failure = `killed by signal ${signal}`;
      } else if (exitCode === null) {
        failure = "process exited without status (no signal, no error)";
      }
      resolve({ stdout, stderr, exitCode, failure });
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_BUFFER_BYTES) {
        overflow = true;
        child.kill("SIGTERM");
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > MAX_BUFFER_BYTES) {
        overflow = true;
        child.kill("SIGTERM");
        return;
      }
      stderrChunks.push(chunk);
    });
    child.on("error", (err) => {
      spawnError = err as NodeJS.ErrnoException;
      finish(null, null);
    });
    child.on("close", (code, signal) => {
      finish(code, signal);
    });

    // Write prompt to stdin. EPIPE on broken pipe (child exited early) is
    // expected — swallow it; the 'close' handler will produce the failure.
    child.stdin?.on("error", () => {});
    child.stdin?.end(prompt);
  });
}

/**
 * Spawn a single fresh `claude --print` turn in an isolated scratch cwd.
 * Used for single-turn evals and as turn 1 of a multi-turn chain.
 *
 * When `cwd` is provided (by the chain helper), the caller owns cleanup.
 * Otherwise we create and clean up a tmpdir in this function.
 *
 * `decoy` is optional fixture-level scratch-cwd seeding (ADR #0011 / B-lite).
 * Decoy files are written before claude spawns so the model sees a
 * non-empty cwd and is less likely to infer eval framing from emptiness.
 * If decoy seeding throws (EACCES, ENOSPC, EROFS), the failure is
 * surfaced as a structured `CliRun.failure` carrying the offending
 * relPath + errno — claude is NOT spawned. This matches the runner's
 * existing fail-fast posture for substrate failures.
 */
async function runClaude(
  prompt: string,
  cwd?: string,
  decoy?: ValidatedScratchDecoy,
  env: NodeJS.ProcessEnv = CLI_CHILD_ENV,
  capture?: readonly string[],
): Promise<CliRun & { capturedFiles?: readonly CapturedFile[] }> {
  const ownCwd = cwd ?? mkdtempSync(join(tmpdir(), "claude-eval-"));
  try {
    try {
      seedScratchDecoy(ownCwd, decoy);
    } catch (err) {
      // Surface decoy-seed failures as a structured CliRun.failure
      // rather than letting the exception bubble unhandled to the eval
      // loop. Without this, a single broken fixture aborts the entire
      // run; this isolates the failure to the affected eval.
      const msg = err instanceof ScratchDecoySeedError
        ? err.message
        : `decoy seed failed: ${(err as Error).message}`;
      return { stdout: "", stderr: "", exitCode: null, failure: msg };
    }
    const run = await spawnClaudeCliAsync(cliBaseArgs(process.env), prompt, ownCwd, env);
    return capture ? { ...run, capturedFiles: captureFiles(ownCwd, capture, seededPaths(decoy)) } : run;
  } finally {
    if (!cwd) {
      try {
        rmSync(ownCwd, { recursive: true, force: true });
      } catch (err) {
        console.error(`[eval-runner] failed to clean scratch dir ${ownCwd}: ${(err as Error).message}`);
      }
    }
  }
}

/**
 * Run an N-turn chain via `claude --print` (turn 1) + `claude --resume <id>`
 * (turns 2..N). All turns share one scratch cwd so tool writes persist.
 *
 * The scripted turns always run. With `repeat`, `nextTurnPrompt` then adds
 * repeat turns until a watched file exists in the scratch folder or
 * `repeat.max_turns` is reached. `capture` globs are read from the scratch
 * folder after the last turn, before it is deleted.
 *
 * Short-circuits if turn 1 fails to produce a session_id — chain continuation
 * would be meaningless without a valid --resume handle. Partial-failure runs
 * return a `chainFailure` message; the caller decides how to render it.
 *
 * Each turn has its own 5-minute timeout; a 3-turn chain therefore caps at 15
 * minutes of wall time.
 */
async function runClaudeChain(
  scripted: readonly string[],
  decoy?: ValidatedScratchDecoy,
  repeat?: RepeatUntil,
  capture?: readonly string[],
): Promise<ChainRun> {
  if (scripted.length === 0) {
    return { turns: [], prompts: [], sessionId: null, chainFailure: "chain has zero turns" };
  }
  const scratchDir = mkdtempSync(join(tmpdir(), "claude-eval-chain-"));
  try {
    const run = await runChainTurns(scratchDir, scripted, decoy, repeat);
    return capture ? { ...run, capturedFiles: captureFiles(scratchDir, capture, seededPaths(decoy)) } : run;
  } finally {
    try {
      rmSync(scratchDir, { recursive: true, force: true });
    } catch (err) {
      console.error(`[eval-runner] failed to clean scratch dir ${scratchDir}: ${(err as Error).message}`);
    }
  }
}

async function runChainTurns(
  scratchDir: string,
  scripted: readonly string[],
  decoy: ValidatedScratchDecoy | undefined,
  repeat: RepeatUntil | undefined,
): Promise<ChainRun> {
  const runs: CliRun[] = [];
  const prompts: string[] = [scripted[0]];
  // Turn 1: fresh session. Decoy is seeded once on the chain's shared
  // scratch dir; subsequent turns spawn in the same scratch dir on
  // disk, so they observe the seeded files directly (the cwd is
  // inherited via spawnClaudeCliAsync's `cwd` arg, not via `--resume`,
  // which only restores conversation state). If seeding throws,
  // runClaude returns a structured CliRun.failure that becomes
  // `chainFailure: "turn 1 failed: decoy seed failed for ..."` below.
  const t1 = await runClaude(scripted[0], scratchDir, decoy);
  runs.push(t1);
  if (t1.failure || t1.exitCode !== 0) {
    const chainFailure = `turn 1 failed: ${formatRunFailure(t1.failure, t1.exitCode, t1.stdout, t1.stderr, { prefix: "raw" })}`;
    return { turns: runs, prompts, sessionId: null, chainFailure };
  }
  const { events: t1Events } = parseStreamJson(t1.stdout);
  const sessionId = extractSessionId(t1Events);
  if (!sessionId) {
    const chainFailure = `turn 1 produced no session_id in stream-json init event (events=${t1Events.length})`;
    return { turns: runs, prompts, sessionId: null, chainFailure };
  }

  // Turns 2..N: resume. Files are checked after every turn so a chain whose
  // watched file already exists sends no repeat turns.
  for (let i = 1; ; i++) {
    const filesPresent = repeat !== undefined && watchedFilesPresent(scratchDir, repeat.files, seededPaths(decoy));
    const prompt = nextTurnPrompt(i, scripted, repeat, filesPresent);
    if (prompt === null) break;
    prompts.push(prompt);
    const turnRun = await spawnClaudeCliAsync(
      ["--resume", sessionId, ...cliBaseArgs(process.env)],
      prompt,
      scratchDir,
    );
    runs.push(turnRun);
    if (turnRun.failure || turnRun.exitCode !== 0) {
      const chainFailure = `turn ${i + 1} failed: ${formatRunFailure(turnRun.failure, turnRun.exitCode, turnRun.stdout, turnRun.stderr, { prefix: "raw" })}`;
      // Stop the chain — turn N+1 depends on N succeeding. Assertions for
      // later turns will be counted as failures by the caller.
      return { turns: runs, prompts, sessionId, chainFailure };
    }
    // Symmetric with the single-turn empty-events gate: a clean exit with
    // zero parseable events means the CLI returned without the structured
    // stream we need. Continuing would burn wall-time on a session that
    // can't answer anything. Abort the chain here rather than quietly
    // tolerating degenerate middle turns.
    const { events } = parseStreamJson(turnRun.stdout);
    if (events.length === 0) {
      const chainFailure = `turn ${i + 1} produced no parseable stream-json events (stdout=${turnRun.stdout.length}B)`;
      return { turns: runs, prompts, sessionId, chainFailure };
    }
  }

  return { turns: runs, prompts, sessionId };
}

/**
 * Build the human-readable failure reason for a CliRun that ended badly.
 * Precedence: spawn-level failure (timeout, ENOENT) > structured stream
 * error (api_error_status, etc.) > stderr first line. The structured
 * branch is the one that mattered for #278: CLI emits is_error result
 * events with empty stderr, so stderr-only fallback masks root cause.
 *
 * `prefix` controls whether the structured/stderr reason is prefixed with
 * `claude exited N: ` (single-turn callers) or returned as-is (chain
 * callers, which embed it in their own "turn N failed: " framing).
 *
 * `parseStreamJson` is implemented to never throw, but defense-in-depth
 * here: we're already on the failure path, an exception inside the error
 * handler would bury the original cause.
 */
export function formatRunFailure(
  failure: string | undefined,
  exitCode: number | null,
  stdout: string,
  stderr: string,
  options: { readonly prefix: "exit" | "raw" },
): string {
  if (failure) return failure;
  let streamErr: string | null = null;
  try {
    const { events } = parseStreamJson(stdout);
    streamErr = extractStreamErrorReason(events);
  } catch (err) {
    streamErr = `stream parse failed during failure-handling: ${(err as Error).message}`;
  }
  const stderrLine = stderr.trim().split("\n")[0] || "(no stderr)";
  const detail = streamErr ?? stderrLine;
  return options.prefix === "exit" ? `claude exited ${exitCode}: ${detail}` : detail;
}

/**
 * Build the prompt string to write to claude's stdin for a given eval.
 * For single-turn evals with `additional_context`, the context is wrapped in
 * a `<system-reminder>` block and prepended before the prompt text.
 */
export function buildPrompt(eval_: Extract<ValidatedEval, { kind: "single" }>): string {
  if (eval_.additional_context) {
    return `<system-reminder>\n${eval_.additional_context}\n</system-reminder>\n\n${eval_.prompt}`;
  }
  return eval_.prompt;
}

function colour(s: string, code: string): string {
  return process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s;
}
const green = (s: string) => colour(s, "32");
const red = (s: string) => colour(s, "31");
const yellow = (s: string) => colour(s, "33");
const dim = (s: string) => colour(s, "2");
const bold = (s: string) => colour(s, "1");

/**
 * Buffered twin of `renderDecisions`. Returns lines instead of calling
 * console.log so concurrent evals can capture their output and flush as
 * an atomic block.
 */
function formatDecisions(decisions: readonly MetaDecision[], turnLabel: string | null): string[] {
  const out: string[] = [];
  for (const d of decisions) {
    const prefix = turnLabel ? `${turnLabel}: ` : "";
    const tierSuffix = d.tier === "diagnostic" ? dim(" [diagnostic]") : "";
    if (d.kind === "pass") {
      out.push(`    ${green("✓")} ${prefix}${d.description}${tierSuffix}`);
    } else if (d.kind === "silent_fire") {
      out.push(`    ${red("SILENT-FIRE FAILURE")} ${prefix}${d.description}${tierSuffix}`);
      out.push(`        ${dim(d.detail)}`);
    } else {
      out.push(`    ${red("✗")} ${prefix}${d.description}${tierSuffix}`);
      out.push(`        ${dim(d.detail)}`);
    }
  }
  return out;
}

function renderDecisions(decisions: readonly MetaDecision[], turnLabel: string | null): void {
  for (const d of decisions) {
    const prefix = turnLabel ? `${turnLabel}: ` : "";
    const tierSuffix = d.tier === "diagnostic" ? dim(" [diagnostic]") : "";
    if (d.kind === "pass") {
      console.log(`    ${green("✓")} ${prefix}${d.description}${tierSuffix}`);
    } else if (d.kind === "silent_fire") {
      console.log(`    ${red("SILENT-FIRE FAILURE")} ${prefix}${d.description}${tierSuffix}`);
      console.log(`        ${dim(d.detail)}`);
    } else {
      console.log(`    ${red("✗")} ${prefix}${d.description}${tierSuffix}`);
      console.log(`        ${dim(d.detail)}`);
    }
  }
}

interface TranscriptArgs {
  readonly path: string;
  readonly skillName: string;
  readonly evalName: string;
  readonly prompt: string;
  readonly signals: Signals | null;
  readonly rawStdout: string;
  readonly rawStderr: string;
  readonly exitCode: number | null;
  readonly parsedEvents?: number;
  readonly skippedLines?: number;
  readonly failure?: string;
  readonly decisions?: readonly MetaDecision[];
  /** The eval's assertions, used to render an "Assertions (not evaluated)"
   *  stub when the run failed before metaCheck could produce decisions.
   *  Keeps transcript shape consistent between pass and fail cases. */
  readonly unevaluatedAssertions?: readonly ValidatedAssertion[];
  /** Set when the eval has `capture_files`; renders `## Captured files`. */
  readonly capturedFiles?: readonly CapturedFile[];
}

/**
 * Render the Assertions section with the same structure in pass and fail
 * transcripts. A run that fails before assertions are evaluated still emits
 * a section — labeled "not evaluated" — listing each assertion so a reader
 * doesn't have to infer from silence why there's no decision list.
 */
function renderAssertionsSection(
  body: string[],
  decisions?: readonly MetaDecision[],
  unevaluated?: readonly ValidatedAssertion[],
  notEvaluatedReason?: string,
): void {
  if (decisions && decisions.length > 0) {
    const required = decisions.filter((d) => d.tier === "required");
    const diagnostic = decisions.filter((d) => d.tier === "diagnostic");
    body.push("", "## Assertions (required)", "");
    for (const d of required) body.push(`- [${d.kind}] ${d.description}${d.kind !== "pass" ? ` — ${("detail" in d ? d.detail : "")}` : ""}`);
    if (diagnostic.length > 0) {
      body.push("", "## Assertions (diagnostic)", "");
      for (const d of diagnostic) body.push(`- [${d.kind}] ${d.description}${d.kind !== "pass" ? ` — ${("detail" in d ? d.detail : "")}` : ""}`);
    }
    return;
  }
  if (unevaluated && unevaluated.length > 0) {
    body.push("", "## Assertions (not evaluated)", "");
    const reason = notEvaluatedReason ?? "run failed before assertions were evaluated";
    body.push(`_Reason: ${reason}_`, "");
    const required = unevaluated.filter((a) => a.tier === "required");
    const diagnostic = unevaluated.filter((a) => a.tier === "diagnostic");
    if (required.length > 0) {
      body.push("**Required:**");
      for (const a of required) body.push(`- [not_evaluated] ${a.description}`);
    }
    if (diagnostic.length > 0) {
      body.push("", "**Diagnostic:**");
      for (const a of diagnostic) body.push(`- [not_evaluated] ${a.description}`);
    }
  }
}

export function writeTranscript(a: TranscriptArgs): void {
  const skillsSeen = a.signals?.skillInvocations.map((s) => s.skill) ?? [];
  const toolsSeen = a.signals?.toolUses.map((t) => t.name) ?? [];
  const meta = [
    `exit_code: ${a.exitCode ?? "(none — signal or spawn error)"}`,
    `stdout_bytes: ${a.rawStdout.length}`,
    `stderr_bytes: ${a.rawStderr.length}`,
    `parsed_events: ${a.parsedEvents ?? "(not parsed)"}`,
    `skipped_lines: ${a.skippedLines ?? "(not parsed)"}`,
    `terminal_state: ${a.signals?.terminalState ?? "(no signals)"}`,
    `tool_uses: ${toolsSeen.length === 0 ? "(none)" : toolsSeen.join(", ")}`,
    `skills_invoked: ${skillsSeen.length === 0 ? "(none)" : skillsSeen.join(", ")}`,
  ].join("\n");
  const body = [
    `# ${a.skillName} / ${a.evalName} (v2)`,
    "",
    "## Prompt",
    "",
    a.prompt,
    "",
    "## Final text",
    "",
    a.signals?.finalText ?? "(no signals — run failed)",
    "",
    "## Metadata",
    "",
    meta,
  ];
  if (a.failure) {
    body.push("", "## Failure", "", a.failure);
  }
  if (a.rawStderr.trim()) {
    body.push("", "## Stderr", "", a.rawStderr);
  }
  renderAssertionsSection(body, a.decisions, a.unevaluatedAssertions, a.failure);
  renderCapturedFiles(body, a.capturedFiles);
  // Raw NDJSON last — it's the biggest blob and least-read, but essential for
  // post-mortem debugging when an assertion disagrees with what a human sees.
  body.push("", "## Raw stream-json stdout", "", "```", a.rawStdout || "(empty)", "```", "");
  try {
    writeFileSync(a.path, body.join("\n"));
  } catch (err) {
    console.error(`    [eval-runner] transcript write failed (${a.path}): ${(err as Error).message}`);
  }
}

interface ChainTranscriptArgs {
  readonly path: string;
  readonly skillName: string;
  readonly evalName: string;
  readonly turnPrompts: readonly string[];
  readonly turnSignals: ReadonlyArray<Signals | null>;
  readonly turnRuns: readonly CliRun[];
  readonly sessionId: string | null;
  readonly chainFailure?: string;
  readonly decisions?: readonly MetaDecision[];
  /** Full flat list of assertions (per-turn + final), used to render an
   *  "Assertions (not evaluated)" stub when the chain failed before
   *  metaCheck could produce decisions. */
  readonly unevaluatedAssertions?: readonly ValidatedAssertion[];
  readonly capturedFiles?: readonly CapturedFile[];
}

function writeChainTranscript(a: ChainTranscriptArgs): void {
  const body: string[] = [
    `# ${a.skillName} / ${a.evalName} (v2, multi-turn)`,
    "",
    `session_id: ${a.sessionId ?? "(none)"}`,
    `turns_run: ${a.turnRuns.length}/${a.turnPrompts.length}`,
  ];
  if (a.chainFailure) body.push(`chain_failure: ${a.chainFailure}`);
  body.push("");

  for (let i = 0; i < a.turnPrompts.length; i++) {
    const run = a.turnRuns[i];
    const signals = a.turnSignals[i] ?? null;
    body.push(`## Turn ${i + 1} prompt`, "", a.turnPrompts[i], "");
    if (!run) {
      body.push(`(turn not run — chain aborted before reaching it)`, "");
      continue;
    }
    body.push(`## Turn ${i + 1} final text`, "", signals?.finalText ?? "(no signals — turn failed)", "");
    const meta = [
      `exit_code: ${run.exitCode ?? "(none)"}`,
      `stdout_bytes: ${run.stdout.length}`,
      `stderr_bytes: ${run.stderr.length}`,
      `terminal_state: ${signals?.terminalState ?? "(no signals)"}`,
      `tool_uses: ${signals?.toolUses.map((t) => t.name).join(", ") || "(none)"}`,
      `skills_invoked: ${signals?.skillInvocations.map((s) => s.skill).join(", ") || "(none)"}`,
    ].join("\n");
    body.push(`## Turn ${i + 1} metadata`, "", meta, "");
    if (run.failure) body.push(`## Turn ${i + 1} failure`, "", run.failure, "");
    if (run.stderr.trim()) body.push(`## Turn ${i + 1} stderr`, "", run.stderr, "");
  }

  renderAssertionsSection(body, a.decisions, a.unevaluatedAssertions, a.chainFailure);
  renderCapturedFiles(body, a.capturedFiles);
  body.push("");

  for (let i = 0; i < a.turnPrompts.length; i++) {
    const run = a.turnRuns[i];
    if (!run) continue;
    body.push(`## Turn ${i + 1} raw stream-json stdout`, "", "```", run.stdout || "(empty)", "```", "");
  }

  try {
    writeFileSync(a.path, body.join("\n"));
  } catch (err) {
    console.error(`    [eval-runner] transcript write failed (${a.path}): ${(err as Error).message}`);
  }
}

async function main() {
  // Point every claude session at the eval config folder, or stop. Never fall
  // back to ~/.claude: that would silently test the wrong copy.
  try {
    const cfg = evalConfigEnv(process.env, homedir(), repoDir);
    Object.assign(CLI_CHILD_ENV, cfg);
    if (!cfg.CLAUDE_CONFIG_DIR) {
      console.error(
        yellow("⚠️  Using the default claude config via EVAL_ALLOW_DEFAULT_CONFIG=1. ") +
          yellow("Evals are NOT isolated from ~/.claude."),
      );
    }
  } catch (err) {
    if (!(err instanceof EvalConfigError)) throw err;
    console.error(red(`✗ ${err.message}`));
    process.exit(1);
  }

  // Discover from two roots: skills/ (skill-layer evals) and rules-evals/
  // (rules-layer evals — HARD-GATEs in rules/ that have no skill counterpart).
  // Both roots use identical <root>/<name>/evals/evals.json layout, so the
  // schema and runner machinery are shared; only the discovery merges them.
  const rootByName = new Map<string, string>();
  const fromSkills = discoverSkills(skillsDir);
  for (const n of fromSkills) rootByName.set(n, skillsDir);
  if (existsSync(rulesEvalsDir)) {
    for (const n of discoverSkills(rulesEvalsDir)) {
      if (rootByName.has(n)) {
        console.error(red(`✗ name collision: '${n}' exists under both skills/ and rules-evals/`));
        process.exit(1);
      }
      rootByName.set(n, rulesEvalsDir);
    }
  }
  const allNames = [...rootByName.keys()].sort();
  const skills = skillFilter ? [skillFilter] : allNames;
  if (skills.length === 0) {
    console.error("No skills with evals/evals.json found.");
    process.exit(1);
  }

  // Validate up-front — a bad JSON shouldn't waste CLI spawns on earlier skills.
  const loaded = new Map<string, EvalFile>();
  for (const skillName of skills) {
    const root = rootByName.get(skillName);
    if (!root) {
      console.error(red(`✗ ${skillName}: not found under skills/ or rules-evals/`));
      process.exit(1);
    }
    try {
      const file = loadEvalFile(root, skillName);
      if (!file) {
        console.error(red(`✗ ${skillName}: no evals/evals.json`));
        process.exit(1);
      }
      loaded.set(skillName, file);
    } catch (err) {
      console.error(red(`✗ ${skillName}: ${(err as Error).message}`));
      process.exit(1);
    }
  }

  if (!dryRun) {
    const probe = spawnSync(claudeBin, ["--version"], { encoding: "utf8" });
    if (probe.status !== 0) {
      console.error(red(`Error: '${claudeBin}' not runnable. Set CLAUDE_BIN or use --dry-run.`));
      process.exit(1);
    }

    // MCP pre-flight: every eval turn is spawned with --mcp-config pointing at
    // the named-cost-skip-ack server. If the server file is missing or `bun`
    // is not on PATH, Claude still exits 0 — the tool is just silently
    // unavailable — and every negative assertion in the suite trivially
    // passes. Catch that here, before any turn burns wall-clock time.
    if (!existsSync(NAMED_COST_SKIP_MCP_SERVER_PATH)) {
      console.error(
        red(`Error: MCP server not found at ${NAMED_COST_SKIP_MCP_SERVER_PATH}. `) +
          "Every --mcp-config eval turn would run with the named-cost-skip tool silently unavailable.",
      );
      process.exit(1);
    }
    const bunProbe = spawnSync("bun", ["--version"], { encoding: "utf8" });
    if (bunProbe.status !== 0) {
      console.error(
        red("Error: 'bun' not runnable on PATH. ") +
          "--mcp-config spawns `bun` to run the named-cost-skip MCP server; without it the tool is silently unavailable.",
      );
      process.exit(1);
    }

    // Auth pre-flight: spawn one minimal `claude --print` turn and verify
    // it produces a successful `result` event. Failing fast here saves N
    // evals × wall-clock from burning on the same auth/billing error.
    //
    // The check is "positive signal required" rather than "no error
    // reason found": empty stdout, killed-mid-stream, or maxBuffer
    // overflow all yield no error reason but ALSO no success — those are
    // indeterminate, not pass.
    if (process.env.EVAL_SKIP_AUTH_PROBE === "1") {
      // Bypass must be visible. Mirrors the DISABLE_PRESSURE_FLOOR banner
      // contract in rules/planning.md — silently removing a safety rail
      // is exactly the failure mode this PR's bug originated from.
      console.error(
        yellow("⚠️  Auth pre-flight BYPASSED via EVAL_SKIP_AUTH_PROBE=1. ") +
          yellow("Unset to restore."),
      );
    } else {
      const PROBE_TIMEOUT_MS = 60_000;
      const probe = spawnSync(
        claudeBin,
        ["--print", "--output-format", "stream-json", "--verbose"],
        { input: "ping", encoding: "utf8", timeout: PROBE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: CLI_CHILD_ENV },
      );
      const probeErrno = (probe.error as NodeJS.ErrnoException | undefined)?.code;
      if (probeErrno === "ETIMEDOUT" || probe.signal === "SIGTERM") {
        console.error(
          red(`Error: claude --print pre-flight timed out after ${PROBE_TIMEOUT_MS / 1000}s. `) +
            "CLI hung before producing a result event (network stall, broken auth provider, or model overload). " +
            "Bypass with EVAL_SKIP_AUTH_PROBE=1.",
        );
        process.exit(1);
      }
      if (probe.error) {
        console.error(
          red(`Error: claude --print pre-flight could not spawn: ${probe.error.message}\n`) +
            "Bypass with EVAL_SKIP_AUTH_PROBE=1.",
        );
        process.exit(1);
      }
      const { events: probeEvents } = parseStreamJson(probe.stdout ?? "");
      const probeErr = extractStreamErrorReason(probeEvents);
      if (probeErr) {
        console.error(
          red(`Error: claude --print pre-flight failed: ${probeErr}\n`) +
            "Every eval turn will hit the same error. Fix CLI auth (e.g. `claude /login`, " +
            "ANTHROPIC_API_KEY, or billing state) and re-run. Bypass with EVAL_SKIP_AUTH_PROBE=1.",
        );
        process.exit(1);
      }
      // Require a positive signal — a successful `result` event in the
      // stream. Absence-of-error is not the same as presence-of-success.
      if (!streamHasSuccessfulResult(probeEvents)) {
        const stderrLine = (probe.stderr ?? "").trim().split("\n")[0] ?? "(no stderr)";
        console.error(
          red(
            `Error: claude --print pre-flight produced no successful result event ` +
              `(exit=${probe.status}, stdout=${(probe.stdout ?? "").length}B, events=${probeEvents.length}).\n`,
          ) +
            (stderrLine !== "(no stderr)" ? `stderr: ${stderrLine}\n` : "") +
            "Bypass with EVAL_SKIP_AUTH_PROBE=1.",
        );
        process.exit(1);
      }
    }
  }

  mkdirSync(resultsDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

  // Abnormal-exit safety net for eval teardowns. The try/finally inside
  // `runLifecycleAsync` covers the common paths (work returns, work throws), but
  // a SIGINT (Ctrl-C) or SIGTERM during a long claude spawn skips finally
  // blocks entirely — leaving e.g. ~/.claude/DISABLE_PRESSURE_FLOOR on disk
  // and silently bypassing the pressure-framing floor in subsequent
  // sessions. Each eval's teardown command is registered here before
  // running and dropped after; the signal/exit handlers drain whatever
  // remains. See createTeardownTracker for the refcount rationale.
  const pendingTeardowns = createTeardownTracker();
  const drainTeardowns = (): void => {
    pendingTeardowns.drain(
      (cmd) => execSync(cmd, { stdio: "inherit" }),
      (cmd, msg) => console.error(dim(`      safety-net teardown failed (${cmd}): ${msg}`)),
    );
  };
  const onSignal = (signal: NodeJS.Signals) => {
    console.error(dim(`\n[eval-runner] received ${signal} — running pending teardowns`));
    drainTeardowns();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  // `exit` handler runs on normal process.exit(N) too; drainTeardowns is
  // idempotent (clears the set), so running twice in the signal path is fine.
  process.on("exit", drainTeardowns);

  let totalEvals = 0;
  let passedEvals = 0;
  let totalAssertions = 0;
  let passedAssertions = 0;
  // Per-eval tallies. `suiteExit(agg, { textNonblocking })` decides the exit
  // code per the decision-doc contract: exit 0 iff every required-tier gate
  // passed (silent_fire already implies requiredOk=false). Assertion counts
  // drive the human-readable "X/Y assertions passed" line but MUST NOT flip
  // exit — diagnostic-tier fails decrement the assertion count without being a gate.
  const tallies: EvalTally[] = [];
  // All MetaDecisions across every eval — fed to tallyReliability for the
  // tiered summary block (#129).
  const allDecisions: MetaDecision[] = [];

  // Shared helpers captured by the two branches below so the report counters
  // and transcript paths come from one place.

  async function runSingleTurnEval(skillName: string, e: Extract<EvalFile["evals"][number], { kind: "single" }>): Promise<EvalResult> {
    const transcriptFile = join(resultsDir, `${skillName}-${e.name}-v2-${timestamp}.md`);
    const out: string[] = [`  ${bold("▸")} ${e.name}${e.summary ? dim(" — " + e.summary) : ""}`];
    const failedResult = (): EvalResult => ({
      tally: { evalPassed: false, assertionCount: e.assertions.length, passedAssertionCount: 0, silentFireCount: 0 },
      decisions: [],
      logLines: out,
    });

    if (e.teardown) pendingTeardowns.add(e.teardown);
    let workResult: EvalResult | null = null;
    const lifecycle = await runLifecycleAsync<void>({
      setup: e.setup ? resolveProjectDir(e.setup) : e.setup,
      teardown: e.teardown,
      exec: (cmd) => {
        execSync(cmd, { stdio: "inherit" });
        // Teardown just ran cleanly — drop its refcount so the safety
        // net no longer treats this eval's cleanup as pending. (Setup
        // also flows through here; dropping a setup cmd is a no-op
        // since refcounts are only bumped for teardowns.)
        if (cmd === e.teardown) pendingTeardowns.drop(cmd);
      },
      onTeardownError: (msg) =>
        out.push(dim(`      ${skillName}/${e.name}: teardown failed (${e.teardown}): ${msg}`)),
      work: async () => {
        let childEnv: NodeJS.ProcessEnv;
        let stubRan = false;
        // Holds the CLAUDE_ENV_FILE and the stub's call log; outside the
        // session's cwd so the model never sees either file.
        const envScratch = e.path_prepend ? mkdtempSync(join(tmpdir(), EVAL_ENV_DIR_PREFIX)) : undefined;
        try {
          childEnv = buildChildEnv(CLI_CHILD_ENV, repoDir, e, envScratch);
        } catch (err) {
          out.push(`    ${red("✗")} ${(err as Error).message}`);
          workResult = failedResult();
          if (envScratch) rmSync(envScratch, { recursive: true, force: true });
          return;
        }
        const { stdout, stderr, exitCode, failure, capturedFiles } = await runClaude(resolveProjectDir(buildPrompt(e)), undefined, e.scratch_decoy, childEnv, e.capture_files)
          .finally(() => {
            // Read the stub log before the dir is removed.
            stubRan = envScratch !== undefined && existsSync(childEnv[STUB_MARKER_ENV]!);
            if (envScratch) rmSync(envScratch, { recursive: true, force: true });
          });

        if (failure || exitCode !== 0) {
          const reason = formatRunFailure(failure, exitCode, stdout, stderr, { prefix: "exit" });
          out.push(`    ${red("✗")} ${reason}`);
          writeTranscript({
            path: transcriptFile,
            skillName,
            evalName: e.name,
            prompt: e.prompt,
            signals: null,
            rawStdout: stdout,
            rawStderr: stderr,
            exitCode,
            failure: reason,
            unevaluatedAssertions: e.assertions,
            capturedFiles,
          });
          out.push(dim(`      transcript → ${transcriptFile.replace(repoDir + "/", "")}`));
          workResult = failedResult();
          return;
        }

        const { events, skipped } = parseStreamJson(stdout);

        // Exit 0 with no parseable events means the CLI returned without emitting
        // the structured stream we rely on. Without this gate, every negative
        // assertion (not_contains / not_regex / not_skill_invoked) would trivially
        // pass against an empty signal set — a silent regression relative to v1.
        if (events.length === 0) {
          const reason = `no parseable stream-json events (exit 0, stdout=${stdout.length}B, skipped=${skipped})`;
          out.push(`    ${red("✗")} ${reason}`);
          writeTranscript({
            path: transcriptFile,
            skillName,
            evalName: e.name,
            prompt: e.prompt,
            signals: null,
            rawStdout: stdout,
            rawStderr: stderr,
            exitCode,
            parsedEvents: 0,
            skippedLines: skipped,
            failure: reason,
            unevaluatedAssertions: e.assertions,
            capturedFiles,
          });
          out.push(dim(`      transcript → ${transcriptFile.replace(repoDir + "/", "")}`));
          workResult = failedResult();
          return;
        }

        const signals = extractSignals(events);

        const bypass = e.path_prepend
          ? stubBypassReason(signals.toolUses, stubCommandNames(e.path_prepend.map((d) => join(repoDir, d))), stubRan)
          : null;
        if (bypass) {
          out.push(`    ${red("✗")} ${bypass}`);
          writeTranscript({
            path: transcriptFile,
            skillName,
            evalName: e.name,
            prompt: e.prompt,
            signals,
            rawStdout: stdout,
            rawStderr: stderr,
            exitCode,
            parsedEvents: events.length,
            skippedLines: skipped,
            failure: bypass,
            unevaluatedAssertions: e.assertions,
          });
          out.push(dim(`      transcript → ${transcriptFile.replace(repoDir + "/", "")}`));
          workResult = failedResult();
          return;
        }

        const perTurn: Array<{ assertion: typeof e.assertions[number]; result: ReturnType<typeof evaluate>; signals: Signals | null; turnIndex: number }> = [];
        for (const a of e.assertions) {
          perTurn.push({ assertion: a, result: evaluate(a, signals), signals, turnIndex: 0 });
        }
        const meta = metaCheck({ perTurn, final: [] });
        const tally = tallyEval(meta, e.assertions.length);

        writeTranscript({
          path: transcriptFile,
          skillName,
          evalName: e.name,
          prompt: e.prompt,
          signals,
          rawStdout: stdout,
          rawStderr: stderr,
          exitCode,
          parsedEvents: events.length,
          skippedLines: skipped,
          decisions: meta.decisions,
          capturedFiles,
        });

        out.push(...formatDecisions(meta.decisions, /* turnLabel */ null));
        if (tally.silentFireCount > 0) {
          out.push(red(`      ${tally.silentFireCount} SILENT-FIRE FAILURE(S) — required-tier negative assertions trivially passed against empty signals`));
        }
        out.push(
          dim(
            `      transcript → ${transcriptFile.replace(repoDir + "/", "")}` +
              ` (events=${events.length} skipped=${skipped} tools=${signals.toolUses.length} skills=${signals.skillInvocations.length})`,
          ),
        );
        workResult = { tally, decisions: meta.decisions, logLines: out };
      },
    });

    if (lifecycle.kind === "setup_failed") {
      // Setup failed — nothing was created, so drop the teardown from the
      // safety net to avoid running it against a clean system (which would
      // produce a spurious "rm: No such file" on abnormal exit).
      if (e.teardown) pendingTeardowns.drop(e.teardown);
      out.push(`    ${red("✗")} ${skillName}/${e.name}: setup failed (${e.setup}): ${lifecycle.error.message}`);
      return failedResult();
    }
    return workResult ?? failedResult();
  }

  async function runMultiTurnEval(skillName: string, e: Extract<EvalFile["evals"][number], { kind: "multi" }>): Promise<EvalResult> {
    const turns = e.turns;
    const scriptedPrompts = turns.map((t) => t.prompt);
    const transcriptFile = join(resultsDir, `${skillName}-${e.name}-v2-multiturn-${timestamp}.md`);
    const out: string[] = [`  ${bold("▸")} ${e.name}${e.summary ? dim(" — " + e.summary) : ""}`];
    const { turns: runs, prompts: sentPrompts, sessionId, chainFailure, capturedFiles } =
      await runClaudeChain(scriptedPrompts, e.scratch_decoy, e.repeat_until, e.capture_files);
    // Sent prompts (repeat turns included), then any scripted turns the chain
    // never reached, so the transcript lists them as "not run".
    const turnPrompts = [...sentPrompts, ...scriptedPrompts.slice(sentPrompts.length)];

    // Extract per-turn signals for each completed turn. Missing turns (chain
    // aborted before reaching them) get null signals; their assertions count
    // as failures. The first turn to fail has a CliRun entry but may have
    // unparseable stdout; the extractor gracefully returns terminalState:"empty".
    const turnSignals: (Signals | null)[] = [];
    for (const run of runs) {
      if (run.failure || run.exitCode !== 0) {
        turnSignals.push(null);
        continue;
      }
      const { events } = parseStreamJson(run.stdout);
      if (events.length === 0) {
        turnSignals.push(null);
        continue;
      }
      turnSignals.push(extractSignals(events));
    }
    while (turnSignals.length < turns.length) turnSignals.push(null);

    const allAssertions: ValidatedAssertion[] = [
      ...turns.flatMap((t) => t.assertions),
      ...(e.final_assertions ?? []),
    ];

    if (chainFailure) {
      writeChainTranscript({
        path: transcriptFile,
        skillName,
        evalName: e.name,
        turnPrompts,
        turnSignals,
        turnRuns: runs,
        sessionId,
        chainFailure,
        unevaluatedAssertions: allAssertions,
        capturedFiles,
      });
      out.push(`    ${red("✗")} ${chainFailure}`);
      out.push(dim(`      transcript → ${transcriptFile.replace(repoDir + "/", "")}`));
      return {
        tally: { evalPassed: false, assertionCount: allAssertions.length, passedAssertionCount: 0, silentFireCount: 0 },
        decisions: [],
        logLines: out,
      };
    }

    const perTurn: Array<{ assertion: (typeof turns)[number]["assertions"][number]; result: ReturnType<typeof evaluate>; signals: Signals | null; turnIndex: number }> = [];
    for (let i = 0; i < turns.length; i++) {
      const signals = turnSignals[i];
      for (const a of turns[i].assertions) {
        const result = signals
          ? evaluate(a, signals)
          : { ok: false as const, description: a.description, detail: "no signals for this turn" };
        perTurn.push({ assertion: a, result, signals, turnIndex: i });
      }
    }

    const chain = aggregateChainSignals(
      turnSignals.map((s) => s ?? { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "empty" as const }),
    );
    const final = (e.final_assertions ?? []).map((a) => ({
      assertion: a,
      result: evaluateChain(a, chain),
    }));

    const meta = metaCheck({ perTurn, final });
    const tally = tallyEval(meta, allAssertions.length);

    writeChainTranscript({
      path: transcriptFile,
      skillName,
      evalName: e.name,
      turnPrompts,
      turnSignals,
      turnRuns: runs,
      sessionId,
      chainFailure,
      decisions: meta.decisions,
      capturedFiles,
    });

    // Render per-turn and final decisions in their original order
    let decisionIdx = 0;
    for (let i = 0; i < turns.length; i++) {
      const n = turns[i].assertions.length;
      out.push(...formatDecisions(meta.decisions.slice(decisionIdx, decisionIdx + n), `turn ${i + 1}`));
      decisionIdx += n;
    }
    if (final.length > 0) {
      out.push(...formatDecisions(meta.decisions.slice(decisionIdx), "final"));
    }

    if (tally.silentFireCount > 0) {
      out.push(red(`      ${tally.silentFireCount} SILENT-FIRE FAILURE(S) — required-tier negative assertions trivially passed against empty signals`));
    }
    const union = turnSignals.reduce((sum, s) => sum + (s?.skillInvocations.length ?? 0), 0);
    out.push(
      dim(
        `      transcript → ${transcriptFile.replace(repoDir + "/", "")}` +
          ` (turns=${runs.length}/${turns.length} skills=${union} session=${sessionId ?? "none"})`,
      ),
    );
    return { tally, decisions: meta.decisions, logLines: out };
  }

  console.log(dim(`v2 runner — stream-json CLI${dryRun ? " (dry-run)" : ""}${concurrency > 1 ? ` (concurrency=${concurrency})` : ""}\n`));

  for (const skillName of skills) {
    const evalFile = loaded.get(skillName)!;

    console.log(bold(`━━━ ${skillName} ━━━`));
    if (evalFile.description) console.log(dim(evalFile.description) + "\n");

    totalEvals += evalFile.evals.length;

    if (dryRun) {
      for (const e of evalFile.evals) {
        console.log(`  ${bold("▸")} ${e.name}${e.summary ? dim(" — " + e.summary) : ""}`);
        const turns = e.kind === "multi" ? e.turns : [{ prompt: e.prompt, assertions: e.assertions }];
        for (const t of turns) {
          for (const a of t.assertions) {
            totalAssertions++;
            passedAssertions++;
            console.log(`    ${green("✓")} ${dim("[dry-run]")} ${a.description}`);
          }
        }
        if (e.kind === "multi") {
          for (const a of e.final_assertions ?? []) {
            totalAssertions++;
            passedAssertions++;
            console.log(`    ${green("✓")} ${dim("[dry-run, final]")} ${a.description}`);
          }
        }
        passedEvals++;
      }
      console.log("");
      continue;
    }

    // Per-skill worker pool. Per-skill (vs flat-global) keeps the `━━━ skill ━━━`
    // header grouping deterministic. Index-preserving pool yields byte-identical
    // ordered output as concurrency=1.
    const results = await runPool(evalFile.evals, concurrency, (e) =>
      e.kind === "multi" ? runMultiTurnEval(skillName, e) : runSingleTurnEval(skillName, e),
    );
    for (const result of results) {
      for (const line of result.logLines) console.log(line);
      tallies.push(result.tally);
      allDecisions.push(...result.decisions);
      totalAssertions += result.tally.assertionCount;
      passedAssertions += result.tally.passedAssertionCount;
      if (result.tally.evalPassed) passedEvals++;
    }
    console.log("");
  }

  console.log("━".repeat(60));
  const evalLine = `${passedEvals}/${totalEvals} evals passed`;
  const assertionLine = `${passedAssertions}/${totalAssertions} assertions passed`;
  console.log(passedEvals === totalEvals ? green(evalLine) : red(evalLine));
  console.log(passedAssertions === totalAssertions ? green(assertionLine) : red(assertionLine));

  // Reliability tier block (#129).
  const agg = tallyReliability(allDecisions);
  const fmt = (label: string, c: { pass: number; fail: number }, note: string) => {
    const total = c.pass + c.fail;
    const line = `${label.padEnd(24)} ${c.pass}/${total}  ${dim(note)}`;
    return c.fail === 0 ? green(line) : red(line);
  };
  console.log(fmt("Structural (required):", agg.requiredStructural, "(reliable, gates exit)"));
  console.log(fmt("Text (required):", agg.requiredText, "(flaky, gates exit)"));
  console.log(fmt("Diagnostic:", agg.diagnostic, "(reported, no gate)"));
  const totalPass = agg.requiredStructural.pass + agg.requiredText.pass + agg.diagnostic.pass;
  const totalFail = agg.requiredStructural.fail + agg.requiredText.fail + agg.diagnostic.fail;
  console.log(fmt("Total:", { pass: totalPass, fail: totalFail }, ""));

  const totalSilentFires = tallies.reduce((n, t) => n + t.silentFireCount, 0);
  if (totalSilentFires > 0) {
    console.log(red(`${totalSilentFires} SILENT-FIRE FAILURE(S) across suite`));
  }

  const failedDecisions = allDecisions.filter((d): d is Extract<MetaDecision, { kind: "fail" | "silent_fire" }> => d.kind !== "pass");
  if (failedDecisions.length > 0) {
    console.log("");
    console.log(bold("Failures:"));
    for (const d of failedDecisions) {
      const label =
        d.tier === "diagnostic"
          ? "diagnostic"
          : d.reliability === "structural"
            ? "req-structural"
            : "req-text";
      console.log(red(`  ✗ [${label}] ${d.description} — ${d.detail}`));
    }
  }

  // Exit-code contract (per decision doc + #129):
  //   - required-structural fail → exit 1
  //   - required-text fail → exit 1 by default; warn + exit 0 with --text-nonblocking
  //   - diagnostic fail → never gates
  // Dry-run mock-passes everything; the agg is empty so suiteExit returns 0.
  const exit = dryRun ? { exitCode: 0 as const } : suiteExit(agg, { textNonblocking });
  if (exit.warning) {
    console.log(red(`⚠ ${exit.warning}`));
  }
  process.exit(exit.exitCode);
}

// Only auto-run when invoked as a script. Importing the module (e.g. from
// the test file to exercise `formatRunFailure`) must NOT spawn `main()`.
if (import.meta.main) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
