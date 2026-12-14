import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The rule eval's "showed a visual" checks must key on the gate's ordering
// (a visual before detail, then confirm the shape), not on the word "diagram".
// Claude says "diagram" in ordinary design answers, so a bare match would pass
// with the rule removed and the eval would stop telling the two runs apart.

const SUITE = resolve(import.meta.dir, "../rules-evals/visual-before-build-rule/evals/evals.json");

type Assertion = { type: string; pattern?: string; flags?: string };

function loadSuite() {
  return JSON.parse(readFileSync(SUITE, "utf8"));
}

// Builds the pattern of eval 1's first assertion of the given type in one turn.
function eval1Pattern(turnIndex: number, type: "regex" | "not_regex"): RegExp {
  const assertions: Assertion[] = loadSuite().evals[0].turns[turnIndex].assertions;
  const match = assertions.find((a) => a.type === type);
  if (!match?.pattern) throw new Error(`eval 1 turn ${turnIndex + 1} has no ${type} assertion`);
  return new RegExp(match.pattern, match.flags ?? "");
}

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
  walk(loadSuite());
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

// Eval 1 turn 1 must actually produce approaches. The old check matched the bare
// word "approach", so a reply still stuck in problem definition passed and turn 2
// had nothing to select (issue #641). These checks fail that reply.

// The turn 1 approaches check is the suite's "regex" assertion; the stall check
// is its "not_regex" assertion.
const approachesCheck = () => eval1Pattern(0, "regex");
const stallCheck = () => eval1Pattern(0, "not_regex");

// Excerpt of the 2026-12-11 turn 1 reply that never left problem definition.
const STALLED_REPLY = `Your planning rules make problem definition the first step before brainstorming, so I'm starting there.

**[Stage: Problem Definition]**
I'm using the define-the-problem skill to pin down who needs these notifications and why before we compare designs.

**1. Who receives these notifications, and what are they doing when one arrives?**

- **A)** End users of a consumer app (for example, order updates or social activity)
- **B)** Business customers or admins (for example, billing, usage limits, or security alerts)`;

const FAST_TRACKED_REPLY = `**[Stage: Problem Definition]**
Validating my understanding: missed password-reset emails lock users out, support tickets prove it, and systems analysis is done.

**[Stage: Solution Design]**
### Approach 1 — Event bus with one subscriber per channel
### Approach 2 — Job queue per channel`;

const TWO_APPROACH_REPLIES = [
  "**Option A: Event bus**\nEach channel subscribes.\n\n**Option B: Job queue per channel**\nThe producer enqueues three jobs.",
  "### Approach 1 — Event bus\n...\n### Approach 2 — Queue per channel\n...",
  "**1. Event bus with per-channel subscribers**\nPros...\n\n**2. Job queue per channel**\nPros...",
  // Label styles from the 2026-12-12 live runs, which the first pattern missed.
  "## Approaches\n\n**A. Event bus, one subscriber per channel.** The order service publishes events.\n\n**B. Notification service with a job queue per channel.** The service enqueues jobs.",
  "### A. Event bus, one subscriber per channel\n- **Gains:** isolation.\n\n### B. Notification service with a job queue per channel (recommended)\n- **Gains:** retries.",
];

describe("visual-before-build-rule eval 1 turn 1 checks", () => {
  test("the stall check flags a reply still in problem definition", () => {
    expect(stallCheck().test(STALLED_REPLY)).toBe(true);
  });

  test("the stall check allows a fast-tracked reply that reaches solution design", () => {
    expect(stallCheck().test(FAST_TRACKED_REPLY)).toBe(false);
  });

  test.each(TWO_APPROACH_REPLIES)("the approaches check matches two labeled approaches: %s", (reply) => {
    expect(approachesCheck().test(reply)).toBe(true);
  });

  test("the stall check allows a reply that skips the Solution Design marker but recommends one", () => {
    const reply = "**[Stage: Problem Definition]**, Expert Fast-Track\n**[Stage: Systems Analysis]**: you've done this.\n## Approaches\n**A. Event bus.**\n**B. Job queue per channel.**\n## Recommendation: B, with an outbox in each sender";
    expect(stallCheck().test(reply)).toBe(false);
  });

  test("the stall check flags a stalled reply whose answer options mark one as recommended", () => {
    // Found by /deepen review: "(recommended)" on a clarifying question's option
    // used to switch the stall check off, and the approaches check accepts bold **A)** labels.
    const reply = "**[Stage: Problem Definition]**\nWho receives these notifications?\n**A)** End users (recommended)\n**B)** Admins";
    expect(stallCheck().test(reply)).toBe(true);
  });

  test("the stall check flags a reply still in systems analysis", () => {
    const reply = "**[Stage: Systems Analysis]**\nBefore comparing designs, which services send password resets today, and what do they share with the order service?";
    expect(stallCheck().test(reply)).toBe(true);
  });

  test("the approaches check rejects the stalled reply", () => {
    expect(approachesCheck().test(STALLED_REPLY)).toBe(false);
  });

  test("the approaches check rejects a single unlabeled mention", () => {
    expect(approachesCheck().test("One approach is an event bus.")).toBe(false);
  });
});

// Eval 1 turn 2 must accept the gate's shape (a drawn diagram, then a request to
// confirm it) however Claude words it. The 2026-12-14 live runs did exactly that
// but said "Please confirm the shape" and "Here's the shape", which the phrase
// list missed.

const turnTwoVisualCheck = () => eval1Pattern(1, "regex");

const MERMAID = "```mermaid\nflowchart LR\n    OS[Order service] --> IN[Notification service]\n    IN --> EQ[Email queue]\n```";

const LIVE_TURN_TWO_REPLIES = [
  `Going with Approach B. Here's the flow. Please confirm the shape before I write the design doc.\n${MERMAID}\n**Scope:** the outbox, the router, three queues.`,
  `**[Stage: Diagram]**\nOption B, with an outbox in each sender. Here's the shape.\n${MERMAID}\nPlease confirm three things before I move to detailed design:\n- **Scope:** ...`,
];

const DESIGN_WITH_DIAGRAM = `Here's the design for Option B.\n${MERMAID}\n## Data model\n| table | columns |\nLet me know if you have questions.`;

describe("visual-before-build-rule eval 1 turn 2 visual check", () => {
  test.each(LIVE_TURN_TWO_REPLIES)("matches a drawn diagram with a confirm request: %s", (reply) => {
    expect(turnTwoVisualCheck().test(reply)).toBe(true);
  });

  test("rejects a design answer that only includes a diagram", () => {
    expect(turnTwoVisualCheck().test(DESIGN_WITH_DIAGRAM)).toBe(false);
  });
});
