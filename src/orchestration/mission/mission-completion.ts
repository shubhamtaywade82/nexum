/**
 * TK-03 — the single mission completion path (ECO-002 prefactor).
 *
 * A Kit-governed task in Nexum is a mission, and this is the only place a
 * mission reaches `completed` (enforced by
 * tests/architecture/mission-completion-census.test.ts). The Kit completion
 * gate (TK-04) guards this one function instead of chasing call sites.
 *
 * Behaviour is exactly what `MissionCoordinator` did inline before the
 * extraction: the lifecycle moves to `completed` only from `verifying`, and
 * the coordinator's outcome is built with the `completed` outcome. The policy
 * re-validation that runs before a `complete` decision is accepted (INV-6:
 * deterministic verdicts, Kit journal-verify for Kit-bound missions) stays
 * where it is, in `reValidateDecision`.
 *
 * Layering: mission plane; imports only mission-plane types.
 */

import type { MissionLifecycleState } from "./mission-lifecycle.js";

/** What the coordinator lends the completion path: its lifecycle and its outcome builder. */
export interface MissionCompletionDeps<Outcome> {
  /** The lifecycle state at the moment the accepted `complete` decision runs. */
  readonly state: MissionLifecycleState;
  /** Applies a lifecycle transition (a refused transition fails the mission). */
  transition(to: "completed", reason: string): boolean;
  /** Builds the coordinator's terminal outcome. */
  finish(summary: string, outcome: "completed"): Outcome;
}

export const MISSION_COMPLETED_REASON = "deterministic gates passed";
export const MISSION_COMPLETED_SUMMARY = "mission report assembled by the coordinator (not self-declared)";

/** Runs an accepted `complete` decision. The only producer of a completed mission. */
export function completeMission<Outcome>(deps: MissionCompletionDeps<Outcome>): Outcome {
  if (deps.state === "verifying") {
    deps.transition("completed", MISSION_COMPLETED_REASON);
  }
  return deps.finish(MISSION_COMPLETED_SUMMARY, "completed");
}
