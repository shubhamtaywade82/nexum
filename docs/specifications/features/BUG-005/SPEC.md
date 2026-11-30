# BUG-005: budget_exhausted termination must be emitted exactly once

## Overview

When several children trip the budget in the same tick, the coordinator must emit the budget_exhausted termination exactly once — a double-emit would corrupt the event journal and the audit trail, and rewrite a terminal state.

## Problem

`src/orchestration/mission/mission-coordinator.ts` budget-exhaustion path: whether concurrent child exhaustion can emit the termination twice (a race between children finishing and the budget check) is unverified.

## Scope

In scope:

- The budget-exhaustion termination path in `mission-coordinator.ts`
- A regression test with simultaneous child budget trips
- An idempotent terminal-state transition guard

Out of scope:

- The budget policy envelope caps
- Per-child budget accounting

## Actors

- Mission operator
- MissionCoordinator (mission-coordinator.ts)

## Functional Requirements

- FR-001: Exactly one budget_exhausted termination event under simultaneous child trips
- FR-002: Emissions after a terminal state are refused (terminal states are never rewritten)

## Non-Functional Requirements

- NFR-001: No new synchronization cost on the happy path

## Acceptance Criteria

- ACC-001: A regression test with two children tripping the budget simultaneously asserts a single termination event
- ACC-002: The journal shows the terminal transition exactly once
- ACC-003: The coordinator e2e suite stays green

## Edge Cases

- Second child trip arriving after the termination was already journaled
- Budget trip racing a normal completion in the same tick

## Dependencies

- None

## Risks

- RISK-001 (medium): Reproducing the race deterministically may need fake timers or injected sequencing

## Open Questions

- Q-001: Is the terminal-transition guard already idempotent (then pin it as not-a-defect with the test as evidence)? (open)
