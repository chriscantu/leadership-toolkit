import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Tests for bin/setup-eval-home.fish against a fixture HOME. Never touches
// the real ~/.claude-eval (it holds the user's eval login).

const REPO = resolve(import.meta.dir, "..");
const SCRIPT = join(REPO, "bin", "setup-eval-home.fish");

let home: string;
let evalHome: string;

const run = (extraEnv: Record<string, string> = {}) => {
  // Drop the operator's overrides: the default eval folder must resolve inside
  // the fixture HOME, never to a real one.
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete env.CLAUDE_EVAL_HOME;
  delete env.CLAUDE_CONFIG_RELEASE_DIR;
  const r = spawnSync("fish", [SCRIPT, "--no-auth-check"], {
    env: { ...env, ...extraEnv },
    encoding: "utf8",
  });
  if (r.error) throw r.error;
  return { exitCode: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
};

const settings = () => JSON.parse(readFileSync(join(evalHome, "settings.json"), "utf8"));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eval-home-"));
  evalHome = join(home, ".claude-eval");
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  const hook = (command: string) => ({ type: "command", command });
  writeFileSync(
    join(home, ".claude", "settings.json"),
    JSON.stringify({
      model: "opus",
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [hook(`${home}/.claude/hooks/x.sh`)] }],
        SessionStart: [{ hooks: [hook(`${home}/.claude/hooks/config-release-update.sh`)] }],
      },
    }),
  );
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("setup-eval-home.fish", () => {
  test("links the checkout into the eval folder", () => {
    expect(run().exitCode).toBe(0);
    expect(readlinkSync(join(evalHome, "CLAUDE.md"))).toBe(join(REPO, "global", "CLAUDE.md"));
  });

  test("rewrites hook paths to the eval folder", () => {
    run();
    expect(settings().hooks.PreToolUse[0].hooks[0].command).toBe(`${evalHome}/hooks/x.sh`);
    expect(settings().model).toBe("opus");
  });

  test("drops the release updater", () => {
    run();
    expect(settings().hooks.SessionStart).toBeUndefined();
  });

  test("links plugins", () => {
    run();
    expect(readlinkSync(join(evalHome, "plugins"))).toBe(join(home, ".claude", "plugins"));
  });

  test("backs up a real plugins dir once", () => {
    mkdirSync(join(evalHome, "plugins"), { recursive: true });
    writeFileSync(join(evalHome, "plugins", "marker"), "x");
    expect(run().exitCode).toBe(0);
    expect(existsSync(join(evalHome, "plugins.bak", "marker"))).toBe(true);
    expect(lstatSync(join(evalHome, "plugins")).isSymbolicLink()).toBe(true);
    expect(run().exitCode).toBe(0);
  });

  test("exits 2 when plugins.bak already exists beside a real plugins dir", () => {
    mkdirSync(join(evalHome, "plugins"), { recursive: true });
    mkdirSync(join(evalHome, "plugins.bak"), { recursive: true });
    expect(run().exitCode).toBe(2);
  });

  test("CLAUDE_EVAL_HOME overrides the path", () => {
    const custom = join(home, "custom-eval");
    expect(run({ CLAUDE_EVAL_HOME: custom }).exitCode).toBe(0);
    expect(readlinkSync(join(custom, "CLAUDE.md"))).toBe(join(REPO, "global", "CLAUDE.md"));
    expect(existsSync(evalHome)).toBe(false);
  });

  test("links first-run-personalization.md when present", () => {
    mkdirSync(join(home, ".claude", "rules"), { recursive: true });
    writeFileSync(join(home, ".claude", "rules", "first-run-personalization.md"), "p");
    run();
    expect(readlinkSync(join(evalHome, "rules", "first-run-personalization.md"))).toBe(
      join(home, ".claude", "rules", "first-run-personalization.md"),
    );
  });

  test("ignores the operator's CLAUDE_EVAL_HOME", () => {
    const operator = join(home, "operator-eval");
    const saved = process.env.CLAUDE_EVAL_HOME;
    process.env.CLAUDE_EVAL_HOME = operator;
    try {
      expect(run().exitCode).toBe(0);
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_EVAL_HOME;
      else process.env.CLAUDE_EVAL_HOME = saved;
    }
    expect(existsSync(operator)).toBe(false);
    expect(readlinkSync(join(evalHome, "CLAUDE.md"))).toBe(join(REPO, "global", "CLAUDE.md"));
  });

  test("refuses to use ~/.claude as the eval folder", () => {
    mkdirSync(join(home, "aliases"));
    symlinkSync(join(home, ".claude"), join(home, "aliases", "prod"));
    for (const dir of [join(home, ".claude"), `${join(home, ".claude")}/`, join(home, "aliases", "prod")]) {
      const r = run({ CLAUDE_EVAL_HOME: dir });
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain("is your everyday config folder");
    }
    expect(existsSync(join(home, ".claude", "CLAUDE.md"))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")).model).toBe("opus");
  });

  test("first run skips rules/execution-mode.md when production registers rules-shadow.sh", () => {
    writeFileSync(
      join(home, ".claude", "settings.json"),
      JSON.stringify({
        hooks: {
          SubagentStart: [{ hooks: [{ type: "command", command: `${home}/.claude/hooks/rules-shadow.sh` }] }],
        },
      }),
    );
    const r = run();
    expect(r.exitCode).toBe(0);
    expect(r.stderr).not.toContain("rules-shadow.sh is not registered");
    expect(existsSync(join(evalHome, "rules", "execution-mode.md"))).toBe(false);
  });
});

// Eval sessions must not read the maintainer's other projects. The fixture HOME
// links the real checkout in as one of the projects so the script can tell it
// apart by realpath.
describe("setup-eval-home.fish read-deny for other projects", () => {
  const denyFor = (dir: string) => `Read(/${realpathSync(dir)}/**)`;
  const deny = (): string[] => settings().permissions?.deny ?? [];
  const writeProdSettings = (extra: Record<string, unknown>) =>
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ model: "opus", ...extra }));

  function makeProjects() {
    const p = {
      repoSibling: join(home, "repos", "other-project"),
      wtSibling: join(home, "orca", "workspaces", "other-project", "wt-1"),
      wtSameRepo: join(home, "orca", "workspaces", "this-repo", "wt-2"),
      orcaProject: join(home, "orca", "projects", "another-project"),
    };
    for (const d of Object.values(p)) mkdirSync(d, { recursive: true });
    symlinkSync(REPO, join(home, "repos", "checkout-under-test"));
    symlinkSync(REPO, join(home, "orca", "workspaces", "this-repo", "checkout-under-test"));
    writeFileSync(join(home, "repos", "not-a-dir.txt"), "x");
    return p;
  }

  test("denies reads of sibling projects under repos/, orca/workspaces/*/ and orca/projects/", () => {
    const p = makeProjects();
    expect(run().exitCode).toBe(0);
    for (const d of Object.values(p)) expect(deny()).toContain(denyFor(d));
  });

  test("never denies the checkout under test or a file", () => {
    makeProjects();
    run();
    expect(deny().some((r) => r.includes(realpathSync(REPO)))).toBe(false);
    expect(deny().some((r) => r.includes("not-a-dir.txt"))).toBe(false);
  });

  test("never denies a folder that contains the checkout", () => {
    makeProjects();
    symlinkSync(dirname(REPO), join(home, "repos", "checkout-parent"));
    run();
    expect(deny()).not.toContain(denyFor(dirname(REPO)));
  });

  test("keeps existing deny rules and other permissions", () => {
    const p = makeProjects();
    writeProdSettings({ permissions: { allow: ["Bash(ls:*)"], deny: ["Bash(rm -rf *)"] } });
    run();
    expect(settings().permissions.allow).toEqual(["Bash(ls:*)"]);
    expect(deny()[0]).toBe("Bash(rm -rf *)");
    expect(deny()).toContain(denyFor(p.repoSibling));
  });

  test("re-running adds no duplicates, even for a rule production already has", () => {
    const p = makeProjects();
    writeProdSettings({ permissions: { deny: [denyFor(p.repoSibling)] } });
    run();
    const first = deny();
    expect(run().exitCode).toBe(0);
    expect(deny()).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });

  test("a HOME with no repos/ or orca/ still works and adds no rules", () => {
    expect(run().exitCode).toBe(0);
    expect(deny()).toEqual([]);
    expect(settings().sandbox).toBeUndefined();
  });
});

// Per-project rules hide each project's contents, but listing a root folder
// still shows every project's name. The sandbox denies reading the roots
// themselves and lets the checkout under test back in.
describe("setup-eval-home.fish sandbox read-deny for project roots", () => {
  const fs = () => settings().sandbox?.filesystem ?? {};
  // A worktree's git data lives in its main repository, often under a denied
  // root; git fails in the checkout without it. A plain clone keeps it inside.
  const gitData = realpathSync(
    spawnSync("git", ["-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).stdout.trim(),
  );
  const checkoutAllows = gitData.startsWith(`${realpathSync(REPO)}/`) ? [realpathSync(REPO)] : [realpathSync(REPO), gitData];

  test("denies each existing root and re-allows the checkout and its git data", () => {
    mkdirSync(join(home, "repos"), { recursive: true });
    mkdirSync(join(home, "orca", "workspaces"), { recursive: true });
    expect(run().exitCode).toBe(0);
    expect(fs().denyRead).toEqual([realpathSync(join(home, "repos")), realpathSync(join(home, "orca", "workspaces"))]);
    expect(fs().allowRead).toEqual(checkoutAllows);
  });

  test("keeps the production sandbox settings and their existing entries", () => {
    mkdirSync(join(home, "repos"), { recursive: true });
    writeFileSync(
      join(home, ".claude", "settings.json"),
      JSON.stringify({ sandbox: { enabled: true, filesystem: { allowWrite: ["/w"], denyRead: ["/d"], allowRead: ["/a"] } } }),
    );
    run();
    expect(settings().sandbox.enabled).toBe(true);
    expect(fs().allowWrite).toEqual(["/w"]);
    expect(fs().denyRead).toEqual(["/d", realpathSync(join(home, "repos"))]);
    expect(fs().allowRead).toEqual(["/a", ...checkoutAllows]);
  });

  test("re-running adds no duplicates", () => {
    mkdirSync(join(home, "repos"), { recursive: true });
    run();
    const first = fs();
    expect(run().exitCode).toBe(0);
    expect(fs()).toEqual(first);
  });
});
