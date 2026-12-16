/**
 * NEMESIS T3.5 — cross-session handoff via checkpoint
 * (nexum.handoff.test.ts, the program row's proving test).
 *
 * "Run resumes in a different session from exact state": session A writes the
 * mission journal + mission checkpoint and the plan-level checkpoint to disk;
 * session B — fresh journal/checkpoint/store instances over the same
 * directory, plus one genuine child process — reconstructs the exact state.
 * Non-terminal plan steps are never trusted after a crash; a missing
 * checkpoint invents nothing.
 */

import { describe, it, expect } from "@jest/globals";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MissionCheckpointStore, type MissionCheckpoint } from "../../src/orchestration/mission/mission-lifecycle.js";
import { MissionJournal, reconstructMissionAudit } from "../../src/orchestration/mission/mission-coordinator.js";
import type { MissionEvent } from "../../src/orchestration/mission/events.js";
import { CheckpointStore, sanitizeResumedSteps } from "../../src/runtime/checkpoint.js";
import type { PlanStep } from "../../src/core/plan/plan-contracts.js";

const exec = promisify(execFile);

function missionDirFor(root: string): string {
  return join(root, ".nexum", "missions", "M-77");
}

function sessionAEvents(): MissionEvent[] {
  return [
    {
      type: "mission.created",
      missionId: "M-77",
      agentId: "coordinator",
      payload: {
        missionId: "M-77",
        objective: "fix the checkout bug",
        constraints: [],
        autonomyProfile: "standard",
      },
    },
    { type: "mission.activated", missionId: "M-77", agentId: "coordinator" },
    {
      type: "mission.phase",
      missionId: "M-77",
      agentId: "coordinator",
      payload: { from: "planning", to: "executing", reason: "plan accepted" },
    },
  ];
}

function sessionACheckpoint(): MissionCheckpoint {
  return {
    missionId: "M-77",
    seq: 3,
    state: "executing",
    pendingDelegations: ["del-1"],
    budgetConsumed: {
      wallClockMsUsed: 1200,
      modelCalls: 4,
      toolCalls: 9,
      totalTokens: 8000,
      children: 1,
      replans: 0,
      decisionRejections: 0,
    },
    artifacts: ["art-1"],
    degraded: false,
    createdAt: "2026-12-16T00:00:00.000Z",
  };
}

describe("nexum.handoff (T3.5)", () => {
  it("session B reconstructs the exact mission state from journal + checkpoint", () => {
    const root = mkdtempSync(join(tmpdir(), "nexum-handoff-"));
    try {
      // Session A: journal events and checkpoint.
      const dir = missionDirFor(root);
      const journalA = new MissionJournal(dir);
      for (const event of sessionAEvents()) journalA.append(event);
      new MissionCheckpointStore(dir).save(sessionACheckpoint());

      // Session B: fresh instances over the same directory.
      const journalB = new MissionJournal(dir);
      const checkpointB = new MissionCheckpointStore(dir).load();
      const audit = reconstructMissionAudit(journalB, checkpointB);

      expect(audit.missionId).toBe("M-77");
      expect(audit.objective).toBe("fix the checkout bug");
      expect(audit.outcome).toBeNull(); // suspended mid-flight, resumable
      expect(audit.transitions).toEqual([{ from: "planning", to: "executing", reason: "plan accepted" }]);
      expect(checkpointB?.seq).toBe(3);
      expect(checkpointB?.budgetConsumed.totalTokens).toBe(8000);
      expect(audit.budgetConsumed?.totalTokens).toBe(8000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a genuine child process reads the exact checkpoint state", async () => {
    const root = mkdtempSync(join(tmpdir(), "nexum-handoff-"));
    try {
      const dir = missionDirFor(root);
      new MissionCheckpointStore(dir).save(sessionACheckpoint());
      const checkpointPath = join(dir, "checkpoint.json");

      // A different process entirely: no shared state, only the file.
      const { stdout } = await exec(process.execPath, [
        "-e",
        `const c = JSON.parse(require('fs').readFileSync(${JSON.stringify(checkpointPath)}, 'utf8'));
         process.stdout.write(JSON.stringify({ missionId: c.missionId, seq: c.seq, state: c.state }));`,
      ]);
      expect(JSON.parse(stdout)).toEqual({ missionId: "M-77", seq: 3, state: "executing" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("session B never trusts non-terminal plan steps; completed work is kept", () => {
    const root = mkdtempSync(join(tmpdir(), "nexum-handoff-"));
    try {
      const steps: PlanStep[] = [
        { id: "s1", description: "write the failing test", status: "completed", dependencies: [], retryCount: 0 },
        { id: "s2", description: "implement the fix", status: "running", dependencies: ["s1"], retryCount: 0 },
        { id: "s3", description: "review", status: "pending", dependencies: ["s2"], retryCount: 0 },
      ];
      const storeA = new CheckpointStore(join(root, "checkpoint.json"));
      storeA.save({ steps, history: [], replanCount: 1, goal: "fix checkout" });

      // Session B: a fresh store over the same file.
      const dataB = new CheckpointStore(join(root, "checkpoint.json")).load();
      expect(dataB).not.toBeNull();
      const resumed = sanitizeResumedSteps(dataB!.steps);

      expect(resumed[0]?.status).toBe("completed"); // trusted, not redone
      expect(resumed[1]?.status).toBe("pending"); // running was never trustworthy
      expect(resumed[2]?.status).toBe("pending");
      expect(dataB!.replanCount).toBe(1);
      expect(dataB!.goal).toBe("fix checkout");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a corrupt journal line is skipped; valid events still hand off", () => {
    const root = mkdtempSync(join(tmpdir(), "nexum-handoff-"));
    try {
      const dir = missionDirFor(root);
      const journalA = new MissionJournal(dir);
      for (const event of sessionAEvents()) journalA.append(event);
      // Crash artifact: a half-written line lands in the journal.
      appendFileSync(journalA.path, '{"type": "mission.crea\n');

      const journalB = new MissionJournal(dir);
      expect(journalB.load()).toHaveLength(3); // only validated events
      const audit = reconstructMissionAudit(journalB, null);
      expect(audit.missionId).toBe("M-77");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("no checkpoint invents nothing: the audit degrades to journal facts", () => {
    const root = mkdtempSync(join(tmpdir(), "nexum-handoff-"));
    try {
      const dir = missionDirFor(root);
      const journalA = new MissionJournal(dir);
      for (const event of sessionAEvents()) journalA.append(event);

      // Session B: fresh instances, checkpoint never written.
      expect(new MissionCheckpointStore(dir).load()).toBeNull();
      const audit = reconstructMissionAudit(new MissionJournal(dir), null);
      expect(audit.missionId).toBe("M-77"); // from the journal, not invented
      expect(audit.budgetConsumed).toBeUndefined(); // no checkpoint = no budget facts
      expect(existsSync(join(dir, "checkpoint.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
