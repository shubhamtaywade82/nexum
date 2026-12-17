/**
 * NEMESIS T3.3n — worktree lifecycle for concurrent writers
 * (agents.worktree.test.ts, the program row's proving test).
 *
 * SPEC §7.4 done-when: concurrent writers are isolated from each other and
 * from the shared repository until the single integration owner reconciles;
 * a wrong owner, an unknown writer, a duplicate writer and a conflicted
 * merge all fail closed; a failed reconcile keeps the worktree.
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { AgentsWorktreeLifecycle } from "../../src/orchestration/agents-worktree.js";

const exec = promisify(execFile);

const OWNER = "integrator-1";

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await exec("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });
  return res.stdout;
}

let root: string;
let parent: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "agentswt-repo-"));
  parent = mkdtempSync(join(tmpdir(), "agentswt-parent-"));
  await exec("git", ["init", "-q", "-b", "main", root]);
  writeFileSync(join(root, "base.txt"), "base\n", "utf8");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "init"]);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(parent, { recursive: true, force: true });
});

function lifecycle(): AgentsWorktreeLifecycle {
  return new AgentsWorktreeLifecycle({ repoRoot: root, parentDir: parent, integrationOwner: OWNER });
}

async function commitAll(cwd: string, message: string): Promise<void> {
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "-q", "-m", message]);
}

describe("agents.worktree (T3.3n)", () => {
  it("creates a real isolated worktree per writer, branched from the repo HEAD", async () => {
    const lc = lifecycle();
    const a = await lc.createForWriter("writer-path");
    // Guard: an implementation that returns an empty/pathless worktree must
    // fail HERE — never let fixture writes fall back into the repository cwd.
    expect(a.worktreePath).toBeTruthy();
    expect(existsSync(join(a.worktreePath, "base.txt"))).toBe(true);
    expect(a.branch).toBe("nexum/writer/writer-path");
    await lc.discard("writer-path");
  });

  it("isolates concurrent writers from each other and the shared repo", async () => {
    const lc = lifecycle();
    const a = await lc.createForWriter("writer-a");
    const b = await lc.createForWriter("writer-b");

    writeFileSync(join(a.worktreePath, "a.txt"), "from a\n", "utf8");
    writeFileSync(join(b.worktreePath, "b.txt"), "from b\n", "utf8");
    await commitAll(a.worktreePath, "a writes");
    await commitAll(b.worktreePath, "b writes");

    expect(existsSync(join(a.worktreePath, "a.txt"))).toBe(true);
    expect(existsSync(join(a.worktreePath, "b.txt"))).toBe(false);
    expect(existsSync(join(b.worktreePath, "b.txt"))).toBe(true);
    expect(existsSync(join(b.worktreePath, "a.txt"))).toBe(false);
    expect(existsSync(join(root, "a.txt"))).toBe(false);
    expect(existsSync(join(root, "b.txt"))).toBe(false);
  });

  it("refuses a duplicate writer id", async () => {
    const lc = lifecycle();
    await lc.createForWriter("writer-dup");
    await expect(lc.createForWriter("writer-dup")).rejects.toThrow(/already has a worktree/);
  });

  it("refuses an invalid writer id", async () => {
    const lc = lifecycle();
    await expect(lc.createForWriter("")).rejects.toThrow(/writerId/);
    await expect(lc.createForWriter("../escape")).rejects.toThrow(/writerId/);
  });

  it("refuses reconciliation from anyone but the single integration owner", async () => {
    const lc = lifecycle();
    const w = await lc.createForWriter("writer-owned");
    await expect(lc.reconcile(w.writerId, "someone-else")).rejects.toThrow(/reconciliation is owned by integrator-1/);
  });

  it("the owner reconciles a writer: merged, then worktree and branch cleaned up", async () => {
    const lc = lifecycle();
    const w = await lc.createForWriter("writer-merge");
    writeFileSync(join(w.worktreePath, "feature.txt"), "merged work\n", "utf8");
    await commitAll(w.worktreePath, "feature");

    const result = await lc.reconcile(w.writerId, OWNER);
    expect(result.summary.length).toBeGreaterThan(0);
    expect(existsSync(join(root, "feature.txt"))).toBe(true);
    expect(existsSync(w.worktreePath)).toBe(false);
    expect(lc.listWriters().map((x) => x.writerId)).not.toContain("writer-merge");

    // A cleaned-up writer cannot reconcile again (fail closed).
    await expect(lc.reconcile("writer-merge", OWNER)).rejects.toThrow(/unknown writer/);
  });

  it("a conflicted reconcile fails closed and keeps the worktree for the owner", async () => {
    const lc = lifecycle();
    const w = await lc.createForWriter("writer-conflict");
    writeFileSync(join(w.worktreePath, "base.txt"), "writer version\n", "utf8");
    await commitAll(w.worktreePath, "writer changes base");

    // The shared repo moves the same line after the writer branched.
    writeFileSync(join(root, "base.txt"), "main version\n", "utf8");
    await commitAll(root, "main changes base");

    await expect(lc.reconcile(w.writerId, OWNER)).rejects.toThrow(/merge failed/);
    expect(existsSync(w.worktreePath)).toBe(true); // kept for manual resolution
    expect(lc.listWriters().map((x) => x.writerId)).toContain("writer-conflict");
    expect(existsSync(join(root, "feature-conflict.txt"))).toBe(false);
  });

  it("discard drops the writer without merging and cleans up", async () => {
    const lc = lifecycle();
    const w = await lc.createForWriter("writer-drop");
    writeFileSync(join(w.worktreePath, "dropped.txt"), "never merged\n", "utf8");
    await commitAll(w.worktreePath, "dropped work");

    await lc.discard(w.writerId);
    expect(existsSync(join(root, "dropped.txt"))).toBe(false);
    expect(existsSync(w.worktreePath)).toBe(false);
    expect(lc.listWriters().map((x) => x.writerId)).not.toContain("writer-drop");
  });
});
