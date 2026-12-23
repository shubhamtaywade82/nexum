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

## Contracts

- `@agentic-sdlc-kit/contracts` defines the shared types.
- Nexum consumes them; it does not redefine lifecycle semantics.
- Any change to completion semantics requires a Kit ADR.
