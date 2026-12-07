/**
 * Reading runner transcripts and grade files, and writing blind packets: the
 * file I/O shared by summarize.ts / summarize-bakeoff.ts and unblind.ts / unblind-bakeoff.ts.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mean, median } from "../../lib/stats.ts";
import { blindOrder } from "./grade.ts";

/** Seed for the blind shuffle; each scenario adds its index so packets are shuffled independently. */
export const DEFAULT_SEED = 20261206;

export interface AssertionResult { ok: boolean; description: string }

/** Text between the `start` heading and the next `end` marker; "" when `start` is absent. */
export function section(md: string, start: string, end: string): string {
  const s = md.indexOf(start);
  const e = md.indexOf(end, s + start.length);
  return s < 0 ? "" : md.slice(s + start.length, e < 0 ? undefined : e).trim();
}

/** The runner's final text sometimes repeats the whole reply twice; keep one copy. */
export function dedupeRepeatedReply(text: string): string {
  for (const cut of [Math.floor(text.length / 2), Math.ceil(text.length / 2)]) {
    const first = text.slice(0, cut).trim();
    if (first.length > 0 && text.slice(cut).trim() === first) return first;
  }
  return text;
}

/** `- [pass] …` / `- [fail] …` lines from one of the runner's Assertions sections. */
export function assertionResults(md: string, tier: "required" | "diagnostic"): AssertionResult[] {
  return section(md, `## Assertions (${tier})`, "\n## ")
    .split("\n")
    .filter((l) => /^- \[(pass|fail)\]/.test(l))
    .map((l) => ({ ok: l.startsWith("- [pass]"), description: l.replace(/^- \[(pass|fail)\] /, "").split(" — ")[0] }));
}

/**
 * Writes one blind packet per scenario to `blindDir/<scenario>.md`: entries in
 * seeded random order under neutral ids (`SOL-01`, …), with no arm labels.
 * Returns the id → item key, which must be stored outside `blindDir`.
 */
export function writeBlindPackets<T extends { scenario: string }>(
  blindDir: string,
  items: readonly T[],
  opts: { seed: number; intro: string; render: (item: T) => string },
): Record<string, T> {
  mkdirSync(blindDir, { recursive: true });
  const scenarios = [...new Set(items.map((i) => i.scenario))].sort();
  const key: Record<string, T> = {};
  scenarios.forEach((s, index) => {
    const shuffled = blindOrder(items.filter((i) => i.scenario === s), opts.seed + index);
    const entries = shuffled.map((item, n) => {
      const id = `${s.slice(0, 3).toUpperCase()}-${String(n + 1).padStart(2, "0")}`;
      key[id] = item;
      return `## ${id}\n\n${opts.render(item)}\n`;
    });
    writeFileSync(join(blindDir, `${s}.md`), `# Blind packet: ${s}\n\n${opts.intro}${entries.join("\n---\n\n")}`);
  });
  return key;
}

/** Every grade in `root/grades/*.json`. Throws on an id the key doesn't know or an id graded twice. */
export function readGrades<G extends { id: string }>(root: string, key: Readonly<Record<string, unknown>>): G[] {
  const gradesDir = join(root, "grades");
  const grades = readdirSync(gradesDir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(readFileSync(join(gradesDir, f), "utf8")) as G[]);
  const seen = new Set<string>();
  for (const g of grades) {
    if (!(g.id in key)) throw new Error(`grade id ${g.id} not in key`);
    if (seen.has(g.id)) throw new Error(`grade id ${g.id} graded twice`);
    seen.add(g.id);
  }
  return grades;
}

/** Mean to two decimals for the printed tables; "–" when there is nothing to average. */
export function formatMean(xs: readonly number[]): string {
  return xs.length === 0 ? "–" : mean(xs).toFixed(2);
}

/** Median for the printed tables; "–" when there is no data. */
export function formatMedian(xs: readonly number[]): string {
  return xs.length === 0 ? "–" : String(median(xs));
}
