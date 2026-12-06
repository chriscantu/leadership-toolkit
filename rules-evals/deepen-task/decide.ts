/**
 * The bake-off decision rule (spec §4, "Decision rule, fixed before any run").
 * `scoreArms` turns per-run grades into per-arm samples; `decide` applies the
 * rule. Regex diagnostics never reach either function (controller ruling R15).
 */
import { BAKEOFF_ARMS, type BakeoffArm } from "./arms.ts";
import { BOOTSTRAP, bootstrapDiffInterval, mean } from "./grade.ts";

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
  reasons[winner].push(tie ? `wins: ${versus} includes 0, so the lower median tokens wins` : `wins: highest mean total; ${versus} excludes 0`);
  return { winner, qualified, reasons };
}
