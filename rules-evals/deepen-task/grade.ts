/**
 * Grading helpers for the deepen-task comparison: token usage from transcripts,
 * a seeded shuffle so graders see outputs without arm labels, and, for the
 * bake-off, transcript parsing and a seeded bootstrap interval.
 */

export interface Usage { input: number; output: number }

/** Total input (incl. cache) and output tokens from the stream-json `result` event. */
export function extractUsage(transcript: string): Usage | null {
  for (const line of transcript.split("\n")) {
    if (!line.startsWith("{")) continue;
    let ev: { type?: string; usage?: Record<string, number> };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.type !== "result" || !ev.usage) continue;
    const u = ev.usage;
    const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    return { input, output: u.output_tokens ?? 0 };
  }
  return null;
}

/** Seeded PRNG (mulberry32): returns a function yielding floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic Fisher–Yates shuffle (mulberry32) so the blind order is reproducible from the seed. */
export function blindOrder<T>(items: readonly T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Input and output tokens summed over every turn's `result` event (a bake-off chain has several). */
export function extractChainUsage(transcript: string): Usage | null {
  const turns = transcript.split("\n").flatMap((line) => (line.startsWith("{") ? [extractUsage(line)] : [])).filter((u) => u !== null);
  if (turns.length === 0) return null;
  return { input: turns.reduce((s, u) => s + u.input, 0), output: turns.reduce((s, u) => s + u.output, 0) };
}

export interface CapturedFile { path: string; content: string }

/** One bake-off chain in blind-key.json: what unblind needs, kept away from graders. */
export interface BakeoffKeyEntry {
  arm: string;
  run: string;
  scenario: string;
  hasSpec: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  turns: number;
  /** Real captured paths; packets show only "File 1", "File 2", … */
  files: string[];
}

/**
 * Reads the runner's `## Captured files` section: each file is `### <path>` and
 * a fenced block. The runner makes each fence longer than any backtick run in
 * the file, so a fence may be 3 or more backticks; the block ends at a line
 * holding exactly the same fence.
 */
export function parseCapturedFiles(transcript: string): CapturedFile[] {
  const start = transcript.lastIndexOf("\n## Captured files\n");
  if (start < 0) return [];
  const lines = transcript.slice(start + 1).split("\n").slice(1);
  const files: CapturedFile[] = [];
  let i = 0;
  while (i < lines.length && !lines[i].startsWith("## ")) {
    const path = lines[i].startsWith("### ") ? lines[i].slice(4) : null;
    i++;
    if (path === null) continue;
    while (i < lines.length && lines[i] === "") i++;
    const fence = lines[i]?.match(/^`{3,}$/)?.[0];
    if (!fence) continue;
    const end = lines.indexOf(fence, i + 1);
    const stop = end < 0 ? lines.length : end;
    files.push({ path, content: lines.slice(i + 1, stop).join("\n") });
    i = stop + 1;
  }
  return files;
}

/** Text of the last turn the chain ran (`turns_run: k/…` → `## Turn k final text`). */
export function finalTurnText(transcript: string): string {
  const k = Number(transcript.match(/^turns_run: (\d+)\//m)?.[1] ?? 0);
  if (k < 1) return "(no final text)";
  const head = `\n## Turn ${k} final text\n`;
  const s = transcript.indexOf(head);
  if (s < 0) return "(no final text)";
  const e = transcript.indexOf(`\n## Turn ${k} metadata\n`, s);
  return transcript.slice(s + head.length, e < 0 ? undefined : e).trim();
}

export const NO_SPEC = "(no spec produced)";

// Hyphenated skill names never occur as ordinary English, so any mention is a marker.
const HYPHENATED_SKILLS = "grill-me|grill-with-docs|to-spec|define-the-problem|systems-analysis|fat-marker-sketch";
// One-word skill names are also ordinary words ("deepen the analysis"), so only command or
// skill forms count: /deepen, `deepen`, superpowers:brainstorming, "deepen skill".
const WORD_SKILLS = "deepen|grilling|brainstorming";

/**
 * Text that identifies an arm, replaced by `[removed]` in blind packets. Banner
 * patterns drop the whole line (the planning pipeline's stage and checkpoint
 * banners, its fast-track line); the rest replace a mention. Per arm:
 * P: skill names (define-the-problem, systems-analysis, fat-marker-sketch, brainstorming),
 *    "fat marker sketch", "DTP", the stage names, and docs/superpowers/ paths (R21).
 * D: /deepen in its command or skill forms.
 * G: grill-me, grilling, to-spec, the .scratch/ tracker, and its docs/agents/issue-tracker.md setup.
 * All: spec file names, which differ by arm.
 * Paths go first so a later name pattern can't split one.
 * Not covered: the shape of D's SPEC.md template (see README.md, Bake-off blinding limits).
 */
export const ARM_MARKERS: readonly RegExp[] = [
  /^.*\*\*\[(Stage|Checkpoint)\b[^\]]*\]\*\*.*$/gim,
  /^\s*Validating my understanding:.*$/gim,
  /\.scratch\/\S*/gi,
  /\bdocs\/(superpowers|agents)\/\S*/gi,
  new RegExp(`\`?(\\/|\\b[\\w-]+:)?\\b(${HYPHENATED_SKILLS})\\b\`?( skill)?`, "gi"),
  new RegExp(`\`\\/?(${WORD_SKILLS})\`( skill)?|(\\/|\\b[\\w-]+:)(${WORD_SKILLS})\\b( skill)?|\\b(${WORD_SKILLS}) skill\\b`, "gi"),
  /\bfat[- ]marker[- ]sketch(es)?\b/gi,
  /\b(problem definition|systems analysis|solution design)\b/gi,
  /\bDTP\b/g,
  /\bissue-tracker\b(\.md)?/gi,
  // Spec file names in replies: D/N/P write SPEC.md, G writes spec.md and issues/*.md.
  /\bspec\.md\b|\bissues\/[\w.-]+/gi,
];

export function scrubArmMarkers(text: string): string {
  return ARM_MARKERS.reduce((t, re) => t.replace(re, "[removed]"), text);
}

/**
 * The spec as graders see it: every captured file, scrubbed, under a neutral
 * label in path-sorted order. Real paths differ by arm (G writes `.scratch/<slug>/spec.md`
 * and `issues/*.md`, the others `SPEC.md`), so they stay in the key only.
 */
export function specForPacket(files: readonly CapturedFile[]): string {
  if (files.length === 0) return NO_SPEC;
  return [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f, i) => `#### File ${i + 1}\n\n${fenced(scrubArmMarkers(f.content))}`)
    .join("\n\n");
}

/** Fences markdown so its own headings can't break the packet's structure (same rule as the runner). */
export function fenced(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}markdown\n${text}\n${fence}`;
}

export const BOOTSTRAP = { iters: 10000, seed: 20261206, level: 0.9 } as const;

export const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Percentile bootstrap interval of mean(a) − mean(b): each arm is resampled
 * with replacement, independently, `iters` times from a seeded PRNG.
 */
export function bootstrapDiffInterval(
  a: readonly number[],
  b: readonly number[],
  opts: { iters: number; seed: number; level: number },
): [number, number] {
  if (a.length === 0 || b.length === 0) throw new Error("bootstrapDiffInterval needs non-empty samples");
  const rand = mulberry32(opts.seed);
  const resampleMean = (xs: readonly number[]) => {
    let sum = 0;
    for (let i = 0; i < xs.length; i++) sum += xs[Math.floor(rand() * xs.length)];
    return sum / xs.length;
  };
  const diffs = Array.from({ length: opts.iters }, () => resampleMean(a) - resampleMean(b)).sort((x, y) => x - y);
  const tail = (1 - opts.level) / 2;
  // Floor for the low index and ceil for the high one round outward, so the interval is never narrower than asked.
  const lo = diffs[Math.floor(tail * (opts.iters - 1))];
  const hi = diffs[Math.ceil((1 - tail) * (opts.iters - 1))];
  return [lo, hi];
}
