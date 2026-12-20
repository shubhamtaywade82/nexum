/**
 * TK-04 (ECO-002, Dec 19 ticket list): the single mission completion function
 * refuses what it used to wave through.
 *
 *   1. An accepted `complete` decision outside `verifying` reported the
 *      outcome `completed` while the lifecycle stayed where it was.
 *   2. A refused `verifying -> completed` transition still reported
 *      `completed`.
 *   3. A Kit-bound mission must have observed Kit journal-verify before it
 *      completes — checked BEFORE the transition, so a refused mission never
 *      reads as completed in the lifecycle.
 *
 * Seam: `completeMission` (TK-03's one completion path).
 */
import { describe, it, expect } from "@jest/globals";
import { completeMission, type MissionCompletionDeps } from "../../src/orchestration/mission/mission-completion.js";
import type { MissionLifecycleState } from "../../src/orchestration/mission/mission-lifecycle.js";

interface Probe {
  outcome: { summary: string; outcome: "completed" | "failed" };
  transitions: string[];
  failures: string[];
}

function run(
  state: MissionLifecycleState,
  extra: { kitBound?: boolean; kitJournalVerified?: boolean; transitionOk?: boolean } = {},
): Probe {
  const transitions: string[] = [];
  const failures: string[] = [];
  const deps: MissionCompletionDeps<{ summary: string; outcome: "completed" | "failed" }> = {
    state,
    kitBound: extra.kitBound ?? false,
    kitJournalVerified: extra.kitJournalVerified ?? false,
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
    const p = run("verifying", { kitBound: true, kitJournalVerified: false });
    expect(p.outcome.outcome).toBe("failed");
    expect(p.outcome.summary).toContain("journal");
    expect(p.transitions).toEqual([]);
    expect(p.failures).toHaveLength(1);
  });

  it("completes a Kit-bound mission once journal-verify was observed", () => {
    const p = run("verifying", { kitBound: true, kitJournalVerified: true });
    expect(p.outcome.outcome).toBe("completed");
    expect(p.transitions).toEqual(["completed"]);
  });
});
