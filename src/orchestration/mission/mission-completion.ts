/**
 * TK-03 — the single mission completion path (ECO-002 prefactor).
 *
 * A Kit-governed task in Nexum is a mission, and this is the only place a
 * mission reaches `completed` (enforced by
 * tests/architecture/mission-completion-census.test.ts). The Kit completion
 * gate (TK-04) guards this one function instead of chasing call sites.
 *
 * TK-03 extracted this with no behaviour change; TK-04 makes it refuse (see
 * completeMission). The policy
 * re-validation that runs before a `complete` decision is accepted (INV-6:
 * deterministic verdicts, Kit journal-verify for Kit-bound missions) stays
 * where it is, in `reValidateDecision`.
 *
 * Layering: mission plane; imports only mission-plane types.
 */

import type { MissionLifecycleState } from "./mission-lifecycle.js";

/** What the coordinator lends the completion path: its lifecycle, the Kit evidence seen, and its outcome builders. */
export interface MissionCompletionDeps<Outcome> {
  /** The lifecycle state at the moment the accepted `complete` decision runs. */
  readonly state: MissionLifecycleState;
  /**
   * The mission is Kit-bound with the Kit mounted, or its policy requires the Kit workflow
   * (SPEC §10.4–10.5). Such a mission completes only after Kit journal-verify passed.
   */
  readonly kitBound: boolean;
  /** A Kit journal-verify verdict passed in this mission (SPEC §10.4). */
  readonly kitJournalVerified: boolean;
  /** Applies a lifecycle transition (a refused transition fails the mission). */
  transition(to: "completed", reason: string): boolean;
  /** Fails the mission lifecycle and builds the failed outcome. */
  fail(reason: string): Outcome;
  /** Builds the coordinator's terminal outcome. */
  finish(summary: string, outcome: "completed" | "failed"): Outcome;
}

export const MISSION_COMPLETED_REASON = "deterministic gates passed";
export const MISSION_COMPLETED_SUMMARY = "mission report assembled by the coordinator (not self-declared)";

/**
 * Runs an accepted `complete` decision. The only producer of a completed mission.
 *
 * TK-04: every refusal happens BEFORE the lifecycle moves, and the outcome always agrees with the
 * lifecycle — a mission that is not in `verifying`, a Kit-bound mission without journal-verify, and a
 * refused transition all end `failed`, never `completed`.
 */
export function completeMission<Outcome>(deps: MissionCompletionDeps<Outcome>): Outcome {
  if (deps.state !== "verifying") {
    return deps.fail(`complete refused: mission is in ${deps.state}, not verifying (TK-04)`);
  }
  if (deps.kitBound && !deps.kitJournalVerified) {
    return deps.fail("complete refused: Kit-bound mission has no passed Kit journal-verify (SPEC §10.4, TK-04)");
  }
  if (!deps.transition("completed", MISSION_COMPLETED_REASON)) {
    return deps.finish("complete refused: lifecycle transition refused (TK-04)", "failed");
  }
  return deps.finish(MISSION_COMPLETED_SUMMARY, "completed");
}
