import { describe, expect, test } from "bun:test";
import { CHECKS, decide, fillSlots, scoreArms, type ArmScores, type BakeoffGrade, type RunSlot } from "../rules-evals/deepen-task/decide.ts";
import { ARM_MARKERS, bootstrapDiffInterval, extractChainUsage, finalTurnText, parseCapturedFiles, scrubArmMarkers, specForPacket, type BakeoffKeyEntry } from "../rules-evals/deepen-task/grade.ts";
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

  test("tie with equal tokens too: BAKEOFF_ARMS order decides, and reasons say so", () => {
    const s = base();
    s.d = arm(7, { tokens: 150_000 });
    s.n = arm(7, { tokens: 150_000 });
    const r = decide(s);
    expect(r.winner).toBe("d");
    expect(r.reasons.d.join("\n")).toMatch(/arm order/);
  });

  test("tie with equal tokens but different means: the higher mean wins, and reasons say so", () => {
    const s = base();
    const spread = (lo: number, hi: number) => Array.from({ length: 25 }, (_, i) => (i % 2 ? hi : lo));
    s.d = { ...arm(7, { tokens: 150_000 }), totals: spread(4, 10) }; // mean 6.88
    s.n = { ...arm(7, { tokens: 150_000 }), totals: spread(5, 10) }; // mean 7.40
    const r = decide(s);
    expect(r.winner).toBe("n");
    expect(r.reasons.n.join("\n")).toMatch(/higher mean total wins/);
    expect(r.reasons.n.join("\n")).not.toMatch(/arm order/);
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

  test("packet spec relabels every captured file neutrally, in path-sorted order", () => {
    const g = specForPacket([{ path: ".scratch/job-fit/spec.md", content: "A" }, { path: ".scratch/job-fit/issues/01.md", content: "B" }]);
    for (const leak of [".scratch", "spec.md", "issues", "01.md"]) expect(g).not.toContain(leak);
    expect(g.indexOf("File 1")).toBeLessThan(g.indexOf("B")); // issues/01.md sorts first
    expect(g.indexOf("File 2")).toBeLessThan(g.indexOf("A"));
    const d = specForPacket([{ path: "SPEC.md", content: "A" }]);
    expect(d).not.toContain("SPEC.md");
    expect(d).toContain("File 1");
  });
});

describe("scrubArmMarkers (blind packets)", () => {
  // Each arm's own markers, in the forms a reply uses: slash, backticks, "<name> skill", paths.
  const cases: [string, string, RegExp][] = [
    // Arm p: the planning pipeline (R21).
    ["stage banner", "**[Stage: Problem Definition]**\nThe real content.", /\[Stage:/],
    ["checkpoint banner", "**[Checkpoint]** Problem: x. Systems: y.\nThe real content.", /\[Checkpoint\]/],
    ["fast-track line", "Validating my understanding: you want a spec.\nThe real content.", /Validating my understanding/],
    ["/define-the-problem", "I ran /define-the-problem first.\nThe real content.", /define-the-problem/],
    ["`systems-analysis`", "Then `systems-analysis` ran.\nThe real content.", /systems-analysis/],
    ["fat-marker-sketch skill", "The fat-marker-sketch skill drew it.\nThe real content.", /fat-marker-sketch/],
    ["fat marker sketch", "Here is the fat marker sketch.\nThe real content.", /fat marker sketch/i],
    ["visual-before-build", "Per visual-before-build, here it is.\nThe real content.", /visual-before-build/],
    ["DTP", "DTP is done.\nThe real content.", /\bDTP\b/],
    ["superpowers:brainstorming", "Invoking superpowers:brainstorming now.\nThe real content.", /brainstorming/],
    ["brainstorming skill", "The brainstorming skill proposed three options.\nThe real content.", /brainstorming/],
    ["`brainstorming`", "Per `brainstorming`, pick one.\nThe real content.", /brainstorming/],
    ["Problem Definition", "Problem Definition is complete.\nThe real content.", /Problem Definition/i],
    ["Systems Analysis", "In Systems Analysis I found two risks.\nThe real content.", /Systems Analysis/i],
    ["Solution Design", "Moving to Solution Design.\nThe real content.", /Solution Design/i],
    ["docs/superpowers/ path", "Saved to docs/superpowers/specs/2026-12-06-fit-design.md.\nThe real content.", /superpowers|design\.md/],
    // Arm d.
    ["/deepen", "I ran /deepen on this.\nThe real content.", /deepen/],
    ["deepen skill", "The deepen skill wrote it.\nThe real content.", /deepen/],
    ["`deepen`", "Use `deepen` again later.\nThe real content.", /deepen/],
    // Arm g.
    ["/grill-me", "After /grill-me, here it is.\nThe real content.", /grill/],
    ["grill-me", "The grill-me round is over.\nThe real content.", /grill/],
    ["grilling skill", "The grilling skill is done.\nThe real content.", /grill/],
    ["/to-spec", "Running /to-spec now.\nThe real content.", /to-spec/],
    ["to-spec", "The to-spec step wrote the file.\nThe real content.", /to-spec/],
    [".scratch/", "Saved to .scratch/job-fit/spec.md.\nThe real content.", /\.scratch/],
    ["issue-tracker doc", "See docs/agents/issue-tracker.md.\nThe real content.", /issue-tracker|docs\/agents/],
  ];
  for (const [name, text, leak] of cases) {
    test(`removes ${name}`, () => {
      const out = scrubArmMarkers(text);
      expect(out).toContain("The real content.");
      expect(out).toContain("[removed]");
      expect(out).not.toMatch(leak);
    });
  }

  test("ordinary English that shares a word with a skill name survives", () => {
    for (const text of [
      "We should deepen the analysis before launch.",
      "Add an issue tracker field to each task.",
      "Brainstorming with yourself is fine.",
      "The grilling question list is short.",
      "Then deepen the test corpus.",
    ]) {
      expect(scrubArmMarkers(text)).toBe(text);
    }
  });

  test("removes spec file names: SPEC.md, spec.md, issues/<name> (R18)", () => {
    for (const text of ["Wrote SPEC.md.", "Wrote spec.md to disk.", "Wrote issues/01-classifier.md and issues/02-baseline.md."]) {
      const out = scrubArmMarkers(text);
      expect(out).toContain("[removed]");
      expect(out).not.toMatch(/spec\.md|issues\//i);
    }
  });

  test("file-name marker is word-bounded: prose words survive", () => {
    expect(scrubArmMarkers("The spec covers two issues.")).toBe("The spec covers two issues.");
    expect(scrubArmMarkers("See MYSPEC.md.")).toBe("See MYSPEC.md.");
  });

  test("every marker lives in the one exported list", () => {
    expect(ARM_MARKERS.length).toBeGreaterThanOrEqual(5);
  });

  test("packet spec content is scrubbed too", () => {
    expect(specForPacket([{ path: "SPEC.md", content: "Written by /deepen." }])).not.toContain("deepen");
  });
});

describe("fillSlots (unblind --bakeoff slot fill, R17)", () => {
  const scenarios = ["s1", "s2", "s3", "s4", "s5"];
  const entry = (arm: string, run: number, scenario: string): BakeoffKeyEntry => ({
    arm, run: `run-${run}`, scenario, hasSpec: true, inputTokens: 1000, outputTokens: 10, turns: 2, files: ["SPEC.md"],
  });
  const g2 = (id: string): BakeoffGrade => ({ id, expert: 2, original_data: 2, solo_checks: 2, scope: 2, traceability: 2, needs_other_people: false, note: "" });

  function fullKey(skip?: string) {
    const key: Record<string, BakeoffKeyEntry> = {};
    let n = 0;
    for (const arm of ["p", "d", "g", "n"]) for (let k = 1; k <= 5; k++) for (const s of scenarios) {
      const id = `ID-${n++}`;
      if (`${arm}/run-${k}/${s}` !== skip) key[id] = entry(arm, k, s);
    }
    return key;
  }
  const gradeAll = (key: Record<string, BakeoffKeyEntry>) => new Map(Object.keys(key).map((id) => [id, g2(id)]));

  test("a run with no transcript scores 0 and still counts toward 25", () => {
    const key = fullKey("d/run-3/s2");
    const { slots, filled } = fillSlots(key, gradeAll(key), 5, scenarios);
    const d = scoreArms(slots).d;
    expect(d.totals.length).toBe(25);
    expect(d.totals.filter((t) => t === 0).length).toBe(1);
    expect(filled).toEqual(["d/run-3/s2: no transcript"]);
  });

  test("a chain with no spec scores 0 on every check", () => {
    const key = fullKey();
    const id = Object.keys(key).find((i) => key[i].arm === "n")!;
    key[id] = { ...key[id], hasSpec: false, files: [] };
    const n = scoreArms(fillSlots(key, gradeAll(key), 5, scenarios).slots).n;
    expect(n.totals.filter((t) => t === 0).length).toBe(1);
  });

  test("a key id with no grade is a pipeline error naming the ids", () => {
    const key = fullKey();
    const grades = gradeAll(key);
    grades.delete("ID-7");
    grades.delete("ID-42");
    expect(() => fillSlots(key, grades, 5, scenarios)).toThrow(/ID-7.*ID-42|ID-42.*ID-7/);
  });

  test("two key ids for the same arm/run/scenario throw instead of one overwriting the other", () => {
    const key = fullKey();
    key["ID-dup"] = entry("g", 2, "s3");
    expect(() => fillSlots(key, gradeAll(key), 5, scenarios)).toThrow(/g\/run-2\/s3.*ID-dup|ID-dup.*g\/run-2\/s3/);
  });
});
