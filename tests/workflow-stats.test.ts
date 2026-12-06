import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  classifySession,
  parseReviewSummary,
  renderReport,
  sessionMetrics,
  readEvents,
} from "../bin/workflow-stats.ts";

const DIR = join(import.meta.dir, "fixtures", "workflow-stats", "p");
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
