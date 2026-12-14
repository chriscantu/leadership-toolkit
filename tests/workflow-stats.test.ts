import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifySession,
  parseReviewSummary,
  parseSince,
  renderReport,
  sessionMetrics,
  readEvents,
  type SessionMetrics,
  type TranscriptEvent,
} from "../bin/workflow-stats.ts";

const DIR = join(import.meta.dir, "data", "workflow-stats", "p");
const events = (name: string) => readEvents(join(DIR, name)).events;

const human = (content: string): TranscriptEvent => ({ type: "user", message: { role: "user", content } });
const typed = (name: string) => human(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>x</command-args>`);
const write = (file_path: string, content = ""): TranscriptEvent => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", name: "Write", input: { file_path, content } }] },
});

/** Writes `main` (and optional subagent transcripts) to a temp project folder and returns its metrics. */
function metricsFor(main: TranscriptEvent[], subagents: TranscriptEvent[][] = []): SessionMetrics {
  const dir = mkdtempSync(join(tmpdir(), "wf-"));
  const jsonl = (es: TranscriptEvent[]) => es.map((e) => JSON.stringify(e)).join("\n");
  try {
    writeFileSync(join(dir, "s.jsonl"), jsonl(main));
    if (subagents.length > 0) {
      const subDir = join(dir, "s", "subagents");
      mkdirSync(subDir, { recursive: true });
      subagents.forEach((es, i) => writeFileSync(join(subDir, `${i}.jsonl`), jsonl(es)));
    }
    return sessionMetrics(dir, "s.jsonl");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("classifySession", () => {
  test.each([
    ["session-deepen.jsonl", "deepen"],
    ["session-grilling.jsonl", "grilling"],
    ["session-pipeline.jsonl", "pipeline"],
    ["session-interview.jsonl", "anthropic-interview"],
    ["session-none.jsonl", "none"],
    ["session-both.jsonl", "deepen"],
  ])("%s -> %s", (file, want) => {
    expect(classifySession(events(file)).workflow).toBe(want as never);
  });

  // A user-typed slash command is logged as user text, not as a Skill tool call.
  test.each([
    ["deepen", "deepen"],
    ["grill-me", "grilling"],
    ["grilling", "grilling"],
    ["define-the-problem", "pipeline"],
  ])("typed /%s -> %s", (name, want) => {
    expect(classifySession([typed(name)]).workflow).toBe(want as never);
  });

  test("typed command in a text-block user message is found too", () => {
    const e = { type: "user", message: { role: "user", content: [{ type: "text", text: "<command-name>/deepen</command-name>" }] } };
    expect(classifySession([e]).workflow).toBe("deepen");
  });

  test("an unrelated typed command, or the name in plain prose, does not classify", () => {
    expect(classifySession([typed("deepen-other")]).workflow).toBe("none");
    expect(classifySession([human("can you deepen this?")]).workflow).toBe("none");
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
    expect(classifySession([typed("deepen"), typed("define-the-problem")]).alsoPipeline).toBe(true);
    expect(classifySession([typed("deepen")]).alsoPipeline).toBe(false);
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
    expect(m.userTurnsBeforeSpec).toBe(3);
  });

  test("harness-injected isMeta messages are not user turns or corrections", () => {
    const meta = { type: "user", isMeta: true, message: { role: "user", content: "No: injected skill body" } };
    const m = metricsFor([meta, human("go"), write("/x/SPEC.md")]);
    expect(m.userTurnsBeforeSpec).toBe(1);
    expect(m.corrections).toBe(0);
  });

  // Each workflow writes its spec somewhere else; all must count, or the comparison is biased.
  test.each([
    ["/deepen and the interview prompt", "/x/SPEC.md"],
    ["grilling", "/x/.scratch/a/spec.md"],
    ["the pipeline", "/x/docs/superpowers/specs/2026-12-06-thing-design.md"],
  ])("a spec written by %s counts", (_, path) => {
    expect(metricsFor([human("a"), write(path)]).specWritten).toBe(true);
  });

  test("other docs under docs/superpowers are not specs", () => {
    const m = metricsFor([human("a"), write("/x/docs/superpowers/plans/2026-12-06-thing.md")]);
    expect(m.specWritten).toBe(false);
  });

  test("user turns are counted up to the spec, not up to the first edit of any file", () => {
    const m = metricsFor([human("a"), write("/x/MEMORY.md"), human("b"), write("/x/SPEC.md")]);
    expect(m.userTurnsBeforeSpec).toBe(2);
  });

  test("userTurnsBeforeSpec is null when no spec was written", () => {
    expect(sessionMetrics(DIR, "session-edit.jsonl").userTurnsBeforeSpec).toBeNull();
    const m = sessionMetrics(DIR, "session-none.jsonl");
    expect(m.userTurnsBeforeSpec).toBeNull();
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

  test("startedAt is the first event's timestamp, or null when none has one", () => {
    expect(sessionMetrics(DIR, "session-deepen.jsonl").startedAt).toBe(Date.parse("2026-12-01T10:00:01.000Z"));
    expect(sessionMetrics(DIR, "session-none.jsonl").startedAt).toBeNull();
  });

  test("an unparseable timestamp gives null, so the file-time fallback applies", () => {
    expect(metricsFor([{ ...human("a"), timestamp: "garbage" }]).startedAt).toBeNull();
  });
});

describe("review results come from the session's deepen review write", () => {
  const summary = "<!-- deepen-review: total=4 pass=3 fail=1 untested=0 -->\n| R1 | PASS |";

  test("a SPEC-REVIEW.md written in the main transcript is read", () => {
    const m = metricsFor([typed("deepen"), write("/x/SPEC-REVIEW.md", summary)]);
    expect(m.review).toEqual({ total: 4, pass: 3, fail: 1, untested: 0 });
  });

  test("a SPEC-REVIEW.md written by the review subagent is read", () => {
    expect(metricsFor([typed("deepen")], [[write("/x/SPEC-REVIEW.md", summary)]]).review).toEqual({ total: 4, pass: 3, fail: 1, untested: 0 });
  });

  test("the last write wins when the review is rewritten", () => {
    const redo = "<!-- deepen-review: total=4 pass=4 fail=0 untested=0 -->";
    expect(metricsFor([write("/x/SPEC-REVIEW.md", summary), write("/x/SPEC-REVIEW.md", redo)]).review?.pass).toBe(4);
  });

  test("the latest write by timestamp wins, even when it is in the main transcript and an older one is in a subagent", () => {
    const at = (e: TranscriptEvent, timestamp: string) => ({ ...e, timestamp });
    const older = at(write("/x/SPEC-REVIEW.md", summary), "2026-12-01T10:00:00Z");
    const newer = at(write("/x/SPEC-REVIEW.md", "<!-- deepen-review: total=4 pass=4 fail=0 untested=0 -->"), "2026-12-01T11:00:00Z");
    expect(metricsFor([newer], [[older]]).review?.pass).toBe(4);
  });

  test("no SPEC-REVIEW.md, or one without a summary line, gives null", () => {
    expect(metricsFor([human("a")]).review).toBeNull();
    expect(metricsFor([write("/x/SPEC-REVIEW.md", "no summary")]).review).toBeNull();
  });

  test("an untimed rewrite after a timed write still wins", () => {
    const timed = { ...write("/x/SPEC-REVIEW.md", summary), timestamp: "2026-12-01T10:00:00Z" };
    const untimedRedo = write("/x/SPEC-REVIEW.md", "<!-- deepen-review: total=4 pass=4 fail=0 untested=0 -->");
    expect(metricsFor([timed, untimedRedo]).review?.pass).toBe(4);
  });

  // Before #651, /deepen named its report REVIEW.md. Code Review and PR Steward
  // read REVIEW.md as their review rules, so the deepen-review marker is what
  // tells an old deepen report apart from a rules file.
  test("a pre-#651 REVIEW.md with the deepen-review marker is read", () => {
    expect(metricsFor([typed("deepen"), write("/x/REVIEW.md", summary)]).review).toEqual({ total: 4, pass: 3, fail: 1, untested: 0 });
  });

  test("a REVIEW.md with no marker, such as a review rules file, gives null", () => {
    expect(metricsFor([write("/x/REVIEW.md", "# Review rules\n- Flag unhandled promises.")]).review).toBeNull();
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

describe("parseSince", () => {
  test("parses a date", () => {
    expect(parseSince("2026-11-03")).toBe(Date.parse("2026-11-03"));
  });
  test("no flag means all history", () => {
    expect(parseSince(undefined)).toBe(0);
  });
  test("an invalid date is an error, not a silent 'include everything'", () => {
    expect(() => parseSince("last month")).toThrow(/--since/);
  });
});

describe("renderReport", () => {
  test("has one row per workflow and leaks no user text", () => {
    const rows = ["session-deepen.jsonl", "session-none.jsonl"].map((f) => sessionMetrics(DIR, f));
    const md = renderReport(rows, "usage: n/a");
    expect(md).toContain("corrections (approx.)");
    expect(md).toContain("| deepen |");
    expect(md).toContain("| none |");
    expect(md).toContain("usage: n/a");
    expect(md).not.toContain("ZZ-PRIVATE-ZZ");
  });

  test("the header and every row have the same number of columns", () => {
    const md = renderReport([sessionMetrics(DIR, "session-deepen.jsonl")], "n/a");
    const cells = (line: string) => line.split("|").length;
    const table = md.split("\n").filter((l) => l.startsWith("|"));
    expect(new Set(table.map(cells)).size).toBe(1);
  });

  test("shows the overlap count per workflow", () => {
    const rows = ["session-both.jsonl", "session-deepen.jsonl"].map((f) => sessionMetrics(DIR, f));
    const report = renderReport(rows, "n/a");
    expect(report).toContain("also ran pipeline");
    expect(report).toMatch(/\| deepen \| 2 \|.*\| 1 \|$/m);
  });

  test("shows review count and pass rate per workflow", () => {
    const base = sessionMetrics(DIR, "session-deepen.jsonl");
    const rows: SessionMetrics[] = [
      { ...base, review: { total: 4, pass: 3, fail: 1, untested: 0 } },
      { ...base, review: { total: 6, pass: 5, fail: 0, untested: 1 } },
      { ...base, review: null },
    ];
    const md = renderReport(rows, "n/a");
    expect(md).toContain("review pass rate");
    expect(md).toMatch(/\| deepen \| 3 \|.*\| 2 \| 8\/10 \(80%\) \|/m);
  });

  test("a workflow with no reviews shows a dash, not 0%", () => {
    const md = renderReport([sessionMetrics(DIR, "session-none.jsonl")], "n/a");
    expect(md).toMatch(/\| none \| 1 \|.*\| 0 \| - \|/m);
  });
});
