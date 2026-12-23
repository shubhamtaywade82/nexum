# Kit–Nexum Handoff Contract

Status: proposed contract (2026-12-17).

## Authority rule

The Agentic SDLC Kit is the sole authority for lifecycle, acceptance criteria, and completion
decisions. Nexum is an execution provider: it may execute tasks and coordinate agents, but it
cannot bypass the Kit's completion gate.

## Invariants

A Kit-managed task must have exactly one of each:

1. Authoritative run ID (owned by the Kit).
2. Acceptance-criteria snapshot (hash-locked by the Kit; see ADR-0033).
3. Evidence ledger (appended by execution, verified by the Kit).
4. Completion decision (made by the Kit's verification gate only).

## Nexum responsibilities

- Execute tasks and coordinate agents within worktrees.
- Report execution checkpoints and runtime state.
- Feed evidence into the Kit's ledger via the versioned contract.
- Never mark a Kit-governed feature or bug fix completed.

## Kit responsibilities

- Own lifecycle state transitions.
- Evaluate acceptance criteria.
- Run deterministic verification.
- Issue the final completion decision.

## Completion verdict

The Kit's `KitCompletionVerdict` governs feature and fix completion (D11). It is the
`completionVerdict` field of `kit journal <ID> --verify --json`; the minimum Kit is 2.15.0.

- `verify` passes the journal gate only on an `approved` verdict for the bound run, and records its
  three hashes (acceptance criteria, evidence ledger, code state).
- `complete` asks the Kit again and compares. It refuses with `stale_evidence_after_code_change`,
  `acceptance_criteria_tampered`, `evidence_reused_or_missing`, `run_id_mismatch`, or the Kit's own
  reason when the verdict is no longer `approved`.
- The code state covers every file Git does not ignore, so the repository must git-ignore `.nexum/`.

Trust limit (GAP-001, staged): this verdict is **not signed**. Nexum trusts it because it resolves
and runs the Kit binary itself and the journal hash chain verifies, the same trust as `journal-verify`.
Anyone who can replace that binary, or point `NEXUM_SDLC_KIT_PATH` or `AGENTIC_SDLC_KIT_PATH` at
another one, can forge a verdict. The signed TK-01 `CompletionVerdict` is a later stage; no Kit
release issues it yet.

## Contracts

- `@agentic-sdlc-kit/contracts` defines the shared types.
- Nexum consumes them; it does not redefine lifecycle semantics.
- Any change to completion semantics requires a Kit ADR.
