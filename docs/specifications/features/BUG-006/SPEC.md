# BUG-006: mission resume must not re-execute completed steps

## Overview

mission resume from a mid-plan checkpoint must not re-execute already-run steps — idempotency keys must make step execution once-only across resumes, or repeated side effects (tool calls, children) would corrupt budgets and stores.

## Problem

`src/orchestration/mission/mission-coordinator.ts` resume path after a mid-plan checkpoint: duplicate execution of completed steps would repeat side effects and double-count budgets; the resume skip behavior is unverified.

## Scope

In scope:

- The resume path's completed-step skip in `mission-coordinator.ts`
- A resume fixture store with a partially executed plan
- Idempotency keys on step execution across resume boundaries

Out of scope:

- Checkpoint format changes
- Cross-process resume (single-process resume only)

## Actors

- Mission operator
- MissionCoordinator resume path

## Functional Requirements

- FR-001: Resume skips steps with recorded completions
- FR-002: Step execution is idempotent across resume boundaries (idempotency keys)
- FR-003: Budget accounting does not double-count resumed steps

## Non-Functional Requirements

- NFR-001: Resume adds no re-planning round-trip

## Acceptance Criteria

- ACC-001: A resume fixture store with a partially executed plan runs each step exactly once
- ACC-002: No side effect (tool call, child) repeats for a completed step
- ACC-003: The coordinator e2e suite stays green

## Edge Cases

- A step recorded as in-flight (not completed) at crash time — re-run is correct
- Resume of an already-terminal mission (refused, terminal states never rewritten)

## Dependencies

- None

## Risks

- RISK-001 (medium): Fixture fidelity to a real mid-plan crash checkpoint

## Open Questions

- Q-001: Are idempotency keys already recorded per step (then pin with the fixture as evidence)? (open)
