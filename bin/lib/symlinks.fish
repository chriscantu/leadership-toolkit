# Single source of truth for the claude-config symlink layout.
#
# Two functions, both pure (no I/O side effects):
#
#   each_symlink_target REPO HOME_CLAUDE
#     Yields one line per managed symlink target:
#       kind|src|dst|label
#     where kind ∈ {file, dir}, src is the absolute repo path, dst is the
#     absolute path under ~/.claude, and label is a short human-readable name.
#
#     Layout (canonical here — both validators iterate this function):
#       rules/*.md      → file (README.md skipped)
#       agents/*.md     → file (README.md skipped)
#       commands/*.md   → file (README.md skipped)
#       skills/*/       → dir
#       .claude/skills/*/ → dir (vendored engineering skills, globalized too)
#       hooks/*.sh      → file (test-* skipped)
#       global/CLAUDE.md → file (target dst is HOME_CLAUDE/CLAUDE.md)
#
#   check_symlink_layout REPO HOME_CLAUDE
#     Consumes the iterator and yields one status line per entry:
#       status|dst|detail
#     where status ∈ {OK, MISSING, STALE, NOT_SYMLINK}
#       OK          — dst is symlink pointing at src; detail = src
#       MISSING     — dst does not exist; detail = src (expected target)
#       STALE       — dst is symlink with wrong target; detail = current target
#       NOT_SYMLINK — dst exists as real file/dir; detail = "real file"
#
#   each_orphan_symlink REPO HOME_CLAUDE [OTHER_ROOT...]
#     Walks managed namespace dirs (rules, agents, commands, hooks, skills)
#     under HOME_CLAUDE and yields one line per orphan:
#       ORPHAN|dst|target
#     An orphan is a symlink whose readlink target points INTO REPO (or into
#     any OTHER_ROOT) but whose dst path is NOT in the current
#     each_symlink_target REPO output. link-config passes the checkout it runs
#     from, plus any --prune-root (setup-release passes the old checkout), as
#     OTHER_ROOT, so links left over from before the release copy became the
#     source are pruned too.
#     Closes the silent-failure mode where a file dropped from the managed
#     layout (e.g., README.md skip-rule landed in PR #198) leaves its old
#     symlink in place, silently auto-loading content that's no longer
#     managed (issue #431). The repo-prefix guard ensures unrelated
#     plugins under ~/.claude/<dir>/ are never touched.
#
# Both callers (validate.fish Phase 1e and bin/link-config.fish) source this
# file. If the layout changes, edit each_symlink_target — both validators
# inherit the change automatically.

# release_source_root CHECKOUT → the directory ~/.claude should link into.
# That is the release copy ($CLAUDE_CONFIG_RELEASE_DIR, default
# $HOME/.claude-config-release) when it is a git checkout or worktree (has a
# .git entry), else CHECKOUT. Always exits 0.
function release_source_root --argument-names checkout
    set -l release_dir $HOME/.claude-config-release
    if test -n "$CLAUDE_CONFIG_RELEASE_DIR"
        set release_dir $CLAUDE_CONFIG_RELEASE_DIR
    end
    if test -e $release_dir/.git
        echo $release_dir
    else
        echo $checkout
    end
    return 0
end

# gate_hook_registered HOME_CLAUDE → true when HOME_CLAUDE/settings.json runs
# hooks/rules-shadow.sh, the hook that injects rules/execution-mode.md.
function gate_hook_registered --argument-names home_claude
    test -f $home_claude/settings.json; and grep -q 'rules-shadow\.sh' $home_claude/settings.json
end

# repo_only_skill_names → the .claude/skills folders that hold this repo's house
# rules for /ship, /steward and verification. Claude reads them from the working
# directory, so linking them into ~/.claude would apply this repo's rules to
# every project. tests/symlinks-test.fish builds its fixture from this list.
function repo_only_skill_names
    printf '%s\n' steward verify
end

function each_symlink_target --argument-names repo home_claude
    if test -z "$repo"; or test -z "$home_claude"
        echo "each_symlink_target: usage: each_symlink_target REPO HOME_CLAUDE" >&2
        return 2
    end

    # User-pruned skills/agents: kept in-repo but NOT symlinked into ~/.claude,
    # to reduce always-on skill/agent-description context surfaced every session.
    # Reversible — delete a name here and reinstall to restore it.
    set -l pruned_skills org-design strategy-doc swot stakeholder-map 1on1-prep risk-register present
    set -l pruned_agents strategy-adversary.md deck-audience-reviewer.md
    set -l repo_only_skills (repo_only_skill_names)

    # 1. Markdown directories: rules/, agents/, commands/
    for dir in rules agents commands
        set -l src_dir $repo/$dir
        if not test -d $src_dir
            continue
        end
        for src in $src_dir/*.md
            if not test -f $src
                continue
            end
            set -l name (basename $src)
            # README.md is documentation, not a loadable rule/agent/command.
            if test "$name" = README.md
                continue
            end
            # rules/GOVERNANCE.md is governance policy, NOT a loadable rule
            # (per ADR #0015). Symlinking it would defeat the split's purpose
            # — the cap policy is consulted only at rule-promotion review time.
            if test "$dir" = rules; and test "$name" = GOVERNANCE.md
                continue
            end
            # rules/execution-mode.md loads on demand: hooks/rules-shadow.sh
            # injects it when an implementer subagent starts (rules-reduction
            # Phase 2, docs/rules-reduction-rollback-triggers.md). Only skip it
            # when settings.json runs that hook; otherwise nothing would load it.
            if test "$dir" = rules; and test "$name" = execution-mode.md
                if gate_hook_registered $home_claude
                    continue
                end
                echo "WARNING: hooks/rules-shadow.sh is not registered in $home_claude/settings.json; linking rules/execution-mode.md so the rule still loads" >&2
            end
            # User-pruned agents (see pruned_agents above).
            if test "$dir" = agents; and contains $name $pruned_agents
                continue
            end
            printf 'file|%s|%s|%s\n' $src $home_claude/$dir/$name "$dir/$name"
        end
    end

    # 2. Skills: directories.
    set -l skills_src $repo/skills
    if test -d $skills_src
        for src_dir in $skills_src/*/
            set -l src (string trim --right --chars=/ $src_dir)
            set -l name (basename $src)
            # User-pruned skills (see pruned_skills above).
            if contains $name $pruned_skills
                continue
            end
            printf 'dir|%s|%s|%s\n' $src $home_claude/skills/$name "skills/$name"
        end
    end

    # 2b. Vendored engineering skills under .claude/skills/ — globalized too.
    set -l vendored_src $repo/.claude/skills
    if test -d $vendored_src
        for src_dir in $vendored_src/*/
            set -l src (string trim --right --chars=/ $src_dir)
            set -l name (basename $src)
            if contains $name $repo_only_skills
                continue
            end
            printf 'dir|%s|%s|%s\n' $src $home_claude/skills/$name "skills/$name"
        end
    end

    # 3. Hooks: .sh files (skip test fixtures).
    set -l hooks_src $repo/hooks
    if test -d $hooks_src
        for src in $hooks_src/*.sh
            if not test -f $src
                continue
            end
            set -l name (basename $src)
            if string match -q 'test-*' $name
                continue
            end
            printf 'file|%s|%s|%s\n' $src $home_claude/hooks/$name "hooks/$name"
        end
    end

    # 4. Global CLAUDE.md singleton.
    set -l claude_md_src $repo/global/CLAUDE.md
    if test -f $claude_md_src
        printf 'file|%s|%s|%s\n' $claude_md_src $home_claude/CLAUDE.md CLAUDE.md
    end
end

function check_symlink_layout --argument-names repo home_claude
    if test -z "$repo"; or test -z "$home_claude"
        echo "check_symlink_layout: usage: check_symlink_layout REPO HOME_CLAUDE" >&2
        return 2
    end

    each_symlink_target $repo $home_claude | while read -l entry
        set -l parts (string split -m 3 "|" $entry)
        set -l src $parts[2]
        set -l dst $parts[3]

        if test -L $dst
            set -l current (readlink $dst)
            if test "$current" = "$src"
                printf 'OK|%s|%s\n' $dst $src
            else
                printf 'STALE|%s|%s\n' $dst $current
            end
        else if test -e $dst
            printf 'NOT_SYMLINK|%s|%s\n' $dst "real file"
        else
            printf 'MISSING|%s|%s\n' $dst $src
        end
    end
end

function each_orphan_symlink --argument-names repo home_claude
    if test -z "$repo"; or test -z "$home_claude"
        echo "each_orphan_symlink: usage: each_orphan_symlink REPO HOME_CLAUDE [OTHER_ROOT...]" >&2
        return 2
    end
    set -l roots $repo $argv[3..-1]

    # Materialize the expected-dst set once. Each entry is kind|src|dst|label;
    # we only need the dst column.
    set -l expected
    for entry in (each_symlink_target $repo $home_claude)
        set -l parts (string split -m 3 "|" $entry)
        set -a expected $parts[3]
    end

    # Walk only the managed namespace dirs. Anything outside this set is
    # off-limits — user's other plugins live next to us under ~/.claude/.
    for dir in rules agents commands hooks skills
        set -l home_dir $home_claude/$dir
        if not test -d $home_dir
            continue
        end
        for path in $home_dir/*
            if not test -L $path
                continue
            end
            set -l target (readlink $path)
            if contains $path $expected
                continue
            end
            # Root-prefix guard: only consider symlinks pointing INTO one of
            # the roots. The trailing slash prevents prefix collisions
            # (/foo vs /foobar).
            for root in $roots
                if string match -q "$root/*" $target
                    printf 'ORPHAN|%s|%s\n' $path $target
                    break
                end
            end
        end
    end
end
