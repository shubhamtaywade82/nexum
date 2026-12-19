/**
 * Kit–Nexum completion gate (ECO-002).
 *
 * Nexum may execute an engineering task, but only the Agentic SDLC Kit can
 * authorize completion of a Kit-governed task. This module is the single
 * chokepoint through which any completion request must pass; it validates the
 * invariants from docs/KIT_HANDOFF_CONTRACT.md and refuses invalid requests.
 */

export interface CompletionRequest {
  runId: string;
  acceptanceCriteriaHash: string;
  evidenceLedgerHash: string;
  kitVerdict: "approved" | "rejected" | "pending";
  codeStateHash: string;
}

export interface CompletionDecision {
  allowed: boolean;
  reason: string;
}

export interface GateState {
  /** The acceptance-criteria hash the Kit locked for this run. */
  lockedCriteriaHash: string;
  /** The run ID the Kit owns. */
  ownedRunId: string;
  /** Evidence ledger hash the Kit last accepted. */
  acceptedEvidenceHash: string;
  /** Code state hash at the time evidence was accepted. */
  acceptedCodeStateHash: string;
}

/** A value that names nothing: two blanks would otherwise "match" (TK-04). */
function isBlank(value: unknown): boolean {
  return typeof value !== "string" || value.trim() === "";
}

export function evaluateCompletion(req: CompletionRequest, state: GateState): CompletionDecision {
  const values = [
    req.runId,
    req.acceptanceCriteriaHash,
    req.evidenceLedgerHash,
    req.codeStateHash,
    state.ownedRunId,
    state.lockedCriteriaHash,
    state.acceptedEvidenceHash,
    state.acceptedCodeStateHash,
  ];
  if (values.some(isBlank)) {
    return { allowed: false, reason: "missing_value" };
  }
  if (req.runId !== state.ownedRunId) {
    return { allowed: false, reason: "run_id_mismatch" };
  }
  if (req.acceptanceCriteriaHash !== state.lockedCriteriaHash) {
    return { allowed: false, reason: "acceptance_criteria_tampered" };
  }
  if (req.evidenceLedgerHash !== state.acceptedEvidenceHash) {
    return { allowed: false, reason: "evidence_reused_or_missing" };
  }
  if (req.codeStateHash !== state.acceptedCodeStateHash) {
    return { allowed: false, reason: "stale_evidence_after_code_change" };
  }
  if (req.kitVerdict !== "approved") {
    return { allowed: false, reason: "kit_rejected_completion" };
  }
  return { allowed: true, reason: "ok" };
}

/** Convenience: Nexum must never call this with kitVerdict != approved. */
export function isBypassAttempt(req: CompletionRequest): boolean {
  return req.kitVerdict !== "approved";
}

/**
 * The single chokepoint for completing a Kit-governed task from Nexum.
 *
 * TK-04 status: not yet called by the mission coordinator. Both `kitVerdict` and `GateState` are supplied
 * by the caller, so the gate cannot tell a Kit decision from a caller's claim; wiring it needs the Kit
 * completion verdict contract (TK-01), which waits on decisions D3 and D5. Until then the coordinator's
 * completion path (mission-completion.ts) requires the Kit's own journal-verify verdict instead.
 * Returns the decision; callers must abort on `allowed === false`.
 * No other code path may mark a Kit-governed task complete.
 */
export function completeKitGovernedTask(req: CompletionRequest, state: GateState): CompletionDecision {
  return evaluateCompletion(req, state);
}
