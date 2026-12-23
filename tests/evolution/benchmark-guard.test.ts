/**
 * NEX-016 — the benchmark guard and the CLI's error exit behavior.
 *
 * Candidate evaluation fails closed: without --benchmark the cycle refuses to
 * evaluate a mutated worktree instead of skipping or inventing a verdict, and
 * every configuration/guard failure in the evolution CLI exits non-zero, so
 * scripts and CI can never mistake a refused run for a successful one.
 */

import { describe, it, expect, afterEach } from "@jest/globals";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardCandidateEvaluation, runEvolutionCli } from "../../src/evolution/cli.js";

const GUARD_MESSAGE = /--benchmark \(subprocess benchmark of the mutated worktree\)/;

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.NEXUM_GITHUB_OWNER;
  delete process.env.NEXUM_GITHUB_REPO;
});

describe("benchmark guard (NEX-016)", () => {
  it("refuses candidate evaluation without --benchmark, with the documented reason", () => {
    expect(() => guardCandidateEvaluation({})).toThrow(GUARD_MESSAGE);
    expect(() => guardCandidateEvaluation({ benchmark: false })).toThrow(GUARD_MESSAGE);
  });

  it("allows candidate evaluation when --benchmark was passed", () => {
    expect(() => guardCandidateEvaluation({ benchmark: true })).not.toThrow();
  });
});

describe("evolution CLI error exits (NEX-016)", () => {
  it("--help exits 0", async () => {
    await expect(runEvolutionCli(["--help"])).resolves.toBe(0);
  });

  it("an unknown mutation strategy exits non-zero, not silently 0", async () => {
    const repo = mkdtempSync(join(tmpdir(), "nexum-guard-"));
    scratchDirs.push(repo);
    await expect(runEvolutionCli(["--mutate", "--repo", repo, "--strategy", "nonsense"])).resolves.toBe(1);
  });

  it("--agent with a conflicting --strategy exits non-zero", async () => {
    const repo = mkdtempSync(join(tmpdir(), "nexum-guard-"));
    scratchDirs.push(repo);
    await expect(runEvolutionCli(["--mutate", "--repo", repo, "--agent", "--strategy", "heuristic"])).resolves.toBe(1);
  });

  it("--github without the delivery environment exits non-zero", async () => {
    delete process.env.NEXUM_GITHUB_OWNER;
    delete process.env.NEXUM_GITHUB_REPO;
    const repo = mkdtempSync(join(tmpdir(), "nexum-guard-"));
    scratchDirs.push(repo);
    await expect(runEvolutionCli(["--mutate", "--repo", repo, "--github"])).resolves.toBe(1);
  });

  it("--monitor without telemetry exits non-zero", async () => {
    await expect(runEvolutionCli(["--monitor"])).resolves.toBe(1);
  });

  it("--autonomous --continuous without --repo exits non-zero", async () => {
    await expect(runEvolutionCli(["--autonomous", "--continuous"])).resolves.toBe(1);
  });
});
