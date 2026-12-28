import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GitWorktreeMutationExecutor } from "../../src/evolution/mutation/mutation-executor.js";
import { ImprovementTarget } from "../../src/evolution/targets/target-engine.js";
import { MutationScope } from "../../src/evolution/mutation/mutation-scope.js";

const exec = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await exec("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });
  return res.stdout;
}

async function makeRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "boundsrepo-"));
  await mkdir(join(root, "src"), { recursive: true });
  await exec("git", ["init", "-q", "-b", "main", root]);
  await writeFile(join(root, "src", "a.ts"), "export const a = 1;\n", "utf8");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "init"]);
  return root;
}

function target(): ImprovementTarget {
  return {
    id: "t",
    capability: "tool_utilization",
    desiredOutcome: "x",
    observableSymptoms: [],
    measurableMetrics: [],
    affectedComponents: ["tools"],
    confidence: 0.9,
    evaluationPlan: { successCriterion: "x", steps: [], executorModels: [] },
    sourceFailureClasses: [],
    createdAt: Date.now(),
  };
}

function scope(): MutationScope {
  return { kind: "single_component", components: ["tools"], rationale: "r" };
}

describe("evolution bounds (T6.4)", () => {
  it("blocks a mutation touching more than 8 files", async () => {
    const repoRoot = await makeRepo();
    const wsRoot = await mkdtemp(join(tmpdir(), "boundsws-"));
    const executor = new GitWorktreeMutationExecutor({
      worktreeParentDir: wsRoot,
      verifyCommands: [["node", "--version"]],
    });
    const head = (await git(repoRoot, ["rev-parse", "HEAD"])).trim();
    const ws = await executor.prepareWorkspace({ repoRoot, parentCommit: head, candidateHarnessId: "B1" });
    const plan = await executor.inspectTarget(ws, target(), { scope: scope() });
    const rogue = {
      ...plan,
      edits: Array.from({ length: 9 }, (_, i) => ({
        path: `src/tools/f${i}.ts`,
        content: "export const x = 1;\n",
        component: "tools" as const,
        rationale: "r",
      })),
    };
    await executor.implement(ws, rogue);
    const verification = await executor.verify(ws, rogue);
    expect(verification.scopeRespected).toBe(false);
    expect(verification.boundsViolations.some((v) => v.includes("8-file bound"))).toBe(true);
    await executor.dispose(ws);
    await rm(repoRoot, { recursive: true, force: true });
    await rm(wsRoot, { recursive: true, force: true });
  }, 120_000);

  it("blocks a mutation touching more than 400 lines", async () => {
    const repoRoot = await makeRepo();
    const wsRoot = await mkdtemp(join(tmpdir(), "boundsws-"));
    const executor = new GitWorktreeMutationExecutor({
      worktreeParentDir: wsRoot,
      verifyCommands: [["node", "--version"]],
    });
    const head = (await git(repoRoot, ["rev-parse", "HEAD"])).trim();
    const ws = await executor.prepareWorkspace({ repoRoot, parentCommit: head, candidateHarnessId: "B2" });
    const plan = await executor.inspectTarget(ws, target(), { scope: scope() });
    const bigBody = Array.from({ length: 405 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    const rogue = {
      ...plan,
      edits: [
        {
          path: "src/tools/big.ts",
          content: bigBody,
          component: "tools" as const,
          rationale: "r",
        },
      ],
    };
    await executor.implement(ws, rogue);
    const verification = await executor.verify(ws, rogue);
    expect(verification.scopeRespected).toBe(false);
    expect(verification.boundsViolations.some((v) => v.includes("400-line bound"))).toBe(true);
    await executor.dispose(ws);
    await rm(repoRoot, { recursive: true, force: true });
    await rm(wsRoot, { recursive: true, force: true });
  }, 120_000);
});
