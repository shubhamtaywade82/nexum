# BUG-008: Concurrent mission starts must create distinct stores

## Overview

Two mission starts in the same second with the same goal must create distinct mission stores — a store-id collision would journal one mission's events into the other's store.

## Problem

`src/orchestration/mission/` mission store ids (ms_…): whether the id includes enough entropy or timestamp resolution that same-second, same-goal concurrent starts cannot collide is unverified.

## Scope

In scope:

- The mission store id generation in the mission layer
- A concurrent-start test

Out of scope:

- Id format changes beyond collision safety (ms_ prefix preserved)
- Cross-process locking

## Actors

- Mission operator
- Mission store creation (mission layer)

## Functional Requirements

- FR-001: Concurrent starts create distinct store ids
- FR-002: Both missions journal independently
- FR-003: No store is overwritten by the other

## Non-Functional Requirements

- NFR-001: No measurable id-generation cost

## Acceptance Criteria

- ACC-001: A concurrent-start test asserts two distinct mission stores
- ACC-002: Both stores hold their own events.jsonl with their own mission ids
- ACC-003: The mission CLI and coordinator suites stay green

## Edge Cases

- Observed ids are UUID-suffixed (the ms_ prefix plus a UUID) — the collision may already be impossible; then pin it as not-a-defect with the test as evidence
- Same-goal starts at different times (trivially distinct)

## Dependencies

- None

## Risks

- RISK-001 (low): The observed ms_uuid format suggests this is already safe — the mission may complete on the not-a-defect verdict

## Open Questions

- Q-001: Confirm the id source is a UUID v4 (or equivalent entropy) across the creation paths (open)
