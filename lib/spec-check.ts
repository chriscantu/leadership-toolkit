// Finds the goals in a spec and flags each one that has nothing concrete to
// check against. Pure: text in, report out. File and hook I/O live in
// bin/spec-check.ts. Design: docs/superpowers/specs/2026-12-11-spec-validator-design.md
//
// This checks shape, not meaning: an anchor proves a goal names something
// checkable, not that the check tests the goal. /deepen review judges that.

export type SpecKind = "deepen" | "design";
export type GapCode = "no-criteria" | "empty-check" | "no-anchor";

export interface Gap {
  code: GapCode;
  /** The requirement ID (R1, R2, ...) for deepen specs; null for design specs. */
  goalId: string | null;
  message: string;
}

export interface SpecReport {
  /** Set when the file isn't the kind of spec its name suggests, so it wasn't checked. */
  skippedReason: string | null;
  gaps: Gap[];
}

/** One goal needs at least one of these. Names feed the no-anchor message. */
export const ANCHOR_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  // A backticked span counts only if it looks like a command or a path:
  // a known program first, a flag, a slash, or a dotted name. Any backticked
  // word would let `verify it works` pass.
  {
    name: "command",
    pattern:
      /`(?:(?:bun|bunx|npm|npx|pnpm|yarn|node|deno|git|gh|curl|jq|grep|rg|sed|awk|fish|bash|sh|zsh|make|pytest|python3?|cargo|go|swift|xcodebuild|shellcheck|tsc|test|ls|cat|wc|diff|cmp|find|docker)\b[^`]*|[^`]*(?:\s--?\w|\/|\w\.\w)[^`]*)`/,
  },
  {
    name: "number",
    pattern:
      /[≥≤<>]=?\s*\d|=\s*\d|\b(at least|at most|exactly|under|over|within|fewer than|more than|no more than)\s+\d|\b\d+\s+of\s+\d+\b/i,
  },
  { name: "status code", pattern: /\bexit(s|ed)?\s*(code\s*)?\d+\b|\b(HTTP|status|returns?)\s+\d{3}\b/i },
  {
    name: "number",
    pattern: /\b\d+(\.\d+)?\s*(%|(ms|s|sec|seconds|minutes?|kb|mb|gb|lines?|words?|tokens?|runs?|rows?|items?|files?)\b)/i,
  },
  {
    name: "file",
    pattern: /(^|[\s(])[\w./~-]*\w\.(ts|tsx|js|mjs|json|md|sh|fish|ya?ml|toml|py|swift|txt|html|css|log)\b/i,
  },
];

const CRITERIA_HEADING = /\b(success|acceptance|criteria|verification|done when|how we['’]ll know)\b/i;
const DESIGN_SPEC_PATH = /(^|\/)docs\/superpowers\/specs\/[^/]+-design\.md$/;
const QUOTE_LIMIT = 60;

const anchorTypes = [...new Set(ANCHOR_PATTERNS.map((a) => a.name))];
const ANCHOR_LIST = `${anchorTypes.slice(0, -1).join(", ")}, or ${anchorTypes.at(-1)}`;

export function classifySpec(path: string): SpecKind | null {
  if (path.split("/").pop() === "SPEC.md") return "deepen";
  if (DESIGN_SPEC_PATH.test(path)) return "design";
  return null;
}

export function hasAnchor(text: string): boolean {
  return ANCHOR_PATTERNS.some(({ pattern }) => pattern.test(text));
}

export function checkSpec(text: string, kind: SpecKind, label: string): SpecReport {
  const lines = blankOutFences(text.replace(/\r\n/g, "\n").split("\n"));
  return kind === "deepen" ? checkDeepen(lines, label) : checkDesign(lines, label);
}

interface Heading {
  index: number;
  level: number;
  text: string;
}

/** Fenced code can quote headings (a template, an example), so it is never parsed. */
function blankOutFences(lines: string[]): string[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (fence === null) {
      if (marker) fence = marker;
      return marker ? "" : line;
    }
    if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    return "";
  });
}

function findHeadings(lines: string[]): Heading[] {
  return lines.flatMap((line, index) => {
    const match = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    return match ? [{ index, level: match[1].length, text: match[2] }] : [];
  });
}

/** Lines after `heading` up to the next heading of the same or higher level. */
function sectionBody(lines: string[], headings: Heading[], heading: Heading): string[] {
  const next = headings.find((h) => h.index > heading.index && h.level <= heading.level);
  return lines.slice(heading.index + 1, next?.index ?? lines.length);
}

function splitRow(row: string): string[] {
  const cells = row.split(/(?<!\\)\|/).map((cell) => cell.trim());
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells;
}

function quote(text: string): string {
  return text.length > QUOTE_LIMIT ? `"${text.slice(0, QUOTE_LIMIT)}…"` : `"${text}"`;
}

function checkDeepen(lines: string[], label: string): SpecReport {
  const headings = findHeadings(lines);
  const requirements = headings.find((h) => h.text.toLowerCase() === "requirements");
  if (!requirements) {
    return { skippedReason: "no ## Requirements heading, so not a /deepen spec", gaps: [] };
  }
  const rows = sectionBody(lines, headings, requirements).filter((line) => /^\s*\|\s*R\d+\s*\|/.test(line));
  if (rows.length === 0) {
    return {
      skippedReason: null,
      gaps: [{ code: "no-criteria", goalId: null, message: `${label}: Requirements table has no R<n> rows.` }],
    };
  }
  const gaps = rows.flatMap((row): Gap[] => {
    const cells = splitRow(row);
    const goalId = cells[0];
    const check = cells.length > 2 ? cells[cells.length - 1] : "";
    if (check === "") {
      return [{ code: "empty-check", goalId, message: `${label} ${goalId}: check is empty.` }];
    }
    if (hasAnchor(check)) return [];
    const message = `${label} ${goalId}: check ${quote(check)} has no ${ANCHOR_LIST} to check against.`;
    return [{ code: "no-anchor", goalId, message }];
  });
  return { skippedReason: null, gaps };
}

function checkDesign(lines: string[], label: string): SpecReport {
  const headings = findHeadings(lines);
  // The H1 is the document title. Its section is the whole file, so a title
  // like "Verification pipeline" must not count as the criteria heading.
  const criteria = headings.find((h) => h.level > 1 && CRITERIA_HEADING.test(h.text));
  if (!criteria) {
    const message = `${label}: no criteria section (a heading with success, acceptance, criteria, verification, done when, or how we'll know).`;
    return { skippedReason: null, gaps: [{ code: "no-criteria", goalId: null, message }] };
  }
  const goals = goalItems(sectionBody(lines, headings, criteria));
  if (goals.length === 0) {
    const message = `${label}: criteria section "${criteria.text}" has no goals.`;
    return { skippedReason: null, gaps: [{ code: "no-criteria", goalId: null, message }] };
  }
  const gaps = goals
    .filter((goal) => !hasAnchor(goal))
    .map((goal): Gap => ({
      code: "no-anchor",
      goalId: null,
      message: `${label}: goal ${quote(goal)} has no ${ANCHOR_LIST} to check against.`,
    }));
  return { skippedReason: null, gaps };
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}/;

/** Bullets, numbered items, checkboxes, and table data rows; not headers or lead-ins ending in ":". */
function goalItems(body: string[]): string[] {
  return body.flatMap((line, i): string[] => {
    const isTableRow = /^\s*\|/.test(line);
    if (isTableRow) {
      const isHeader = TABLE_SEPARATOR.test(body[i + 1] ?? "");
      if (isHeader || TABLE_SEPARATOR.test(line)) return [];
      return [splitRow(line).join(" | ")];
    }
    const item = line.match(BULLET)?.[1]?.trim();
    if (!item || item.endsWith(":")) return [];
    return [item];
  });
}
