/**
 * Grading helpers for the deepen-task comparison: token usage from transcripts,
 * and a seeded shuffle so graders see outputs without arm labels.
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

/** Deterministic Fisher–Yates shuffle (mulberry32) so the blind order is reproducible from the seed. */
export function blindOrder<T>(items: readonly T[], seed: number): T[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
