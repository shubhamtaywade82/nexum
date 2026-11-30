# BUG-002: Adapter timeout must reap trap-ignoring children

## Overview

The Kit adapter's timeout path sends SIGTERM to a hung child and resolves the
rejection, but never escalates to SIGKILL. A child that traps and ignores
SIGTERM survives past its budget window as a leaked process.

## Problem

`src/domains/agentic-sdlc-kit/adapter.ts` (timeout race, around line 422)
SIGTERMs the child on expiry and comments "no zombies" — but SIGTERM can be
ignored by the child (trap handlers), so the process can outlive the mission
budget. A mission-bound `kit` invocation that hangs past its timeout must be
reaped deterministically.

## Scope

In scope:

- The adapter's timeout/retry race path in `src/domains/agentic-sdlc-kit/adapter.ts`
- SIGKILL escalation after the SIGTERM grace period
- A regression test with a trap-ignoring child script

Out of scope:

- Behavior of well-behaved children that exit on SIGTERM (unchanged)
- The shell-accounting sampler interval

## Actors

- Mission operator: runs supervised missions that bind the Kit workflow
- Kit adapter: executes allowlisted kit commands with timeout-retry semantics

## Functional Requirements

- FR-001: On timeout expiry the adapter escalates to SIGKILL after the SIGTERM grace period
- FR-002: The rejection classification (timeout) is unchanged
- FR-003: No zombie process remains after the grace period

## Non-Functional Requirements

- NFR-001: No new latency for the happy path (children that exit on SIGTERM)

## Acceptance Criteria

- ACC-001: A regression test spawns a child that traps/ignores SIGTERM and asserts the process is reaped within the grace period
- ACC-002: The existing adapter suite (47 tests) stays green
- ACC-003: tsc, eslint, and prettier stay clean

## Edge Cases

- Child exits between SIGTERM and the SIGKILL escalation (no error, reap already done)
- Child spawns grandchildren that inherit the trap (best-effort, out of scope)

## Dependencies

- None

## Risks

- RISK-001 (low): Portability of signals on non-POSIX platforms; the repo targets POSIX CI runners

## Open Questions

- Q-001: Grace period length (match the existing SIGTERM grace constant) (open)
