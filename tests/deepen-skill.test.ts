import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SKILL_DIR = resolve(import.meta.dir, "..", "skills", "deepen");
const read = (file: string) => readFileSync(resolve(SKILL_DIR, file), "utf8");

// Splits SKILL.md into its frontmatter and the body the model loads.
const splitSkill = () => {
  const match = read("SKILL.md").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("SKILL.md has no frontmatter block");
  return { frontmatter: match[1], body: match[2] };
};

describe("skills/deepen/SKILL.md", () => {
  test("frontmatter names the skill and keeps it user-invoked only", () => {
    const { frontmatter } = splitSkill();
    expect(frontmatter).toMatch(/^name: deepen$/m);
    expect(frontmatter).toMatch(/^disable-model-invocation: true$/m);
  });

  test("body is 3,200 characters or fewer", () => {
    expect(splitSkill().body.length).toBeLessThanOrEqual(3200);
  });

  test("body names all seven steps in order", () => {
    const { body } = splitSkill();
    const markers = [
      "Restate the ask",
      "expert",
      "original data",
      "early",
      "alone",
      "recommended answer",
      "SPEC.md",
    ];
    let cursor = 0;
    for (const marker of markers) {
      const at = body.indexOf(marker, cursor);
      expect({ marker, found: at >= 0 }).toEqual({ marker, found: true });
      cursor = at + marker.length;
    }
  });

  // These phrases are what block the three measured harms (scope growth,
  // checks the user can't run alone, a replaced deliverable). Generic step
  // markers above would stay green if they were deleted.
  test.each([
    ["extras stay optional until accepted", "Mark each item *optional*. None enters `SPEC.md` unless the user accepts it."],
    ["solo fallback when a check needs a person", "give the best solo alternative"],
    ["no questions about facts the agent can look up", "Never ask what you can look up yourself"],
    ["unchecked requirements become open questions", "A requirement without one goes under Open questions instead."],
    ["deliverable type is fixed", "may not change the deliverable"],
    ["guardrail bans any new hand-labeling, matching step 5", "No check needs a second person, a budget, or new hand-labeling."],
    ["declined extras are recorded as out of scope", "declined ones go under Out of scope"],
  ])("body pins harm guard: %s", (_label, phrase) => {
    expect(splitSkill().body).toContain(phrase);
  });

  test("body credits Pocock's grilling skill under MIT", () => {
    const { body } = splitSkill();
    expect(body).toContain("grilling");
    expect(body).toContain("MIT");
    expect(body).toContain("mattpocock/skills");
  });
});

describe("skills/deepen/spec-template.md", () => {
  test("contains every heading in order and the exact table header", () => {
    const template = read("spec-template.md");
    const headings = [
      "**Ask (fixed):**",
      "**Problem + evidence:**",
      "**Early checks run:**",
      "## Requirements",
      "## Out of scope",
      "## Accepted extras",
      "## Open questions",
    ];
    let cursor = 0;
    for (const heading of headings) {
      const at = template.indexOf(heading, cursor);
      expect({ heading, found: at >= 0 }).toEqual({ heading, found: true });
      cursor = at + heading.length;
    }
    expect(template).toContain(
      "| ID | Requirement (WHEN <trigger> THE SYSTEM SHALL <behavior>) | Check (runnable, solo) |",
    );
  });
});

describe("skills/deepen/review.md", () => {
  test("gives the exact SPEC-REVIEW.md summary-line format and skips style", () => {
    const review = read("review.md");
    expect(review).toContain("Write `SPEC-REVIEW.md`");
    expect(review).toContain(
      "<!-- deepen-review: total=<n> pass=<n> fail=<n> untested=<n> -->",
    );
    expect(review).toContain("skip style");
  });
});
