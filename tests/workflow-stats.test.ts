import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifySession,
  parseReviewSummary,
  pipelineAlsoRan,
  renderReport,
  sessionMetrics,
  readEvents,
} from "../bin/workflow-stats.ts";

const DIR = join(import.meta.dir, "data", "workflow-stats", "p");
const events = (name: string) => readEvents(join(DIR, name)).events;

describe("classifySession", () => {
  test.each([
    ["session-deepen.jsonl", "deepen"],
    ["session-grilling.jsonl", "grilling"],
    ["session-pipeline.jsonl", "pipeline"],
    ["session-interview.jsonl", "anthropic-interview"],
    ["session-none.jsonl", "none"],
    ["session-both.jsonl", "deepen"],
  ])("%s -> %s", (file, want) => {
    expect(classifySession(events(file))).toBe(want as never);
  });

  // A user-typed slash command is logged as user text, not as a Skill tool call.
  const typed = (name: string) => [
    { type: "user", message: { role: "user", content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>x</command-args>` } },
  ];
  test.each([
    ["deepen", "deepen"],
    ["grill-me", "grilling"],
    ["grilling", "grilling"],
    ["define-the-problem", "pipeline"],
  ])("typed /%s -> %s", (name, want) => {
    expect(classifySession(typed(name))).toBe(want as never);
  });

  test("typed command in a text-block user message is found too", () => {
    const e = { type: "user", message: { role: "user", content: [{ type: "text", text: "<command-name>/deepen</command-name>" }] } };
    expect(classifySession([e])).toBe("deepen");
  });

  test("an unrelated typed command, or the name in plain prose, does not classify", () => {
    expect(classifySession(typed("deepen-other"))).toBe("none");
    expect(classifySession([{ type: "user", message: { role: "user", content: "can you deepen this?" } }])).toBe("none");
  });
});

describe("alsoPipeline (another workflow's session that also ran problem definition)", () => {
  test.each([
    ["session-both.jsonl", true],
    ["session-deepen.jsonl", false],
    ["session-pipeline.jsonl", false], // the pipeline is this session's own workflow, not an overlap
    ["session-none.jsonl", false],
  ])("%s -> %s", (file, want) => {
    expect(sessionMetrics(DIR, file).alsoPipeline).toBe(want);
  });

  test("a typed /define-the-problem inside a /deepen session counts as overlap", () => {
    const typed = (name: string) => ({
      type: "user",
      message: { role: "user", content: `<command-name>/${name}</command-name>` },
    });
    expect(pipelineAlsoRan([typed("deepen"), typed("define-the-problem")])).toBe(true);
    expect(pipelineAlsoRan([typed("deepen")])).toBe(false);
  });

  test("the report shows the overlap count per workflow", () => {
    const rows = ["session-both.jsonl", "session-deepen.jsonl"].map((f) => sessionMetrics(DIR, f));
    const report = renderReport(rows, [], "n/a");
    expect(report).toContain("also ran pipeline");
    expect(report).toMatch(/\| deepen \| 2 \|.*\| 1 \|$/m);
  });
});

describe("sessionMetrics", () => {
  test("sums tokens, including subagent transcripts, as one session", () => {
    const m = sessionMetrics(DIR, "session-deepen.jsonl");
    expect(m.workflow).toBe("deepen");
    expect(m.inputFresh).toBe(100 + 10 + 7);
    expect(m.inputCached).toBe(1000 + 200 + 20 + 30 + 8 + 9);
    expect(m.output).toBe(50 + 5 + 10);
    expect(m.corrections).toBe(1);
    expect(m.specWritten).toBe(true);
    expect(m.userTurnsBeforeFirstEdit).toBe(3);
  });

  test("harness-injected isMeta messages are not user turns or corrections", () => {
    const meta = { type: "user", isMeta: true, message: { role: "user", content: "No: injected skill body" } };
    const human = { type: "user", message: { role: "user", content: "go" } };
    const write = { type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "/x/a.ts" } }] } };
    const dir = mkdtempSync(join(tmpdir(), "wf-meta-"));
    try {
      writeFileSync(join(dir, "s.jsonl"), [meta, human, write].map((e) => JSON.stringify(e)).join("\n"));
      const m = sessionMetrics(dir, "s.jsonl");
      expect(m.userTurnsBeforeFirstEdit).toBe(1);
      expect(m.corrections).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a lowercase spec.md counts as a written spec", () => {
    const write = { type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "/x/.scratch/a/spec.md" } }] } };
    const dir = mkdtempSync(join(tmpdir(), "wf-spec-"));
    try {
      writeFileSync(join(dir, "s.jsonl"), JSON.stringify(write));
      expect(sessionMetrics(dir, "s.jsonl").specWritten).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("counts user turns before first Edit", () => {
    expect(sessionMetrics(DIR, "session-edit.jsonl").userTurnsBeforeFirstEdit).toBe(2);
  });

  test("userTurnsBeforeFirstEdit is null with no edits", () => {
    const m = sessionMetrics(DIR, "session-none.jsonl");
    expect(m.userTurnsBeforeFirstEdit).toBeNull();
    expect(m.specWritten).toBe(false);
  });

  test("counts usage once per message.id", () => {
    const m = sessionMetrics(DIR, "session-dupes.jsonl");
    expect(m.inputFresh).toBe(11);
    expect(m.inputCached).toBe(55);
    expect(m.output).toBe(44);
  });

  test("skips a cut-off final line and keeps correct totals", () => {
    const m = sessionMetrics(DIR, "session-truncated.jsonl");
    expect(m.skippedLines).toBe(1);
    expect(m.inputFresh).toBe(5);
    expect(m.inputCached).toBe(13);
    expect(m.output).toBe(8);
  });
});

describe("parseReviewSummary", () => {
  test("parses the summary line", () => {
    expect(
      parseReviewSummary("x\n<!-- deepen-review: total=12 pass=10 fail=1 untested=1 -->\n"),
    ).toEqual({ total: 12, pass: 10, fail: 1, untested: 1 });
  });
  test("null when missing", () => {
    expect(parseReviewSummary("nothing here")).toBeNull();
  });
  test("null when malformed", () => {
    expect(
      parseReviewSummary("<!-- deepen-review: total=x pass=1 fail=0 untested=0 -->"),
    ).toBeNull();
  });
});

describe("renderReport", () => {
  test("has one row per workflow and leaks no user text", () => {
    const rows = ["session-deepen.jsonl", "session-none.jsonl"].map((f) =>
      sessionMetrics(DIR, f),
    );
    const md = renderReport(rows, [{ total: 2, pass: 1, fail: 1, untested: 0 }], "usage: n/a");
    expect(md).toContain("corrections (approx.)");
    expect(md).toContain("| deepen |");
    expect(md).toContain("| none |");
    expect(md).toContain("usage: n/a");
    expect(md).not.toContain("ZZ-PRIVATE-ZZ");
  });
});
