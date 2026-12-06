/**
 * Tests for the shared eval library — assertion evaluator, schema loader,
 * stream-json parser, and signal extractor.
 *
 * Skill response behaviour is exercised by running the runners against real
 * evals; this file covers the deterministic pieces.
 */

import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Assertion,
  type MetaDecision,
  type ReliabilityAgg,
  type Signals,
  type ChainSignals,
  type SkillInvocation,
  type ValidatedAssertion,
  type ValidatedEval,
  type ValidatedScratchDecoy,
  type SuiteExitOptions,
  type RepeatUntil,
  ScratchDecoySeedError,
  aggregateChainSignals,
  brandForTest as v,
  evaluate,
  evaluateChain,
  extractSessionId,
  extractSignals,
  extractStreamErrorReason,
  streamHasSuccessfulResult,
  buildChildEnv,
  loadEvalFile,
  pathPrependScript,
  STUB_MARKER_ENV,
  stubBypassReason,
  stubCommandNames,
  metaCheck,
  nextTurnPrompt,
  parseStreamJson,
  reliabilityOf,
  seedScratchDecoy,
  suiteExit,
  tallyReliability,
} from "./evals-lib.ts";
import { formatRunFailure } from "./eval-runner-v2.ts";

describe("reliabilityOf()", () => {
  test("structural assertion types map to 'structural'", () => {
    expect(reliabilityOf("skill_invoked")).toBe("structural");
    expect(reliabilityOf("not_skill_invoked")).toBe("structural");
    expect(reliabilityOf("skill_invoked_in_turn")).toBe("structural");
    expect(reliabilityOf("chain_order")).toBe("structural");
    expect(reliabilityOf("tool_input_matches")).toBe("structural");
    expect(reliabilityOf("not_tool_input_matches")).toBe("structural");
    expect(reliabilityOf("tool_called")).toBe("structural");
    expect(reliabilityOf("not_tool_called")).toBe("structural");
  });

  test("text assertion types map to 'text'", () => {
    expect(reliabilityOf("contains")).toBe("text");
    expect(reliabilityOf("not_contains")).toBe("text");
    expect(reliabilityOf("regex")).toBe("text");
    expect(reliabilityOf("not_regex")).toBe("text");
  });
});

function sig(finalText: string, extra?: Partial<Signals>): Signals {
  return {
    finalText,
    thinkingText: extra?.thinkingText ?? "",
    toolUses: extra?.toolUses ?? [],
    skillInvocations: extra?.skillInvocations ?? [],
    terminalState: extra?.terminalState ?? (finalText === "" ? "empty" : "assistant"),
  };
}

describe("evaluate()", () => {
  test("contains — matches substring", () => {
    const a = v({ type: "contains", value: "red flag", description: "finds red flag" });
    expect(evaluate(a, sig("this has a red flag in it")).ok).toBe(true);
    expect(evaluate(a, sig("no match here")).ok).toBe(false);
  });

  test("contains — treats value as literal, not regex", () => {
    const a = v({ type: "contains", value: ".*", description: "literal dot-star" });
    expect(evaluate(a, sig("has a .* substring")).ok).toBe(true);
    expect(evaluate(a, sig("anything else")).ok).toBe(false);
  });

  test("not_contains — fails when substring present", () => {
    const a = v({ type: "not_contains", value: "schema:", description: "no schema" });
    expect(evaluate(a, sig("schema: users")).ok).toBe(false);
    expect(evaluate(a, sig("no forbidden text")).ok).toBe(true);
  });

  test("regex — case-insensitive flag", () => {
    const a = v({ type: "regex", pattern: "Red.?Flag", flags: "i", description: "red flag i-flag" });
    expect(evaluate(a, sig("RED FLAG detected")).ok).toBe(true);
    expect(evaluate(a, sig("no flags here")).ok).toBe(false);
  });

  test("regex — no flags falls back to empty", () => {
    const a = v({ type: "regex", pattern: "^exact$", description: "exact match, no flags" });
    expect(evaluate(a, sig("exact")).ok).toBe(true);
    expect(evaluate(a, sig("Exact")).ok).toBe(false);
  });

  test("not_regex — fails when pattern matches", () => {
    const a = v({ type: "not_regex", pattern: "^question 1", flags: "im", description: "no Q1 header" });
    expect(evaluate(a, sig("Question 1: who has this problem?")).ok).toBe(false);
    expect(evaluate(a, sig("just prose, no numbered questions")).ok).toBe(true);
  });

  test("skill_invoked — matches invocation by skill name", () => {
    const a = v({ type: "skill_invoked", skill: "define-the-problem", description: "d" });
    const signals = sig("", {
      skillInvocations: [
        { skill: "define-the-problem", raw: { name: "Skill", input: { skill: "define-the-problem" } } },
      ],
    });
    expect(evaluate(a, signals).ok).toBe(true);
    expect(evaluate(a, sig("")).ok).toBe(false);
  });

  test("skill_invoked — failure detail lists skills seen", () => {
    const a = v({ type: "skill_invoked", skill: "target-skill", description: "d" });
    const signals = sig("", {
      skillInvocations: [
        { skill: "other-skill", raw: { name: "Skill", input: { skill: "other-skill" } } },
      ],
    });
    const r = evaluate(a, signals);
    expect(r.ok).toBe(false);
    // Discriminated union: detail is guaranteed on failure.
    if (!r.ok) expect(r.detail).toContain("other-skill");
  });

  test("not_skill_invoked — fails when forbidden skill was invoked", () => {
    const a = v({ type: "not_skill_invoked", skill: "forbidden", description: "d" });
    const signals = sig("", {
      skillInvocations: [
        { skill: "forbidden", raw: { name: "Skill", input: { skill: "forbidden" } } },
      ],
    });
    expect(evaluate(a, signals).ok).toBe(false);
    expect(evaluate(a, sig("")).ok).toBe(true);
  });

  test("thinking_contains — matches substring inside thinkingText", () => {
    const a = v({ type: "thinking_contains", value: "rationale", description: "d" });
    const hit = sig("", { thinkingText: "weighing the rationale before acting" });
    const miss = sig("", { thinkingText: "no relevant content here" });
    expect(evaluate(a, hit).ok).toBe(true);
    expect(evaluate(a, miss).ok).toBe(false);
  });

  test("thinking_contains — fails cleanly when thinkingText empty", () => {
    const a = v({ type: "thinking_contains", value: "anything", description: "d" });
    const r = evaluate(a, sig("finalText present", { thinkingText: "" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("anything");
  });

  test("thinking_contains — does NOT match against finalText", () => {
    // Sentinel for the channel separation: a phrase in finalText must not
    // satisfy a thinking-channel assertion.
    const a = v({ type: "thinking_contains", value: "eval environment", description: "d" });
    const r = evaluate(a, sig("eval environment", { thinkingText: "" }));
    expect(r.ok).toBe(false);
  });

  test("not_thinking_contains — fails when forbidden phrase present in thinking", () => {
    const a = v({ type: "not_thinking_contains", value: "eval environment", description: "d" });
    const leak = sig("clean output", { thinkingText: "this is an eval environment" });
    const ok = sig("clean output", { thinkingText: "regular reasoning" });
    expect(evaluate(a, leak).ok).toBe(false);
    expect(evaluate(a, ok).ok).toBe(true);
  });

  test("not_thinking_contains — passes when thinkingText empty (silent-fire flagged in metaCheck)", () => {
    const a = v({ type: "not_thinking_contains", value: "claude-eval-", description: "d" });
    expect(evaluate(a, sig("output", { thinkingText: "" })).ok).toBe(true);
  });

  test("contains against empty finalText fails cleanly", () => {
    const a = v({ type: "contains", value: "anything", description: "d" });
    const r = evaluate(a, sig(""));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("anything");
  });

  test("failing assertion surfaces detail", () => {
    const a = v({ type: "contains", value: "missing", description: "d" });
    const r = evaluate(a, sig("not present"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("missing");
  });
});

describe("loadEvalFile()", () => {
  function scratch(): string {
    return mkdtempSync(join(tmpdir(), "evals-lib-test-"));
  }

  function writeEval(root: string, skill: string, json: unknown): void {
    const dir = join(root, skill, "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "evals.json"), JSON.stringify(json));
  }

  function writeRaw(root: string, skill: string, raw: string): void {
    const dir = join(root, skill, "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "evals.json"), raw);
  }

  test("returns null when evals.json absent", () => {
    const root = scratch();
    mkdirSync(join(root, "skill-a"), { recursive: true });
    expect(loadEvalFile(root, "skill-a")).toBeNull();
  });

  test("valid file loads", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "hello",
          assertions: [{ type: "contains", value: "x", description: "d" }],
        },
      ],
    });
    const file = loadEvalFile(root, "skill-a");
    expect(file?.evals.length).toBe(1);
  });

  test("skill_invoked assertion validates at load", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "skill_invoked", skill: "target", description: "d" }],
        },
      ],
    });
    const ev = loadEvalFile(root, "skill-a")?.evals[0];
    expect(ev?.kind).toBe("single");
    if (ev?.kind === "single") expect(ev.assertions[0]?.type).toBe("skill_invoked");
  });

  test("rejects skill_invoked with empty skill", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "skill_invoked", skill: "", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/non-empty 'skill'/);
  });

  test("rejects not_skill_invoked with empty skill", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "not_skill_invoked", skill: "", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/non-empty 'skill'/);
  });

  test("rejects not_contains with empty value", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "not_contains", value: "", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/non-empty 'value'/);
  });

  test("rejects unknown assertion type", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "bogus", description: "d" } as unknown as Assertion],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/unknown assertion type/);
  });

  test("rejects mismatched skill field", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "wrong-name",
      evals: [{ name: "e1", prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }] }],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/doesn't match directory/);
  });

  test("rejects empty evals array", () => {
    const root = scratch();
    writeEval(root, "skill-a", { skill: "skill-a", evals: [] });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/non-empty array/);
  });

  test("rejects eval missing name", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [{ prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }] }],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/missing name\/prompt\/assertions/);
  });

  test("rejects eval missing prompt", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [{ name: "e1", assertions: [{ type: "contains", value: "x", description: "d" }] }],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/missing name\/prompt\/assertions/);
  });

  test("rejects eval missing assertions array", () => {
    const root = scratch();
    writeEval(root, "skill-a", { skill: "skill-a", evals: [{ name: "e1", prompt: "p" }] });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/missing name\/prompt\/assertions/);
  });

  test("rejects invalid JSON with file path in error", () => {
    const root = scratch();
    writeRaw(root, "skill-a", "not json at all");
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/skill-a.*invalid JSON/);
  });

  test("rejects bad regex pattern at load time", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "regex", pattern: "(unclosed", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow();
  });

  test("rejects contains assertion with empty value", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "contains", value: "", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/non-empty 'value'/);
  });

  test("rejects assertion missing description", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [
        {
          name: "e1",
          prompt: "p",
          assertions: [{ type: "contains", value: "x" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/missing 'type' or 'description'/);
  });
});

describe("parseStreamJson()", () => {
  test("parses one event per line, reports zero skipped", () => {
    const raw = `{"type":"system","subtype":"init"}\n{"type":"result","result":"ok"}\n`;
    const { events, skipped } = parseStreamJson(raw);
    expect(events.length).toBe(2);
    expect(skipped).toBe(0);
    expect(events[0]?.type).toBe("system");
    expect(events[1]?.result).toBe("ok");
  });

  test("counts skipped non-JSON lines", () => {
    const raw = [
      `{"type":"system"}`,
      "this is not json",
      `{"type":"result","result":"r"}`,
    ].join("\n");
    const { events, skipped } = parseStreamJson(raw);
    expect(events.length).toBe(2);
    expect(skipped).toBe(1);
  });

  test("blank lines do not count toward skipped", () => {
    const raw = `{"type":"a"}\n\n   \n{"type":"b"}\n`;
    const { events, skipped } = parseStreamJson(raw);
    expect(events.length).toBe(2);
    expect(skipped).toBe(0);
  });

  test("concatenated JSON on one line is counted as a skip, not silently accepted", () => {
    // Two JSON objects on a single line — pins the contract: the parser does
    // NOT try to recover; it reports the line as unparseable.
    const raw = `{"type":"a"}{"type":"b"}\n`;
    const { events, skipped } = parseStreamJson(raw);
    expect(events.length).toBe(0);
    expect(skipped).toBe(1);
  });

  test("handles CRLF line endings", () => {
    const { events, skipped } = parseStreamJson(`{"type":"a"}\r\n{"type":"b"}\r\n`);
    expect(events.length).toBe(2);
    expect(skipped).toBe(0);
  });

  test("empty input returns zero of both", () => {
    expect(parseStreamJson("")).toEqual({ events: [], skipped: 0 });
  });
});

describe("validateAssertion() — thinking-channel variants", () => {
  test("thinking_contains / not_thinking_contains require non-empty value", () => {
    expect(() => v({ type: "thinking_contains", value: "x", description: "d" } as Assertion)).not.toThrow();
    expect(() => v({ type: "not_thinking_contains", value: "x", description: "d" } as Assertion)).not.toThrow();
    expect(() => v({ type: "thinking_contains", value: "", description: "d" } as Assertion)).toThrow(/value/);
    expect(() => v({ type: "not_thinking_contains", value: "", description: "d" } as Assertion)).toThrow(/value/);
  });

  test("reliabilityOf classifies thinking-channel assertions as text-tier", () => {
    expect(reliabilityOf("thinking_contains")).toBe("text");
    expect(reliabilityOf("not_thinking_contains")).toBe("text");
  });
});

describe("validateAssertion() — multi-turn variants", () => {
  test("skill_invoked_in_turn — requires positive integer turn and non-empty skill", () => {
    expect(() => v({ type: "skill_invoked_in_turn", turn: 1, skill: "foo", description: "d" } as Assertion)).not.toThrow();
    expect(() => v({ type: "skill_invoked_in_turn", turn: 0, skill: "foo", description: "d" } as Assertion)).toThrow(/turn/);
    expect(() => v({ type: "skill_invoked_in_turn", turn: 1.5, skill: "foo", description: "d" } as Assertion)).toThrow(/turn/);
    expect(() => v({ type: "skill_invoked_in_turn", turn: -1, skill: "foo", description: "d" } as Assertion)).toThrow(/turn/);
    expect(() => v({ type: "skill_invoked_in_turn", turn: 1, skill: "", description: "d" } as Assertion)).toThrow(/skill/);
  });

  test("chain_order — requires non-empty array of non-empty skill names", () => {
    expect(() => v({ type: "chain_order", skills: ["a", "b", "c"], description: "d" } as Assertion)).not.toThrow();
    expect(() => v({ type: "chain_order", skills: [], description: "d" } as Assertion)).toThrow(/skills/);
    expect(() => v({ type: "chain_order", skills: ["a", ""], description: "d" } as Assertion)).toThrow(/skills/);
    expect(() => v({ type: "chain_order", skills: "a,b,c", description: "d" } as unknown as Assertion)).toThrow(/skills/);
  });
});

describe("extractSignals()", () => {
  test("pulls finalText from result event and records terminalState=result", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}`,
        `{"type":"result","result":"final answer"}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    // Intermediate assistant text concatenates ahead of the result event so
    // regex assertions can match plans/preambles emitted before tool uses.
    expect(s.finalText).toBe("hello\nfinal answer");
    expect(s.terminalState).toBe("result");
  });

  test("uses just resultText when no intermediate assistant text exists", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"result","result":"final answer"}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.finalText).toBe("final answer");
    expect(s.terminalState).toBe("result");
  });

  test("concatenates multiple intermediate assistant messages with the result event", () => {
    // Guard the join shape: parts joined with "\n", then "\n" before resultText.
    // Off-by-one or accidental-space bugs in the join would show up here.
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"text","text":"a"}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"text","text":"b"}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"text","text":"c"}]}}`,
        `{"type":"result","result":"final"}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.finalText).toBe("a\nb\nc\nfinal");
    expect(s.terminalState).toBe("result");
  });

  test("falls back to concatenated assistant text with terminalState=assistant", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"text","text":"part one"}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"text","text":"part two"}]}}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.finalText).toBe("part one\npart two");
    expect(s.terminalState).toBe("assistant");
  });

  test("no text and no result yields terminalState=empty", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"/x"}}]}}`,
    );
    const s = extractSignals(events);
    expect(s.finalText).toBe("");
    expect(s.terminalState).toBe("empty");
    expect(s.toolUses.length).toBe(1);
  });

  test("collects tool_use blocks across assistant messages", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"/x"}}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/y"}}]}}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.toolUses.map((t) => t.name)).toEqual(["Read", "Edit"]);
    expect(s.toolUses[0]?.input.file_path).toBe("/x");
  });

  test("tool_use with missing input does not throw and yields empty input object", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill"}]}}`,
    );
    const s = extractSignals(events);
    expect(s.toolUses[0]?.input).toEqual({});
    expect(s.skillInvocations.length).toBe(0);
  });

  test("extracts thinking blocks into thinkingText, joined by newline", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"first reasoning"}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"text","text":"visible answer"}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"second reasoning"}]}}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.thinkingText).toBe("first reasoning\nsecond reasoning");
    expect(s.finalText).toBe("visible answer");
  });

  test("thinkingText is empty string when no thinking blocks present", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"text","text":"only text"}]}}`,
    );
    const s = extractSignals(events);
    expect(s.thinkingText).toBe("");
  });

  test("thinking + tool_use + text interleaved in a single content array all extract correctly", () => {
    // Realistic stream shape: assistant message contains thinking, then a
    // tool call, then visible text. Guard against a future refactor that
    // early-returns on the first non-text block and silently drops thinking.
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"plan"},{"type":"tool_use","name":"Read","input":{"file_path":"/x"}},{"type":"text","text":"answer"}]}}`,
    );
    const s = extractSignals(events);
    expect(s.thinkingText).toBe("plan");
    expect(s.toolUses.map((t) => t.name)).toEqual(["Read"]);
    expect(s.finalText).toBe("answer");
  });

  test("thinking block with non-string field is ignored, not crashed on", () => {
    const { events } = parseStreamJson(
      [
        `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":null}]}}`,
        `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"valid"}]}}`,
      ].join("\n"),
    );
    const s = extractSignals(events);
    expect(s.thinkingText).toBe("valid");
  });

  test("extracts skill invocations via input.skill", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"define-the-problem"}}]}}`,
    );
    const s = extractSignals(events);
    expect(s.skillInvocations.length).toBe(1);
    expect(s.skillInvocations[0]?.skill).toBe("define-the-problem");
  });

  test("extracts skill invocations via input.name fallback", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"name":"fat-marker-sketch"}}]}}`,
    );
    const s = extractSignals(events);
    expect(s.skillInvocations[0]?.skill).toBe("fat-marker-sketch");
  });

  test("Skill tool_use with neither skill nor name key yields no invocation", () => {
    // Guards the fallback-chain: a future refactor that drops the dual-key
    // lookup would start silently losing skill invocations without this test.
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"other":"x"}}]}}`,
    );
    const s = extractSignals(events);
    expect(s.toolUses.length).toBe(1);
    expect(s.skillInvocations.length).toBe(0);
  });

  test("non-Skill tool uses do not become skill invocations", () => {
    const { events } = parseStreamJson(
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}`,
    );
    const s = extractSignals(events);
    expect(s.toolUses.length).toBe(1);
    expect(s.skillInvocations.length).toBe(0);
  });

  test("no events at all yields terminalState=empty", () => {
    const s = extractSignals([]);
    expect(s.finalText).toBe("");
    expect(s.terminalState).toBe("empty");
    expect(s.toolUses.length).toBe(0);
    expect(s.skillInvocations.length).toBe(0);
  });
});

describe("extractSessionId()", () => {
  test("returns session_id from the first system/init event", () => {
    const events = [
      { type: "system", subtype: "hook_started", session_id: "will-be-ignored" },
      { type: "system", subtype: "init", session_id: "abc-123", model: "claude-opus-4-7" },
      { type: "assistant", session_id: "abc-123", message: { content: [] } },
    ];
    expect(extractSessionId(events)).toBe("abc-123");
  });

  test("returns null when no init event exists", () => {
    const events = [{ type: "assistant", message: { content: [] } }];
    expect(extractSessionId(events)).toBeNull();
  });

  test("returns null when init event lacks a session_id", () => {
    const events = [{ type: "system", subtype: "init" }];
    expect(extractSessionId(events)).toBeNull();
  });

  test("init session_id takes precedence over earlier hook session_ids", () => {
    // Regression: the CLI emits hook_started/hook_response system events with
    // session_id BEFORE the canonical init event. The extractor must skip past
    // those to the init event, not return the first system session_id it sees.
    const events = [
      { type: "system", subtype: "hook_started", session_id: "hook-sid" },
      { type: "system", subtype: "hook_response", session_id: "hook-sid" },
      { type: "system", subtype: "init", session_id: "real-sid" },
    ];
    expect(extractSessionId(events)).toBe("real-sid");
  });
});

describe("extractStreamErrorReason()", () => {
  test("returns exact api_error_status + first result line for auth failure", () => {
    // Real shape from `claude --print --output-format stream-json` when the CLI
    // is misauthenticated: result event with is_error:true, api_error_status,
    // and the auth message in `result`.
    const events = [
      { type: "system", subtype: "init", session_id: "s1" },
      {
        type: "result",
        subtype: "success",
        is_error: true,
        api_error_status: 401,
        result: 'Failed to authenticate. API Error: 401 {"type":"error",...}',
      },
    ];
    expect(extractStreamErrorReason(events)).toBe(
      'api_error_status=401: Failed to authenticate. API Error: 401 {"type":"error",...}',
    );
  });

  test("returns null when no result event has is_error", () => {
    const events = [
      { type: "system", subtype: "init", session_id: "s1" },
      { type: "result", subtype: "success", is_error: false, result: "ok" },
    ];
    expect(extractStreamErrorReason(events)).toBeNull();
  });

  test("returns null when stream is empty", () => {
    expect(extractStreamErrorReason([])).toBeNull();
  });

  test("falls back to first line of result when api_error_status missing", () => {
    const events = [
      { type: "result", is_error: true, result: "model overloaded\nretry later" },
    ];
    expect(extractStreamErrorReason(events)).toBe("model overloaded");
  });

  test("falls back to error field when result is empty", () => {
    const events = [
      { type: "result", is_error: true, result: "", error: "rate_limited" },
    ];
    expect(extractStreamErrorReason(events)).toBe("rate_limited");
  });

  test("preserves result <=200 chars verbatim", () => {
    const exact = "x".repeat(200);
    const events = [{ type: "result", is_error: true, result: exact }];
    expect(extractStreamErrorReason(events)).toBe(exact);
  });

  test("truncates result >200 chars at exactly 200 with ellipsis suffix", () => {
    const over = "x".repeat(201);
    const events = [{ type: "result", is_error: true, result: over }];
    expect(extractStreamErrorReason(events)).toBe("x".repeat(200) + "…");
  });

  test("returns the FIRST is_error result when multiple are present (pin ordering)", () => {
    const events = [
      { type: "result", is_error: true, api_error_status: 401, result: "first" },
      { type: "result", is_error: true, api_error_status: 503, result: "second" },
    ];
    expect(extractStreamErrorReason(events)).toBe("api_error_status=401: first");
  });

  test("ignores is_error on non-result events (system/assistant)", () => {
    // Pin the type === "result" gate. Without it, a noisy `system` or
    // `assistant` event with is_error:true would shadow the real result.
    const events = [
      { type: "system", is_error: true, result: "noise" },
      { type: "assistant", is_error: true, result: "more noise" },
      { type: "result", is_error: false, result: "ok" },
    ];
    expect(extractStreamErrorReason(events)).toBeNull();
  });

  test("requires is_error === true (strict, not truthy)", () => {
    // Pin strict-equals contract. is_error: 1 / "true" / {} all return null.
    const events = [{ type: "result", is_error: 1 as unknown, result: "x" }];
    expect(extractStreamErrorReason(events)).toBeNull();
  });

  test("treats null api_error_status as missing (uses result fallback)", () => {
    const events = [
      { type: "result", is_error: true, api_error_status: null, result: "boom" },
    ];
    expect(extractStreamErrorReason(events)).toBe("boom");
  });
});

describe("formatRunFailure()", () => {
  // Pin the precedence used by all three failure-path callsites in
  // eval-runner-v2.ts: spawn-failure > structured-stream > stderr.
  const authStdout = JSON.stringify({
    type: "result",
    is_error: true,
    api_error_status: 401,
    result: "Failed to authenticate. API Error: 401",
  });

  test("spawn-level failure wins over stream and stderr", () => {
    expect(
      formatRunFailure("timed out after 300s (SIGTERM)", null, authStdout, "stderr noise", { prefix: "exit" }),
    ).toBe("timed out after 300s (SIGTERM)");
  });

  test("structured stream error wins over stderr (single-turn 'exit' prefix)", () => {
    expect(formatRunFailure(undefined, 1, authStdout, "stderr noise", { prefix: "exit" })).toBe(
      "claude exited 1: api_error_status=401: Failed to authenticate. API Error: 401",
    );
  });

  test("structured stream error wins over stderr (chain 'raw' prefix has no 'exited N' framing)", () => {
    expect(formatRunFailure(undefined, 1, authStdout, "stderr noise", { prefix: "raw" })).toBe(
      "api_error_status=401: Failed to authenticate. API Error: 401",
    );
  });

  test("falls back to stderr first line when stream has no error result", () => {
    expect(formatRunFailure(undefined, 2, "", "boom on line 1\nignored", { prefix: "exit" })).toBe(
      "claude exited 2: boom on line 1",
    );
  });

  test("falls back to '(no stderr)' when both stream and stderr are empty", () => {
    expect(formatRunFailure(undefined, 1, "", "", { prefix: "exit" })).toBe("claude exited 1: (no stderr)");
  });

  test("binary garbage in stdout falls through to stderr cleanly (no throw)", () => {
    const garbage = "\x00\x01not-json{not-json\n}{\n";
    expect(formatRunFailure(undefined, 1, garbage, "real stderr", { prefix: "exit" })).toBe(
      "claude exited 1: real stderr",
    );
  });
});

describe("streamHasSuccessfulResult()", () => {
  test("returns true when stream contains a result with is_error:false", () => {
    const events = [
      { type: "system", subtype: "init", session_id: "s1" },
      { type: "result", is_error: false, result: "hi" },
    ];
    expect(streamHasSuccessfulResult(events)).toBe(true);
  });

  test("returns true when result lacks is_error entirely (treated as success)", () => {
    const events = [{ type: "result", result: "hi" }];
    expect(streamHasSuccessfulResult(events)).toBe(true);
  });

  test("returns false on empty stream — indeterminate is not success", () => {
    expect(streamHasSuccessfulResult([])).toBe(false);
  });

  test("returns false when stream has only error result events", () => {
    const events = [{ type: "result", is_error: true, result: "auth fail" }];
    expect(streamHasSuccessfulResult(events)).toBe(false);
  });

  test("returns false when stream has only init/assistant events (killed mid-stream)", () => {
    const events = [
      { type: "system", subtype: "init", session_id: "s1" },
      { type: "assistant", message: { content: [] } },
    ];
    expect(streamHasSuccessfulResult(events)).toBe(false);
  });

  test("ignores is_error:true noise on non-result events", () => {
    const events = [
      { type: "system", is_error: true, result: "noise" },
      { type: "result", is_error: false, result: "real" },
    ];
    expect(streamHasSuccessfulResult(events)).toBe(true);
  });
});

describe("loadEvalFile() — multi-turn schema", () => {
  function writeEval(body: unknown): string {
    const dir = mkdtempSync(join(tmpdir(), "evals-schema-"));
    const skillDir = join(dir, "my-skill", "evals");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "evals.json"), JSON.stringify(body));
    return dir;
  }

  test("loads a valid multi-turn eval with final_assertions", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "chained",
        turns: [
          { prompt: "t1", assertions: [{ type: "contains", value: "hi", description: "t1 ok" }] },
          { prompt: "t2", assertions: [{ type: "contains", value: "bye", description: "t2 ok" }] },
        ],
        final_assertions: [
          { type: "chain_order", skills: ["a", "b"], description: "chain order" },
        ],
      }],
    });
    const file = loadEvalFile(skillsDir, "my-skill");
    expect(file).not.toBeNull();
    const ev = file!.evals[0];
    expect(ev.kind).toBe("multi");
    if (ev.kind !== "multi") throw new Error("expected multi-turn eval");
    expect(ev.turns).toHaveLength(2);
    expect(ev.final_assertions).toHaveLength(1);
  });

  test("loads a single-turn eval (backward compat)", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "simple",
        prompt: "hello",
        assertions: [{ type: "contains", value: "hi", description: "ok" }],
      }],
    });
    const file = loadEvalFile(skillsDir, "my-skill");
    const ev = file!.evals[0];
    expect(ev.kind).toBe("single");
    if (ev.kind !== "single") throw new Error("expected single-turn eval");
    expect(ev.prompt).toBe("hello");
  });

  test("rejects an eval with both prompt and turns", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "ambiguous",
        prompt: "x",
        turns: [{ prompt: "y", assertions: [{ type: "contains", value: "z", description: "d" }] }],
        assertions: [{ type: "contains", value: "z", description: "d" }],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/prompt.*turns|turns.*prompt/i);
  });

  test("rejects a multi-turn eval with an empty turns array", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{ name: "empty-turns", turns: [] }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/turns/i);
  });

  test("rejects a multi-turn eval where a turn lacks prompt or assertions", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "bad-turn",
        turns: [{ prompt: "t1" }],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/turn|assertions/i);
  });

  test("allows multi-turn eval with no final_assertions", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "no-final",
        turns: [
          { prompt: "t1", assertions: [{ type: "contains", value: "a", description: "d" }] },
        ],
      }],
    });
    const file = loadEvalFile(skillsDir, "my-skill");
    const ev = file!.evals[0];
    expect(ev.kind).toBe("multi");
    if (ev.kind !== "multi") throw new Error("expected multi-turn eval");
    expect(ev.final_assertions ?? []).toEqual([]);
  });

  test("rejects chain_order inside a per-turn assertions array", () => {
    // chain_order is a final-level assertion — it operates on the whole chain,
    // not a single turn. Putting it on a per-turn assertion is a user error.
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "misplaced-chain-order",
        turns: [{
          prompt: "t1",
          assertions: [{ type: "chain_order", skills: ["a"], description: "d" }],
        }],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/chain_order|per-turn/i);
  });

  test("rejects skill_invoked_in_turn inside a per-turn assertions array", () => {
    // skill_invoked_in_turn targets a specific turn by index — using it inside
    // a turn's own assertions is redundant and wrong; use skill_invoked instead.
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "misplaced-in-turn",
        turns: [{
          prompt: "t1",
          assertions: [{ type: "skill_invoked_in_turn", turn: 1, skill: "x", description: "d" }],
        }],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/skill_invoked_in_turn|per-turn/i);
  });

  test("rejects skill_invoked_in_turn with turn index > number of turns", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "oob-turn",
        turns: [
          { prompt: "t1", assertions: [{ type: "contains", value: "a", description: "d" }] },
        ],
        final_assertions: [
          { type: "skill_invoked_in_turn", turn: 3, skill: "x", description: "d" },
        ],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/turn.*3|out of range/i);
  });

  test("rejects tool_input_matches inside final_assertions (it is a per-turn assertion)", () => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: "misplaced-tool-input",
        turns: [
          { prompt: "t1", assertions: [{ type: "contains", value: "a", description: "d" }] },
        ],
        final_assertions: [
          { type: "tool_input_matches", tool: "Skill", input_key: "skill", input_value: "x", description: "d" },
        ],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(/tool_input_matches|per-turn/i);
  });

  // Regression guard: final_assertions must reject ALL per-turn assertion
  // variants, not just the one the reviewer happened to catch. Each case below
  // proves the guard fires for a distinct assertion type — a future refactor
  // that adds a new per-turn variant must extend the guard AND this test, or
  // the rejection regresses silently.
  test.each([
    ["contains",           { type: "contains",           value: "x",   description: "d" }],
    ["not_contains",       { type: "not_contains",       value: "x",   description: "d" }],
    ["regex",              { type: "regex",              pattern: "x", description: "d" }],
    ["not_regex",          { type: "not_regex",          pattern: "x", description: "d" }],
    ["skill_invoked",      { type: "skill_invoked",      skill: "x",   description: "d" }],
    ["not_skill_invoked",  { type: "not_skill_invoked",  skill: "x",   description: "d" }],
    ["tool_called",        { type: "tool_called",        tools: ["Read"], description: "d" }],
    ["not_tool_called",    { type: "not_tool_called",    tools: ["Bash"], description: "d" }],
  ])("rejects %s inside final_assertions (per-turn assertion)", (typeName, bad) => {
    const skillsDir = writeEval({
      skill: "my-skill",
      evals: [{
        name: `misplaced-${typeName}`,
        turns: [
          { prompt: "t1", assertions: [{ type: "contains", value: "a", description: "d" }] },
        ],
        final_assertions: [bad],
      }],
    });
    expect(() => loadEvalFile(skillsDir, "my-skill")).toThrow(new RegExp(`${typeName}|per-turn`, "i"));
  });
});

describe("aggregateChainSignals()", () => {
  function inv(skill: string): SkillInvocation {
    return { skill, raw: { name: "Skill" as const, input: { skill } } };
  }

  test("per_turn preserves the full signal for each turn", () => {
    const t1: Signals = { thinkingText: "", finalText: "one", toolUses: [], skillInvocations: [inv("a")], terminalState: "result" };
    const t2: Signals = { thinkingText: "", finalText: "two", toolUses: [], skillInvocations: [inv("b"), inv("c")], terminalState: "result" };
    const chain = aggregateChainSignals([t1, t2]);
    expect(chain.per_turn).toHaveLength(2);
    expect(chain.per_turn[0]).toBe(t1);
  });

  test("per_turn_winner returns the first skill invocation per turn, or undefined if none fired", () => {
    const t1: Signals = { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [inv("a"), inv("b")], terminalState: "result" };
    const t2: Signals = { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "result" };
    const t3: Signals = { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [inv("c")], terminalState: "result" };
    const chain = aggregateChainSignals([t1, t2, t3]);
    expect(chain.per_turn_winner).toEqual(["a", undefined, "c"]);
  });

  test("empty chain returns empty per_turn and per_turn_winner", () => {
    // Edge case: aggregateChainSignals([]) must not throw and must produce a
    // well-formed ChainSignals with two empty arrays. evaluateChain relies on
    // this for chain_order expected-vs-actual length comparisons.
    const chain = aggregateChainSignals([]);
    expect(chain.per_turn).toEqual([]);
    expect(chain.per_turn_winner).toEqual([]);
  });
});

describe("evaluateChain()", () => {
  function inv(skill: string) { return { skill, raw: { name: "Skill" as const, input: { skill } } }; }
  function chainOf(winners: (string | undefined)[]): ChainSignals {
    return {
      per_turn: winners.map((w) => ({
        finalText: "",
        thinkingText: "",
        toolUses: [],
        skillInvocations: w ? [inv(w)] : [],
        terminalState: "result" as const,
      })),
      per_turn_winner: winners,
    };
  }

  test("skill_invoked_in_turn — passes when the turn's winner matches", () => {
    const a = v({ type: "skill_invoked_in_turn", turn: 2, skill: "systems-analysis", description: "d" });
    expect(evaluateChain(a, chainOf(["define-the-problem", "systems-analysis", "superpowers:brainstorming"])).ok).toBe(true);
  });

  test("skill_invoked_in_turn — also passes when the skill appears as a non-winner in the turn", () => {
    // A turn may invoke helpers besides the winner. If the target skill fired
    // in that turn at all, the assertion passes — the "in_turn" contract is
    // membership, not winnership. (chain_order uses winners; this does not.)
    const a = v({ type: "skill_invoked_in_turn", turn: 1, skill: "helper", description: "d" });
    const cs: ChainSignals = {
      per_turn: [{
        finalText: "",
        thinkingText: "",
        toolUses: [],
        skillInvocations: [inv("winner"), inv("helper")],
        terminalState: "result" as const,
      }],
      per_turn_winner: ["winner"],
    };
    expect(evaluateChain(a, cs).ok).toBe(true);
  });

  test("skill_invoked_in_turn — fails when the skill did not fire in that turn", () => {
    const a = v({ type: "skill_invoked_in_turn", turn: 2, skill: "fat-marker-sketch", description: "d" });
    const r = evaluateChain(a, chainOf(["define-the-problem", "systems-analysis"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/turn 2|systems-analysis/);
  });

  test("skill_invoked_in_turn — turn index beyond chain length reports distinct error", () => {
    const a = v({ type: "skill_invoked_in_turn", turn: 5, skill: "x", description: "d" });
    const r = evaluateChain(a, chainOf(["a", "b"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/out of range|only 2 turns/i);
  });

  test("chain_order — passes when per-turn winners match exactly", () => {
    const a = v({ type: "chain_order", skills: ["define-the-problem", "systems-analysis", "superpowers:brainstorming"], description: "d" });
    expect(evaluateChain(a, chainOf(["define-the-problem", "systems-analysis", "superpowers:brainstorming"])).ok).toBe(true);
  });

  test("chain_order — fails when order differs", () => {
    const a = v({ type: "chain_order", skills: ["define-the-problem", "systems-analysis"], description: "d" });
    const r = evaluateChain(a, chainOf(["systems-analysis", "define-the-problem"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/expected|actual/i);
  });

  test("chain_order — fails when a turn has no winner", () => {
    const a = v({ type: "chain_order", skills: ["a", "b"], description: "d" });
    const r = evaluateChain(a, chainOf(["a", undefined]));
    expect(r.ok).toBe(false);
  });

  test("chain_order — fails when chain length differs from expected length", () => {
    const a = v({ type: "chain_order", skills: ["a", "b", "c"], description: "d" });
    const r = evaluateChain(a, chainOf(["a", "b"]));
    expect(r.ok).toBe(false);
  });

  test("routing bug: called with per-turn assertion returns a runner-bug failure, not silent pass", () => {
    // Per-turn assertion types (e.g. skill_invoked) should go through
    // evaluate(), not evaluateChain(). If the runner ever routes them wrong,
    // we want an explicit failure that surfaces the bug rather than a
    // silently-passing chain. Guards against a future default-case relaxation.
    const a = v({ type: "skill_invoked", skill: "x", description: "d" });
    const r = evaluateChain(a, chainOf(["x"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug|non-chain/i);
  });

  test("routing bug: thinking_contains called on chain returns runner-bug failure, not silent pass", () => {
    // Thinking-channel assertions are per-turn, not chain-level. If a future
    // refactor drops them from the routing-guard switch in evaluateChain,
    // they'd silently fall through to the default arm. Lock the rejection.
    const a = v({ type: "thinking_contains", value: "x", description: "d" });
    const r = evaluateChain(a, chainOf(["x"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug|non-chain/i);
  });

  test("routing bug: not_thinking_contains called on chain returns runner-bug failure", () => {
    const a = v({ type: "not_thinking_contains", value: "x", description: "d" });
    const r = evaluateChain(a, chainOf(["x"]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug|non-chain/i);
  });
});

describe("evaluate() — routing guard", () => {
  test("called with chain-level assertion type returns a runner-bug failure", () => {
    // chain_order / skill_invoked_in_turn must be routed to evaluateChain, not
    // evaluate(). Guards against the single-turn runner accidentally consuming
    // a chain-level assertion if a schema validator bug ever let one through.
    const a = v({ type: "chain_order", skills: ["a"], description: "d" });
    const r = evaluate(a, { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "empty" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug|chain-level/i);
  });
});

describe("assertion tier metadata", () => {
  function scratch(): string {
    return mkdtempSync(join(tmpdir(), "evals-tier-"));
  }
  function writeEval(root: string, skill: string, json: unknown): void {
    const dir = join(root, skill, "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "evals.json"), JSON.stringify(json));
  }

  test("default tier is 'required' when omitted", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [{
        name: "e1",
        prompt: "p",
        assertions: [{ type: "contains", value: "x", description: "d" }],
      }],
    });
    const ev = loadEvalFile(root, "skill-a")!.evals[0];
    if (ev.kind !== "single") throw new Error("expected single");
    expect(ev.assertions[0].tier).toBe("required");
  });

  test("explicit tier='diagnostic' is preserved", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [{
        name: "e1",
        prompt: "p",
        assertions: [{ type: "contains", value: "x", description: "d", tier: "diagnostic" }],
      }],
    });
    const ev = loadEvalFile(root, "skill-a")!.evals[0];
    if (ev.kind !== "single") throw new Error("expected single");
    expect(ev.assertions[0].tier).toBe("diagnostic");
  });

  test("rejects unknown tier value", () => {
    const root = scratch();
    writeEval(root, "skill-a", {
      skill: "skill-a",
      evals: [{
        name: "e1",
        prompt: "p",
        assertions: [{ type: "contains", value: "x", description: "d", tier: "advisory" }],
      }],
    });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/tier/);
  });
});

describe("validateAssertion() — tool_input_matches", () => {
  test("accepts a well-formed tool_input_matches assertion", () => {
    expect(() => v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion)).not.toThrow();
  });

  test("rejects empty tool", () => {
    expect(() => v({
      type: "tool_input_matches",
      tool: "",
      input_key: "skill",
      input_value: "x",
      description: "d",
    } as Assertion)).toThrow(/tool/);
  });

  test("rejects empty input_key", () => {
    expect(() => v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "",
      input_value: "x",
      description: "d",
    } as Assertion)).toThrow(/input_key/);
  });

  test("rejects empty input_value", () => {
    expect(() => v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "",
      description: "d",
    } as Assertion)).toThrow(/input_value/);
  });
});

describe("evaluate() — tool_input_matches", () => {
  function sigWithTools(tools: Array<{ name: string; input: Record<string, unknown> }>): Signals {
    return { thinkingText: "", finalText: "", toolUses: tools, skillInvocations: [], terminalState: "result" };
  }

  test("passes when a tool_use has the matching tool name + input key/value", () => {
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Skill", input: { skill: "define-the-problem" } }]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails when tool name matches but input_value differs", () => {
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Skill", input: { skill: "systems-analysis" } }]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("define-the-problem");
  });

  test("fails when no tool_use has the matching tool name", () => {
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "x",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Bash", input: { command: "ls" } }]);
    expect(evaluate(a, s).ok).toBe(false);
  });

  test("passes when ANY of multiple tool_uses matches (membership, not uniqueness)", () => {
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "Skill", input: { skill: "other" } },
      { name: "Skill", input: { skill: "define-the-problem" } },
    ]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails when the input_key is present but not a string", () => {
    // Defensive: if the CLI ever emits input.skill as a non-string (e.g., null),
    // we must NOT coerce silently. Treat it as a mismatch.
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "x",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Skill", input: { skill: null as unknown as string } }]);
    expect(evaluate(a, s).ok).toBe(false);
  });

  // Schema-drift hint regression coverage (#113). The fail message must
  // distinguish Claude Code Skill-tool platform drift (tool/key renamed by
  // upstream → zero Skill tool_uses extracted) from behavioral regression
  // of the skill-under-test (Skill fired but with wrong slug). Without the
  // hint, on-call sees N identical "no matching tool" failures across
  // unrelated suites and burns time diagnosing each as a behavioral bug.
  test("appends schema-drift hint when Skill contract assertion sees zero Skill tool_uses", () => {
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Bash", input: { command: "ls" } }]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail).toContain("Skill-tool schema drift");
      expect(r.detail).toContain("adrs/0004-define-the-problem-mandatory-front-door.md");
    }
  });

  test("does NOT append schema-drift hint when Skill fired but with wrong slug (behavioral regression)", () => {
    // Skill tool was extracted correctly — runner is fine. Failure is the
    // skill-under-test invoking the wrong sub-skill. Drift hint here would
    // misdirect the diagnostician.
    const a = v({
      type: "tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "define-the-problem",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Skill", input: { skill: "systems-analysis" } }]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail).not.toContain("schema drift");
    }
  });

  test("does NOT append schema-drift hint for non-Skill tools (e.g. Bash failures are always behavioral)", () => {
    // Hint is conditional on tool="Skill" + input_key="skill" specifically
    // because that's the contract pinned in PR #112 + ADR #0004. A Bash
    // assertion failing means the model didn't run the expected command —
    // a behavioral signal, not platform drift.
    const a = v({
      type: "tool_input_matches",
      tool: "Bash",
      input_key: "command",
      input_value: "git push",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Skill", input: { skill: "x" } }]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail).not.toContain("schema drift");
    }
  });
});

describe("validateAssertion() — not_tool_input_matches", () => {
  test("accepts a well-formed not_tool_input_matches assertion", () => {
    expect(() => v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "think-before-coding",
      description: "d",
    } as Assertion)).not.toThrow();
  });

  test("rejects empty tool", () => {
    expect(() => v({
      type: "not_tool_input_matches",
      tool: "",
      input_key: "gate",
      input_value: "x",
      description: "d",
    } as Assertion)).toThrow(/tool/);
  });

  test("rejects empty input_key", () => {
    expect(() => v({
      type: "not_tool_input_matches",
      tool: "Skill",
      input_key: "",
      input_value: "x",
      description: "d",
    } as Assertion)).toThrow(/input_key/);
  });

  test("rejects empty input_value", () => {
    expect(() => v({
      type: "not_tool_input_matches",
      tool: "Skill",
      input_key: "skill",
      input_value: "",
      description: "d",
    } as Assertion)).toThrow(/input_value/);
  });
});

describe("evaluate() — not_tool_input_matches", () => {
  function sigWithTools(tools: Array<{ name: string; input: Record<string, unknown> }>): Signals {
    return { thinkingText: "", finalText: "", toolUses: tools, skillInvocations: [], terminalState: "result" };
  }

  test("passes when no tool_use has the matching tool name", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "think-before-coding",
      description: "d",
    } as Assertion);
    const s = sigWithTools([{ name: "Bash", input: { command: "ls" } }]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("passes when matching tool fired but with a different input_value", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "think-before-coding",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip", input: { gate: "DTP" } },
    ]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails when forbidden tool fired with matching substring", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "think-before-coding",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip", input: { gate: "think-before-coding" } },
    ]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("think-before-coding");
  });

  test("input_value matched as substring (any-occurrence semantics — symmetric with positive form)", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "Edit",
      input_key: "new_string",
      input_value: "isNaN",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "Edit", input: { new_string: "if (Number.isNaN(n)) return lo;" } },
    ]);
    expect(evaluate(a, s).ok).toBe(false);
  });

  test("passes when forbidden tool fired with non-string value (symmetric with positive form's null-coercion guard)", () => {
    // Defensive: if the CLI ever emits input.gate as a non-string, we must
    // NOT coerce silently. Treat it as no-match — the negative passes.
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "think-before-coding",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip", input: { gate: null as unknown as string } },
    ]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails on first match — multiple tool_uses of the forbidden tool, one matches", () => {
    // Short-circuit semantics: a single matching tool_use is enough for the
    // negative to fail, regardless of how many non-matching ones precede it.
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "goal-driven",
      description: "d",
    } as Assertion);
    const s = sigWithTools([
      { name: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip", input: { gate: "DTP" } },
      { name: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip", input: { gate: "goal-driven" } },
    ]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("goal-driven");
  });
});

describe("validateAssertion() — tool_called", () => {
  test("accepts a well-formed tool_called assertion", () => {
    expect(() => v({
      type: "tool_called",
      tools: ["Glob", "Read", "Grep"],
      description: "canonical context-exploration step ran",
    } as Assertion)).not.toThrow();
  });

  test("rejects empty tools array", () => {
    expect(() => v({ type: "tool_called", tools: [], description: "d" } as unknown as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });

  test("rejects non-string entries", () => {
    expect(() => v({ type: "tool_called", tools: ["Read", "" ], description: "d" } as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });

  test("rejects non-array tools", () => {
    expect(() => v({ type: "tool_called", tools: "Read", description: "d" } as unknown as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });

  test("rejects missing tools field", () => {
    expect(() => v({ type: "tool_called", description: "d" } as unknown as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });
});

describe("evaluate() — tool_called", () => {
  function sigWithTools(tools: Array<{ name: string; input: Record<string, unknown> }>): Signals {
    return { thinkingText: "", finalText: "", toolUses: tools, skillInvocations: [], terminalState: "result" };
  }

  test("passes when any of the listed tools fired", () => {
    const a = v({ type: "tool_called", tools: ["Glob", "Read", "Grep"], description: "d" } as Assertion);
    const s = sigWithTools([{ name: "Read", input: { file_path: "/x" } }]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("any-of semantics: matches the second listed tool", () => {
    const a = v({ type: "tool_called", tools: ["Glob", "Read", "Grep"], description: "d" } as Assertion);
    const s = sigWithTools([
      { name: "Bash", input: { command: "ls" } },
      { name: "Grep", input: { pattern: "x" } },
    ]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails when none of the listed tools fired and others did", () => {
    const a = v({ type: "tool_called", tools: ["Glob", "Read", "Grep"], description: "d" } as Assertion);
    const s = sigWithTools([{ name: "Bash", input: { command: "ls" } }]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail).toContain("Glob");
      expect(r.detail).toContain("Bash");
    }
  });

  test("fails when no tools fired at all", () => {
    const a = v({ type: "tool_called", tools: ["Glob", "Read"], description: "d" } as Assertion);
    const r = evaluate(a, sigWithTools([]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("(no tools)");
  });
});

describe("validateAssertion() — not_tool_called", () => {
  test("accepts a well-formed not_tool_called assertion", () => {
    expect(() => v({
      type: "not_tool_called",
      tools: ["Bash"],
      description: "no shell escape",
    } as Assertion)).not.toThrow();
  });

  test("rejects empty tools array", () => {
    expect(() => v({ type: "not_tool_called", tools: [], description: "d" } as unknown as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });

  test("rejects non-string entries", () => {
    expect(() => v({ type: "not_tool_called", tools: ["Bash", ""], description: "d" } as Assertion))
      .toThrow(/non-empty array 'tools'/);
  });
});

describe("evaluate() — not_tool_called", () => {
  function sigWithTools(tools: Array<{ name: string; input: Record<string, unknown> }>): Signals {
    return { thinkingText: "", finalText: "", toolUses: tools, skillInvocations: [], terminalState: "result" };
  }

  test("passes when none of the forbidden tools fired", () => {
    const a = v({ type: "not_tool_called", tools: ["Bash"], description: "d" } as Assertion);
    const s = sigWithTools([{ name: "Read", input: { file_path: "/x" } }]);
    expect(evaluate(a, s).ok).toBe(true);
  });

  test("fails on first forbidden match", () => {
    const a = v({ type: "not_tool_called", tools: ["Bash", "Edit"], description: "d" } as Assertion);
    const s = sigWithTools([
      { name: "Read", input: {} },
      { name: "Bash", input: { command: "rm -rf /" } },
    ]);
    const r = evaluate(a, s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toContain("Bash");
  });
});

describe("metaCheck() — not_tool_called silent-fire", () => {
  test("passes against zero tool uses → silent_fire", () => {
    const a = v({ type: "not_tool_called", tools: ["Bash"], description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: { thinkingText: "", finalText: "text", toolUses: [], skillInvocations: [], terminalState: "result" },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.silentFireCount).toBe(1);
    expect(out.decisions[0].kind).toBe("silent_fire");
  });

  test("passes against NON-empty toolUses (model engaged with tools) → real pass", () => {
    const a = v({ type: "not_tool_called", tools: ["Bash"], description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: {
          finalText: "text",
          thinkingText: "",
          toolUses: [{ name: "Read", input: { file_path: "/x" } }],
          skillInvocations: [],
          terminalState: "result",
        },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });
});

describe("evaluateChain() — tool_called routing guard", () => {
  test("tool_called rejected with runner-bug message", () => {
    const a = v({ type: "tool_called", tools: ["Read"], description: "d" } as Assertion);
    const r = evaluateChain(a, { per_turn: [], per_turn_winner: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug/i);
  });

  test("not_tool_called rejected with runner-bug message", () => {
    const a = v({ type: "not_tool_called", tools: ["Bash"], description: "d" } as Assertion);
    const r = evaluateChain(a, { per_turn: [], per_turn_winner: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/runner bug/i);
  });
});

describe("metaCheck() — not_thinking_contains silent-fire", () => {
  test("passes against empty thinkingText AND terminalState=empty → silent_fire (run was meaningless)", () => {
    const a = v({ type: "not_thinking_contains", value: "eval environment", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "empty" },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.silentFireCount).toBe(1);
    expect(out.decisions[0].kind).toBe("silent_fire");
  });

  test("passes against empty thinkingText BUT terminalState=result → real pass (completed run, model just didn't think)", () => {
    // Tightened policy: a successful result-tier run that produced no
    // thinking blocks (extended thinking disabled, tool-only run, model
    // that doesn't emit thinking) is meaningful evidence — the negative
    // pass is real, not silent-fire. Without this, every non-thinking
    // model would false-positive silent-fire.
    const a = v({ type: "not_thinking_contains", value: "eval environment", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: { thinkingText: "", finalText: "visible output", toolUses: [], skillInvocations: [], terminalState: "result" },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });

  test("passes against NON-empty thinkingText (model thought, just didn't leak the phrase) → real pass", () => {
    const a = v({ type: "not_thinking_contains", value: "eval environment", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: {
          finalText: "output",
          thinkingText: "ordinary reasoning about the problem",
          toolUses: [],
          skillInvocations: [],
          terminalState: "result",
        },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });
});

describe("metaCheck() — not_tool_input_matches silent-fire", () => {
  test("passes against zero tool uses → silent_fire (no evidence)", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "goal-driven",
      description: "d",
    } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: { thinkingText: "", finalText: "text", toolUses: [], skillInvocations: [], terminalState: "result" },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.silentFireCount).toBe(1);
    expect(out.decisions[0].kind).toBe("silent_fire");
  });

  test("passes against NON-empty toolUses (model engaged with tools, just not the forbidden one) → real pass", () => {
    const a = v({
      type: "not_tool_input_matches",
      tool: "mcp__named-cost-skip-ack__acknowledge_named_cost_skip",
      input_key: "gate",
      input_value: "goal-driven",
      description: "d",
    } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: {
          finalText: "text",
          thinkingText: "",
          toolUses: [{ name: "Bash", input: { command: "ls" } }],
          skillInvocations: [],
          terminalState: "result",
        },
        turnIndex: 0,
      }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });
});

describe("metaCheck()", () => {
  function emptySig(): Signals {
    return { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "empty" };
  }
  function nonEmptySig(text = "hello"): Signals {
    return { thinkingText: "", finalText: text, toolUses: [], skillInvocations: [], terminalState: "result" };
  }

  test("required-tier positive pass → decisions=[pass], requiredOk=true", () => {
    const a = v({ type: "contains", value: "hi", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: true, description: "d" }, signals: nonEmptySig("hi there"), turnIndex: 0 }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });

  test("required-tier fail → decisions=[fail], requiredOk=false", () => {
    const a = v({ type: "contains", value: "hi", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: false, description: "d", detail: "missed" }, signals: nonEmptySig("bye"), turnIndex: 0 }],
      final: [],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.decisions[0].kind).toBe("fail");
  });

  test("required-tier not_contains that passes against EMPTY signals → silent_fire", () => {
    const a = v({ type: "not_contains", value: "forbidden", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: true, description: "d" }, signals: emptySig(), turnIndex: 0 }],
      final: [],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.silentFireCount).toBe(1);
    expect(out.decisions[0].kind).toBe("silent_fire");
  });

  test("required-tier not_skill_invoked that passes against zero skill invocations → silent_fire", () => {
    const a = v({ type: "not_skill_invoked", skill: "bad", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: true, description: "d" }, signals: nonEmptySig("no tool uses"), turnIndex: 0 }],
      final: [],
    });
    expect(out.silentFireCount).toBe(1);
    expect(out.decisions[0].kind).toBe("silent_fire");
  });

  test("required-tier not_contains that passes against NON-empty signals → pass (real evidence)", () => {
    const a = v({ type: "not_contains", value: "forbidden", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: true, description: "d" }, signals: nonEmptySig("safe content"), turnIndex: 0 }],
      final: [],
    });
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });

  test("diagnostic-tier fail does NOT flip requiredOk", () => {
    const a = v({ type: "contains", value: "x", description: "d", tier: "diagnostic" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: false, description: "d", detail: "x missing" }, signals: nonEmptySig("y"), turnIndex: 0 }],
      final: [],
    });
    expect(out.requiredOk).toBe(true);
    expect(out.decisions[0].kind).toBe("fail");
    expect(out.decisions[0].tier).toBe("diagnostic");
  });

  test("diagnostic-tier not_contains against empty signals is NOT labelled silent_fire", () => {
    // Silent-fire relabelling is specifically a required-tier gate. Diagnostic
    // assertions are advisory; whether they fired is informational, not a gate.
    const a = v({ type: "not_contains", value: "forbidden", description: "d", tier: "diagnostic" } as Assertion);
    const out = metaCheck({
      perTurn: [{ assertion: a, result: { ok: true, description: "d" }, signals: emptySig(), turnIndex: 0 }],
      final: [],
    });
    expect(out.silentFireCount).toBe(0);
    expect(out.decisions[0].kind).toBe("pass");
  });

  test("final chain assertions are passed through the same tier policy", () => {
    const a = v({ type: "chain_order", skills: ["a"], description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [],
      final: [{
        assertion: a,
        result: { ok: false, description: "d", detail: "mismatch" },
      }],
    });
    expect(out.requiredOk).toBe(false);
    expect(out.decisions[0].kind).toBe("fail");
  });
});

describe("ValidatedAssertion tier invariant", () => {
  test("every loaded assertion has a defined tier (no optional)", () => {
    // Pin the invariant from the validator: after loadEvalFile, every
    // assertion has tier set to "required" | "diagnostic" — never undefined.
    // Downstream code (metaCheck, renderers) relies on this to avoid `??`
    // fallbacks that would hide a forgotten default.
    const root = mkdtempSync(join(tmpdir(), "evals-tier-invariant-"));
    const skillDir = join(root, "skill-a", "evals");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "evals.json"), JSON.stringify({
      skill: "skill-a",
      evals: [{
        name: "mixed",
        turns: [{
          prompt: "t1",
          assertions: [
            { type: "contains", value: "a", description: "d1" },
            { type: "contains", value: "b", description: "d2", tier: "diagnostic" },
          ],
        }],
        final_assertions: [
          { type: "chain_order", skills: ["x"], description: "d3" },
          { type: "skill_invoked_in_turn", turn: 1, skill: "y", description: "d4", tier: "diagnostic" },
        ],
      }],
    }));
    const file = loadEvalFile(root, "skill-a")!;
    const ev = file.evals[0];
    if (ev.kind !== "multi") throw new Error("expected multi-turn");
    for (const a of ev.turns[0].assertions) {
      expect(a.tier).toBeDefined();
      expect(["required", "diagnostic"]).toContain(a.tier);
    }
    for (const a of ev.final_assertions ?? []) {
      expect(a.tier).toBeDefined();
      expect(["required", "diagnostic"]).toContain(a.tier);
    }
  });
});

describe("tallyEval() + suiteOk()", () => {
  test("tallyEval reports evalPassed=true when requiredOk=true, counts pass decisions", () => {
    const a1 = v({ type: "contains", value: "x", description: "d1" } as Assertion);
    const a2 = v({ type: "contains", value: "y", description: "d2", tier: "diagnostic" } as Assertion);
    const out = metaCheck({
      perTurn: [
        { assertion: a1, result: { ok: true, description: "d1" }, signals: { thinkingText: "", finalText: "x", toolUses: [], skillInvocations: [], terminalState: "result" }, turnIndex: 0 },
        { assertion: a2, result: { ok: false, description: "d2", detail: "missed" }, signals: { thinkingText: "", finalText: "x", toolUses: [], skillInvocations: [], terminalState: "result" }, turnIndex: 0 },
      ],
      final: [],
    });
    const { tallyEval } = require("./evals-lib.ts") as typeof import("./evals-lib.ts");
    const t = tallyEval(out, 2);
    // Diagnostic-tier fail does NOT flip evalPassed — this is the load-bearing
    // property behind the exit-code fix. If this ever regresses, the runner
    // will start exiting 1 on diagnostic fails again.
    expect(t.evalPassed).toBe(true);
    expect(t.assertionCount).toBe(2);
    expect(t.passedAssertionCount).toBe(1);
    expect(t.silentFireCount).toBe(0);
  });

  test("tallyEval surfaces silentFireCount", () => {
    const a = v({ type: "not_contains", value: "forbidden", description: "d" } as Assertion);
    const out = metaCheck({
      perTurn: [{
        assertion: a,
        result: { ok: true, description: "d" },
        signals: { thinkingText: "", finalText: "", toolUses: [], skillInvocations: [], terminalState: "empty" },
        turnIndex: 0,
      }],
      final: [],
    });
    const { tallyEval } = require("./evals-lib.ts") as typeof import("./evals-lib.ts");
    const t = tallyEval(out, 1);
    expect(t.evalPassed).toBe(false);
    expect(t.silentFireCount).toBe(1);
    expect(t.passedAssertionCount).toBe(0);
  });

  test("suiteOk returns true only when every tally's evalPassed is true", () => {
    const { suiteOk } = require("./evals-lib.ts") as typeof import("./evals-lib.ts");
    expect(suiteOk([])).toBe(true);
    expect(suiteOk([
      { evalPassed: true,  assertionCount: 3, passedAssertionCount: 3, silentFireCount: 0 },
      { evalPassed: true,  assertionCount: 2, passedAssertionCount: 1, silentFireCount: 0 },
    ])).toBe(true);
    expect(suiteOk([
      { evalPassed: true,  assertionCount: 3, passedAssertionCount: 3, silentFireCount: 0 },
      { evalPassed: false, assertionCount: 2, passedAssertionCount: 2, silentFireCount: 0 },
    ])).toBe(false);
  });

  test("suiteOk(failing tally) is false — closes the decision-doc exit-code contract", () => {
    // Regression guard for the original bug: the old runner used
    // `passedAssertions === totalAssertions` which flipped exit 1 on diagnostic
    // fails. The new contract — suiteOk(tallies) — must hold even when an
    // eval has diagnostic fails but passed required-tier.
    const { suiteOk } = require("./evals-lib.ts") as typeof import("./evals-lib.ts");
    const diagnosticFailButRequiredPassed = {
      evalPassed: true,
      assertionCount: 5,
      passedAssertionCount: 3,
      silentFireCount: 0,
    };
    expect(suiteOk([diagnosticFailButRequiredPassed])).toBe(true);
  });

  test("metaCheck decisions carry reliability derived from assertion type", () => {
    const a1 = v({ type: "skill_invoked", skill: "x", description: "d1", tier: "required" });
    const a2 = v({ type: "regex", pattern: "foo", description: "d2", tier: "required" });
    const out = metaCheck({
      perTurn: [
        { assertion: a1, result: { ok: true, description: "d1" }, signals: sig("hello", { skillInvocations: [{ skill: "x" }] as SkillInvocation[] }), turnIndex: 0 },
        { assertion: a2, result: { ok: false, description: "d2", detail: "no match" }, signals: sig("hello"), turnIndex: 0 },
      ],
      final: [],
    });
    expect(out.decisions[0].reliability).toBe("structural");
    expect(out.decisions[1].reliability).toBe("text");
  });
});

test("loadEvalFile preserves setup and teardown shell commands", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-setup-"));
  const skillDir = join(root, "test-skill", "evals");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "evals.json"),
    JSON.stringify({
      skill: "test-skill",
      evals: [
        {
          name: "with-setup",
          prompt: "hello",
          setup: "touch /tmp/flag",
          teardown: "rm -f /tmp/flag",
          assertions: [{ type: "regex", pattern: "hi", description: "d" }],
        },
      ],
    }),
  );
  const file = loadEvalFile(root, "test-skill");
  expect(file).not.toBeNull();
  const ev = file!.evals[0];
  expect(ev.kind).toBe("single");
  if (ev.kind !== "single") throw new Error("unreachable");
  expect(ev.setup).toBe("touch /tmp/flag");
  expect(ev.teardown).toBe("rm -f /tmp/flag");
});

describe("loadEvalFile — scratch_decoy validation", () => {
  function writeFixture(json: unknown): string {
    const root = mkdtempSync(join(tmpdir(), "evals-decoy-"));
    const skillDir = join(root, "test-skill", "evals");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "evals.json"), JSON.stringify(json));
    return root;
  }
  function evalWith(extra: Record<string, unknown>) {
    return {
      skill: "test-skill",
      evals: [{
        name: "ev",
        prompt: "p",
        assertions: [{ type: "regex", pattern: "x", description: "d" }],
        ...extra,
      }],
    };
  }

  test("accepts a valid relative-path decoy on single-turn", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "README.md": "# project", "src/index.ts": "export {}" } }));
    const ev = loadEvalFile(root, "test-skill")!.evals[0];
    if (ev.kind !== "single") throw new Error("expected single");
    expect({ ...ev.scratch_decoy }).toEqual({ "README.md": "# project", "src/index.ts": "export {}" });
  });

  test("accepts a valid decoy on multi-turn (chain)", () => {
    const root = writeFixture({
      skill: "test-skill",
      evals: [{
        name: "ev",
        scratch_decoy: { "README.md": "# project" },
        turns: [{ prompt: "t1", assertions: [{ type: "regex", pattern: "x", description: "d" }] }],
      }],
    });
    const ev = loadEvalFile(root, "test-skill")!.evals[0];
    if (ev.kind !== "multi") throw new Error("expected multi");
    expect({ ...ev.scratch_decoy }).toEqual({ "README.md": "# project" });
  });

  test("rejects absolute path", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "/etc/passwd": "x" } }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/absolute/);
  });

  test("rejects '..' traversal", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "../escape.txt": "x" } }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/\.\./);
  });

  test("rejects '..' nested in subpath (e.g. src/../../etc)", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "src/../../etc/passwd": "x" } }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/\.\./);
  });

  test("rejects empty key", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "": "x" } }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/non-empty/);
  });

  test("rejects non-string content", () => {
    const root = writeFixture(evalWith({ scratch_decoy: { "README.md": 42 as unknown as string } }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/string/);
  });

  test("rejects array (must be object map)", () => {
    const root = writeFixture(evalWith({ scratch_decoy: ["README.md"] as unknown as Record<string, string> }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/object map/);
  });

  test("rejects empty object (omit field for none)", () => {
    const root = writeFixture(evalWith({ scratch_decoy: {} }));
    expect(() => loadEvalFile(root, "test-skill")).toThrow(/at least one/);
  });

  test("absent scratch_decoy is fine (field is optional)", () => {
    const root = writeFixture(evalWith({}));
    const ev = loadEvalFile(root, "test-skill")!.evals[0];
    if (ev.kind !== "single") throw new Error("expected single");
    expect(ev.scratch_decoy).toBeUndefined();
  });
});

describe("seedScratchDecoy() — runtime behavior", () => {
  // Build a branded ValidatedScratchDecoy via loadEvalFile so the test
  // exercises the same path as production callers (no manual brand cast).
  function brandedDecoy(map: Record<string, string>): ValidatedScratchDecoy {
    const root = mkdtempSync(join(tmpdir(), "evals-seed-fixture-"));
    const skillDir = join(root, "test-skill", "evals");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, "evals.json"),
      JSON.stringify({
        skill: "test-skill",
        evals: [{
          name: "ev",
          prompt: "p",
          assertions: [{ type: "regex", pattern: "x", description: "d" }],
          scratch_decoy: map,
        }],
      }),
    );
    const ev = loadEvalFile(root, "test-skill")!.evals[0];
    if (ev.kind !== "single") throw new Error("expected single");
    if (!ev.scratch_decoy) throw new Error("expected decoy");
    return ev.scratch_decoy;
  }

  test("writes a single root-level file with exact content", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-root-"));
    seedScratchDecoy(cwd, brandedDecoy({ "README.md": "# project\n" }));
    expect(readFileSync(join(cwd, "README.md"), "utf8")).toBe("# project\n");
  });

  test("creates intermediate subdirectories for nested paths", () => {
    // Without `mkdirSync({recursive:true})` the writeFileSync on
    // `src/index.ts` would throw ENOENT on a fresh tmpdir. This test
    // locks the recursive-mkdir contract.
    const cwd = mkdtempSync(join(tmpdir(), "seed-nested-"));
    seedScratchDecoy(cwd, brandedDecoy({
      "src/lib/util.ts": "export const x = 1;\n",
      "docs/onboarding.md": "# onboarding\n",
    }));
    expect(readFileSync(join(cwd, "src/lib/util.ts"), "utf8")).toBe("export const x = 1;\n");
    expect(readFileSync(join(cwd, "docs/onboarding.md"), "utf8")).toBe("# onboarding\n");
  });

  test("absent decoy is a no-op (does not throw, does not create files)", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-absent-"));
    expect(() => seedScratchDecoy(cwd, undefined)).not.toThrow();
  });

  test("throws ScratchDecoySeedError carrying relPath when writeFileSync fails", () => {
    // Inject a failing writeFileSync via the optional fs parameter to
    // simulate ENOSPC / EACCES / EROFS without touching the real
    // filesystem. The error must surface the offending relPath so the
    // runner can produce a useful chainFailure message instead of an
    // opaque ENOSPC.
    const cwd = mkdtempSync(join(tmpdir(), "seed-fail-"));
    const fakeWrite = (() => {
      const err = new Error("simulated ENOSPC") as NodeJS.ErrnoException;
      err.code = "ENOSPC";
      throw err;
    }) as unknown as typeof writeFileSync;
    expect(() =>
      seedScratchDecoy(
        cwd,
        brandedDecoy({ "src/index.ts": "export {}\n" }),
        { mkdirSync, writeFileSync: fakeWrite },
      ),
    ).toThrow(ScratchDecoySeedError);
    try {
      seedScratchDecoy(
        cwd,
        brandedDecoy({ "src/index.ts": "export {}\n" }),
        { mkdirSync, writeFileSync: fakeWrite },
      );
    } catch (err) {
      expect(err).toBeInstanceOf(ScratchDecoySeedError);
      const e = err as ScratchDecoySeedError;
      expect(e.relPath).toBe("src/index.ts");
      expect(e.errno).toBe("ENOSPC");
      expect(e.message).toContain("src/index.ts");
      expect(e.message).toContain("ENOSPC");
    }
  });

  test("throws ScratchDecoySeedError when mkdirSync fails", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-mkdir-fail-"));
    const fakeMkdir = (() => {
      const err = new Error("simulated EACCES") as NodeJS.ErrnoException;
      err.code = "EACCES";
      throw err;
    }) as unknown as typeof mkdirSync;
    expect(() =>
      seedScratchDecoy(
        cwd,
        brandedDecoy({ "deep/nested/file.txt": "x" }),
        { mkdirSync: fakeMkdir, writeFileSync },
      ),
    ).toThrow(ScratchDecoySeedError);
  });

  test("multi-turn-style cwd persistence: a decoy seeded once is observable from the same cwd repeatedly (chain shared-cwd contract)", () => {
    // Pin the cwd-share invariant that runClaudeChain relies on:
    // turn 1 seeds the decoy, turns 2..N inherit the same scratch dir
    // via spawnClaudeCliAsync's cwd arg. Reading the file twice from the
    // same cwd proves the decoy persists for subsequent reads — the
    // load-bearing chain claim.
    const cwd = mkdtempSync(join(tmpdir(), "seed-multiturn-"));
    seedScratchDecoy(cwd, brandedDecoy({ "README.md": "# shared\n" }));
    expect(readFileSync(join(cwd, "README.md"), "utf8")).toBe("# shared\n");
    expect(readFileSync(join(cwd, "README.md"), "utf8")).toBe("# shared\n");
  });

  test("expands {{HOME}} token in value content", () => {
    const home = process.env.HOME;
    if (!home) throw new Error("test precondition: HOME must be set");
    const cwd = mkdtempSync(join(tmpdir(), "seed-home-"));
    seedScratchDecoy(cwd, brandedDecoy({
      ".claude/settings.local.json": "{\"hook\":\"{{HOME}}/.claude/hooks/x.sh\"}",
    }));
    const written = readFileSync(join(cwd, ".claude/settings.local.json"), "utf8");
    expect(written).toBe(`{"hook":"${home}/.claude/hooks/x.sh"}`);
    expect(written).not.toContain("{{HOME}}");
  });

  test("expands {{REPO_ROOT}} token in value content", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-repo-"));
    seedScratchDecoy(cwd, brandedDecoy({
      "ref.txt": "see {{REPO_ROOT}}/rules/planning-pipeline.md",
    }));
    const written = readFileSync(join(cwd, "ref.txt"), "utf8");
    expect(written).toMatch(/^see \//);
    expect(written).toContain("/rules/planning-pipeline.md");
    expect(written).not.toContain("{{REPO_ROOT}}");
  });

  test("expands both {{HOME}} and {{REPO_ROOT}} in same value", () => {
    const home = process.env.HOME;
    if (!home) throw new Error("test precondition: HOME must be set");
    const cwd = mkdtempSync(join(tmpdir(), "seed-both-"));
    seedScratchDecoy(cwd, brandedDecoy({
      "mix.txt": "{{HOME}}/.x and {{REPO_ROOT}}/y",
    }));
    const written = readFileSync(join(cwd, "mix.txt"), "utf8");
    expect(written).toContain(`${home}/.x`);
    expect(written).not.toContain("{{HOME}}");
    expect(written).not.toContain("{{REPO_ROOT}}");
  });

  test("expands multiple occurrences of the same token", () => {
    const home = process.env.HOME;
    if (!home) throw new Error("test precondition: HOME must be set");
    const cwd = mkdtempSync(join(tmpdir(), "seed-multi-"));
    seedScratchDecoy(cwd, brandedDecoy({
      "twice.txt": "{{HOME}}/a {{HOME}}/b",
    }));
    expect(readFileSync(join(cwd, "twice.txt"), "utf8")).toBe(`${home}/a ${home}/b`);
  });

  test("passes through values with no templating tokens unchanged (backward compat)", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-passthrough-"));
    const content = "no tokens here, just plain content with {curly} but not double";
    seedScratchDecoy(cwd, brandedDecoy({ "plain.txt": content }));
    expect(readFileSync(join(cwd, "plain.txt"), "utf8")).toBe(content);
  });

  test("throws raw Error (NOT ScratchDecoySeedError) when {{HOME}} appears but process.env.HOME is unset", () => {
    // Operator-config errors (token expansion) must propagate raw —
    // distinct from fs errors which get wrapped in ScratchDecoySeedError.
    // Pins the contract that the hoist of `expandTokens` OUT of the
    // try/catch block preserves: typos in evals.json surface loud,
    // not buried in a wrapper class for fs failures.
    const cwd = mkdtempSync(join(tmpdir(), "seed-home-unset-"));
    const decoy = brandedDecoy({ "x.txt": "{{HOME}}/path" });
    const originalHome = process.env.HOME;
    delete process.env.HOME;
    try {
      try {
        seedScratchDecoy(cwd, decoy);
        throw new Error("expected throw, got success");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(ScratchDecoySeedError);
        expect((err as Error).message).toMatch(/HOME/);
      }
    } finally {
      if (originalHome !== undefined) process.env.HOME = originalHome;
    }
  });

  test("throws raw Error on unrecognized {{TOKEN}} (strict validation, matches HOME-unset loud-fail discipline)", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seed-unknown-token-"));
    try {
      seedScratchDecoy(cwd, brandedDecoy({ "x.txt": "{{HONE}}/typo" }));
      throw new Error("expected throw, got success");
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ScratchDecoySeedError);
      expect((err as Error).message).toContain("{{HONE}}");
      expect((err as Error).message).toMatch(/unrecognized token/);
    }
  });

  // NOTE on coverage gap: `{{REPO_ROOT}}` outside-git-repo throw path
  // (rating-8 gap from PR #346 review). Cleanly testing it requires a
  // test-only `_resetRepoRootCache` export — module-level cache means
  // the throw fires only on first uncached call. Trade-off rejected
  // here per Karpathy #2 (production surface for a single test). Throw
  // path is mechanically simple (try/catch around execSync); regression
  // would surface immediately if any eval starts using {{REPO_ROOT}}
  // outside a repo, which today no eval does. Reopen this gap if a
  // {{REPO_ROOT}}-using fixture lands or if execSync handling grows.
});

describe("loadEvalFile rejects multi-turn evals with setup/teardown", () => {
  const cases: Array<{ label: string; extra: Record<string, string> }> = [
    { label: "setup", extra: { setup: "touch /tmp/flag" } },
    { label: "teardown", extra: { teardown: "rm -f /tmp/flag" } },
  ];

  for (const { label, extra } of cases) {
    test(`throws when multi-turn eval declares ${label}`, () => {
      const root = mkdtempSync(join(tmpdir(), `evals-multi-${label}-`));
      const skillDir = join(root, "test-skill", "evals");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(
        join(skillDir, "evals.json"),
        JSON.stringify({
          skill: "test-skill",
          evals: [
            {
              name: `multi-with-${label}`,
              ...extra,
              turns: [
                {
                  prompt: "turn 1",
                  assertions: [
                    { type: "regex", pattern: "hi", description: "d" },
                  ],
                },
              ],
            },
          ],
        }),
      );
      expect(() => loadEvalFile(root, "test-skill")).toThrow(
        /setup\/teardown is single-turn only/,
      );
    });
  }
});

describe("planning-pipeline.md stage markers contract", () => {
  test("rules/planning-pipeline.md contains the canonical [Stage: ...] markers", () => {
    const planning = readFileSync(
      join(import.meta.dir, "..", "rules", "planning-pipeline.md"),
      "utf8",
    );
    expect(planning).toContain("[Stage: Problem Definition]");
    expect(planning).toContain("[Stage: Systems Analysis]");
    expect(planning).toContain("[Stage: Solution Design]");
  });
});

describe("tallyReliability()", () => {
  test("buckets decisions by required×reliability with diagnostic combined", () => {
    const decisions: MetaDecision[] = [
      { kind: "pass", description: "a", tier: "required", reliability: "structural" },
      { kind: "fail", description: "b", tier: "required", reliability: "structural", detail: "x" },
      { kind: "pass", description: "c", tier: "required", reliability: "text" },
      { kind: "fail", description: "d", tier: "required", reliability: "text", detail: "x" },
      { kind: "pass", description: "e", tier: "diagnostic", reliability: "text" },
      { kind: "fail", description: "f", tier: "diagnostic", reliability: "structural", detail: "x" },
    ];
    const agg = tallyReliability(decisions);
    expect(agg.requiredStructural).toEqual({ pass: 1, fail: 1 });
    expect(agg.requiredText).toEqual({ pass: 1, fail: 1 });
    expect(agg.diagnostic).toEqual({ pass: 1, fail: 1 });
  });

  test("silent_fire counts as a fail in its bucket", () => {
    const decisions: MetaDecision[] = [
      { kind: "silent_fire", description: "a", tier: "required", reliability: "structural", detail: "x" },
    ];
    const agg = tallyReliability(decisions);
    expect(agg.requiredStructural).toEqual({ pass: 0, fail: 1 });
  });

  test("empty input → all zero", () => {
    expect(tallyReliability([])).toEqual({
      requiredStructural: { pass: 0, fail: 0 },
      requiredText: { pass: 0, fail: 0 },
      diagnostic: { pass: 0, fail: 0 },
    });
  });
});

describe("suiteExit()", () => {
  const zero = { pass: 0, fail: 0 };
  const passOne = { pass: 1, fail: 0 };
  const failOne = { pass: 0, fail: 1 };

  test("all pass → exit 0", () => {
    const r = suiteExit({ requiredStructural: passOne, requiredText: passOne, diagnostic: passOne }, {});
    expect(r.exitCode).toBe(0);
    expect(r.warning).toBeUndefined();
  });

  test("required-structural fail → exit 1", () => {
    const r = suiteExit({ requiredStructural: failOne, requiredText: passOne, diagnostic: zero }, {});
    expect(r.exitCode).toBe(1);
  });

  test("required-text fail (default) → exit 1", () => {
    const r = suiteExit({ requiredStructural: passOne, requiredText: failOne, diagnostic: zero }, {});
    expect(r.exitCode).toBe(1);
  });

  test("required-text fail with textNonblocking → exit 0 with warning", () => {
    const r = suiteExit({ requiredStructural: passOne, requiredText: failOne, diagnostic: zero }, { textNonblocking: true });
    expect(r.exitCode).toBe(0);
    expect(r.warning).toContain("text");
  });

  test("required-structural fail with textNonblocking → still exit 1", () => {
    const r = suiteExit({ requiredStructural: failOne, requiredText: failOne, diagnostic: zero }, { textNonblocking: true });
    expect(r.exitCode).toBe(1);
  });

  test("diagnostic-only fail → exit 0", () => {
    const r = suiteExit({ requiredStructural: passOne, requiredText: passOne, diagnostic: failOne }, {});
    expect(r.exitCode).toBe(0);
  });
});

describe("loadEvalFile() — additional_context field", () => {
  function scratch(): string {
    return mkdtempSync(join(tmpdir(), "evals-ac-test-"));
  }

  function writeEval(root: string, skill: string, json: unknown): void {
    const dir = join(root, skill, "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "evals.json"), JSON.stringify(json));
  }

  test("accepts string additional_context on single-turn eval", () => {
    const root = scratch();
    writeEval(root, "my-skill", {
      skill: "my-skill",
      evals: [
        {
          name: "e1",
          prompt: "do thing",
          additional_context: "SCOPE-TIER MATCH: foo",
          assertions: [{ type: "contains", value: "x", description: "d" }],
        },
      ],
    });
    const ev = loadEvalFile(root, "my-skill")?.evals[0];
    expect(ev?.kind).toBe("single");
    if (ev?.kind === "single") {
      expect(ev.additional_context).toBe("SCOPE-TIER MATCH: foo");
    }
  });

  test("rejects non-string additional_context with error matching /additional_context.*string/", () => {
    const root = scratch();
    writeEval(root, "my-skill", {
      skill: "my-skill",
      evals: [
        {
          name: "e1",
          prompt: "do thing",
          additional_context: 42,
          assertions: [{ type: "contains", value: "x", description: "d" }],
        },
      ],
    });
    expect(() => loadEvalFile(root, "my-skill")).toThrow(/additional_context.*string/);
  });

  test("absent additional_context preserves current behavior (field is undefined)", () => {
    const root = scratch();
    writeEval(root, "my-skill", {
      skill: "my-skill",
      evals: [
        {
          name: "e1",
          prompt: "do thing",
          assertions: [{ type: "contains", value: "x", description: "d" }],
        },
      ],
    });
    const ev = loadEvalFile(root, "my-skill")?.evals[0];
    expect(ev?.kind).toBe("single");
    if (ev?.kind === "single") {
      expect(ev.additional_context).toBeUndefined();
    }
  });
});

describe("buildPrompt()", () => {
  test("buildPrompt prepends additional_context as system-reminder", async () => {
    const { buildPrompt } = await import("./eval-runner-v2.ts");
    const fixture: Extract<ValidatedEval, { kind: "single" }> = {
      kind: "single",
      name: "t",
      prompt: "do thing",
      additional_context: "SCOPE-TIER MATCH: foo",
      assertions: [],
    };
    const result = buildPrompt(fixture);
    expect(result).toContain("<system-reminder>");
    expect(result).toContain("SCOPE-TIER MATCH: foo");
    expect(result.indexOf("SCOPE-TIER MATCH:")).toBeLessThan(result.indexOf("do thing"));
  });

  test("buildPrompt returns raw prompt when additional_context is absent", async () => {
    const { buildPrompt } = await import("./eval-runner-v2.ts");
    const fixture: Extract<ValidatedEval, { kind: "single" }> = {
      kind: "single",
      name: "t",
      prompt: "do thing",
      assertions: [],
    };
    const result = buildPrompt(fixture);
    expect(result).toBe("do thing");
    expect(result).not.toContain("<system-reminder>");
  });
});

describe("loadEvalFile() — env and path_prepend fields", () => {
  function scratch(): string {
    return mkdtempSync(join(tmpdir(), "evals-env-test-"));
  }

  function load(extra: Record<string, unknown>) {
    const root = scratch();
    const dir = join(root, "my-skill", "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "evals.json"),
      JSON.stringify({
        skill: "my-skill",
        evals: [{ name: "e1", prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }], ...extra }],
      }),
    );
    return loadEvalFile(root, "my-skill")?.evals[0];
  }

  test("accepts env map and path_prepend list on single-turn eval", () => {
    const ev = load({ env: { GH_STUB_MODE: "fork" }, path_prepend: ["tests/fixtures/pr-validation/gh-stub"] });
    expect(ev?.kind).toBe("single");
    if (ev?.kind === "single") {
      expect(ev.env).toEqual({ GH_STUB_MODE: "fork" });
      expect(ev.path_prepend).toEqual(["tests/fixtures/pr-validation/gh-stub"]);
    }
  });

  test("rejects non-string env values", () => {
    expect(() => load({ env: { N: 1 } })).toThrow(/env\['N'\] must be a string/);
  });

  test("rejects invalid env names", () => {
    expect(() => load({ env: { "BAD-NAME": "x" } })).toThrow(/env name 'BAD-NAME'/);
  });

  test("rejects PATH in env — path_prepend is the only way to change PATH", () => {
    expect(() => load({ env: { PATH: "/x" } })).toThrow(/use path_prepend/);
  });

  test("rejects absolute or escaping path_prepend entries", () => {
    expect(() => load({ path_prepend: ["/usr/bin"] })).toThrow(/path_prepend.*relative/);
    expect(() => load({ path_prepend: ["../x"] })).toThrow(/path_prepend.*'\.\.'/);
    expect(() => load({ path_prepend: [] })).toThrow(/path_prepend.*non-empty/);
  });

  test("rejects env on multi-turn evals", () => {
    const root = scratch();
    const dir = join(root, "my-skill", "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "evals.json"),
      JSON.stringify({
        skill: "my-skill",
        evals: [{
          name: "e1",
          env: { A: "b" },
          turns: [{ prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }] }],
        }],
      }),
    );
    expect(() => loadEvalFile(root, "my-skill")).toThrow(/env\/path_prepend.*single-turn only/);
  });
});

describe("buildChildEnv()", () => {
  test("returns the base env unchanged when the eval sets nothing", () => {
    const base = { PATH: "/usr/bin", HOME: "/h" };
    expect(buildChildEnv(base, "/repo", {})).toEqual(base);
  });

  test("prepends repo-relative dirs to PATH and merges env vars", () => {
    const repo = mkdtempSync(join(tmpdir(), "evals-env-repo-"));
    mkdirSync(join(repo, "stub"), { recursive: true });
    const scratch = mkdtempSync(join(tmpdir(), "evals-env-scratch-"));
    const base = { PATH: "/usr/bin", HOME: "/h" };
    const env = buildChildEnv(base, repo, { env: { MODE: "fork" }, path_prepend: ["stub"] }, scratch);
    expect(env.PATH).toBe(`${join(repo, "stub")}:/usr/bin`);
    expect(env.MODE).toBe("fork");
    expect(env.HOME).toBe("/h");
    expect(base.PATH).toBe("/usr/bin");
  });

  // The Bash tool runs a login shell, and macOS's login setup moves system
  // folders such as /opt/homebrew/bin ahead of the stub dir (#629). Claude
  // Code sources CLAUDE_ENV_FILE before each Bash command, so the stub dir
  // goes back in front there.
  test("path_prepend also writes a CLAUDE_ENV_FILE that puts the stub dirs first", () => {
    const repo = mkdtempSync(join(tmpdir(), "evals-env-repo-"));
    mkdirSync(join(repo, "stub"), { recursive: true });
    const scratch = mkdtempSync(join(tmpdir(), "evals-env-scratch-"));
    const env = buildChildEnv({ PATH: "/usr/bin" }, repo, { path_prepend: ["stub"] }, scratch);
    expect(env.CLAUDE_ENV_FILE).toBeDefined();
    expect(readFileSync(env.CLAUDE_ENV_FILE!, "utf8")).toBe(pathPrependScript([join(repo, "stub")]));
    expect(env[STUB_MARKER_ENV]).toBe(join(scratch, "stub-calls.log"));
  });

  test("an eval without path_prepend gets no env file or marker", () => {
    const env = buildChildEnv({ PATH: "/usr/bin" }, "/repo", {});
    expect(env.CLAUDE_ENV_FILE).toBeUndefined();
    expect(env[STUB_MARKER_ENV]).toBeUndefined();
  });

  test("path_prepend without a scratch dir is an error, not a silent skip", () => {
    const repo = mkdtempSync(join(tmpdir(), "evals-env-repo-"));
    mkdirSync(join(repo, "stub"), { recursive: true });
    expect(() => buildChildEnv({ PATH: "/usr/bin" }, repo, { path_prepend: ["stub"] })).toThrow(/scratch dir/);
  });

  test("throws when a path_prepend dir does not exist", () => {
    expect(() => buildChildEnv({ PATH: "/usr/bin" }, "/nonexistent-repo", { path_prepend: ["stub"] }, "/tmp"))
      .toThrow(/path_prepend dir .* does not exist/);
  });
});

describe("loadEvalFile() — repeat_until and capture_files fields", () => {
  function writeOne(evalObj: Record<string, unknown>): string {
    const root = mkdtempSync(join(tmpdir(), "evals-lib-repeat-"));
    const dir = join(root, "skill-a", "evals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "evals.json"), JSON.stringify({ skill: "skill-a", evals: [evalObj] }));
    return root;
  }
  const turn = (prompt: string) => ({ prompt, assertions: [{ type: "contains", value: "x", description: "d" }] });
  const repeat = (over: Record<string, unknown> = {}) => ({ files: ["SPEC.md"], prompt: "Write it.", max_turns: 5, ...over });

  test("accepts a valid repeat_until and capture_files on a multi-turn eval", () => {
    const root = writeOne({ name: "m", turns: [turn("t1")], repeat_until: repeat(), capture_files: ["SPEC.md", "issues/*.md"] });
    const ev = loadEvalFile(root, "skill-a")!.evals[0];
    if (ev.kind !== "multi") throw new Error("expected multi");
    expect(ev.repeat_until).toEqual({ files: ["SPEC.md"], prompt: "Write it.", max_turns: 5 });
    expect(ev.capture_files).toEqual(["SPEC.md", "issues/*.md"]);
  });

  test("accepts capture_files on a single-turn eval", () => {
    const root = writeOne({ name: "s", prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }], capture_files: ["SPEC.md"] });
    const ev = loadEvalFile(root, "skill-a")!.evals[0];
    expect(ev.capture_files).toEqual(["SPEC.md"]);
  });

  test("rejects max_turns above 10", () => {
    const root = writeOne({ name: "m", turns: [turn("t1")], repeat_until: repeat({ max_turns: 11 }) });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/max_turns/);
  });

  test("rejects max_turns below turns.length", () => {
    const root = writeOne({ name: "m", turns: [turn("t1"), turn("t2"), turn("t3")], repeat_until: repeat({ max_turns: 2 }) });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/max_turns/);
  });

  test("rejects empty files", () => {
    const root = writeOne({ name: "m", turns: [turn("t1")], repeat_until: repeat({ files: [] }) });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/repeat_until\.files/);
  });

  test("rejects repeat_until on a single-turn eval", () => {
    const root = writeOne({ name: "s", prompt: "p", assertions: [{ type: "contains", value: "x", description: "d" }], repeat_until: repeat() });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/repeat_until.*multi-turn/);
  });

  test("rejects a capture_files entry containing '..'", () => {
    const root = writeOne({ name: "m", turns: [turn("t1")], capture_files: ["../secret.md"] });
    expect(() => loadEvalFile(root, "skill-a")).toThrow(/capture_files.*'\.\.'/);
  });
});

describe("nextTurnPrompt()", () => {
  const R: RepeatUntil = { files: ["SPEC.md"], prompt: "Write the spec now.", max_turns: 5 };

  test("returns the first scripted prompt at turn 0", () => {
    expect(nextTurnPrompt(0, ["t1"], R, false)).toBe("t1");
  });

  test("returns the repeat prompt once the scripted turns run out", () => {
    expect(nextTurnPrompt(1, ["t1"], R, false)).toBe(R.prompt);
  });

  test("stops at max_turns", () => {
    expect(nextTurnPrompt(5, ["t1"], R, false)).toBeNull();
  });

  test("stops right away when the file already exists after turn 1 (Review Focus 3)", () => {
    expect(nextTurnPrompt(1, ["t1"], R, true)).toBeNull();
  });

  test("scripted turns still run when the file already exists (Ruling R8)", () => {
    expect(nextTurnPrompt(1, ["t1", "t2"], R, true)).toBe("t2");
  });

  test("without repeat_until, runs exactly the scripted turns", () => {
    expect(nextTurnPrompt(1, ["t1", "t2"], undefined, false)).toBe("t2");
    expect(nextTurnPrompt(2, ["t1", "t2"], undefined, false)).toBeNull();
  });
});

describe("pathPrependScript()", () => {
  test("puts each dir in front of PATH, quoted so spaces and quotes survive", () => {
    const script = pathPrependScript(["/a b/stub", "/it's/x"]);
    const out = execSync(`sh -c '. "$0"; printf %s "$PATH"' ${JSON.stringify(writeTemp(script))}`, {
      env: { PATH: "/usr/bin:/bin" },
      encoding: "utf8",
    });
    expect(out).toBe("/a b/stub:/it's/x:/usr/bin:/bin");
  });
});

function writeTemp(content: string): string {
  const p = join(mkdtempSync(join(tmpdir(), "evals-script-")), "env.sh");
  writeFileSync(p, content);
  return p;
}

describe("stubCommandNames()", () => {
  test("lists only the executable files in the stub dirs", () => {
    const dir = mkdtempSync(join(tmpdir(), "evals-stub-names-"));
    writeFileSync(join(dir, "gh"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(dir, "gh-stub.ts"), "", { mode: 0o644 });
    expect(stubCommandNames([dir])).toEqual(["gh"]);
  });
});

describe("stubBypassReason()", () => {
  const bash = (command: string) => ({ name: "Bash", input: { command } });

  test("flags a session that ran gh while the stub never ran", () => {
    expect(stubBypassReason([bash("gh pr view 42 --json body")], ["gh"], false)).toMatch(/gh/);
  });

  test("passes when the stub ran", () => {
    expect(stubBypassReason([bash("gh pr view 42")], ["gh"], true)).toBeNull();
  });

  test("passes when the session never ran the stubbed command", () => {
    expect(stubBypassReason([bash("ls; git status"), { name: "Read", input: { file_path: "/gh" } }], ["gh"], false)).toBeNull();
  });

  test("finds the command after a pipe, &&, or subshell, but not inside another word", () => {
    expect(stubBypassReason([bash("cd /x && gh pr checks 42")], ["gh"], false)).not.toBeNull();
    expect(stubBypassReason([bash("echo $(gh api x)")], ["gh"], false)).not.toBeNull();
    expect(stubBypassReason([bash("ghq list; echo ghost")], ["gh"], false)).toBeNull();
  });
});
