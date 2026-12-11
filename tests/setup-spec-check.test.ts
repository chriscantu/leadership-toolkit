import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Tests for bin/setup-spec-check.fish. Each test gets a throwaway HOME so the
// script never touches the real ~/.claude/settings.json.

const SCRIPT = resolve(import.meta.dir, "..", "bin", "setup-spec-check.fish");

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

// A fake HOME, optionally with an executable hook link as link-config would leave it.
const seedHome = (settings?: string, withHook = true) => {
  const home = mkdtempSync(join(tmpdir(), "setup-spec-check-test-"));
  homes.push(home);
  const hooks = join(home, ".claude", "hooks");
  mkdirSync(hooks, { recursive: true });
  const hook = join(hooks, "spec-check.sh");
  if (withHook) {
    writeFileSync(hook, "#!/bin/bash\nexit 0\n");
    chmodSync(hook, 0o755);
  }
  const settingsPath = join(home, ".claude", "settings.json");
  if (settings !== undefined) writeFileSync(settingsPath, settings);
  return { home, hook, settingsPath };
};

// FIRST_RUN_SETTINGS_PATH is dropped so a developer's own value can't point
// the script at their real settings file.
const run = (home: string) => {
  const { FIRST_RUN_SETTINGS_PATH: _ignored, ...env } = process.env;
  const r = spawnSync("fish", [SCRIPT], { env: { ...env, HOME: home }, encoding: "utf8" });
  if (r.error) throw r.error;
  return { code: r.status ?? -1, out: r.stdout + r.stderr };
};

const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

const specCheckEntries = (s: any, hook: string) =>
  (s.hooks?.PostToolUse ?? []).filter((g: any) => (g.hooks ?? []).some((h: any) => h.command === hook));

const backups = (home: string) => readdirSync(join(home, ".claude")).filter((f) => f.includes(".bak."));

describe("setup-spec-check.fish", () => {
  test("registers the hook once, even when run twice", () => {
    const { home, hook, settingsPath } = seedHome("{}");
    expect(run(home).code).toBe(0);
    const backupsAfterFirst = backups(home).length;
    const second = run(home);
    expect(second.code).toBe(0);
    expect(second.out).toContain("already registered");
    expect(backups(home).length).toBe(backupsAfterFirst);
    const entries = specCheckEntries(read(settingsPath), hook);
    expect(entries).toHaveLength(1);
    expect(entries[0].matcher).toBe("Write|Edit|MultiEdit");
  });

  test("keeps existing PostToolUse entries and other settings", () => {
    const existing = { matcher: "*", hooks: [{ type: "command", command: "/other/hook.sh" }] };
    const { home, settingsPath } = seedHome(JSON.stringify({ theme: "dark", hooks: { PostToolUse: [existing] } }));
    expect(run(home).code).toBe(0);
    const s = read(settingsPath);
    expect(s.theme).toBe("dark");
    expect(s.hooks.PostToolUse[0]).toEqual(existing);
    expect(s.hooks.PostToolUse).toHaveLength(2);
  });

  test("refuses malformed settings and leaves the file unchanged", () => {
    const { home, settingsPath } = seedHome("{ not json");
    const r = run(home);
    expect(r.code).toBe(1);
    expect(readFileSync(settingsPath, "utf8")).toBe("{ not json");
  });

  test("refuses when the hook is not linked yet", () => {
    const { home } = seedHome("{}", false);
    const r = run(home);
    expect(r.code).toBe(2);
    expect(r.out).toContain("fish install.fish");
  });
});
