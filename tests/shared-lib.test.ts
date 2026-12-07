import { describe, expect, test } from "bun:test";
import { fenceFor } from "../lib/markdown-fence.ts";
import { mean, median, sum } from "../lib/stats.ts";

describe("median", () => {
  test("odd count: the middle value", () => expect(median([3, 1, 2])).toBe(2));
  test("even count: the mean of the two middle values", () => expect(median([4, 1, 3, 2])).toBe(2.5));
  test("does not reorder the caller's array", () => {
    const xs = [3, 1, 2];
    median(xs);
    expect(xs).toEqual([3, 1, 2]);
  });
  test("empty: NaN, not 0", () => expect(median([])).toBeNaN());
});

describe("mean and sum", () => {
  test("mean", () => expect(mean([1, 2, 6])).toBe(3));
  test("mean of nothing is NaN", () => expect(mean([])).toBeNaN());
  test("sum of nothing is 0", () => expect(sum([])).toBe(0));
});

describe("fenceFor", () => {
  test("plain text gets three backticks", () => expect(fenceFor("hello")).toBe("```"));
  test("content with a ``` block gets a longer fence", () => expect(fenceFor("a\n```ts\nx\n```")).toBe("````"));
  test("a long inline run sets the length", () => expect(fenceFor("``````")).toBe("```````"));
});
