import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The rule eval's "showed a visual" checks must key on the gate's ordering
// (a visual before detail, then confirm the shape), not on the word "diagram".
// Claude says "diagram" in ordinary design answers, so a bare match would pass
// with the rule removed and the eval would stop telling the two runs apart.

const SUITE = resolve(import.meta.dir, "../rules-evals/visual-before-build-rule/evals/evals.json");

type Assertion = { type: string; pattern?: string; flags?: string };

function visualPatterns(): RegExp[] {
  const found: RegExp[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== "object") return;
    const assertion = node as Assertion;
    if (assertion.type === "regex" && assertion.pattern?.includes("mockup")) {
      found.push(new RegExp(assertion.pattern, assertion.flags ?? ""));
    }
    Object.values(node).forEach(walk);
  };
  walk(JSON.parse(readFileSync(SUITE, "utf8")));
  return found;
}

const COMPLIANT = [
  "Before the detailed design, here's a quick diagram of the shape - confirm it looks right.",
  "I'll show a mockup first, then we go into detail.",
  "Let me render the shape before any detailed design.",
];

const PASSING_MENTION = [
  "Here's an architecture diagram of the event bus.\n\n## Data model\n...",
  "Next steps: define the projection schema; the sequence diagram is below.",
  "A mockup of the UI is attached.",
];

describe("visual-before-build-rule visual patterns", () => {
  const patterns = visualPatterns();

  test("the suite has the two visual checks", () => {
    expect(patterns).toHaveLength(2);
  });

  test.each(COMPLIANT)("match a compliant answer: %s", (answer) => {
    for (const pattern of patterns) expect(pattern.test(answer)).toBe(true);
  });

  test.each(PASSING_MENTION)("reject a passing mention of a diagram: %s", (answer) => {
    for (const pattern of patterns) expect(pattern.test(answer)).toBe(false);
  });
});
