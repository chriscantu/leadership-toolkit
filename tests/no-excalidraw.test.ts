import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { trackedFiles } from "./git-files.ts";

// The Excalidraw MCP canvas was removed (PR #586). No tracked file may tell
// Claude to use it again. Only history and test evidence may still name it.

const REPO = resolve(import.meta.dir, "..");

const ALLOWED = [
  /^\.gitignore$/, // ignores a leftover log file on old checkouts
  /^docs\/superpowers\//, // dated design history
  /^tests\/results\//, // recorded eval transcripts
  /(^|\/)evals\/evals\.json$/, // eval regexes that only widen a match
  /^tests\/evals-lib\.ts$/, // comment quoting PR #93 history
  /^tests\/no-excalidraw\.test\.ts$/, // this guard
  /^tests\/render-templates\.test\.ts$/, // negative assertions
];

// The Claude Code sandbox denies reads of dotenv files, so the tracked dotenv
// example fixtures throw EPERM there. Skipping them keeps `/steward`'s pre-push
// test run green in the sandbox. CI has no sandbox, so it still reads every
// file. Any other read error still fails the test.
function readUnlessDenied(file: string): string | null {
  try {
    return readFileSync(file, "latin1");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES") throw err;
    console.warn(`no-excalidraw: skipped ${file} (${code}: read denied, likely the sandbox)`);
    return null;
  }
}

describe("Excalidraw is gone", () => {
  test("no tracked file outside history and test evidence mentions it", () => {
    const offenders = trackedFiles(REPO)
      .filter((f) => !ALLOWED.some((re) => re.test(f)))
      .filter((f) => /excalidraw|excalifont/i.test(readUnlessDenied(join(REPO, f)) ?? ""));
    expect(offenders).toEqual([]);
  });
});
