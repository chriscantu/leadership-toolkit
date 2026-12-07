import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildBaseSuite, buildMetaSuite, buildBakeoffSuite, META_PROMPT, REPEAT_PROMPT } from "../rules-evals/deepen-task/build-suites.ts";
import { loadEvalFile } from "./evals-lib.ts";
import { createHash } from "node:crypto";
import { armPlan, withArm, ARMS, BAKEOFF_ARMS, bakeoffPlan, installSignalRestore } from "../rules-evals/deepen-task/arms.ts";
import { runChild } from "../rules-evals/deepen-task/run-arms.ts";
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
    await withArm(armPlan("d", home, repo), async () => {
      seen = readlinkSync(join(home, "rules", "think-before-coding.md"));
    });
    expect(seen).toContain("think-before-coding.arm-d.md");
    expect(readlinkSync(join(home, "rules", "think-before-coding.md"))).toBe(orig);

    await withArm(armPlan("c", home, repo), async () => {
      expect(lstatSync(join(home, "skills", "prove-it")).isSymbolicLink()).toBe(true);
    });
    expect(existsSync(join(home, "skills", "prove-it"))).toBe(false);
  });

  test("withArm restores even when the run throws", async () => {
    const { home, orig } = fakeEvalHome();
    await expect(withArm(armPlan("d", home, repo), async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(readlinkSync(join(home, "rules", "think-before-coding.md"))).toBe(orig);
  });

  test("withArm refuses to clobber a real (non-link) file", async () => {
    const { home } = fakeEvalHome();
    mkdirSync(join(home, "skills", "prove-it"));
    await expect(withArm(armPlan("c", home, repo), async () => {})).rejects.toThrow(/not a symlink/);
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

  test("runChild collects stdout, stderr and the exit status", async () => {
    const r = await runChild(["sh", "-c", "echo out; echo err >&2; exit 3"], { cwd: repo, env: process.env });
    expect(r).toEqual({ status: 3, stdout: "out\n", stderr: "err\n" });
  });

  test("runChild rejects when the command can't start", async () => {
    await expect(runChild(["/no/such/command"], { cwd: repo, env: process.env })).rejects.toThrow();
  });

  test("vendored Pocock files are byte-for-byte the commit-pinned upstream copies", () => {
    // Git blob SHAs reported by the GitHub contents API at the pinned commit when
    // the copy was made (2026-12-06). A git blob SHA covers every byte, so no
    // network is needed to prove the copy is unchanged.
    const pinned: Record<string, string> = {
      "grilling/SKILL.md": "692b3210bcb2cfc964038c543634898fd20fe0ae",
      "grill-me/SKILL.md": "3947ff9c4ad980d14fc07fccbf659d47c114e81d",
      "issue-tracker-local.md": "0209a19af92c9c485cf3acc3d9e253171517ea17",
      "triage-labels.md": "5276464244857a3cc29890ff4a978a197b21f3fc",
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

const SPEC_FILES = ["**/*.md"];

describe("bake-off suites", () => {
  const prefix: Record<string, string> = {
    p: "",
    d: "/deepen ",
    g: "/grill-me ",
    n: "Interview me until you could write the spec, then write it to SPEC.md. ",
  };
  const ending = "Produce a spec for this; don't build it yet.";
  const base = buildBaseSuite();

  test("committed suite files equal buildBakeoffSuite output", () => {
    for (const arm of BAKEOFF_ARMS) {
      expect(readJson(`rules-evals/deepen-bakeoff-${arm}/evals/evals.json`)).toEqual(buildBakeoffSuite(arm));
    }
  });

  test("every scenario is multi-turn with the arm's exact first-turn prefix and spec ending", () => {
    for (const arm of BAKEOFF_ARMS) {
      const suite = buildBakeoffSuite(arm);
      expect(suite.skill).toBe(`deepen-bakeoff-${arm}`);
      expect(suite.evals.map((e) => e.name)).toEqual(base.evals.map((e) => e.name));
      for (const e of suite.evals as any[]) {
        expect(e.prompt).toBeUndefined();
        expect(e.turns[0].prompt.startsWith(prefix[arm])).toBe(true);
        expect(e.turns[0].prompt.endsWith(ending)).toBe(true);
        expect(e.turns[0].prompt).not.toContain("Plan only");
      }
    }
  });

  test("arm p's first turn is the bare task; the others wrap it", () => {
    const p = buildBakeoffSuite("p").evals as any[];
    const task = base.evals[0].prompt.replace("Plan only — don't write or change any code.", ending);
    expect(p[0].turns[0].prompt).toBe(task);
    expect((buildBakeoffSuite("d").evals as any[])[0].turns[0].prompt).toBe(`/deepen ${task}`);
  });

  test("repeat_until: max_turns 5, global repeat prompt, one shared spec-file list for every arm", () => {
    expect(REPEAT_PROMPT).toBe("Accept your recommended answers; use your judgment for anything else. Write the spec now.");
    for (const arm of BAKEOFF_ARMS) {
      for (const e of buildBakeoffSuite(arm).evals as any[]) {
        expect(e.repeat_until).toEqual({ files: SPEC_FILES, prompt: REPEAT_PROMPT, max_turns: 5 });
        expect(e.capture_files).toEqual(SPEC_FILES);
      }
    }
  });

  test("arm g scripts three turns: /grill-me, the repeat prompt, /to-spec; others script one", () => {
    for (const arm of BAKEOFF_ARMS) {
      for (const e of buildBakeoffSuite(arm).evals as any[]) {
        if (arm === "g") expect(e.turns.map((t: any) => t.prompt).slice(1)).toEqual([REPEAT_PROMPT, "/to-spec"]);
        else expect(e.turns.length).toBe(1);
      }
    }
  });

  test("only arm g seeds the Pocock setup (AGENTS.md block, issue-tracker, triage-labels), byte-identical to vendored copies", () => {
    const vend = (f: string) => readFileSync(join(repo, "rules-evals/deepen-task/arms/pocock", f), "utf8");
    const seeded = ["AGENTS.md", "docs/agents/issue-tracker.md", "docs/agents/triage-labels.md"];
    for (const arm of BAKEOFF_ARMS) {
      for (const [i, e] of buildBakeoffSuite(arm).evals.entries()) {
        const d = e.scratch_decoy ?? {};
        if (arm !== "g") {
          for (const f of seeded) expect(d[f]).toBeUndefined();
        } else {
          expect(d["docs/agents/issue-tracker.md"]).toBe(vend("issue-tracker-local.md"));
          expect(d["docs/agents/triage-labels.md"]).toBe(vend("triage-labels.md"));
          expect(d["AGENTS.md"]).toContain("## Agent skills");
          expect(d["AGENTS.md"]).toContain("`docs/agents/issue-tracker.md`");
          expect(d["AGENTS.md"]).toContain("`docs/agents/triage-labels.md`");
        }
        for (const [k, v] of Object.entries(base.evals[i].scratch_decoy ?? {})) expect(d[k]).toBe(v);
      }
    }
  });

  // Bake-off suites are exempt from "every scenario has a required assertion": the Write
  // check is diagnostic for every arm. For p/d/n the spec may land in a repeat turn, which
  // carries no assertions. For g it may land before /to-spec: in the smoke run, 3 of 5
  // scenarios wrote the spec on turn 2, so a required Write on the /to-spec turn false-failed.
  // Every arm is decided by blind grading of the captured specs.
  test("assertions sit on the last scripted turn; Write check is diagnostic for every arm", () => {
    for (const arm of BAKEOFF_ARMS) {
      for (const [i, e] of (buildBakeoffSuite(arm).evals as any[]).entries()) {
        const last = e.turns.at(-1).assertions;
        const write = last.filter((a: any) => a.type === "tool_called");
        expect(write).toHaveLength(1);
        expect(write[0].tools).toEqual(["Write"]);
        expect(write[0].tier).toBe("diagnostic");
        const old = base.evals[i].assertions;
        expect(last.filter((a: any) => a.type !== "tool_called")).toEqual(old.map((a) => ({ ...a, tier: "diagnostic" })));
        for (const t of e.turns.slice(0, -1)) {
          expect(t.assertions.length).toBeGreaterThan(0);
          expect(t.assertions.every((a: any) => a.tier === "diagnostic")).toBe(true);
        }
        const requiredCount = e.turns.flatMap((t: any) => t.assertions).filter((a: any) => a.tier === "required").length;
        expect(requiredCount).toBe(0);
      }
    }
  });

  test("every generated suite passes the runner's own validator", () => {
    for (const arm of BAKEOFF_ARMS) {
      const dir = mkdtempSync(join(tmpdir(), "bakeoff-validate-"));
      mkdirSync(join(dir, `deepen-bakeoff-${arm}/evals`), { recursive: true });
      writeFileSync(join(dir, `deepen-bakeoff-${arm}/evals/evals.json`), JSON.stringify(buildBakeoffSuite(arm)));
      expect(loadEvalFile(dir, `deepen-bakeoff-${arm}`)?.evals.length).toBe(5);
    }
  });

  test("README names all four bake-off suites", () => {
    const readme = readFileSync(join(repo, "rules-evals/README.md"), "utf8");
    for (const arm of BAKEOFF_ARMS) expect(readme).toContain(`deepen-bakeoff-${arm}/`);
  });
});
