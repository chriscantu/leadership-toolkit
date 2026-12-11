#!/usr/bin/env bun
// Flags spec goals that are missing or have nothing concrete to check against.
// Checks /deepen SPEC.md files and docs/superpowers/specs/*-design.md files;
// every other file is ignored. Never reads file contents into logs.
//
// Usage:
//   bun run bin/spec-check.ts <file-or-folder>...   one "path: message" line per gap
//                                                  exit 0 clean, 1 gaps, 2 bad input
//   bun run bin/spec-check.ts --hook <path>         PostToolUse JSON on stdout (only
//                                                  when there is something to say),
//                                                  "verdict=... gap_count=N" on stderr,
//                                                  always exit 0
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { checkSpec, classifySpec, type SpecReport } from "../lib/spec-check.ts";

const SKIPPED_DIRS = new Set(["node_modules", ".git"]);

function specFilesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => !(entry.isDirectory() && SKIPPED_DIRS.has(entry.name)))
    .flatMap((entry) => specFilesUnder(join(path, entry.name)))
    .filter((file) => classifySpec(file) !== null);
}

function reportFor(path: string, label: string): SpecReport {
  const kind = classifySpec(path);
  if (kind === null) throw new Error(`not a spec file: ${path}`);
  return checkSpec(readFileSync(path, "utf8"), kind, label);
}

function hookPayload(context: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: context } });
}

function runHook(path: string): void {
  const verdict = (name: string, gapCount = 0) => console.error(`verdict=${name} gap_count=${gapCount}`);
  if (classifySpec(path) === null) return verdict("ignored");
  let report: SpecReport;
  try {
    report = reportFor(path, basename(path));
  } catch (error) {
    console.log(hookPayload(`spec-check did not run: ${(error as Error).message}`));
    return verdict("error");
  }
  if (report.skippedReason !== null) return verdict("skipped");
  if (report.gaps.length === 0) return verdict("clean");
  const lines = report.gaps.map((gap) => `- ${gap.message}`).join("\n");
  console.log(hookPayload(`spec-check found ${report.gaps.length} gap(s) in ${path}:\n${lines}`));
  verdict("gaps", report.gaps.length);
}

function runCommand(paths: string[]): number {
  let files: string[];
  try {
    files = paths.flatMap(specFilesUnder).sort();
  } catch (error) {
    console.error(`spec-check: ${(error as Error).message}`);
    return 2;
  }
  let gapCount = 0;
  for (const file of files) {
    let report: SpecReport;
    try {
      report = reportFor(file, file);
    } catch (error) {
      console.error(`spec-check: ${file}: ${(error as Error).message}`);
      return 2;
    }
    if (report.skippedReason !== null) console.log(`${file}: skipped (${report.skippedReason})`);
    for (const gap of report.gaps) console.log(gap.message);
    gapCount += report.gaps.length;
  }
  return gapCount > 0 ? 1 : 0;
}

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: { hook: { type: "string" } },
  allowPositionals: true,
});

if (values.hook !== undefined) {
  runHook(values.hook);
  process.exit(0);
}
if (positionals.length === 0) {
  console.error("usage: spec-check <file-or-folder>... | spec-check --hook <path>");
  process.exit(2);
}
process.exit(runCommand(positionals));
