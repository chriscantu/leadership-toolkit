#!/usr/bin/env bun
// Reports per-workflow usage metrics from local Claude Code session transcripts.
// Reads only structure (tool names, token counts, review summary lines); never emits user message text.
//
// Usage: bun run bin/workflow-stats.ts [--since YYYY-MM-DD] [--projects <dir>] [--out <dir>]
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { median, sum } from "../lib/stats.ts";

export type Workflow = "deepen" | "grilling" | "pipeline" | "anthropic-interview" | "none";

export interface TranscriptEvent {
  type?: string;
  timestamp?: string;
  /** Set on text the harness injects (skill bodies, caveats), which no human typed. */
  isMeta?: boolean;
  message?: {
    id?: string;
    role?: string;
    content?: unknown;
    usage?: Record<string, number | undefined>;
  };
}

export interface ReviewSummary {
  total: number;
  pass: number;
  fail: number;
  untested: number;
}

export interface SessionMetrics {
  workflow: Workflow;
  /** A non-pipeline session that also ran problem definition, which blurs the comparison. */
  alsoPipeline: boolean;
  inputFresh: number;
  inputCached: number;
  output: number;
  /** Human turns up to the spec write: the same milestone for every workflow. Null when no spec. */
  userTurnsBeforeSpec: number | null;
  corrections: number;
  specWritten: boolean;
  /** Summary line of the last deepen review this session (or its subagents) wrote. */
  review: ReviewSummary | null;
  /** First event's timestamp in ms, or null when no event has one. */
  startedAt: number | null;
  skippedLines: number;
}

interface ToolUse {
  name?: string;
  input?: { skill?: string; file_path?: string; content?: string };
}

const WORKFLOW_ORDER: Workflow[] = ["deepen", "grilling", "pipeline", "anthropic-interview", "none"];
const PROBLEM_DEFINITION = "define-the-problem";
const INTERVIEW_RE = /interview me until you could write the spec/i;
// A slash command the user types is logged as user text, not as a Skill tool call.
// /deepen is user-invoked only, so this is its one trace. Names map to workflows below.
const TYPED_COMMAND_RE = /<command-name>\/(deepen|grill-me|grilling|define-the-problem)<\/command-name>/g;
const CORRECTION_RE = /^(no|nope|that's not|that is not|wrong|actually|stop|don't)\b/i;
// Where each workflow writes its spec: SPEC.md (/deepen, the interview prompt),
// .scratch/<slug>/spec.md (grilling), docs/superpowers/specs/*.md (the pipeline).
const SPEC_PATH_RE = /(^|\/)spec\.md$|(^|\/)docs\/superpowers\/specs\/[^/]+\.md$/i;
// Before #651, /deepen named its report REVIEW.md. A Code Review rules file has
// the same name; parseReviewSummary's deepen-review marker tells the two apart.
const REVIEW_PATH_RE = /(^|\/)(SPEC-)?REVIEW\.md$/;

function contentBlocks(e: TranscriptEvent): Record<string, unknown>[] {
  const c = e.message?.content;
  return Array.isArray(c) ? (c as Record<string, unknown>[]) : [];
}

function toolUses(e: TranscriptEvent): ToolUse[] {
  if (e.type !== "assistant") return [];
  return contentBlocks(e).filter((b) => b?.type === "tool_use") as ToolUse[];
}

function writesTo(e: TranscriptEvent, pathRe: RegExp): ToolUse[] {
  return toolUses(e).filter((t) => t.name === "Write" && pathRe.test(t.input?.file_path ?? ""));
}

function userText(e: TranscriptEvent): string | null {
  if (e.type !== "user" || e.isMeta) return null;
  const c = e.message?.content;
  if (typeof c === "string") return c;
  const blocks = contentBlocks(e);
  // Tool results arrive as user events; they are not human turns.
  if (blocks.some((b) => b?.type === "tool_result")) return null;
  return blocks.map((b) => (b?.type === "text" ? String(b.text ?? "") : "")).join("\n");
}

export function readEvents(file: string): { events: TranscriptEvent[]; skipped: number } {
  const events: TranscriptEvent[] = [];
  let skipped = 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as TranscriptEvent);
    } catch {
      skipped++;
    }
  }
  return { events, skipped };
}

/** Skills a session used (called or typed), and whether it used Anthropic's interview prompt. */
function sessionSignals(events: TranscriptEvent[]): { skills: Set<string>; interview: boolean } {
  const skills = new Set<string>();
  let interview = false;
  for (const e of events) {
    for (const t of toolUses(e)) {
      if (t.name === "Skill" && t.input?.skill) skills.add(t.input.skill);
    }
    const text = userText(e);
    if (!text) continue;
    if (INTERVIEW_RE.test(text)) interview = true;
    for (const [, name] of text.matchAll(TYPED_COMMAND_RE)) skills.add(name);
  }
  return { skills, interview };
}

function workflowOf(skills: Set<string>, interview: boolean): Workflow {
  if (skills.has("deepen")) return "deepen";
  if (["grilling", "grill-me", "grill-with-docs"].some((s) => skills.has(s))) return "grilling";
  if (skills.has(PROBLEM_DEFINITION)) return "pipeline";
  if (interview) return "anthropic-interview";
  return "none";
}

export function classifySession(events: TranscriptEvent[]): { workflow: Workflow; alsoPipeline: boolean } {
  const { skills, interview } = sessionSignals(events);
  const workflow = workflowOf(skills, interview);
  return { workflow, alsoPipeline: workflow !== "pipeline" && skills.has(PROBLEM_DEFINITION) };
}

/**
 * Token totals across the main and subagent transcripts. One API response is
 * written as several assistant lines sharing message.id with identical usage,
 * so the last line per id is kept and each response counts once.
 */
function tokenTotals(events: TranscriptEvent[]): Pick<SessionMetrics, "inputFresh" | "inputCached" | "output"> {
  const usageById = new Map<string, Record<string, number | undefined>>();
  events.forEach((e, i) => {
    const u = e.message?.usage;
    if (e.type === "assistant" && u) usageById.set(e.message?.id ?? `anonymous-${i}`, u);
  });
  const usages = [...usageById.values()];
  return {
    inputFresh: sum(usages.map((u) => u.input_tokens ?? 0)),
    inputCached: sum(usages.map((u) => (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0))),
    output: sum(usages.map((u) => u.output_tokens ?? 0)),
  };
}

/** Human turns, corrections, and the turn count when the spec was first written (main transcript only). */
function turnStats(events: TranscriptEvent[]): Pick<SessionMetrics, "userTurnsBeforeSpec" | "corrections" | "specWritten"> {
  let userTurns = 0;
  let corrections = 0;
  let userTurnsBeforeSpec: number | null = null;
  for (const e of events) {
    const text = userText(e);
    if (text !== null) {
      userTurns++;
      if (CORRECTION_RE.test(text.trimStart().slice(0, 80))) corrections++;
    }
    if (userTurnsBeforeSpec === null && writesTo(e, SPEC_PATH_RE).length > 0) userTurnsBeforeSpec = userTurns;
  }
  return { userTurnsBeforeSpec, corrections, specWritten: userTurnsBeforeSpec !== null };
}

const timeOf = (e: TranscriptEvent): number | null => {
  const ms = Date.parse(e.timestamp ?? "");
  return Number.isNaN(ms) ? null : ms;
};

/**
 * Summary line of the latest deepen review write. `/deepen review` may write it from
 * a subagent, and `events` lists the main transcript before the subagents', so
 * writes are ordered by timestamp. An untimed write takes the last timestamp seen
 * before it, so it can't sort before an earlier timed write (the sort is stable).
 */
function lastReview(events: TranscriptEvent[]): ReviewSummary | null {
  let lastSeen = 0;
  const writes = events.flatMap((e) => {
    lastSeen = timeOf(e) ?? lastSeen;
    return writesTo(e, REVIEW_PATH_RE).map((t) => ({ at: lastSeen, content: t.input?.content ?? "" }));
  });
  const latest = writes.sort((a, b) => a.at - b.at).at(-1);
  return latest ? parseReviewSummary(latest.content) : null;
}

function startedAt(events: TranscriptEvent[]): number | null {
  const first = events.find((e) => e.timestamp);
  return first ? timeOf(first) : null;
}

function subagentFiles(dir: string, sessionFile: string): string[] {
  const subDir = join(dir, sessionFile.replace(/\.jsonl$/, ""), "subagents");
  if (!existsSync(subDir)) return [];
  return readdirSync(subDir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => join(subDir, f));
}

export function sessionMetrics(dir: string, sessionFile: string): SessionMetrics {
  const main = readEvents(join(dir, sessionFile));
  const subagents = subagentFiles(dir, sessionFile).map(readEvents);
  const allEvents = [main, ...subagents].flatMap((t) => t.events);
  return {
    ...classifySession(main.events),
    ...tokenTotals(allEvents),
    ...turnStats(main.events),
    review: lastReview(allEvents),
    startedAt: startedAt(main.events),
    skippedLines: sum([main, ...subagents].map((t) => t.skipped)),
  };
}

export function parseReviewSummary(md: string): ReviewSummary | null {
  const line = md.match(/<!--\s*deepen-review:([^>]*?)-->/);
  if (!line) return null;
  const nums: Record<string, number> = {};
  for (const [, k, v] of line[1].matchAll(/(\w+)=(\S+)/g)) {
    if (!/^\d+$/.test(v)) return null;
    nums[k] = Number(v);
  }
  const { total, pass, fail, untested } = nums;
  if ([total, pass, fail, untested].some((n) => n === undefined)) return null;
  return { total, pass, fail, untested };
}

/** `--since` as ms since the epoch; 0 (all history) when absent. */
export function parseSince(since: string | undefined): number {
  if (since === undefined) return 0;
  const ms = Date.parse(since);
  if (Number.isNaN(ms)) throw new Error(`--since: not a date: ${since} (use YYYY-MM-DD)`);
  return ms;
}

const fmt = (n: number) => (Number.isNaN(n) ? "-" : String(Math.round(n * 10) / 10));
const medianOf = (g: SessionMetrics[], pick: (r: SessionMetrics) => number | null) =>
  fmt(median(g.map(pick).filter((n): n is number => n !== null)));
const countOf = (g: SessionMetrics[], pick: (r: SessionMetrics) => number | boolean) =>
  String(sum(g.map((r) => Number(pick(r)))));

function reviewPassRate(g: SessionMetrics[]): string {
  const reviews = g.flatMap((r) => (r.review ? [r.review] : []));
  const total = sum(reviews.map((r) => r.total));
  if (total === 0) return "-";
  const pass = sum(reviews.map((r) => r.pass));
  return `${pass}/${total} (${Math.round((100 * pass) / total)}%)`;
}

/** Report columns after "workflow": header and how each workflow's cell is computed, kept together so they can't drift. */
const COLUMNS: [string, (g: SessionMetrics[]) => string][] = [
  ["sessions", (g) => String(g.length)],
  ["median fresh input", (g) => medianOf(g, (r) => r.inputFresh)],
  ["median cached input", (g) => medianOf(g, (r) => r.inputCached)],
  ["median output", (g) => medianOf(g, (r) => r.output)],
  ["median user turns before spec", (g) => medianOf(g, (r) => r.userTurnsBeforeSpec)],
  ["corrections (approx.)", (g) => countOf(g, (r) => r.corrections)],
  ["specs written", (g) => countOf(g, (r) => r.specWritten)],
  ["reviews", (g) => countOf(g, (r) => r.review !== null)],
  ["review pass rate", reviewPassRate],
  ["skipped lines", (g) => countOf(g, (r) => r.skippedLines)],
  ["also ran pipeline", (g) => countOf(g, (r) => r.alsoPipeline)],
];

const tableRow = (cells: string[]) => `| ${cells.join(" | ")} |`;

export function renderReport(rows: SessionMetrics[], usageNote: string): string {
  const out = [
    "# Workflow stats",
    "",
    `Usage snapshot: ${usageNote}`,
    "",
    tableRow(["workflow", ...COLUMNS.map(([header]) => header)]),
    tableRow(Array(COLUMNS.length + 1).fill("---")),
  ];
  for (const w of WORKFLOW_ORDER) {
    const g = rows.filter((r) => r.workflow === w);
    if (g.length > 0) out.push(tableRow([w, ...COLUMNS.map(([, cell]) => cell(g))]));
  }
  return out.join("\n") + "\n";
}

function sessionFiles(projectsDir: string): { dir: string; file: string }[] {
  return readdirSync(projectsDir)
    .map((proj) => join(projectsDir, proj))
    .filter((dir) => statSync(dir).isDirectory())
    .flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((file) => ({ dir, file })));
}

function main() {
  const { values } = parseArgs({
    options: {
      projects: { type: "string", default: join(homedir(), ".claude", "projects") },
      since: { type: "string" },
      out: { type: "string", default: join(homedir(), ".claude-workflow-stats") },
    },
  });
  const sinceMs = parseSince(values.since);
  const rows = sessionFiles(values.projects)
    .map(({ dir, file }) => ({ metrics: sessionMetrics(dir, file), mtimeMs: statSync(join(dir, file)).mtimeMs }))
    // A session with no timestamps falls back to its file's modified time.
    .filter(({ metrics, mtimeMs }) => (metrics.startedAt ?? mtimeMs) >= sinceMs)
    .map(({ metrics }) => metrics);
  // /usage is an interactive command with no file or API behind it, so its numbers are pasted in by hand.
  const md = renderReport(rows, "(paste /usage numbers here)");
  mkdirSync(values.out, { recursive: true });
  const file = join(values.out, `report-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(file, md);
  console.log(file);
}

if (import.meta.main) main();
