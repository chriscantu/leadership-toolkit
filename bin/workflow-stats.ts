#!/usr/bin/env bun
// Reports per-workflow usage metrics from local Claude Code session transcripts.
// Reads only structure (tool names, token counts); never emits user message text.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Workflow = "deepen" | "grilling" | "pipeline" | "anthropic-interview" | "none";

export interface TranscriptEvent {
  type?: string;
  /** Set on text the harness injects (skill bodies, caveats), which no human typed. */
  isMeta?: boolean;
  message?: {
    id?: string;
    role?: string;
    content?: unknown;
    usage?: Record<string, number | undefined>;
  };
}

export interface SessionMetrics {
  workflow: Workflow;
  inputFresh: number;
  inputCached: number;
  output: number;
  userTurnsBeforeFirstEdit: number | null;
  corrections: number;
  specWritten: boolean;
  /** Another workflow's session that also ran problem definition (see pipelineAlsoRan). */
  alsoPipeline: boolean;
  skippedLines: number;
}

export interface ReviewSummary {
  total: number;
  pass: number;
  fail: number;
  untested: number;
}

interface ToolUse {
  name?: string;
  input?: { skill?: string; file_path?: string };
}

const WORKFLOW_ORDER: Workflow[] = ["deepen", "grilling", "pipeline", "anthropic-interview", "none"];
const INTERVIEW_RE = /interview me until you could write the spec/i;
// A slash command the user types is logged as user text, not as a Skill tool call.
// /deepen is user-invoked only, so this is its one trace. Names map to workflows below.
const TYPED_COMMAND_RE = /<command-name>\/(deepen|grill-me|grilling|define-the-problem)<\/command-name>/g;
const CORRECTION_RE = /^(no|nope|that's not|that is not|wrong|actually|stop|don't)\b/i;

function contentBlocks(e: TranscriptEvent): Record<string, unknown>[] {
  const c = e.message?.content;
  return Array.isArray(c) ? (c as Record<string, unknown>[]) : [];
}

function toolUses(e: TranscriptEvent): ToolUse[] {
  if (e.type !== "assistant") return [];
  return contentBlocks(e).filter((b) => b?.type === "tool_use") as ToolUse[];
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

/**
 * True when a session classified as another workflow also ran problem definition.
 * Flags /deepen sessions where the pipeline took over too, which would blur the comparison.
 */
export function pipelineAlsoRan(events: TranscriptEvent[]): boolean {
  return classifySession(events) !== "pipeline" && sessionSignals(events).skills.has("define-the-problem");
}

export function classifySession(events: TranscriptEvent[]): Workflow {
  const { skills, interview } = sessionSignals(events);
  if (skills.has("deepen")) return "deepen";
  if (["grilling", "grill-me", "grill-with-docs"].some((s) => skills.has(s))) return "grilling";
  if (skills.has("define-the-problem")) return "pipeline";
  if (interview) return "anthropic-interview";
  return "none";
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
  const m: SessionMetrics = {
    workflow: classifySession(main.events),
    inputFresh: 0,
    inputCached: 0,
    output: 0,
    userTurnsBeforeFirstEdit: null,
    corrections: 0,
    specWritten: false,
    alsoPipeline: pipelineAlsoRan(main.events),
    skippedLines: main.skipped,
  };

  // One API response is written as several assistant lines sharing message.id
  // with identical usage; keep the last line per id so it counts once.
  const usageByKey = new Map<string, Record<string, number | undefined>>();
  let anonymous = 0;
  const addUsage = (e: TranscriptEvent) => {
    const u = e.message?.usage;
    if (e.type !== "assistant" || !u) return;
    usageByKey.set(e.message?.id ?? `anon-${anonymous++}`, u);
  };

  let userTurns = 0;
  for (const e of main.events) {
    addUsage(e);
    const text = userText(e);
    if (text !== null) {
      userTurns++;
      if (CORRECTION_RE.test(text.trimStart().slice(0, 80))) m.corrections++;
    }
    for (const t of toolUses(e)) {
      const isEdit = t.name === "Edit" || t.name === "Write";
      if (isEdit && m.userTurnsBeforeFirstEdit === null) m.userTurnsBeforeFirstEdit = userTurns;
      if (t.name === "Write" && /(^|\/)spec\.md$/i.test(t.input?.file_path ?? "")) m.specWritten = true;
    }
  }

  for (const f of subagentFiles(dir, sessionFile)) {
    const sub = readEvents(f);
    m.skippedLines += sub.skipped;
    sub.events.forEach(addUsage);
  }
  for (const u of usageByKey.values()) {
    m.inputFresh += u.input_tokens ?? 0;
    m.inputCached += (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    m.output += u.output_tokens ?? 0;
  }
  return m;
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

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const fmt = (n: number | null) => (n === null ? "-" : String(Math.round(n * 10) / 10));

export function renderReport(rows: SessionMetrics[], reviews: ReviewSummary[], usageNote: string): string {
  const out: string[] = ["# Workflow stats", "", `Usage snapshot: ${usageNote}`, ""];
  out.push(
    "| workflow | sessions | median fresh input | median cached input | median output | median user turns before first edit | corrections (approx.) | specs written | skipped lines | also ran pipeline |",
    "|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const w of WORKFLOW_ORDER) {
    const g = rows.filter((r) => r.workflow === w);
    if (g.length === 0) continue;
    const turns = g.map((r) => r.userTurnsBeforeFirstEdit).filter((n): n is number => n !== null);
    out.push(
      `| ${w} | ${g.length} | ${fmt(median(g.map((r) => r.inputFresh)))} | ${fmt(median(g.map((r) => r.inputCached)))} | ${fmt(median(g.map((r) => r.output)))} | ${fmt(median(turns))} | ${g.reduce((a, r) => a + r.corrections, 0)} | ${g.filter((r) => r.specWritten).length} | ${g.reduce((a, r) => a + r.skippedLines, 0)} | ${g.filter((r) => r.alsoPipeline).length} |`,
    );
  }
  if (reviews.length > 0) {
    const sum = (k: keyof ReviewSummary) => reviews.reduce((a, r) => a + r[k], 0);
    out.push(
      "",
      "## Deepen reviews",
      "",
      `${reviews.length} review(s): total=${sum("total")} pass=${sum("pass")} fail=${sum("fail")} untested=${sum("untested")}`,
    );
  }
  return out.join("\n") + "\n";
}

function parseArgs(argv: string[]) {
  const a = {
    projects: join(homedir(), ".claude", "projects"),
    since: null as string | null,
    reviews: [] as string[],
    out: join(homedir(), ".claude-workflow-stats"),
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--projects") a.projects = argv[++i];
    else if (flag === "--since") a.since = argv[++i];
    else if (flag === "--out") a.out = argv[++i];
    else if (flag === "--reviews") {
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) a.reviews.push(argv[++i]);
    }
  }
  return a;
}

function findReviewFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...findReviewFiles(p));
    else if (name === "REVIEW.md") found.push(p);
  }
  return found;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const sinceMs = args.since ? Date.parse(args.since) : 0;
  const rows: SessionMetrics[] = [];
  for (const proj of readdirSync(args.projects)) {
    const dir = join(args.projects, proj);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      if (statSync(join(dir, f)).mtimeMs < sinceMs) continue;
      rows.push(sessionMetrics(dir, f));
    }
  }
  const reviews = args.reviews
    .flatMap(findReviewFiles)
    .map((p) => parseReviewSummary(readFileSync(p, "utf8")))
    .filter((r): r is ReviewSummary => r !== null);
  const md = renderReport(rows, reviews, "(paste /usage numbers here)");
  mkdirSync(args.out, { recursive: true });
  const file = join(args.out, `report-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(file, md);
  console.log(file);
}

if (import.meta.main) main();
