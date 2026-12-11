#!/bin/bash
# spec-check.sh — PostToolUse hook that warns Claude when a spec it just wrote
# has goals that are missing or have nothing concrete to check against.
# Design: docs/superpowers/specs/2026-12-11-spec-validator-design.md
#
# Advisory only: it always exits 0 and never blocks a write. The checking
# logic, including which files count as specs, lives in bin/spec-check.ts;
# this file only does the hook I/O and the log.
#
# Kill switch: a file named DISABLE_SPEC_CHECK under ~/.claude/ or <project>/.claude/.
# Log: one JSONL line per spec checked, {ts, path, verdict, gap_count}. Never spec text.
set -u

# Resolve the symlink: link-config installs this file as ~/.claude/hooks/spec-check.sh
# with no lib/ or bin/ beside it.
HOOK_DIR="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"

# shellcheck source=/dev/null
source "$HOOK_DIR/lib/hook-runtime.sh"

LOG_FILE="${SPEC_CHECK_LOG_DIR:-${HOME}/.claude/logs}/spec-check.log"
CHECKER="$HOOK_DIR/../bin/spec-check.ts"

log_verdict() {
  local path="$1" verdict="$2" gap_count="$3" line
  line=$(jq -nc --arg ts "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" --arg path "$path" \
    --arg verdict "$verdict" --argjson gap_count "$gap_count" \
    '{ts:$ts,path:$path,verdict:$verdict,gap_count:$gap_count}' 2>/dev/null) || return 0
  hook_log_jsonl "$LOG_FILE" "$line"
}

hook_disabled DISABLE_SPEC_CHECK && exit 0
hook_read_input || exit 0
if ! require_cmd jq; then
  warn_degraded spec-check "jq not on PATH; spec not checked"
  exit 0
fi

path=$(hook_input_field '.tool_input.file_path')
[[ -z "$path" ]] && exit 0

if ! require_cmd bun; then
  # Without bun the TypeScript file filter can't run. Warn only for spec paths,
  # or every Write of any file would carry this warning. Keep in step with
  # classifySpec in lib/spec-check.ts; tests/hooks/spec-check.test.sh pins both.
  case "$path" in
    */SPEC.md | SPEC.md | */docs/superpowers/specs/*-design.md | docs/superpowers/specs/*-design.md) ;;
    *) exit 0 ;;
  esac
  warn_degraded spec-check "bun not on PATH; spec not checked"
  jq -nc '{hookSpecificOutput:{hookEventName:"PostToolUse",additionalContext:"spec-check did not run: bun not found"}}'
  log_verdict "$path" degraded 0
  exit 0
fi

stderr_file=$(mktemp "${TMPDIR:-/tmp}/spec-check.XXXXXX") || exit 0
bun "$CHECKER" --hook "$path" 2>"$stderr_file"
summary=$(grep -E '^verdict=' "$stderr_file" | tail -1)
rm -f "$stderr_file"

verdict=$(printf '%s' "$summary" | sed -nE 's/^verdict=([a-z]+).*/\1/p')
gap_count=$(printf '%s' "$summary" | sed -nE 's/.*gap_count=([0-9]+).*/\1/p')
if [[ -z "$verdict" ]]; then
  # The checker crashed before reporting. Say so instead of going quiet.
  jq -nc '{hookSpecificOutput:{hookEventName:"PostToolUse",additionalContext:"spec-check did not run: the checker exited without a verdict"}}'
  log_verdict "$path" error 0
  exit 0
fi
[[ "$verdict" == "ignored" ]] && exit 0
log_verdict "$path" "$verdict" "${gap_count:-0}"
exit 0
