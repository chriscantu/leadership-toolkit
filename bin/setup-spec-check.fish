#!/usr/bin/env fish
# Register hooks/spec-check.sh as a PostToolUse hook in ~/.claude/settings.json.
#
# The hook warns Claude when a SPEC.md or design spec it just wrote has goals
# that are missing or have nothing concrete to check against. It never blocks.
# Claude can't edit settings.json (deny rule), so you run this once by hand.
# It only adds the entry if it is missing, keeps everything else, and is safe
# to re-run. Structure follows bin/setup-safety.fish.
#
# Run: fish bin/setup-spec-check.fish
# Env: FIRST_RUN_SETTINGS_PATH  settings.json to edit (default ~/.claude/settings.json)

if not command -q jq
    echo "ERROR: jq is not installed. Install it (brew install jq), then re-run." >&2
    exit 2
end

set -l settings $HOME/.claude/settings.json
if set -q FIRST_RUN_SETTINGS_PATH
    set settings $FIRST_RUN_SETTINGS_PATH
end
# Back up beside the path as given, not a link's target (see setup-safety.fish).
set -l backup_base $settings
# Edit the file a link points to, or the final rename would replace the link.
if test -L $settings
    set -l target (readlink -f $settings)
    if test $status -ne 0; or not test -e "$target"
        echo "ERROR: $settings is a symlink that points nowhere. Fix the link, then re-run." >&2
        exit 2
    end
    echo "Following symlink: $settings -> $target"
    set settings $target
end

# Register the ~/.claude/hooks link, so the hook follows the release copy
# rather than whatever branch this checkout is on.
set -l hook $HOME/.claude/hooks/spec-check.sh

if not test -x $hook
    echo "ERROR: hook not executable: $hook" >&2
    echo "       Run 'fish install.fish' first so the hook is linked, then re-run." >&2
    exit 2
end

mkdir -p (dirname $settings); or exit 2
if not test -f $settings
    echo "{}" > $settings; or exit 2
end

if not jq -e 'type == "object"' $settings >/dev/null 2>&1
    echo "ERROR: $settings is not a valid JSON object. Refusing to modify." >&2
    echo "       Fix the file by hand, then re-run." >&2
    exit 1
end

set -l registered 'def registered($hook): any(.hooks.PostToolUse[]? | .hooks[]?; .command? == $hook);'
set -l merge $registered'
    .hooks //= {}
    | .hooks.PostToolUse //= []
    | if registered($hook) then .
      else .hooks.PostToolUse += [{matcher: "Write|Edit|MultiEdit", hooks: [{type: "command", command: $hook, timeout: 10}]}]
      end
'

# Merge in memory and compare before touching the disk, so a re-run with
# nothing to change writes nothing (see setup-safety.fish, #598).
set -l merged (jq --arg hook $hook "$merge" $settings | string collect)
if test $pipestatus[1] -ne 0; or test -z "$merged"
    echo "ERROR: jq failed to merge into $settings" >&2
    exit 2
end

if printf '%s\n' $merged | cmp -s - $settings
    echo "spec-check hook already registered in: $settings"
    exit 0
end

# Write beside the target, then rename: a same-directory mv is atomic, so
# Claude Code never loads a half-written file.
set -l tmp (mktemp "$settings.XXXXXX")
if test $status -ne 0; or not cp -p $settings $tmp
    echo "ERROR: could not create a temp file beside $settings" >&2
    test -n "$tmp"; and rm -f $tmp
    exit 2
end
if not printf '%s\n' $merged > $tmp
    echo "ERROR: could not write the temp file beside $settings" >&2
    rm -f $tmp
    exit 2
end

set -l backup "$backup_base.bak."(date -u +%Y%m%dT%H%M%SZ)
if not cp $settings $backup
    echo "ERROR: failed to back up $settings" >&2
    rm -f $tmp
    exit 2
end
echo "Backed up: $settings -> $backup"

if not mv $tmp $settings
    echo "ERROR: failed to write $settings" >&2
    rm -f $tmp
    exit 2
end

# Read back before claiming success.
if not jq -e --arg hook $hook "$registered registered(\$hook)" $settings >/dev/null
    echo "ERROR: wrote $settings but the spec-check hook is not registered" >&2
    exit 2
end

echo "spec-check hook registered in: $settings"
