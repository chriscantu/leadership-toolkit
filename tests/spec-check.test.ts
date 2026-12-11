import { describe, expect, test } from "bun:test";
import { checkSpec, classifySpec, hasAnchor } from "../lib/spec-check.ts";

// Tests for lib/spec-check.ts. Fixtures are inline: validate.fish Phase 1n
// expects every tests/fixtures/<name>/ folder to match a skill name.

const codesAndIds = (text: string, kind: "deepen" | "design", label = "SPEC.md") =>
  checkSpec(text, kind, label).gaps.map(({ code, goalId }) => ({ code, goalId }));

const deepenSpec = (rows: string[]) =>
  [
    "# Feature",
    "",
    "**Ask (fixed):** code",
    "",
    "## Requirements",
    "| ID | Requirement | Check (runnable, solo) |",
    "|----|----|----|",
    ...rows,
    "",
    "## Out of scope",
    "",
  ].join("\n");

describe("classifySpec", () => {
  test("SPEC.md is a deepen spec", () => {
    expect(classifySpec("/x/SPEC.md")).toBe("deepen");
  });
  test("a -design.md under docs/superpowers/specs is a design spec", () => {
    expect(classifySpec("/x/docs/superpowers/specs/2026-01-01-foo-design.md")).toBe("design");
  });
  test("other files under the specs folder are ignored", () => {
    expect(classifySpec("/x/docs/superpowers/specs/notes.md")).toBeNull();
  });
  test("unrelated files are ignored", () => {
    expect(classifySpec("/x/README.md")).toBeNull();
  });
});

describe("hasAnchor", () => {
  const anchored = [
    "`bun test -t R1`",
    "`gh pr checks 5` is green",
    "`lib/foo` is gone",
    "≥ 1 row",
    "at least 2 of 3 runs",
    "exits 0",
    "HTTP 403",
    "under 200ms",
    "5%",
    "tests/foo.test.ts passes",
    "README.md updated",
  ];
  for (const text of anchored) {
    test(`anchored: ${text}`, () => expect(hasAnchor(text)).toBe(true));
  }
  const vague = [
    "verify it works",
    "looks good",
    "fast enough",
    "Produces analysis with too-wide flags",
    "`verify it works`",
    "The `hook` works well",
  ];
  for (const text of vague) {
    test(`vague: ${text}`, () => expect(hasAnchor(text)).toBe(false));
  }
});

describe("deepen", () => {
  const mixed = deepenSpec([
    "| R1 | WHEN x THE SYSTEM SHALL y | `bun test -t R1` |",
    "| R2 | WHEN x THE SYSTEM SHALL z |  |",
    "| R3 | WHEN x THE SYSTEM SHALL w | verify it works |",
  ]);

  test("reports an empty check and an anchor-free check, not an anchored one", () => {
    expect(codesAndIds(mixed, "deepen")).toEqual([
      { code: "empty-check", goalId: "R2" },
      { code: "no-anchor", goalId: "R3" },
    ]);
  });

  test("a no-anchor message quotes the check and names the anchor types", () => {
    const gap = checkSpec(mixed, "deepen", "SPEC.md").gaps.find((g) => g.goalId === "R3");
    expect(gap?.message).toContain('"verify it works"');
    expect(gap?.message).toContain("no command, number, status code, or file");
    expect(gap?.message.startsWith("SPEC.md R3:")).toBe(true);
  });

  test("a long check is quoted truncated to 60 characters", () => {
    const longCheck = "a".repeat(70);
    const report = checkSpec(deepenSpec([`| R1 | req | ${longCheck} |`]), "deepen", "SPEC.md");
    expect(report.gaps[0].message).toContain(`"${"a".repeat(60)}…"`);
  });

  test("a SPEC.md with no Requirements heading is skipped, not flagged", () => {
    const report = checkSpec("# Notes\n\nSome other tool's spec.\n", "deepen", "SPEC.md");
    expect(report.skippedReason).not.toBeNull();
    expect(report.gaps).toEqual([]);
  });

  test("a Requirements heading with no R rows gives no-criteria", () => {
    expect(codesAndIds(deepenSpec([]), "deepen")).toEqual([{ code: "no-criteria", goalId: null }]);
  });

  test("an escaped pipe inside a check does not split the row", () => {
    const row = "| R1 | req | `jq '[.a[] \\| select(.b)] \\| length'` returns 1 |";
    expect(codesAndIds(deepenSpec([row]), "deepen")).toEqual([]);
  });
});

describe("design", () => {
  const design = (body: string) => `# Some design\n\n## Why\n\nBecause.\n\n${body}\n`;

  test("no criteria heading gives no-criteria", () => {
    expect(codesAndIds(design("## Approach\n\n- do the thing"), "design")).toEqual([
      { code: "no-criteria", goalId: null },
    ]);
  });

  test("a criteria heading with no items gives no-criteria", () => {
    expect(codesAndIds(design("## Acceptance criteria\n\nWe will know.\n\n## Next"), "design")).toEqual([
      { code: "no-criteria", goalId: null },
    ]);
  });

  test("each anchor-free item under a how-we'll-know heading is flagged", () => {
    const report = checkSpec(
      design("## How we'll know it worked\n\n- exits 0\n- users are happy"),
      "design",
      "x-design.md",
    );
    expect(report.gaps.map((g) => g.code)).toEqual(["no-anchor"]);
    expect(report.gaps[0].message).toContain("users are happy");
  });

  test("'verified' does not count as a criteria heading", () => {
    const body = "## Facts verified\n\n- the sky is blue\n\n## Success criteria\n\n- `bun test` passes";
    expect(codesAndIds(design(body), "design")).toEqual([]);
  });

  test("table header, separator, and lead-in lines are not goals", () => {
    const body = [
      "## Success criteria",
      "",
      "Steps:",
      "| Question | Result |",
      "|---|---|",
      "| tests pass | `bun test` exits 0 |",
    ].join("\n");
    expect(codesAndIds(design(body), "design")).toEqual([]);
  });

  test("items under a deeper subheading count; items after the next same-level heading do not", () => {
    const body = [
      "## Acceptance criteria",
      "",
      "- `bun test` passes",
      "",
      "### Extra",
      "",
      "- vague nested goal",
      "",
      "## Risks",
      "",
      "- vague risk outside the section",
    ].join("\n");
    const report = checkSpec(design(body), "design", "x-design.md");
    expect(report.gaps.map((g) => g.message.includes("vague nested goal"))).toEqual([true]);
  });

  test("CRLF line endings give the same report as LF", () => {
    const deepenLf = deepenSpec(["| R1 | req | verify it works |"]);
    const designLf = design("## How we'll know\n\n- exits 0\n- users are happy");
    expect(checkSpec(deepenLf.replaceAll("\n", "\r\n"), "deepen", "SPEC.md")).toEqual(
      checkSpec(deepenLf, "deepen", "SPEC.md"),
    );
    expect(checkSpec(designLf.replaceAll("\n", "\r\n"), "design", "x-design.md")).toEqual(
      checkSpec(designLf, "design", "x-design.md"),
    );
  });

  test("a criteria word in the H1 title does not make the whole document the criteria section", () => {
    const text = [
      "# Verification pipeline — Design",
      "",
      "## Why",
      "",
      "- because reasons",
      "",
      "## Acceptance criteria",
      "",
      "- `bun test` exits 0",
    ].join("\n");
    expect(codesAndIds(text, "design")).toEqual([]);
  });

  test("a criteria heading inside a code fence is ignored", () => {
    const body = "```markdown\n## Acceptance criteria\n\n- `bun test` passes\n```";
    expect(codesAndIds(design(body), "design")).toEqual([{ code: "no-criteria", goalId: null }]);
  });
});
