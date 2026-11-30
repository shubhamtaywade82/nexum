# REF-004: Extract a cohesive subcommand region from agent.ts

## Overview

`src/cli/agent.ts` is 1888 lines and carries more than one concern. This bounded refactor extracts one audit-selected cohesive subcommand region into its own module, improving cohesion without any behavior change. The pilot's bounded-refactor class needs exactly this kind of verifiable, contained structural work.

## Problem

`src/cli/agent.ts` (1888 lines) mixes concerns; the extraction target is one audit-selected cohesive subcommand region — the size makes review and verification of unrelated changes harder than the change itself.

## Scope

In scope:

- Extracting one audit-selected cohesive subcommand region into its own module
- Import rewiring at the existing call sites
- The new module boundary (proposed: `agent-subcommands (region module)`)

Out of scope:

- Any behavior change (none intended)
- Public API changes beyond the extraction

## Actors

- Mission operator
- Maintainer of `src/cli/agent.ts`

## Functional Requirements

- FR-001: The extraction is behavior-preserving (no logic changes, moves only)
- FR-002: The layering/architecture guard stays green at the new module boundary
- FR-003: Full suite plus tsc/eslint/prettier stay green

## Non-Functional Requirements

- NFR-001: No new runtime dependencies
- NFR-002: No import cycles (layering test covers it)

## Acceptance Criteria

- ACC-001: the full suite stays green with no test edits
- ACC-002: The architecture/layering guard stays green
- ACC-003: tsc, eslint, and prettier stay clean
- ACC-004: Full suite plus tsc/eslint/prettier stay green

## Edge Cases

- New imports crossing a layer boundary (must respect the layering rules)
- Existing importers of the moved code (re-export or rewire, no stale paths)

## Dependencies

- None

## Risks

- RISK-001 (low): Moving code can accidentally change module-private access — mitigated by the untouched suites

## Open Questions

- Q-001: Exact module name and location (open — proposed: `agent-subcommands (region module)`)
