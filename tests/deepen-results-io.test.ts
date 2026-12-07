import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fenced } from "../rules-evals/deepen-task/grade.ts";
import { assertionResults, dedupeRepeatedReply, formatMean, formatMedian, readGrades, writeBlindPackets } from "../rules-evals/deepen-task/results-io.ts";

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "deepen-io-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("dedupeRepeatedReply", () => {
  test("a reply repeated twice keeps one copy", () => expect(dedupeRepeatedReply("Plan A.\nPlan A.\n")).toBe("Plan A."));
  test("an odd-length repeat (separator between copies) keeps one copy", () => expect(dedupeRepeatedReply("abc\n\nabc")).toBe("abc"));
  test("a reply that isn't repeated is unchanged", () => expect(dedupeRepeatedReply("one two")).toBe("one two"));
  test("empty text is unchanged", () => expect(dedupeRepeatedReply("")).toBe(""));
});

describe("assertionResults", () => {
  const md = [
    "## Assertions (required)",
    "- [pass] names a method — matched /x/",
    "- [fail] stays solo — matched /y/",
    "## Assertions (diagnostic)",
    "- [pass] diag one",
    "## Final text",
  ].join("\n");

  test("reads one tier's results and drops the match detail", () => {
    expect(assertionResults(md, "required")).toEqual([
      { ok: true, description: "names a method" },
      { ok: false, description: "stays solo" },
    ]);
    expect(assertionResults(md, "diagnostic")).toEqual([{ ok: true, description: "diag one" }]);
  });

  test("a missing section gives no results", () => expect(assertionResults("## Final text", "required")).toEqual([]));
});

describe("writeBlindPackets", () => {
  const items = ["a", "b", "c"].flatMap((arm) => [{ arm, scenario: "solo-check" }, { arm, scenario: "named-methods" }]);

  test("one packet per scenario, neutral ids, no arm labels, and a key back to every item", () =>
    withTempDir((dir) => {
      const key = writeBlindPackets(dir, items, { seed: 1, intro: "Grade it.\n\n", render: (i) => `body ${i.scenario}` });
      expect(Object.keys(key).sort()).toEqual(["NAM-01", "NAM-02", "NAM-03", "SOL-01", "SOL-02", "SOL-03"]);
      const packet = readFileSync(join(dir, "solo-check.md"), "utf8");
      expect(packet.startsWith("# Blind packet: solo-check\n\nGrade it.\n\n## SOL-01\n")).toBe(true);
      expect(packet).not.toMatch(/\barm\b|"a"|"b"/);
    }));

  test("the same seed gives the same order", () =>
    withTempDir((dir) => {
      const render = (i: { arm: string }) => i.arm;
      const first = writeBlindPackets(dir, items, { seed: 7, intro: "", render });
      const second = writeBlindPackets(dir, items, { seed: 7, intro: "", render });
      expect(second).toEqual(first);
    }));
});

describe("readGrades", () => {
  const writeGrades = (dir: string, grades: object[]) => {
    mkdirSync(join(dir, "grades"));
    writeFileSync(join(dir, "grades", "s.json"), JSON.stringify(grades));
  };

  test("returns every grade whose id is in the key", () =>
    withTempDir((dir) => {
      writeGrades(dir, [{ id: "SOL-01" }, { id: "SOL-02" }]);
      expect(readGrades(dir, { "SOL-01": {}, "SOL-02": {} }).map((g) => g.id)).toEqual(["SOL-01", "SOL-02"]);
    }));

  test("an id missing from the key is an error", () =>
    withTempDir((dir) => {
      writeGrades(dir, [{ id: "SOL-09" }]);
      expect(() => readGrades(dir, { "SOL-01": {} })).toThrow(/SOL-09 not in key/);
    }));

  test("an id graded twice is an error", () =>
    withTempDir((dir) => {
      writeGrades(dir, [{ id: "SOL-01" }, { id: "SOL-01" }]);
      expect(() => readGrades(dir, { "SOL-01": {} })).toThrow(/graded twice/);
    }));
});

describe("formatMean", () => {
  test("two decimals", () => expect(formatMean([1, 2])).toBe("1.50"));
  test("nothing to average shows a dash", () => expect(formatMean([])).toBe("–"));
});

describe("fenced", () => {
  test("wraps text in a markdown fence", () => expect(fenced("# Title")).toBe("```markdown\n# Title\n```"));
  test("a code block inside can't close the fence", () => {
    const inner = "```ts\nx\n```";
    expect(fenced(inner)).toBe("````markdown\n" + inner + "\n````");
  });
});

describe("formatMedian", () => {
  test("the median", () => expect(formatMedian([3, 1, 2])).toBe("2"));
  test("no data shows a dash, not NaN or 0", () => expect(formatMedian([])).toBe("–"));
});
