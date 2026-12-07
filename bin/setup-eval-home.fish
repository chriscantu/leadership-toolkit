#!/usr/bin/env fish
# Build or refresh the eval config folder (default ~/.claude-eval).
#
# Eval sessions must match production (same plugins, settings, hooks) except
# that hooks run from the eval folder's links (the branch under test) and the
# release updater hook is dropped.
#
# Usage: fish bin/setup-eval-home.fish [--no-auth-check]
# Exit:  0 ok, 1 eval login missing, 2 setup error. Safe to re-run.

set -l repo (cd (dirname (status --current-filename))/..; and pwd)
source $repo/bin/lib/eval-home.fish

set -l auth_check 1
for arg in $argv
    switch $arg
        case --no-auth-check
            set auth_check 0
        case '*'
            echo "ERROR: unknown argument: $arg" >&2
            echo "Usage: fish bin/setup-eval-home.fish [--no-auth-check]" >&2
            exit 2
    end
end

set -l eval_home (string trim --right --chars=/ -- (eval_home_dir))
set -l prod $HOME/.claude

# Guard: the eval folder must never be the everyday config folder. Linking
# the checkout there would put the branch in front of every session.
if test -z "$eval_home"
    echo "ERROR: the eval folder path is empty" >&2
    exit 2
end
set -l eval_real $eval_home
test -e $eval_home; and set eval_real (realpath $eval_home)
set -l prod_real $prod
test -e $prod; and set prod_real (realpath $prod)
if test "$eval_real" = "$prod_real"
    echo "ERROR: $eval_home is your everyday config folder ($prod). Set CLAUDE_EVAL_HOME to another folder." >&2
    exit 2
end

mkdir -p $eval_home; or exit 2

# 1. Share production plugins. Keep a real plugins dir as plugins.bak (once).
if test -d $eval_home/plugins; and not test -L $eval_home/plugins
    if test -e $eval_home/plugins.bak
        echo "ERROR: $eval_home/plugins is a real directory and plugins.bak already exists; resolve by hand" >&2
        exit 2
    end
    mv $eval_home/plugins $eval_home/plugins.bak; or exit 2
end
ln -sfn $prod/plugins $eval_home/plugins; or exit 2

# 2. Derive settings.json: hooks run from the eval folder; drop the updater;
# deny reads of other projects and of the folders that list them.
# This runs before link-config, which reads settings.json to decide whether
# rules/execution-mode.md is loaded by a hook or must be linked.
if not test -f $prod/settings.json
    echo "ERROR: $prod/settings.json not found" >&2
    exit 2
end
# Eval sessions must not read the maintainer's other projects: a smoke run
# listed and read a private repo next to this one. Deny reads of every project
# under ~/repos/, every worktree under ~/orca/workspaces/*/, and every folder
# under ~/orca/projects/, except this checkout and any folder that contains it.
# Two layers enforce these rules. Claude Code's permission check refuses a Bash
# command whose path lands in a denied folder, even one built from a variable.
# Claude Code also merges Read(...) deny rules into the sandbox's read-deny
# list (see sandbox.filesystem.denyRead), so a command that gets past the check
# still can't read the folder. Checked live in eval sessions on 2026-12-06, in
# bypassPermissions mode: a direct ls, a Read, and a variable-built ls were
# refused by the permission check, and `find ~/repos/a11y*` ran but the
# sandbox refused to read inside the denied folder.
set -l repo_real (realpath $repo)
set -l read_deny
for dir in $HOME/repos/*/ $HOME/orca/workspaces/*/*/ $HOME/orca/projects/*/
    set -l real (realpath $dir); or continue
    # Skip this checkout and its ancestors: both make "$repo_real/" match "$real/*".
    string match -q -- "$real/*" "$repo_real/"; and continue
    set -a read_deny "Read(/$real/**)"
end
set -l deny_json (jq -cn '$ARGS.positional | unique' --args $read_deny); or exit 2

# The rules above hide each project's contents, but listing a root folder would
# still show every project's name. So the sandbox also denies reading the roots
# themselves, and allowRead lets this checkout back in. Looking up a path
# through a denied folder still works (the sandbox allows stat, not listing),
# so the checkout stays reachable. A worktree keeps its git data in its main
# repository, often under a denied root, so that folder is let back in too;
# without it, git fails in the checkout.
set -l root_deny
for root in $HOME/repos $HOME/orca/workspaces $HOME/orca/projects
    test -d $root; and set -a root_deny (realpath $root)
end
set -l roots_json (jq -cn '$ARGS.positional' --args $root_deny); or exit 2
set -l checkout_allow $repo_real
set -l git_data (git -C $repo rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
and set git_data (realpath $git_data)
and not string match -q -- "$repo_real/*" $git_data
and set -a checkout_allow $git_data
set -l allow_json (jq -cn '$ARGS.positional' --args $checkout_allow); or exit 2

set -l filter '
  def fix: if (.command // "") | startswith($old)
           then .command = $new + .command[($old | length):] else . end;
  if .hooks == null then . else
    .hooks |= (
      with_entries(
        .value |= (
          map(.hooks |= map(select((.command // "") | endswith("config-release-update.sh") | not) | fix))
          | map(select((.hooks | length) > 0))
        )
        | select((.value | length) > 0)
      )
    )
  end
  | def add_missing($xs): (. // []) as $have | $have + ($xs - $have);
  if ($deny | length) == 0 then . else .permissions.deny |= add_missing($deny) end
  | if ($roots | length) == 0 then . else
      .sandbox.filesystem.denyRead |= add_missing($roots)
      | .sandbox.filesystem.allowRead |= add_missing($allow)
    end'
jq --arg old "$prod/hooks/" --arg new "$eval_home/hooks/" --argjson deny "$deny_json" --argjson roots "$roots_json" --argjson allow "$allow_json" $filter $prod/settings.json > $eval_home/settings.json.tmp
or begin
    rm -f $eval_home/settings.json.tmp
    echo "ERROR: could not derive $eval_home/settings.json" >&2
    exit 2
end
mv $eval_home/settings.json.tmp $eval_home/settings.json; or exit 2

# 3. Link the checkout into the eval folder.
fish $repo/bin/link-config.fish --source $repo --home $eval_home; or exit 2

# 4. Carry over the personal rules file written by first-run.
if test -e $prod/rules/first-run-personalization.md
    mkdir -p $eval_home/rules; or exit 2
    ln -sfn $prod/rules/first-run-personalization.md $eval_home/rules/first-run-personalization.md; or exit 2
end

# 5. Eval runs need their own login.
if test $auth_check -eq 1
    set -l status_out (env -u ANTHROPIC_API_KEY CLAUDE_CONFIG_DIR=$eval_home claude auth status 2>&1)
    if not string match -qr '"loggedIn":\s*true' -- $status_out
        echo "Run: env CLAUDE_CONFIG_DIR=$eval_home claude auth login"
        exit 1
    end
end
exit 0
