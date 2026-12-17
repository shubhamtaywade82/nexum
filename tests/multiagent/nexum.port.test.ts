/**
 * NEMESIS XT-N1 — the kit OrchestrationPort surface (CT-05 mirror) bound to
 * nexum machinery. Proving test for the program row: `nexum.port.test.ts`.
 *
 * delegate: a DelegatedTask runs through the injected worker and maps to an
 * honest StructuredResult — `completed` only when the worker completed.
 * resume: a checkpoint ref restores mission state, or fails closed on an
 * unknown/invalid ref — never a silent pass.
 */

import { describe, it, expect } from "@jest/globals";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createKitOrchestrationPort,
  type DelegationRequest,
  type KitOrchestrationPortDeps,
  type OrchestrationPort,
} from "../../src/orchestration/kit-orchestration-port.js";
import { MissionCheckpointStore } from "../../src/orchestration/mission/mission-lifecycle.js";

function portWith(
  worker: (request: DelegationRequest) => Promise<{ status: "completed" | "failed"; output?: string; error?: string }>,
  loadCheckpoint: (ref: string) => unknown,
): OrchestrationPort {
  const deps: KitOrchestrationPortDeps = { delegateWorker: worker, loadCheckpoint };
  return createKitOrchestrationPort(deps);
}

describe("nexum.port (XT-N1)", () => {
  it("delegate maps a completed worker run to an honest StructuredResult", async () => {
    const port = portWith(
      async (r) => ({ status: "completed", output: `did ${r.goal}` }),
      () => null,
    );
    const result = await port.delegate({ taskId: "NEM-001", prompt: "fix the flaky spec" });
    expect(result).toEqual({
      taskId: "NEM-001",
      status: "completed",
      summary: "did fix the flaky spec",
    });
  });

  it("delegate maps a failed worker run to failed with the error as summary", async () => {
    const port = portWith(
      async () => ({ status: "failed", error: "tests red" }),
      () => null,
    );
    const result = await port.delegate({ taskId: "NEM-002", prompt: "refactor the parser" });
    expect(result.status).toBe("failed");
    expect(result.taskId).toBe("NEM-002");
    expect(result.summary).toContain("tests red");
  });

  it("delegate carries the task id into the DelegationRequest metadata", async () => {
    const seen: DelegationRequest[] = [];
    const port = portWith(
      async (r) => {
        seen.push(r);
        return { status: "completed", output: "ok" };
      },
      () => null,
    );
    await port.delegate({ taskId: "NEM-003", prompt: "write the ADR" });
    expect(seen[0]?.goal).toBe("write the ADR");
    expect(seen[0]?.metadata?.taskId).toBe("NEM-003");
  });

  it("delegate fails closed on an empty taskId or prompt", async () => {
    const port = portWith(
      async () => ({ status: "completed", output: "never" }),
      () => null,
    );
    await expect(port.delegate({ taskId: "", prompt: "x" })).rejects.toThrow(/taskId/);
    await expect(port.delegate({ taskId: "NEM-004", prompt: "" })).rejects.toThrow(/prompt/);
  });

  it("delegate fails closed on a traversal-shaped taskId", async () => {
    const port = portWith(
      async () => ({ status: "completed", output: "never" }),
      () => null,
    );
    await expect(port.delegate({ taskId: "../missions/x", prompt: "x" })).rejects.toThrow(/taskId/);
  });

  it("delegate never reports completed when the worker throws", async () => {
    const port = portWith(
      async () => {
        throw new Error("worker crashed");
      },
      () => null,
    );
    await expect(port.delegate({ taskId: "NEM-005", prompt: "x" })).rejects.toThrow(/worker crashed/);
  });

  it("resume restores a saved mission checkpoint from its ref", async () => {
    const missionDir = mkdtempSync(join(tmpdir(), "nexum-port-"));
    try {
      const store = new MissionCheckpointStore(missionDir);
      store.save({
        missionId: "M-1",
        seq: 4,
        state: "executing",
        pendingDelegations: [],
        budgetConsumed: {
          wallClockMsUsed: 0,
          modelCalls: 0,
          toolCalls: 0,
          totalTokens: 0,
          children: 0,
          replans: 0,
          decisionRejections: 0,
        },
        artifacts: [],
        degraded: false,
        createdAt: "2026-12-16T00:00:00.000Z",
      });
      const port = portWith(
        async () => ({ status: "completed" }),
        () => store.load(),
      );
      await expect(port.resume("M-1")).resolves.toBeUndefined();
    } finally {
      rmSync(missionDir, { recursive: true, force: true });
    }
  });

  it("resume fails closed on an unknown checkpoint ref", async () => {
    const port = portWith(
      async () => ({ status: "completed" }),
      () => null,
    );
    await expect(port.resume("M-missing")).rejects.toThrow(/unknown checkpoint/);
  });

  it("resume fails closed on a traversal-shaped ref", async () => {
    const port = portWith(
      async () => ({ status: "completed" }),
      () => null,
    );
    await expect(port.resume("../etc/passwd")).rejects.toThrow(/ref/);
  });
});
