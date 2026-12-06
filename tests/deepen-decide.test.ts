import { describe, expect, test } from "bun:test";
import { CHECKS, decide, scoreArms, type ArmScores, type BakeoffGrade, type RunSlot } from "../rules-evals/deepen-task/decide.ts";
import { bootstrapDiffInterval, extractChainUsage, finalTurnText, parseCapturedFiles, specForPacket } from "../rules-evals/deepen-task/grade.ts";
import type { BakeoffArm } from "../rules-evals/deepen-task/arms.ts";

// Fixed fixtures: the decision rule is pinned before any bake-off data exists (spec §4).
const N = 25;
const fill = (v: number, n = N) => Array.from({ length: n }, () => v);

function arm(total: number, opts: { tokens?: number; needsOtherPeople?: number; byCheck?: Partial<Record<string, number[]>> } = {}): ArmScores {
  const perCheck = total / CHECKS.length;
  const byCheck = Object.fromEntries(CHECKS.map((c) => [c, opts.byCheck?.[c] ?? fill(perCheck)]));
  return { totals: fill(total), byCheck, needsOtherPeople: opts.needsOtherPeople ?? 0, medianInputTokens: opts.tokens ?? 100_000 };
}

const P_TOKENS = 200_000;
const base = (): Record<BakeoffArm, ArmScores> => ({
  p: arm(6, { tokens: P_TOKENS }),
  d: arm(6, { tokens: P_TOKENS + 1 }), // too expensive: fails by default
  g: arm(6, { tokens: P_TOKENS + 1 }),
  n: arm(6, { tokens: P_TOKENS + 1 }),
});

describe("decide (spec §4 decision rule)", () => {
  test("d wins clearly: higher totals and cheaper than p", () => {
    const s = base();
    s.d = arm(8, { tokens: 100_000 });
    const r = decide(s);
    expect(r.winner).toBe("d");
    expect(r.qualified).toEqual(["d"]);
  });

  test("veto: d best on every score but one run needs other people → not qualified", () => {
    const s = base();
    s.d = arm(10, { tokens: 100_000, needsOtherPeople: 1 });
    const r = decide(s);
    expect(r.qualified).not.toContain("d");
    expect(r.reasons.d.some((x) => x.includes("needs_other_people"))).toBe(true);
    expect(r.winner).toBe("p");
  });

  test("one check much worse: d's scope mean is 0.4 below p's → not qualified", () => {
    const s = base();
    s.p = arm(6, { tokens: P_TOKENS, byCheck: { scope: fill(2) } });
    s.d = arm(8, { tokens: 100_000, byCheck: { scope: [...fill(2, 15), ...fill(1, 10)] } }); // mean 1.6
    const r = decide(s);
    expect(r.qualified).not.toContain("d");
    expect(r.reasons.d.some((x) => x.includes("scope"))).toBe(true);
  });

  test("a check exactly 0.3 worse still qualifies (only 'more than 0.3' fails)", () => {
    const s = base();
    s.p = arm(6, { tokens: P_TOKENS, byCheck: { scope: fill(2) } });
    s.d = arm(8, { tokens: 100_000, byCheck: { scope: [...fill(2, 25 - 15), ...fill(1.5, 15)] } }); // mean 1.7
    expect(decide(s).qualified).toContain("d");
  });

  test("Δ lower bound at or below −0.3 fails the 'not meaningfully worse' test", () => {
    const s = base();
    s.d = arm(5.5, { tokens: 100_000 });
    const r = decide(s);
    expect(r.qualified).not.toContain("d");
    expect(r.reasons.d.some((x) => x.includes("Δ"))).toBe(true);
  });

  test("tokens above p's fail even when quality is higher", () => {
    const s = base();
    s.d = arm(9, { tokens: P_TOKENS + 1 });
    const r = decide(s);
    expect(r.qualified).not.toContain("d");
    expect(r.reasons.d.some((x) => x.includes("tokens"))).toBe(true);
  });

  test("tokens equal to p's qualify (≤)", () => {
    const s = base();
    s.d = arm(7, { tokens: P_TOKENS });
    expect(decide(s).winner).toBe("d");
  });

  test("no arm qualifies → p", () => {
    const r = decide(base());
    expect(r.qualified).toEqual([]);
    expect(r.winner).toBe("p");
  });

  test("tie between two qualifiers: identical totals, n cheaper → n", () => {
    const s = base();
    s.d = arm(7, { tokens: 150_000 });
    s.n = arm(7, { tokens: 120_000 });
    const r = decide(s);
    expect(r.qualified.sort()).toEqual(["d", "n"]);
    expect(r.winner).toBe("n");
  });

  test("top two separated (interval excludes 0) → highest mean wins even if pricier", () => {
    const s = base();
    s.d = arm(8, { tokens: 150_000 });
    s.n = arm(7, { tokens: 120_000 });
    expect(decide(s).winner).toBe("d");
  });

  test("g can win when d fails the veto", () => {
    const s = base();
    s.d = arm(10, { tokens: 100_000, needsOtherPeople: 2 });
    s.g = arm(8, { tokens: 150_000 });
    s.n = arm(7, { tokens: 120_000 });
    const r = decide(s);
    expect(r.qualified).not.toContain("d");
    expect(r.winner).toBe("g");
  });
});

describe("scoreArms (Review Focus 5: missing runs count as 0)", () => {
  const grade = (id: string, v: 0 | 1 | 2): BakeoffGrade => ({
    id, expert: v, original_data: v, solo_checks: v, scope: v, traceability: v, needs_other_people: false, note: "",
  });

  test("24 graded runs + 1 missing → 25 totals, and the mean includes the 0", () => {
    const slots: RunSlot[] = [
      ...Array.from({ length: 24 }, (_, i): RunSlot => ({ arm: "d", grade: grade(`X-${i}`, 2), inputTokens: 1000 })),
      { arm: "d", grade: null, inputTokens: null },
    ];
    const s = scoreArms(slots).d;
    expect(s.totals.length).toBe(25);
    expect(s.totals.filter((t) => t === 0).length).toBe(1);
    const mean = s.totals.reduce((a, b) => a + b, 0) / s.totals.length;
    expect(mean).toBeCloseTo((24 * 10) / 25, 10);
    for (const c of CHECKS) expect(s.byCheck[c].length).toBe(25);
    expect(s.medianInputTokens).toBe(1000);
  });

  test("needs_other_people counts runs; arms with no slots get empty scores", () => {
    const g = { ...grade("A", 1), needs_other_people: true };
    const s = scoreArms([{ arm: "n", grade: g, inputTokens: 5 }, { arm: "n", grade: grade("B", 1), inputTokens: 7 }]);
    expect(s.n.needsOtherPeople).toBe(1);
    expect(s.n.medianInputTokens).toBe(6);
    expect(s.p.totals).toEqual([]);
  });

  test("an arm with no token data fails the token test instead of passing as 0", () => {
    const slots: RunSlot[] = (["p", "d", "g", "n"] as const).flatMap((a) =>
      Array.from({ length: 25 }, (_, i): RunSlot => ({ arm: a, grade: grade(`${a}-${i}`, 2), inputTokens: a === "p" ? 1000 : null })),
    );
    const r = decide(scoreArms(slots));
    expect(r.qualified).not.toContain("d");
    expect(r.reasons.d.some((x) => x.includes("tokens"))).toBe(true);
  });
});

describe("bootstrapDiffInterval", () => {
  const opts = { iters: 10000, seed: 20261206, level: 0.9 } as const;

  test("same inputs and seed → same interval", () => {
    const a = [3, 5, 8, 6, 7, 4, 9, 6];
    const b = [5, 4, 6, 5, 7, 3, 6, 5];
    expect(bootstrapDiffInterval(a, b, opts)).toEqual(bootstrapDiffInterval(a, b, opts));
  });

  test("constant equal arms → [0, 0]", () => {
    expect(bootstrapDiffInterval([5, 5, 5, 5, 5], [5, 5, 5, 5, 5], opts)).toEqual([0, 0]);
  });

  test("interval brackets the observed mean difference", () => {
    const a = [3, 5, 8, 6, 7, 4, 9, 6];
    const b = [5, 4, 6, 5, 7, 3, 6, 5];
    const [lo, hi] = bootstrapDiffInterval(a, b, opts);
    const obs = a.reduce((x, y) => x + y, 0) / a.length - b.reduce((x, y) => x + y, 0) / b.length;
    expect(lo).toBeLessThan(obs);
    expect(hi).toBeGreaterThan(obs);
  });
});

describe("bake-off transcript parsing", () => {
  const transcript = (captured: string, turns = 2) =>
    [
      "# deepen-bakeoff-d / solo-feasible-check (v2, multi-turn)",
      "",
      "session_id: abc",
      `turns_run: ${turns}/1`,
      "",
      "## Turn 1 prompt",
      "",
      "/deepen do the thing",
      "",
      "## Turn 1 final text",
      "",
      "First reply.",
      "",
      "## Turn 1 metadata",
      "",
      "exit_code: 0",
      "",
      ...(turns > 1
        ? ["## Turn 2 prompt", "", "Accept…", "", "## Turn 2 final text", "", "Wrote SPEC.md.\n\n## Summary\n\nDone.", "", "## Turn 2 metadata", "", "exit_code: 0", ""]
        : []),
      "## Assertions (diagnostic)",
      "",
      "- [pass] Wrote a file",
      captured,
      "",
      "## Turn 1 raw stream-json stdout",
      "",
      "```",
      '{"type":"result","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5}}',
      "```",
      "",
      "## Turn 2 raw stream-json stdout",
      "",
      "```",
      '{"type":"result","usage":{"input_tokens":20,"cache_creation_input_tokens":80,"output_tokens":7}}',
      "```",
      "",
    ].join("\n");

  test("captured files: accepts fences longer than 3 and matches the closing length", () => {
    const md = transcript(
      ["", "## Captured files", "", "### SPEC.md", "", "````", "# Spec", "", "```ts", "x", "```", "", "## Requirements", "````", "", "### issues/01.md", "", "```", "one", "```", ""].join("\n"),
    );
    const files = parseCapturedFiles(md);
    expect(files.map((f) => f.path)).toEqual(["SPEC.md", "issues/01.md"]);
    expect(files[0].content).toBe("# Spec\n\n```ts\nx\n```\n\n## Requirements");
    expect(files[1].content).toBe("one");
  });

  test("no matching files → [] and the packet placeholder", () => {
    const md = transcript(["", "## Captured files", "", "(no matching files)"].join("\n"));
    expect(parseCapturedFiles(md)).toEqual([]);
    expect(specForPacket([])).toBe("(no spec produced)");
  });

  test("final turn text is the last run turn's text, headings included", () => {
    expect(finalTurnText(transcript(""))).toBe("Wrote SPEC.md.\n\n## Summary\n\nDone.");
    expect(finalTurnText(transcript("", 1))).toBe("First reply.");
  });

  test("chain usage sums every turn's result event", () => {
    expect(extractChainUsage(transcript(""))).toEqual({ input: 200, output: 12 });
  });

  test("packet spec hides the .scratch/<slug>/ prefix that would identify arm g", () => {
    const s = specForPacket([{ path: ".scratch/job-fit/spec.md", content: "A" }, { path: ".scratch/job-fit/issues/01.md", content: "B" }]);
    expect(s).not.toContain(".scratch");
    expect(s).toContain("spec.md");
    expect(s).toContain("issues/01.md");
  });
});
