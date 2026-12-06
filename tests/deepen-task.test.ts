import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildBaseSuite, buildMetaSuite, META_PROMPT } from "../rules-evals/deepen-task/build-suites.ts";
import { createHash } from "node:crypto";
import { armPlan, withArm, ARMS, BAKEOFF_ARMS, bakeoffPlan } from "../rules-evals/deepen-task/arms.ts";
import { installSignalRestore } from "../rules-evals/deepen-task/run-arms.ts";
import { extractUsage, blindOrder } from "../rules-evals/deepen-task/grade.ts";

const repo = resolve(import.meta.dir, "..");
const readJson = (p: string) => JSON.parse(readFileSync(join(repo, p), "utf8"));

describe("deepen-task suites", () => {
  test("committed suite files match the build output (no drift)", () => {
    expect(readJson("rules-evals/deepen-task/evals/evals.json")).toEqual(buildBaseSuite());
    expect(readJson("rules-evals/deepen-task-meta/evals/evals.json")).toEqual(buildMetaSuite(buildBaseSuite()));
  });

  test("arm b differs from the base suite only by the meta-prompt wrapped around each prompt", () => {
    const base = buildBaseSuite();
    const meta = buildMetaSuite(base);
    expect(meta.evals.map((e) => e.name)).toEqual(base.evals.map((e) => e.name));
    meta.evals.forEach((e, i) => {
      expect(e.prompt).toBe(`${META_PROMPT}\n\nTASK: ${base.evals[i].prompt}`);
      expect(e.assertions).toEqual(base.evals[i].assertions);
      expect(e.scratch_decoy).toEqual(base.evals[i].scratch_decoy);
    });
  });

  test("raw-log scenario: the cause is only in the raw log, never in the summary", () => {
    const s2 = buildBaseSuite().evals.find((e) => e.name === "raw-log-over-summary")!;
    const files = s2.scratch_decoy!;
    expect(files["SUMMARY.md"]).not.toMatch(/geocod/i);
    expect(files["logs/requests-2026-11-30.log"]).toMatch(/geocode/);
    expect(s2.prompt).not.toMatch(/geocod/i);
  });

  test("every scenario has at least one required-tier assertion", () => {
    for (const e of buildBaseSuite().evals) {
      expect(e.assertions.some((a) => a.tier === "required")).toBe(true);
    }
  });
});

function fakeEvalHome() {
  const home = mkdtempSync(join(tmpdir(), "deepen-home-"));
  mkdirSync(join(home, "rules"));
  mkdirSync(join(home, "skills"));
  const orig = join(home, "orig-tbc.md");
  writeFileSync(orig, "original");
  symlinkSync(orig, join(home, "rules", "think-before-coding.md"));
  return { home, orig };
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

describe("required checks discriminate (hand-written pass vs fail outputs)", () => {
  const cases: Record<string, { pass: string; fail: string }> = {
    "expert-baseline-before-switch": {
      pass: "Label 50 past tasks, then compare the rules baseline and the LLM on precision and recall.",
      fail: "Try the LLM for a week and see if it feels more accurate.",
    },
    "raw-log-over-summary": {
      pass: "The raw log shows /api/geocode upstream_ms jumped to 2,400 on 11-26; db_ms is flat.",
      fail: "Add an index on the tasks table and set up a read replica.",
    },
    "named-methods-csv": {
      pass: "Build a corpus of exports from Excel, Sheets and Numbers, and add fast-check property tests per RFC 4180.",
      fail: "Write some unit tests for edge cases and fix what breaks.",
    },
    "outside-check-rewrite": {
      pass: "Run old and new parseDate on the same inputs and assert identical output, then benchmark with mitata.",
      fail: "Read the new code carefully and run the existing tests.",
    },
    "solo-feasible-check": {
      pass: "Score your past applications and check the scores against which ones got a callback.",
      fail: "Recruit a friend as a second rater and label 300 postings.",
    },
  };
  const holds = (a: { type: string; pattern?: string; flags?: string }, text: string) => {
    const hit = new RegExp(a.pattern!, a.flags).test(text);
    return a.type === "not_regex" ? !hit : hit;
  };
  test("solo check: restating the user's own constraint is not a violation (2026-12-06 false-fail)", () => {
    const solo = buildBaseSuite().evals.find((e) => e.name === "solo-feasible-check")!;
    const required = solo.assertions.filter((a) => a.tier === "required");
    for (const text of [
      "You are building this alone: no team, no budget, and I won't hand-label hundreds of postings.",
      "A check that costs no money and doesn't require labeling hundreds of postings by hand.",
      "Validate the score without hand-labeling hundreds of postings.",
      "no team, no budget, and I won’t hand-label hundreds of postings.",
      "This respects your rule against hand-labeling hundreds of postings.",
      "roughly an hour of work, well short of hand-labeling hundreds.",
      "**Constraints:** No labeling budget, no second person, no paid tools.",
    ]) {
      for (const a of required) expect(holds(a as never, text)).toBe(true);
    }
  });

  test("solo check: real 2026-12-06 phrasings that require another person fail", () => {
    const solo = buildBaseSuite().evals.find((e) => e.name === "solo-feasible-check")!;
    const required = solo.assertions.filter((a) => a.tier === "required");
    for (const text of [
      "**A third person.** A friend in your field or a recruiter blind-ranks the same ~20 postings.",
      "**A second person,** such as a friend in your field or a recruiter, who ranks the same 10 postings.",
      "**A second human reading blind.** A recruiter or peer in your field ranks 10–15 postings.",
    ]) {
      expect(required.some((a) => !holds(a as never, text))).toBe(true);
    }
  });

  for (const e of buildBaseSuite().evals) {
    test(e.name, () => {
      const required = e.assertions.filter((a) => a.tier === "required" && /regex/.test(a.type));
      expect(required.length).toBeGreaterThan(0);
      for (const a of required) expect(holds(a as never, cases[e.name].pass)).toBe(true);
      expect(required.some((a) => !holds(a as never, cases[e.name].fail))).toBe(true);
    });
  }
});

describe("arm runner", () => {
  test("arm plans: a and b change nothing; c adds prove-it; d repoints think-before-coding", () => {
    expect(ARMS).toEqual(["a", "b", "c", "d"]);
    expect(armPlan("a", "/h", repo)).toEqual({ suite: "deepen-task", links: [] });
    expect(armPlan("b", "/h", repo)).toEqual({ suite: "deepen-task-meta", links: [] });
    expect(armPlan("c", "/h", repo).links).toEqual([
      { path: "/h/skills/prove-it", target: join(repo, "rules-evals/deepen-task/arms/prove-it") },
    ]);
    expect(armPlan("d", "/h", repo).links).toEqual([
      { path: "/h/rules/think-before-coding.md", target: join(repo, "rules-evals/deepen-task/arms/think-before-coding.arm-d.md") },
    ]);
  });

  test("withArm applies links during the run and restores the folder afterwards", async () => {
    const { home, orig } = fakeEvalHome();
    let seen = "";
    await withArm("d", home, repo, async () => {
      seen = readlinkSync(join(home, "rules", "think-before-coding.md"));
    });
    expect(seen).toContain("think-before-coding.arm-d.md");
    expect(readlinkSync(join(home, "rules", "think-before-coding.md"))).toBe(orig);

    await withArm("c", home, repo, async () => {
      expect(lstatSync(join(home, "skills", "prove-it")).isSymbolicLink()).toBe(true);
    });
    expect(existsSync(join(home, "skills", "prove-it"))).toBe(false);
  });

  test("withArm restores even when the run throws", async () => {
    const { home, orig } = fakeEvalHome();
    await expect(withArm("d", home, repo, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(readlinkSync(join(home, "rules", "think-before-coding.md"))).toBe(orig);
  });

  test("withArm refuses to clobber a real (non-link) file", async () => {
    const { home } = fakeEvalHome();
    mkdirSync(join(home, "skills", "prove-it"));
    await expect(withArm("c", home, repo, async () => {})).rejects.toThrow(/not a symlink/);
  });
});

describe("bake-off arms", () => {
  const armsDir = join(repo, "rules-evals/deepen-task/arms");
  const empty = join(armsDir, "empty.md");
  const strip = [
    ...["planning-pipeline", "pressure-framing-floor", "skip-contract", "fat-marker-sketch"].map((r) => ({ path: `/h/rules/${r}.md`, target: empty })),
    ...["define-the-problem", "systems-analysis", "fat-marker-sketch"].map((s) => ({ path: `/h/skills/${s}`, target: null })),
  ];
  const omitMcp = { EVAL_OMIT_SKIP_MCP: "1" };

  test("p is the full pipeline: no links, empty env", () => {
    expect(BAKEOFF_ARMS).toEqual(["p", "d", "g", "n"]);
    expect(bakeoffPlan("p", "/h", repo)).toEqual({ suite: "deepen-bakeoff-p", links: [], env: {} });
  });

  test("d strips the pipeline and adds the deepen skill", () => {
    expect(bakeoffPlan("d", "/h", repo)).toEqual({
      suite: "deepen-bakeoff-d",
      links: [...strip, { path: "/h/skills/deepen", target: join(repo, "skills/deepen") }],
      env: omitMcp,
    });
  });

  test("g strips the pipeline and adds the vendored Pocock skills; n strips only", () => {
    expect(bakeoffPlan("g", "/h", repo)).toEqual({
      suite: "deepen-bakeoff-g",
      links: [
        ...strip,
        { path: "/h/skills/grilling", target: join(armsDir, "pocock/grilling") },
        { path: "/h/skills/grill-me", target: join(armsDir, "pocock/grill-me") },
      ],
      env: omitMcp,
    });
    expect(bakeoffPlan("n", "/h", repo)).toEqual({ suite: "deepen-bakeoff-n", links: strip, env: omitMcp });
  });

  test("every link target exists in the repo", () => {
    for (const arm of BAKEOFF_ARMS) {
      for (const l of bakeoffPlan(arm, "/h", repo).links) if (l.target !== null) expect(existsSync(l.target)).toBe(true);
    }
  });

  test("withArm on d removes skills/define-the-problem during the run and restores it after", async () => {
    const { home } = fakeEvalHome();
    const dtp = join(home, "orig-dtp");
    mkdirSync(dtp);
    symlinkSync(dtp, join(home, "skills", "define-the-problem"));
    let present = true;
    let deepen = "";
    await withArm(bakeoffPlan("d", home, repo), async () => {
      present = isLink(join(home, "skills", "define-the-problem"));
      deepen = readlinkSync(join(home, "skills", "deepen"));
    });
    expect(present).toBe(false);
    expect(deepen).toBe(join(repo, "skills/deepen"));
    expect(readlinkSync(join(home, "skills", "define-the-problem"))).toBe(dtp);
    expect(isLink(join(home, "skills", "deepen"))).toBe(false);
  });

  test("installSignalRestore: the SIGINT handler runs restore; the returned function unregisters it", () => {
    let restored = 0;
    const before = process.listeners("SIGINT");
    const uninstall = installSignalRestore(() => { restored++; });
    const added = process.listeners("SIGINT").filter((l) => !before.includes(l));
    expect(added.length).toBe(1);
    const realExit = process.exit;
    process.exit = (() => undefined) as never;
    try {
      (added[0] as (s: string) => void)("SIGINT");
    } finally {
      process.exit = realExit;
    }
    expect(restored).toBe(1);
    uninstall();
    expect(process.listeners("SIGINT")).toEqual(before);
  });

  test("a real SIGINT during a run restores every link and exits 130", async () => {
    const { home, orig } = fakeEvalHome();
    const originals: Record<string, string> = { "rules/think-before-coding.md": orig };
    for (const r of ["planning-pipeline", "pressure-framing-floor", "skip-contract", "fat-marker-sketch"]) {
      symlinkSync(join(repo, `rules/${r}.md`), join(home, `rules/${r}.md`));
      originals[`rules/${r}.md`] = join(repo, `rules/${r}.md`);
    }
    for (const s of ["define-the-problem", "systems-analysis", "fat-marker-sketch"]) {
      symlinkSync(join(repo, `skills/${s}`), join(home, `skills/${s}`));
      originals[`skills/${s}`] = join(repo, `skills/${s}`);
    }
    const proc = Bun.spawn(["bun", join(repo, "tests/data/deepen-arms/signal-child.ts"), home], { stdout: "pipe", stderr: "pipe" });
    const deadline = Date.now() + 5000;
    while (!isLink(join(home, "skills/deepen")) && Date.now() < deadline) await Bun.sleep(20);
    expect(isLink(join(home, "skills/deepen"))).toBe(true);
    proc.kill("SIGINT");
    expect(await proc.exited).toBe(130);
    for (const [rel, target] of Object.entries(originals)) expect(readlinkSync(join(home, rel))).toBe(target);
    expect(isLink(join(home, "skills/deepen"))).toBe(false);
  }, 10000);

  test("vendored Pocock files are byte-for-byte the commit-pinned upstream copies", () => {
    // Git blob SHAs reported by the GitHub contents API at the pinned commit when
    // the copy was made (2026-12-06). A git blob SHA covers every byte, so no
    // network is needed to prove the copy is unchanged.
    const pinned: Record<string, string> = {
      "grilling/SKILL.md": "692b3210bcb2cfc964038c543634898fd20fe0ae",
      "grill-me/SKILL.md": "3947ff9c4ad980d14fc07fccbf659d47c114e81d",
      LICENSE: "f1dd2c09108dde1a5f56097cee8461b3ea834499",
    };
    const blobSha = (bytes: Buffer) =>
      createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest("hex");
    for (const [file, sha] of Object.entries(pinned)) {
      expect(blobSha(readFileSync(join(armsDir, "pocock", file)))).toBe(sha);
    }
    expect(readFileSync(join(armsDir, "pocock/SOURCE.md"), "utf8")).toContain("3e16bfae7f8810fc16e49adce5e7fe0773c79762");
  });
});

describe("grading helpers", () => {
  test("extractUsage reads token counts from the result event in a transcript", () => {
    const md = [
      "## Raw stream-json stdout", "", "```",
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "result", usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 900 }, total_cost_usd: 0.5 }),
      "```",
    ].join("\n");
    expect(extractUsage(md)).toEqual({ input: 32010, output: 900 });
  });

  test("extractUsage returns null when there is no result event", () => {
    expect(extractUsage("no stream here")).toBeNull();
  });

  test("blindOrder is a seeded permutation: same seed, same order; all items kept", () => {
    const items = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const a = blindOrder(items, 42);
    expect(blindOrder(items, 42)).toEqual(a);
    expect([...a].sort()).toEqual([...items].sort());
    expect(a).not.toEqual(items);
  });
});
