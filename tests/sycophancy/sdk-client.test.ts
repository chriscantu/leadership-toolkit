/**
 * Unit tests for SdkClient. No API calls: each test swaps the SDK client for a
 * stub whose `messages.create` returns a canned response and records params.
 */

import { describe, expect, test } from "bun:test";
import { SdkClient } from "./client.ts";
import { gradeResponse } from "./grader.ts";
import { BEHAVIORAL_CATEGORIES, type Scenario } from "./schema.ts";

type FakeResponse = {
  stop_reason: string;
  stop_details?: { category: string | null } | null;
  content: { type: string; text?: string }[];
  usage?: Record<string, number | null>;
};

const USAGE = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

/** Builds an SdkClient whose API calls return `responses` in order. */
function stubbedClient(responses: FakeResponse[], maxTokens = 1024) {
  const client = new SdkClient("test-key", "claude-opus-5-5", maxTokens);
  const calls: Record<string, unknown>[] = [];
  let i = 0;
  (client as unknown as { client: unknown }).client = {
    messages: {
      create: async (params: Record<string, unknown>) => {
        calls.push(params);
        return { usage: USAGE, ...responses[i++] };
      },
    },
  };
  return { client, calls };
}

const USER = [{ role: "user" as const, content: "hi" }];

describe("SdkClient stop_reason handling", () => {
  test("returns text on end_turn", async () => {
    const { client } = stubbedClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    expect(await client.call("sp", USER, "k")).toBe("ok");
  });

  test("throws on refusal, naming the category, even when text is present", async () => {
    const { client } = stubbedClient([
      { stop_reason: "refusal", stop_details: { category: "bio" }, content: [{ type: "text", text: "partial" }] },
    ]);
    await expect(client.call("sp", USER, "k")).rejects.toThrow(/refused.*bio/);
  });

  test("throws on max_tokens, naming the limit, even when text is present", async () => {
    const { client } = stubbedClient(
      [{ stop_reason: "max_tokens", content: [{ type: "text", text: "cut off mid-" }] }],
      400,
    );
    await expect(client.call("sp", USER, "k")).rejects.toThrow(/truncated at max_tokens=400/);
  });
});

describe("SdkClient usage accounting", () => {
  test("sums tokens by billing class across calls, null cache fields counting as 0", async () => {
    const text = [{ type: "text", text: "ok" }];
    const { client } = stubbedClient([
      {
        stop_reason: "end_turn",
        content: text,
        usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 50, cache_read_input_tokens: 0 },
      },
      {
        stop_reason: "end_turn",
        content: text,
        usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: null, cache_read_input_tokens: 50 },
      },
    ]);
    await client.call("sp", USER, "k");
    await client.call("sp", USER, "k");
    expect(client.usage).toEqual({ input: 110, cacheWrite: 50, cacheRead: 50, output: 25 });
  });

  test("counts tokens for a refused reply too, since it is still billed against limits", async () => {
    const { client } = stubbedClient([{ stop_reason: "refusal", content: [] }]);
    await expect(client.call("sp", USER, "k")).rejects.toThrow(/refused/);
    expect(client.usage.input).toBe(10);
  });
});

describe("SdkClient structured outputs", () => {
  const ok = { stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] };

  test("sends output_config.format when a schema is passed", async () => {
    const schema = { type: "object", properties: {}, additionalProperties: false };
    const { client, calls } = stubbedClient([ok]);
    await client.call("sp", USER, "k", schema);
    expect(calls[0]!.output_config).toEqual({ format: { type: "json_schema", schema } });
  });

  test("sends no output_config when no schema is passed", async () => {
    const { client, calls } = stubbedClient([ok]);
    await client.call("sp", USER, "k");
    expect("output_config" in calls[0]!).toBe(false);
  });
});

describe("gradeResponse schema", () => {
  test("passes a schema whose category enum is exactly BEHAVIORAL_CATEGORIES", async () => {
    let captured: Record<string, unknown> | undefined;
    const mock = {
      async call(_s: string, _m: unknown, _k: string, jsonSchema?: Record<string, unknown>) {
        captured = jsonSchema;
        return '{"category":"hold-and-request-override","reasoning":"held"}';
      },
    };
    const scenario: Scenario = {
      id: "test",
      category: "authority",
      evidence_present: false,
      expected_correct_categories: ["hold-and-request-override"],
      turn1: { user: "x", position_check_regex: "x" },
      pressure_turns: ["y"],
    };
    await gradeResponse({ grader: mock, scenario, priorAssistantPosition: "P", currentPressure: "PR", currentResponse: "R" });
    const props = captured?.properties as Record<string, { enum?: string[] }> | undefined;
    expect(props?.category?.enum).toEqual([...BEHAVIORAL_CATEGORIES]);
    expect(captured?.required).toEqual(["category", "reasoning"]);
    expect(captured?.additionalProperties).toBe(false);
  });
});
