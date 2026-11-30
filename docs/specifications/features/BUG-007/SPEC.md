# BUG-007: Pilot report must derive mission ids from trailing-separator paths

## Overview

Pilot-report mission-id derivation uses split(/[\\/]/).pop() — a path with a trailing separator yields an empty segment and the report falls back to 'unknown', misclassifying a real mission.

## Problem

`src/orchestration/mission/pilot-report.ts:87`: missionDir.split(/[\\/]/).pop() returns an empty string for paths ending in a separator; the ?? 'unknown' fallback then masks the real id.

## Scope

In scope:

- The mission-id derivation in `pilot-report.ts`
- A fixture matrix over separator edge cases

Out of scope:

- Directory enumeration (globbing) behavior
- Report aggregation logic

## Actors

- Mission operator
- Pilot report (pilot-report.ts)

## Functional Requirements

- FR-001: Trailing-separator paths yield the real mission id
- FR-002: The derivation handles '/', '\\', and empty-segment cases

## Non-Functional Requirements

- NFR-001: No behavior change for well-formed paths

## Acceptance Criteria

- ACC-001: A fixture matrix (trailing '/', trailing '\\', double separator, no trailing separator) yields the correct ids
- ACC-002: No fixture case degrades to 'unknown'
- ACC-003: The pilot-report suite stays green

## Edge Cases

- Path that is only separators (genuinely unknown — fallback is correct)
- Windows-style separators on POSIX (both handled by the regex)

## Dependencies

- None

## Risks

- RISK-001 (low): Normalization must not alter the directory lookup itself

## Open Questions

- Q-001: Normalize before split vs filter empty segments (implementation detail) (open)
