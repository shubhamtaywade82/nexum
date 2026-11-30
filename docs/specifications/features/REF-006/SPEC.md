# REF-006: Share one markdown-table writer between pilot and eval reports

## Overview

`src/orchestration/mission/pilot-report.ts and src/evaluation/multi-agent/report.ts` is 0 lines and carries more than one concern. This bounded refactor extracts the duplicated markdown-table building (pilot-report.ts around line 216+ and the eval report.ts) into one shared writer util, improving cohesion without any behavior change. The pilot's bounded-refactor class needs exactly this kind of verifiable, contained structural work.

## Problem

`src/orchestration/mission/pilot-report.ts and src/evaluation/multi-agent/report.ts` (0 lines) mixes concerns; the extraction target is the duplicated markdown-table building (pilot-report.ts around line 216+ and the eval report.ts) — the size makes review and verification of unrelated changes harder than the change itself.

## Scope

In scope:

- Extracting the duplicated markdown-table building (pilot-report.ts around line 216+ and the eval report.ts) into one shared writer util
- Import rewiring at the existing call sites
- The new module boundary (proposed: `report-tables.ts (shared)`)

Out of scope:

- Any behavior change (none intended)
- Public API changes beyond the extraction

## Actors

- Mission operator
- Maintainer of `src/orchestration/mission/pilot-report.ts and src/evaluation/multi-agent/report.ts`

## Functional Requirements

- FR-001: The extraction is behavior-preserving (no logic changes, moves only)
- FR-002: The layering/architecture guard stays green at the new module boundary
- FR-003: Both report suites stay green with byte-identical report output

## Non-Functional Requirements

- NFR-001: No new runtime dependencies
- NFR-002: No import cycles (layering test covers it)

## Acceptance Criteria

- ACC-001: tests/multiagent/pilot-report.test.ts + tests/evaluation/ stays green with no test edits
- ACC-002: The architecture/layering guard stays green
- ACC-003: tsc, eslint, and prettier stay clean
- ACC-004: Both report suites stay green with byte-identical report output

## Edge Cases

- New imports crossing a layer boundary (must respect the layering rules)
- Existing importers of the moved code (re-export or rewire, no stale paths)

## Dependencies

- None

## Risks

- RISK-001 (low): Moving code can accidentally change module-private access — mitigated by the untouched suites

## Open Questions

- Q-001: Exact module name and location (open — proposed: `report-tables.ts (shared)`)
