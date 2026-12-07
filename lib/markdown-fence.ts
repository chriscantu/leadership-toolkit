// Fencing rule shared by the eval runner (which writes captured files into a
// transcript) and the deepen-task grader (which reads them back and fences them
// again for blind packets). Both sides must agree, or a parsed block ends early.

/**
 * A backtick fence one longer than the longest backtick run in `content`
 * (at least 3), so code blocks inside the content can't close it.
 */
export function fenceFor(content: string): string {
  const longestRun = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longestRun + 1));
}
