/**
 * TK-04 (ECO-002, Dec 19 ticket list): the single mission completion function
 * refuses what it used to wave through.
 *
 *   1. An accepted `complete` decision outside `verifying` reported the
 *      outcome `completed` while the lifecycle stayed where it was.
 *   2. A refused `verifying -> completed` transition still reported
 *      `completed`.
 *   3. A Kit-bound mission needs the Kit completion gate's decision (NX-C)
 *      before it completes — checked BEFORE the transition, so a refused mission never
 *      reads as completed in the lifecycle.
 *
 * Seam: `completeMission` (TK-03's one completion path).
 */
import { describe, it, expect } from "@jest/globals";
import { completeMission, type MissionCompletionDeps } from "../../src/orchestration/mission/mission-completion.js";
import type { CompletionDecision } from "../../src/governance/kit-completion-gate.js";
import type { MissionLifecycleState } from "../../src/orchestration/mission/mission-lifecycle.js";

interface Probe {
  outcome: { summary: string; outcome: "completed" | "failed" };
  transitions: string[];
  failures: string[];
}

function run(
  state: MissionLifecycleState,
  extra: { kitBound?: boolean; kitDecision?: CompletionDecision; transitionOk?: boolean } = {},
): Probe {
  const transitions: string[] = [];
  const failures: string[] = [];
  const deps: MissionCompletionDeps<{ summary: string; outcome: "completed" | "failed" }> = {
    state,
    kitBound: extra.kitBound ?? false,
    kitDecision: extra.kitDecision ?? null,
    transition: (to) => {
      transitions.push(to);
      return extra.transitionOk ?? true;
    },
    fail: (reason) => {
      failures.push(reason);
      return { summary: reason, outcome: "failed" };
    },
    finish: (summary, outcome) => ({ summary, outcome }),
  };
  return { outcome: completeMission(deps), transitions, failures };
}

describe("TK-04 completeMission refuses unproven completion", () => {
  it("completes from verifying when not Kit-bound", () => {
    const p = run("verifying");
    expect(p.outcome.outcome).toBe("completed");
    expect(p.transitions).toEqual(["completed"]);
    expect(p.failures).toEqual([]);
  });

  it.each(["planning", "observing", "assessing", "executing", "awaiting_approval"] as MissionLifecycleState[])(
    "refuses from %s without touching the lifecycle transition",
    (state) => {
      const p = run(state);
      expect(p.outcome.outcome).toBe("failed");
      expect(p.outcome.summary).toContain("not verifying");
      expect(p.transitions).toEqual([]);
      expect(p.failures).toHaveLength(1);
    },
  );

  it("reports failed when the verifying -> completed transition is refused", () => {
    const p = run("verifying", { transitionOk: false });
    expect(p.outcome.outcome).toBe("failed");
    expect(p.outcome.summary).toContain("transition refused");
  });

  it("refuses a Kit-bound mission without journal-verify, before any transition", () => {
    const p = run("verifying", { kitBound: true });
    expect(p.outcome.outcome).toBe("failed");
    expect(p.outcome.summary).toContain("journal");
    expect(p.transitions).toEqual([]);
    expect(p.failures).toHaveLength(1);
  });

  it("refuses a Kit-bound mission the gate refused, with the gate's reason", () => {
    const p = run("verifying", { kitBound: true, kitDecision: { allowed: false, reason: "run_id_mismatch" } });
    expect(p.outcome.outcome).toBe("failed");
    expect(p.outcome.summary).toContain("run_id_mismatch");
    expect(p.transitions).toEqual([]);
  });

  it("completes a Kit-bound mission once the gate allowed it", () => {
    const p = run("verifying", { kitBound: true, kitDecision: { allowed: true, reason: "ok" } });
    expect(p.outcome.outcome).toBe("completed");
    expect(p.transitions).toEqual(["completed"]);
  });
});
