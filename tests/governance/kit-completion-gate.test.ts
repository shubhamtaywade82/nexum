import { describe, it, expect } from "@jest/globals";
import { evaluateCompletion, isBypassAttempt } from "../../src/governance/kit-completion-gate.js";

const state = {
  lockedCriteriaHash: "crit-hash-1",
  ownedRunId: "run-1",
  acceptedEvidenceHash: "ev-hash-1",
  acceptedCodeStateHash: "code-hash-1",
};

describe("Kit completion gate (ECO-002)", () => {
  it("allows completion when all invariants hold", () => {
    const d = evaluateCompletion(
      {
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "approved",
        codeStateHash: "code-hash-1",
      },
      state,
    );
    expect(d.allowed).toBe(true);
  });

  it("rejects run id mismatch", () => {
    const d = evaluateCompletion(
      {
        runId: "run-2",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "approved",
        codeStateHash: "code-hash-1",
      },
      state,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("run_id_mismatch");
  });

  it("rejects tampered acceptance criteria", () => {
    const d = evaluateCompletion(
      {
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-X",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "approved",
        codeStateHash: "code-hash-1",
      },
      state,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("acceptance_criteria_tampered");
  });

  it("rejects reused/missing evidence", () => {
    const d = evaluateCompletion(
      {
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-X",
        kitVerdict: "approved",
        codeStateHash: "code-hash-1",
      },
      state,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("evidence_reused_or_missing");
  });

  it("rejects stale evidence after code change", () => {
    const d = evaluateCompletion(
      {
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "approved",
        codeStateHash: "code-hash-2",
      },
      state,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("stale_evidence_after_code_change");
  });

  it("rejects kit-rejected completion", () => {
    const d = evaluateCompletion(
      {
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "rejected",
        codeStateHash: "code-hash-1",
      },
      state,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("kit_rejected_completion");
  });

  it("detects bypass attempt", () => {
    expect(
      isBypassAttempt({
        runId: "run-1",
        acceptanceCriteriaHash: "crit-hash-1",
        evidenceLedgerHash: "ev-hash-1",
        kitVerdict: "pending",
        codeStateHash: "code-hash-1",
      }),
    ).toBe(true);
  });
});
