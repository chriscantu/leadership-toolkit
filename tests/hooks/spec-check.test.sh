#!/bin/bash
# Integration tests for hooks/spec-check.sh, the PostToolUse spec warning hook.
# Feeds synthetic Write/Edit events on stdin and checks stdout and the log.
# Run from repo root: bash tests/hooks/spec-check.test.sh
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOOK="$REPO_ROOT/hooks/spec-check.sh"

# The hook calls bun. Without it every case below would fail as "degraded",
# which hides the real cause, so say it once and stop.
if ! command -v bun >/dev/null 2>&1; then
  echo "FAIL: bun is not on PATH; tests/hooks/spec-check.test.sh needs it"
  exit 1
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/hooktest.XXXXXX")" || exit 1
trap 'rm -rf "$TMP"' EXIT
export SPEC_CHECK_LOG_DIR="$TMP/logs"
LOG="$SPEC_CHECK_LOG_DIR/spec-check.log"
# Keep the real ~/.claude kill switch out of every test.
export HOOK_SENTINEL_DIR="$TMP/sentinels"
mkdir -p "$HOOK_SENTINEL_DIR"

PASS=0
FAIL=0
FAILED_TESTS=()

assert_eq() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$actual" == "$expected" ]]; then
    PASS=$((PASS+1)); echo "  PASS: $name"
  else
    FAIL=$((FAIL+1)); FAILED_TESTS+=("$name (expected='$expected' actual='$actual')")
    echo "  FAIL: $name (expected='$expected' actual='$actual')"
  fi
}

assert_contains() {
  local name="$1" needle="$2" haystack="$3"
  if [[ "$haystack" == *"$needle"* ]]; then
    PASS=$((PASS+1)); echo "  PASS: $name"
  else
    FAIL=$((FAIL+1)); FAILED_TESTS+=("$name (missing '$needle' in '$haystack')")
    echo "  FAIL: $name (missing '$needle' in '$haystack')"
  fi
}

# write_spec PATH CHECK → a one-row /deepen SPEC.md whose R1 check is CHECK.
write_spec() {
  mkdir -p "$(dirname "$1")"
  printf '# F\n\n## Requirements\n| ID | Requirement | Check |\n|---|---|---|\n| R1 | req | %s |\n' "$2" > "$1"
}

# event TOOL PATH → a PostToolUse event JSON for TOOL on PATH.
event() {
  jq -nc --arg tool "$1" --arg path "$2" \
    '{hook_event_name:"PostToolUse",tool_name:$tool,tool_input:{file_path:$path}}'
}

# run_hook JSON → sets OUT (stdout) and CODE (exit status).
run_hook() {
  OUT=$(printf '%s' "$1" | bash "$HOOK" 2>/dev/null)
  CODE=$?
}

context() { printf '%s' "$OUT" | jq -r '.hookSpecificOutput.additionalContext // empty' 2>/dev/null; }
last_field() { tail -1 "$LOG" 2>/dev/null | jq -r ".$1"; }
reset_log() { rm -f "$LOG"; }

echo "── vague spec warns Claude (AC5) ──"
reset_log
write_spec "$TMP/a/SPEC.md" "verify it works"
run_hook "$(event Write "$TMP/a/SPEC.md")"
assert_eq "exits 0" 0 "$CODE"
assert_contains "context names R1" "R1" "$(context)"
assert_eq "logs verdict gaps" gaps "$(last_field verdict)"
assert_eq "logs gap_count 1" 1 "$(last_field gap_count)"
assert_eq "log holds no spec text" 0 "$(grep -c 'verify it works' "$LOG")"

echo "── non-spec file is ignored (AC5) ──"
reset_log
run_hook "$(event Write "$TMP/src/foo.ts")"
assert_eq "exits 0" 0 "$CODE"
assert_eq "prints nothing" "" "$OUT"
assert_eq "writes no log line" "" "$(cat "$LOG" 2>/dev/null)"

echo "── clean spec is logged, not shown ──"
reset_log
# shellcheck disable=SC2016 # the backticks are markdown, not command substitution
write_spec "$TMP/clean/SPEC.md" '`bun test -t R1`'
run_hook "$(event Edit "$TMP/clean/SPEC.md")"
assert_eq "exits 0" 0 "$CODE"
assert_eq "prints nothing" "" "$OUT"
assert_eq "logs verdict clean" clean "$(last_field verdict)"

echo "── missing bun is visible (AC6) ──"
reset_log
NOBUN="$TMP/nobun"
mkdir -p "$NOBUN"
for tool in jq cat dirname readlink mkdir wc tr tail date; do
  ln -s "$(command -v "$tool")" "$NOBUN/$tool"
done
OUT=$(event Write "$TMP/a/SPEC.md" | PATH="$NOBUN" "$(command -v bash)" "$HOOK" 2>/dev/null)
CODE=$?
assert_eq "exits 0" 0 "$CODE"
assert_contains "context says it did not run" "spec-check did not run: bun not found" "$(context)"
assert_eq "logs verdict degraded" degraded "$(last_field verdict)"
OUT=$(event Write "$TMP/src/foo.ts" | PATH="$NOBUN" "$(command -v bash)" "$HOOK" 2>/dev/null)
assert_eq "non-spec file stays silent without bun" "" "$OUT"
# The bash fallback filter must match bin/spec-check.ts's classifySpec on the
# same paths: a -design.md outside docs/superpowers/specs is not a spec.
OUT=$(event Write "$TMP/notes-design.md" | PATH="$NOBUN" "$(command -v bash)" "$HOOK" 2>/dev/null)
assert_eq "stray -design.md stays silent without bun" "" "$OUT"
OUT=$(event Write "$TMP/docs/superpowers/specs/x-design.md" | PATH="$NOBUN" "$(command -v bash)" "$HOOK" 2>/dev/null)
assert_contains "design spec warns without bun" "spec-check did not run: bun not found" "$(context)"

echo "── kill switch (AC7) ──"
reset_log
touch "$HOOK_SENTINEL_DIR/DISABLE_SPEC_CHECK"
run_hook "$(event Write "$TMP/a/SPEC.md")"
assert_eq "exits 0" 0 "$CODE"
assert_eq "prints nothing" "" "$OUT"
assert_eq "writes no log line" "" "$(cat "$LOG" 2>/dev/null)"
rm -f "$HOOK_SENTINEL_DIR/DISABLE_SPEC_CHECK"

echo "── deleted spec says it did not run ──"
reset_log
run_hook "$(event Write "$TMP/gone/SPEC.md")"
assert_eq "exits 0" 0 "$CODE"
assert_contains "context says it did not run" "spec-check did not run:" "$(context)"
assert_eq "logs verdict error" error "$(last_field verdict)"

echo "── path with a space ──"
reset_log
write_spec "$TMP/with space/SPEC.md" "verify it works"
run_hook "$(event Write "$TMP/with space/SPEC.md")"
assert_eq "exits 0" 0 "$CODE"
assert_contains "context names R1" "R1" "$(context)"
assert_eq "logs verdict gaps" gaps "$(last_field verdict)"

echo "── checker crash is visible ──"
# A copy of the hook beside a fake checker that dies before printing a verdict.
FAKE="$TMP/fake"
mkdir -p "$FAKE/hooks" "$FAKE/bin"
cp "$HOOK" "$FAKE/hooks/spec-check.sh"
ln -s "$REPO_ROOT/hooks/lib" "$FAKE/hooks/lib"
printf 'process.exit(3);\n' > "$FAKE/bin/spec-check.ts"
reset_log
OUT=$(event Write "$TMP/a/SPEC.md" | bash "$FAKE/hooks/spec-check.sh" 2>/dev/null)
CODE=$?
assert_eq "exits 0" 0 "$CODE"
assert_contains "context says it did not run" "spec-check did not run:" "$(context)"
assert_eq "logs verdict error" error "$(last_field verdict)"

echo "── empty stdin ──"
reset_log
run_hook ""
assert_eq "exits 0" 0 "$CODE"
assert_eq "prints nothing" "" "$OUT"

echo
echo "────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
if [[ "$FAIL" -gt 0 ]]; then
  printf '  %s\n' "${FAILED_TESTS[@]}"
  exit 1
fi
exit 0
