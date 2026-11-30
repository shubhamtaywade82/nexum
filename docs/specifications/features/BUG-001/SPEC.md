# BUG-001: Budget clock must be monotonic across wall-clock steps

## Overview

The mission budget's default clock is Date.now — a wall clock. An NTP step between two readings can make elapsed time appear to run backwards (budget looks unspent) or jump forward (budget falsely exhausted). Budget enforcement must derive from a monotonic source, or the wall-clock semantics must be pinned as intended with evidence.

## Problem

`src/orchestration/mission/mission-budget.ts:139` declares the injectable clock with default `Date.now` — elapsed-time computation inherits wall-clock steps (NTP corrections, suspend/resume) instead of a monotonic source.

## Scope

In scope:

- The budget clock wiring and elapsed-time computation in `mission-budget.ts`
- Regression tests with injected backwards and forwards clock steps
- A monotonic default clock, or evidence pinning the wall-clock semantics as intended

Out of scope:

- The budget policy envelope caps (unchanged)
- The complexity gate's use of budgets

## Actors

- Mission operator
- Mission budget (mission-budget.ts)

## Functional Requirements

- FR-001: Elapsed budget is monotonic under injected clock steps
- FR-002: A backwards wall-clock step cannot increase remaining budget
- FR-003: A forward wall-clock step cannot falsely trip budget_exhausted beyond real elapsed time

## Non-Functional Requirements

- NFR-001: No measurable overhead added to the budget hot path

## Acceptance Criteria

- ACC-001: A regression test injects a backwards clock step mid-mission and asserts remaining budget never increases
- ACC-002: A regression test injects a forward step and asserts no false budget_exhausted
- ACC-003: The orchestration and multiagent suites stay green

## Edge Cases

- Clock step landing exactly at a budget-check boundary
- Tests already injecting clocks keep their semantics (injectable clock preserved)

## Dependencies

- None

## Risks

- RISK-001 (low): Monotonic source availability across Node versions (performance.now is monotonic in practice)

## Open Questions

- Q-001: Switch the default to performance.now (monotonic ms) or pin Date.now semantics with evidence — decided by the investigation (open)
