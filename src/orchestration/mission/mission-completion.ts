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
 * where it is, in `reValidateDecision`. The Kit gate itself
 * (governance/kit-completion-gate.ts) needs an async Kit call, so the
 * coordinator runs it and passes the decision in (NX-C).
 *
 * Layering: mission plane; imports only mission-plane and governance types.
 */

import type { CompletionDecision } from "../../governance/kit-completion-gate.js";
import type { MissionLifecycleState } from "./mission-lifecycle.js";

/** What the coordinator lends the completion path: its lifecycle, the Kit gate's decision, and its outcome builders. */
export interface MissionCompletionDeps<Outcome> {
  /** The lifecycle state at the moment the accepted `complete` decision runs. */
  readonly state: MissionLifecycleState;
  /**
   * The mission is Kit-bound with the Kit mounted, or its policy requires the Kit workflow
   * (SPEC §10.4–10.5). Such a mission completes only when `kitDecision` allows it.
   */
  readonly kitBound: boolean;
  /** The Kit completion gate's decision for this request; null when no Kit was mounted to give one. */
  readonly kitDecision: CompletionDecision | null;
  /** Applies a lifecycle transition (a refused transition fails the mission). */
  transition(to: "completed", reason: string): boolean;
  /** Fails the mission lifecycle and builds the failed outcome. */
  fail(reason: string): Outcome;
  /** Builds the coordinator's terminal outcome. */
  finish(summary: string, outcome: "completed" | "failed"): Outcome;
}

export const KIT_NOT_VERIFIED = "no passed Kit journal-verify";
export const MISSION_COMPLETED_REASON = "deterministic gates passed";
export const MISSION_COMPLETED_SUMMARY = "mission report assembled by the coordinator (not self-declared)";

/**
 * Runs an accepted `complete` decision. The only producer of a completed mission.
 *
 * TK-04: every refusal happens BEFORE the lifecycle moves, and the outcome always agrees with the
 * lifecycle — a mission that is not in `verifying`, a Kit-bound mission the gate does not allow, and a
 * refused transition all end `failed`, never `completed`.
 */
const STALE_CODE_HINT = "; if no code changed, git-ignore .nexum/ in the target repository";

export function completeMission<Outcome>(deps: MissionCompletionDeps<Outcome>): Outcome {
  if (deps.state !== "verifying") {
    return deps.fail(`complete refused: mission is in ${deps.state}, not verifying (TK-04)`);
  }
  if (deps.kitBound && deps.kitDecision?.allowed !== true) {
    const reason = deps.kitDecision?.reason ?? KIT_NOT_VERIFIED;
    // The Kit hashes every file git does not ignore, so Nexum's own mission files read as a code change.
    const hint = reason === "stale_evidence_after_code_change" ? STALE_CODE_HINT : "";
    return deps.fail(`complete refused: Kit-bound mission: ${reason}${hint} (SPEC §10.4, TK-04)`);
  }
  if (!deps.transition("completed", MISSION_COMPLETED_REASON)) {
    return deps.finish("complete refused: lifecycle transition refused (TK-04)", "failed");
  }
  return deps.finish(MISSION_COMPLETED_SUMMARY, "completed");
}
