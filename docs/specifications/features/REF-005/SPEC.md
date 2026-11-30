# REF-005: Extract evolution CLI arg parsing to a schema module

## Overview

`src/evolution/cli.ts` is 1782 lines and carries more than one concern. This bounded refactor extracts argument parsing into a schema-driven module, improving cohesion without any behavior change. The pilot's bounded-refactor class needs exactly this kind of verifiable, contained structural work.

## Problem

`src/evolution/cli.ts` (1782 lines) mixes concerns; the extraction target is argument parsing — the size makes review and verification of unrelated changes harder than the change itself.

## Scope

In scope:

- Extracting argument parsing into a schema-driven module
- Import rewiring at the existing call sites
- The new module boundary (proposed: `evolution-args.ts`)

Out of scope:

- Any behavior change (none intended)
- Public API changes beyond the extraction

## Actors

- Mission operator
- Maintainer of `src/evolution/cli.ts`

## Functional Requirements

- FR-001: The extraction is behavior-preserving (no logic changes, moves only)
- FR-002: The layering/architecture guard stays green at the new module boundary
- FR-003: The evolution suites stay green

## Non-Functional Requirements

- NFR-001: No new runtime dependencies
- NFR-002: No import cycles (layering test covers it)

## Acceptance Criteria

- ACC-001: tests/evolution/ stays green with no test edits
- ACC-002: The architecture/layering guard stays green
- ACC-003: tsc, eslint, and prettier stay clean
- ACC-004: The evolution suites stay green

## Edge Cases

- New imports crossing a layer boundary (must respect the layering rules)
- Existing importers of the moved code (re-export or rewire, no stale paths)

## Dependencies

- None

## Risks

- RISK-001 (low): Moving code can accidentally change module-private access — mitigated by the untouched suites

## Open Questions

- Q-001: Exact module name and location (open — proposed: `evolution-args.ts`)
