/**
 * NEMESIS T3.3n — worktree lifecycle for concurrent writers (SPEC §7.4):
 * parallelize only independent nodes; isolated git worktrees for concurrent
 * writers; no concurrent writes to shared workflow state; ONE integration
 * owner reconciles.
 *
 * Each writer gets an isolated git worktree branched from the shared
 * repository's HEAD. Writes stay isolated until the single integration owner
 * reconciles a writer back (merge → cleanup), or the writer is discarded
 * (cleanup without merging). Fail-closed: invalid or duplicate writer ids,
 * a wrong reconcile owner, an unknown writer, and a conflicted merge are
 * errors — never silent passes; a failed reconcile keeps the worktree so
 * the owner can resolve it.
 *
 * Layering: orchestration plane — node builtins only, no ui/agents/domains.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

/** One plain identifier: no separators, no traversal, no control bytes. */
const WRITER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface WriterWorktree {
  readonly writerId: string;
  readonly worktreePath: string;
  readonly branch: string;
}

export interface AgentsWorktreeOptions {
  /** The shared repository writers branch from and the owner reconciles into. */
  repoRoot: string;
  /** Directory under which writer worktrees are created (default: os tmpdir). */
  parentDir?: string;
  /** THE single integration owner (SPEC §7.4): only this owner may reconcile. */
  integrationOwner: string;
}

export class AgentsWorktreeLifecycle {
  private readonly worktrees = new Map<string, WriterWorktree>();
  private reconciling = false;

  constructor(private readonly options: AgentsWorktreeOptions) {}

  listWriters(): WriterWorktree[] {
    return [...this.worktrees.values()];
  }

  async createForWriter(writerId: string): Promise<WriterWorktree> {
    if (writerId === "" || !WRITER_ID_PATTERN.test(writerId)) {
      throw new Error(`invalid writerId: ${writerId}`);
    }
    if (this.worktrees.has(writerId)) {
      throw new Error(`writer already has a worktree: ${writerId}`);
    }
    const branch = `nexum/writer/${writerId}`;
    const worktreePath = join(this.options.parentDir ?? tmpdir(), `nexum-writer-${writerId}`);
    await this.git(["worktree", "add", "-b", branch, worktreePath, "HEAD"]);
    const worktree: WriterWorktree = { writerId, worktreePath, branch };
    this.worktrees.set(writerId, worktree);
    return worktree;
  }

  async reconcile(writerId: string, owner: string): Promise<{ summary: string }> {
    if (owner !== this.options.integrationOwner) {
      throw new Error(`reconciliation is owned by ${this.options.integrationOwner}`);
    }
    const worktree = this.requireWorktree(writerId);
    // One integration owner at a time (SPEC §7.4): no concurrent shared-state writes.
    if (this.reconciling) {
      throw new Error("reconciliation already in progress: one integration owner at a time");
    }
    this.reconciling = true;
    try {
      const stdout = await this.git(["merge", "--no-edit", worktree.branch]);
      // Cleanup only after a successful integration; a conflicted merge
      // throws above and KEEPS the worktree for the owner to resolve.
      await this.git(["worktree", "remove", worktree.worktreePath]);
      await this.git(["branch", "-d", worktree.branch]);
      this.worktrees.delete(writerId);
      return { summary: stdout.trim() || `merged ${worktree.branch}` };
    } finally {
      this.reconciling = false;
    }
  }

  async discard(writerId: string): Promise<void> {
    const worktree = this.requireWorktree(writerId);
    await this.git(["worktree", "remove", "--force", worktree.worktreePath]);
    await this.git(["branch", "-D", worktree.branch]);
    this.worktrees.delete(writerId);
  }

  private requireWorktree(writerId: string): WriterWorktree {
    const worktree = this.worktrees.get(writerId);
    if (worktree === undefined) throw new Error(`unknown writer: ${writerId}`);
    return worktree;
  }

  private async git(args: string[]): Promise<string> {
    try {
      const result = await execFileAsync(
        "git",
        ["-c", "user.name=nexum", "-c", "user.email=nexum@nexum.local", ...args],
        { cwd: this.options.repoRoot, maxBuffer: 16 * 1024 * 1024 },
      );
      return result.stdout;
    } catch (error) {
      throw new Error(`git ${args[0]} failed: ${(error as Error).message}`, { cause: error });
    }
  }
}
