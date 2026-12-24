/**
 * Kit–Nexum completion gate (ECO-002).
 *
 * Nexum may execute an engineering task, but only the Agentic SDLC Kit can
 * authorize completion of a Kit-governed task. This module is the single
 * chokepoint through which any completion request must pass; it validates the
 * invariants from docs/KIT_HANDOFF_CONTRACT.md and refuses invalid requests.
 *
 * Trust (GAP-001, staged): the KitCompletionVerdict is unsigned. It is trusted
 * because Nexum resolves and runs the Kit binary itself, the same trust as
 * journal-verify. Whoever can replace that binary can forge the verdict; the
 * signed TK-01 CompletionVerdict closes that in a later stage, once the Kit
 * issues it.
 */

import { KitCompletionVerdictSchema, type KitCompletionVerdict } from "@agentic-sdlc-kit/contracts";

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

/** Keeps the Kit's own words well inside the mission event summary limit. */
const MAX_REASON_CHARS = 500;

export type VerdictReading = { ok: true; verdict: KitCompletionVerdict } | { ok: false; reason: string };

/** Reads the approved verdict for `runId` from a `kit journal <ID> --verify --json` answer, or why there is none. */
export function readApprovedVerdict(journalAnswer: unknown, runId: string): VerdictReading {
  const field = (journalAnswer as { completionVerdict?: unknown } | null)?.completionVerdict;
  if (field === undefined) {
    return { ok: false, reason: "kit_too_old_for_completion_verdict (needs Kit 2.15.0 or later)" };
  }
  // Loose: a newer Kit may add fields (R-13).
  const parsed = KitCompletionVerdictSchema.loose().safeParse(field);
  if (!parsed.success) {
    return { ok: false, reason: "invalid_completion_verdict (needs Kit 2.15.0 or later)" };
  }
  const { verdict, reason } = parsed.data;
  if (parsed.data.runId !== runId) return { ok: false, reason: "run_id_mismatch" };
  if (verdict !== "approved") {
    return { ok: false, reason: `Kit verdict ${verdict}: ${reason.slice(0, MAX_REASON_CHARS)}` };
  }
  return { ok: true, verdict: parsed.data };
}

/** The state a later completion request is compared with. */
export function gateStateFrom(verdict: KitCompletionVerdict): GateState {
  return {
    ownedRunId: verdict.runId,
    lockedCriteriaHash: verdict.acceptanceCriteriaHash,
    acceptedEvidenceHash: verdict.evidenceLedgerHash,
    acceptedCodeStateHash: verdict.codeStateHash,
  };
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
 * `verdict` is the one the Kit issued for this request, `state` the one it issued at the last verify.
 * Returns the decision; callers must abort on `allowed === false`.
 * No other code path may mark a Kit-governed task complete.
 */
export function completeKitGovernedTask(verdict: KitCompletionVerdict, state: GateState): CompletionDecision {
  return evaluateCompletion({ ...verdict, kitVerdict: verdict.verdict }, state);
}
