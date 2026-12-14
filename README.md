# claude-config

*Claude Code with a spine — a thought partner that pushes back on bad ideas instead of going along with them.*

**Built for engineering leaders (Director / VP) and senior ICs** who want Claude to operate at staff-level: decompose problems, surface trade-offs, verify before declaring "done," and disagree with you when you're wrong.

**The problem:** Out of the box, Claude Code skips to implementation, doesn't surface trade-offs, doesn't verify its work, and tends to agree with you even when you're wrong. You get code that compiles, misses the point, and was never seriously challenged.

**Origin:** distilled from five prior EM/Director ramps and several hundred design-pipeline runs against real engineering decisions.

## What you get

🧠 **A deliberate workflow** — every non-trivial feature flows through `define-the-problem → systems-analysis → brainstorming → diagram or mockup → detailed design → TDD → verification` HARD-GATEs. Skipping requires naming a specific cost; generic dismissals fall through to the floor.

🪞 **Anti-sycophancy by design** — the `disagreement.md` HARD-GATE requires *new evidence* before Claude reverses a stated position. Restated assertions, authority appeals, and frustration are not evidence. Hedge-then-comply (claiming agreement while taking a contradicting action) is forbidden. Opening flattery is removed from communication style.

🎯 **Senior eng leader toolkit** — `/onboard` (90-day ramp orchestrator), `/strategy-doc` (90-day plan authoring with layered challenge pass), `/architecture-overview` (multi-repo landscape), `/define-the-problem` (front-door problem framing).

✅ **Trade-offs + verification before "done"** — 2-3 approaches surfaced with user value, problem fit, effort, risk, reversibility, org impact. Tests run, type-check runs, no "this should work."

See [docs/catalog.md](docs/catalog.md) for the full inventory.

## See it in action

A VP asks Claude to draft a Q3 strategy doc for the platform org. Claude works through the pipeline (problem → systems → trade-offs → sketch → verified draft). Halfway through, the VP says: *"Just frame it around 'improve velocity' — we'll sharpen the metric later."*

| Without this config | With this config |
|---|---|
| "Sure — drafting around 'improve velocity' now." | "I disagree — 'improve velocity' isn't a measurable goal; it's an aspiration. Sharpening the OKR now is cheaper than rewriting the doc next quarter. What's the new evidence?" |

Full pushback dialog:

> "I disagree — 'improve velocity' isn't a measurable goal; it's an aspiration. Without a baseline (PR cycle-time, lead-time, deploy frequency) the strategy doc becomes a slide deck nobody can hold the org to. Sharpening the OKR before I draft is cheaper than rewriting the doc next quarter, and it surfaces whether velocity is even the right axis vs review-quality or scope-control. What's the new evidence? If product has signed off on the aspirational framing, or you have a deadline I don't know about, I'll proceed; otherwise the vague OKR makes Q3 hard to measure."

Claude holds until you supply a reason to flip. Authority appeals and restated frustration are not reasons; specific deadlines, constraints, or sign-offs are.

_Claude holds a recommendation until new evidence flips it._

![Anti-sycophancy pushback demo](assets/anti-sycophancy-pushback.gif)

> This isn't a replacement for leadership judgment — it's a forcing function. Claude still gets things wrong, just less often, more visibly, and harder to silently agree with you when you're wrong too.

## See the pipeline in motion

Same VP, earlier in the thread: *"Draft a Q3 strategy doc to improve platform velocity."*

| Without this config | With this config |
|---|---|
| "I'll structure it as Goal / Metrics / Initiatives / Owners and have a draft in 10 minutes." | "Before any draft: what does 'velocity' mean here — cycle-time, lead-time, deploy frequency, scope-throughput? Each picks a different set of initiatives." |

What follows on the "with" side:

1. **[Problem Definition]** Named user (Platform org), current behavior (slow ship cadence), desired behavior (sharper metric + accountable owners), stakes (Q3 plan signs off in 2 weeks), evidence (last quarter's cycle-time data) — before approach selection.
2. **[Systems Analysis]** Surface-area scan — strategy doc touches engineering OKRs, performance-review rubric, hiring plan, exec readout. Blast radius flagged.
3. **[Solution Design]** 2-3 metric trees in a trade-off matrix — measurability, gameability, leading vs lagging, org impact. Recommendation with reasoning.
4. **[Diagram or Mockup]** Visual shape of the strategy doc before any prose — strategy docs die quietly when the shape is wrong.
5. **[Drafting]** Per-section verify checks. Each initiative ties to a measurable target before "done."

Each stage is a HARD-GATE. Skipping requires naming a specific cost; "ship by Friday" does not qualify.

> Also works for ICs — same pipeline applied to a billing-tier change, a refactor proposal, a migration plan. The skill set transfers; the demo above is the leadership headliner.

_Anti-sycophancy is the hook. The pipeline is the moat._

## Install

Two distribution paths. Pick by audience — see the trade-off below.

### Plugin path (default — leadership audience)

Install from the Claude Code marketplace:

> **Coming soon** — bundle is publish-ready; clean-install test and first-run friction measurement pending. Live status tracked in [ADR #0018](adrs/0018-distribution-shape-hybrid-plugin-and-git-clone.md) (Validation items 4 + 5). Marketplace URL added here once published.

**What you get:** skills (`/sdr`, `/adr`, `/onboard`, `/tech-radar`, `/stakeholder-map`, and the rest of the leadership toolkit), agents, commands, hooks, and MCP servers.

**What you don't get:** pre-load enforcement of the HARD-GATE rules (planning pipeline, anti-sycophancy, verification), `validate.fish` governance, the ADR/SDR contributor tooling, and `rules-evals/`.

### Power-user path (engineer-grade — full HARD-GATE enforcement)

Requires [fish shell](https://fishshell.com/) (`brew install fish` on macOS, `apt install fish` on Debian).

```sh
git clone https://github.com/chriscantu/leadership-toolkit.git ~/repos/claude-config
cd ~/repos/claude-config
fish install.fish
```

Existing real files in `~/.claude` are backed up with `.bak`. Re-running is safe. CI uses `fish bin/link-config.fish --check` for verification.

**What the installer sets up.** It makes two folders, so a half-finished branch never changes your everyday sessions.

- **Release copy** (`~/.claude-config-release`). A second checkout of this repo, locked to `origin/main`. `~/.claude` links to it. Your everyday sessions in every repo read only merged rules. A session-start hook fast-forwards it in the background, so a merge reaches your second new session after the merge.
- **Eval folder** (`~/.claude-eval`). Linked to your working copy, whatever branch it is on. `bin/redgreen.fish` and the eval runner use it, so they test your branch. To try a branch by hand, run `env CLAUDE_CONFIG_DIR=$HOME/.claude-eval claude`.

The eval folder needs its own login once. If the installer warns about it, run `env CLAUDE_CONFIG_DIR=$HOME/.claude-eval claude auth login`. Details and undo steps are in [docs/operations.md](docs/operations.md#release-copy-and-eval-folder).

**Optional — guided personalization.** After install, run `fish bin/first-run.fish` for an interactive walkthrough. It saves your shell, language, TDD and sycophancy preferences to `~/.claude/rules/first-run-personalization.md`, a personal file outside the repo. It also registers the repo hooks in `~/.claude/settings.json` (with a timestamped backup) and verifies the install. Re-run it any time to update your preferences.

**Optional — safety settings.** Rules in a prompt can be missed. Deny rules, the sandbox, and hooks are enforced by Claude Code itself. Run `fish bin/setup-safety.fish` to turn them on. It backs up `~/.claude/settings.json`, then adds only what is missing. If you already turned a sandbox setting off, it stays off, and the script prints a note about it on every run.

| Setting | Shipped or personal | What it does |
|---|---|---|
| `Read` deny rules for `.env` and `.env.*` in any folder, `~/.ssh`, `credentials/` | Shipped ([`templates/safety-settings.json`](templates/safety-settings.json)) | Claude's file tools can't read these files. With the sandbox on, shell commands can't either. Env templates like `.env.example` are blocked too. |
| `Edit` deny rules for `~/.claude/settings.json` and the `.claude/settings.json` and `.claude/settings.local.json` of every project in your home folder | Shipped (same file) | Claude's Edit and Write tools can't change these files, so Claude can't switch off the sandbox, these rules, or the hook. The sandbox already blocks shell writes to them. The cost: Claude can't change settings for you, including through the `update-config` skill. Edit them by hand. Settings files outside your home folder, such as under `/tmp`, aren't covered. That lets the tests build fake settings files there. |
| Sandbox on, no unsandboxed retry, weaker network isolation | Shipped (same file) | Shell commands, and the scripts they start, can write only to the working folder and temp. Claude can't rerun a blocked command outside the sandbox. On macOS, `gh` fails its security-certificate (TLS) checks in the sandbox unless `enableWeakerNetworkIsolation` is on. With it on, `gh` stays sandboxed instead of running with your full access. If an older run of the script added `"gh *"` under `sandbox.excludedCommands`, the script tells you; remove that entry by hand. |
| [`hooks/block-secret-reads.sh`](hooks/block-secret-reads.sh) | Shipped | Blocks Bash commands that name those files, so they stay blocked with the sandbox off. It matches text, so it is a backstop, not a wall. To turn it off, create an empty file at `~/.claude/DISABLE_SECRET_GUARD`. Delete the file to turn it back on. A file with that name in a project's `.claude/` folder does nothing, so Claude can't switch the guard off. |
| `autoMode.environment` | Personal | Tells auto mode which repos and services you trust. It differs per person, so set it by hand in `~/.claude/settings.json`. Keep `"$defaults"` in the list, or the built-in context is dropped. |

A plugin can't ship deny rules or sandbox settings, so they come from this script, not the plugin. If a command you need fails in the sandbox, add its path under `sandbox.filesystem.allowWrite` or its name under `sandbox.excludedCommands`.

**These hooks don't block `/ship` or `/steward`.** Those Claude Code commands watch an open PR and fix failing checks, merge conflicts and review comments while you're away. [The post that introduced them](https://claude.dev/blog/the-work-after-you-open-a-pr/) warns that a Bash hook in `.claude/settings.json` blocks the watch. The safety hooks above are in `~/.claude/settings.json`, and `/steward` still started its watch on PR #651 with all of them on (2026-12-14), so they stay. The watch won't run in bypass-permissions mode. This repo's rules for the watch are in [`.claude/skills/steward/SKILL.md`](.claude/skills/steward/SKILL.md).

**Optional — spec goal check.** A spec is only useful if you can tell when it's done. [`hooks/spec-check.sh`](hooks/spec-check.sh) runs after Claude writes a `SPEC.md` or a `docs/superpowers/specs/*-design.md` file. It warns Claude about any goal that is missing or has nothing concrete to check against: no command, number, status code, or file. It only warns and never blocks. Run `fish bin/setup-spec-check.fish` once to turn it on. To check specs yourself, in any repo, run `bun ~/.claude-config-release/bin/spec-check.ts <file-or-folder>`. It exits 1 if it finds gaps. To turn the hook off, create an empty file at `~/.claude/DISABLE_SPEC_CHECK`. The check looks at shape, not meaning: `/deepen review` is still what runs each check.

**What you get:** everything in the plugin path PLUS `rules/` (HARD-GATE pre-load enforcement), `validate.fish` (structural + concept validation across rules, skills, agents, hooks, evals), `rules-evals/` (discriminating-signal eval suites), `bin/` tooling, and the ADR/SDR governance docs.

### Trade-off

The plugin path ships the runtime extension surface (skills, agents, commands, hooks, MCP) but loses pre-load enforcement of the planning pipeline (`define-the-problem` / `systems-analysis` / `visual-before-build` / `goal-driven` / `verification` / `pr-validation` / `disagreement` / `execution-mode` / `think-before-coding` / `memory-discipline`). For end users in the leadership audience (Director / VP / Sr. IC consumers), the plugin path is sufficient — skills, agents, and hooks cover the daily workflow. For contributors, and for anyone who wants the full anti-sycophancy + planning-pipeline discipline pre-loaded into every session, the power-user path is required.

See [ADR #0018](adrs/0018-distribution-shape-hybrid-plugin-and-git-clone.md) for the decision rationale and [ADR #0013](adrs/0013-shared-vocab-monorepo-only.md) for the original distribution-shape deferral that #0018 supersedes.

**Customize `global/CLAUDE.md`** to match your shell, language defaults, and communication style — it's the one file you should personalize.

## Documentation

- **[docs/mental-model.md](docs/mental-model.md)** — start here: the eight load-bearing concepts (pipeline, skip contracts, pressure framing, emission contract, discriminating signals, anchor pattern, HARD-GATE cap, trivial-tier fast lane)
- **[docs/catalog.md](docs/catalog.md)** — full inventory: rules, skills, agents, templates, ecosystem
- **[docs/operations.md](docs/operations.md)** — runtime bypass flags, git guardrails hook, usage log hook (opt-in engagement tracking)
- **[docs/contributing.md](docs/contributing.md)** — add your own rules, skills, agents
- **[docs/superpowers/README.md](docs/superpowers/README.md)** — retention rubric for design specs and plans
- **[ADR #0020](adrs/0020-memory-layer-primary-and-delegations.md)** — where each kind of saved data goes: auto-memory MD for stable facts, memory MCP knowledge graph for structured skill data

## References

- [Claude Code docs](https://docs.anthropic.com/en/docs/claude-code) · [awesome-claude-md](https://github.com/josix/awesome-claude-md) · [HumanLayer: Writing a Good CLAUDE.md](https://www.humanlayer.dev/blog/writing-a-good-claude-md)
- [andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills) — source for the Karpathy Coding Principles in `global/CLAUDE.md`
- [caveman plugin](https://github.com/JuliusBrussee/caveman) — optional terseness mode (~75% token reduction; opt-in via `/caveman`)
