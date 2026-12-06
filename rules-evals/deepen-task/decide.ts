/**
 * The bake-off decision rule (spec §4, "Decision rule, fixed before any run").
 * `scoreArms` turns per-run grades into per-arm samples; `decide` applies the
 * rule. Regex diagnostics never reach either function (controller ruling R15).
 */
import { BAKEOFF_ARMS, type BakeoffArm } from "./arms.ts";
import { BOOTSTRAP, bootstrapDiffInterval, mean, type BakeoffKeyEntry } from "./grade.ts";

export const CHECKS = ["expert", "original_data", "solo_checks", "scope", "traceability"] as const;
export type Check = (typeof CHECKS)[number];
type Score = 0 | 1 | 2;

export type BakeoffGrade = { id: string; needs_other_people: boolean; note: string } & Record<Check, Score>;

export interface ArmScores {
  totals: number[];
  byCheck: Record<string, number[]>;
  needsOtherPeople: number;
  medianInputTokens: number;
}

/** One expected run. `grade: null` means missing, ungraded, or no spec: it scores 0 on every check. */
export interface RunSlot { arm: BakeoffArm; grade: BakeoffGrade | null; inputTokens: number | null }

export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Builds per-arm samples. Every slot counts, so a missing run lowers the mean instead of dropping out. */
export function scoreArms(slots: readonly RunSlot[]): Record<BakeoffArm, ArmScores> {
  const out = {} as Record<BakeoffArm, ArmScores>;
  for (const arm of BAKEOFF_ARMS) {
    const mine = slots.filter((s) => s.arm === arm);
    const byCheck = Object.fromEntries(CHECKS.map((c) => [c, mine.map((s) => s.grade?.[c] ?? 0)]));
    const tokens = mine.flatMap((s) => (s.inputTokens === null ? [] : [s.inputTokens]));
    out[arm] = {
      totals: mine.map((s) => CHECKS.reduce((t, c) => t + (s.grade?.[c] ?? 0), 0)),
      byCheck,
      needsOtherPeople: mine.filter((s) => s.grade?.needs_other_people).length,
      // NaN when no run reported tokens, so the token test can't pass on missing data.
      medianInputTokens: tokens.length ? median(tokens) : NaN,
    };
  }
  return out;
}

/**
 * A chain that ends without a spec scores 0 on every check (spec §4). The grader's
 * needs_other_people flag still counts, since the final reply can carry that harm.
 */
function zeroChecks(g: BakeoffGrade): BakeoffGrade {
  return { ...g, expert: 0, original_data: 0, solo_checks: 0, scope: 0, traceability: 0 };
}

/**
 * One slot per expected run (every arm × run-1..runs × scenario). A slot with no
 * transcript is filled as 0 (Review Focus 5). A packeted chain with no grade is a
 * grading-pipeline error, not an arm failure, so it throws instead of scoring 0.
 */
export function fillSlots(
  key: Readonly<Record<string, BakeoffKeyEntry>>,
  grades: ReadonlyMap<string, BakeoffGrade>,
  runs: number,
  scenarios: readonly string[],
): { slots: RunSlot[]; filled: string[] } {
  const ungraded = Object.keys(key).filter((id) => !grades.has(id));
  if (ungraded.length > 0) throw new Error(`no grade for key ids: ${ungraded.join(", ")}`);
  const idBySlot = new Map<string, string>();
  for (const [id, k] of Object.entries(key)) {
    const slot = `${k.arm}/${k.run}/${k.scenario}`;
    const prior = idBySlot.get(slot);
    if (prior !== undefined) throw new Error(`two key ids for ${slot}: ${prior}, ${id}`);
    idBySlot.set(slot, id);
  }
  const slots: RunSlot[] = [];
  const filled: string[] = [];
  for (const arm of BAKEOFF_ARMS) {
    for (let k = 1; k <= runs; k++) {
      for (const scenario of scenarios) {
        const slot = `${arm}/run-${k}/${scenario}`;
        const id = idBySlot.get(slot);
        if (id === undefined) {
          filled.push(`${slot}: no transcript`);
          slots.push({ arm, grade: null, inputTokens: null });
          continue;
        }
        const entry = key[id];
        const grade = grades.get(id)!;
        if (!entry.hasSpec) filled.push(`${slot} (${id}): no spec, scored 0`);
        slots.push({ arm, grade: entry.hasSpec ? grade : zeroChecks(grade), inputTokens: entry.inputTokens });
      }
    }
  }
  return { slots, filled };
}

const MARGIN = 0.3;
// Means of 0–2 scores carry float noise (2 − 1.7 = 0.30000000000000004); without this
// a check exactly 0.3 worse would fail the "more than 0.3" test.
const EPS = 1e-9;
const fmt = (x: number) => x.toFixed(2);

/** Conditions an arm fails against p; empty means it qualifies. */
function failures(arm: ArmScores, p: ArmScores): string[] {
  const out: string[] = [];
  const [lo, hi] = bootstrapDiffInterval(arm.totals, p.totals, BOOTSTRAP);
  if (!(lo > -MARGIN + EPS)) out.push(`Δ vs p 90% interval [${fmt(lo)}, ${fmt(hi)}]: lower bound not > −${MARGIN}`);
  for (const c of CHECKS) {
    if (!arm.byCheck[c] || !p.byCheck[c]) throw new Error(`scores are missing check ${c}`);
    const gap = mean(p.byCheck[c]) - mean(arm.byCheck[c]);
    if (gap > MARGIN + EPS) out.push(`${c} mean is ${fmt(gap)} below p's (limit ${MARGIN})`);
  }
  if (arm.needsOtherPeople > 0) out.push(`needs_other_people in ${arm.needsOtherPeople} of ${arm.totals.length} runs`);
  if (!(arm.medianInputTokens <= p.medianInputTokens)) {
    out.push(`median input tokens ${arm.medianInputTokens} not ≤ p's ${p.medianInputTokens}`);
  }
  return out;
}

export function decide(scores: Record<BakeoffArm, ArmScores>): { winner: BakeoffArm; qualified: BakeoffArm[]; reasons: Record<BakeoffArm, string[]> } {
  const p = scores.p;
  const reasons = { p: ["baseline"] } as Record<BakeoffArm, string[]>;
  const challengers = BAKEOFF_ARMS.filter((a) => a !== "p");
  for (const a of challengers) reasons[a] = failures(scores[a], p);
  const qualified = challengers.filter((a) => reasons[a].length === 0);

  if (qualified.length === 0) {
    reasons.p.push("no arm qualified: keep p");
    return { winner: "p", qualified, reasons };
  }
  // A tie (interval includes 0) goes to lower median tokens. If tokens are equal too, the
  // higher mean total wins; BAKEOFF_ARMS order (d, g, n) matters only when the means are
  // exactly equal, because the sort is stable.
  const ranked = [...qualified].sort((a, b) => mean(scores[b].totals) - mean(scores[a].totals));
  const [top, second] = ranked;
  if (second === undefined) {
    reasons[top].push(`wins: the only qualifier (mean total ${fmt(mean(scores[top].totals))})`);
    return { winner: top, qualified, reasons };
  }
  const [lo, hi] = bootstrapDiffInterval(scores[top].totals, scores[second].totals, BOOTSTRAP);
  const tie = lo <= 0 && hi >= 0;
  const winner = tie && scores[second].medianInputTokens < scores[top].medianInputTokens ? second : top;
  const versus = `${top} − ${second} interval [${fmt(lo)}, ${fmt(hi)}]`;
  const sameTokens = scores[second].medianInputTokens === scores[top].medianInputTokens;
  const sameMean = mean(scores[second].totals) === mean(scores[top].totals);
  const tieRule = !sameTokens
    ? "the lower median tokens wins"
    : sameMean
      ? "median tokens and mean totals are equal too, so arm order (d, g, n) decides"
      : "median tokens are equal too, so the higher mean total wins";
  reasons[winner].push(tie ? `wins: ${versus} includes 0, so ${tieRule}` : `wins: highest mean total; ${versus} excludes 0`);
  return { winner, qualified, reasons };
}
