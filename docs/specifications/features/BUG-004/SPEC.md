# BUG-004: Kit path resolution failure classes must match SPEC §10

## Overview

resolveKitCliPath returns a single null for every failure — disabled by env, stale env path, or not installed. The adapter maps that null to external-unavailable; whether a stale NEXUM_SDLC_KIT_PATH should be distinguished from not-installed (SPEC §10 classes) needs a pinned test matrix — or an evidence-backed not-a-defect verdict.

## Problem

`src/tools/sdlc-tools.ts:17-35` probes env then standard paths; the SPEC §10 error-class mapping of each resolution outcome (disabled vs stale env vs not installed) is unverified by tests.

## Scope

In scope:

- A resolution-outcome test matrix for `sdlc-tools.ts`
- Pinning the SPEC §10 class of each outcome

Out of scope:

- Changing the resolution order itself
- The adapter runner loop behavior

## Actors

- Mission operator
- Kit adapter (SdlcKitAdapter)

## Functional Requirements

- FR-001: Each resolution outcome maps to its SPEC §10 class (disabled / stale env / not found)
- FR-002: A stale env path is distinguished from not-installed where SPEC §10 requires

## Non-Functional Requirements

- NFR-001: No filesystem probing beyond the existing candidates

## Acceptance Criteria

- ACC-001: A unit-test matrix covers disabled, stale env, present env, homedir candidate, cwd-sibling candidate, and none-found
- ACC-002: The classes match SPEC §10, or the investigation pins a not-a-defect verdict with evidence
- ACC-003: The kit-adapter suite stays green

## Edge Cases

- Env path set but pointing at a directory (not the CLI entrypoint)
- Both env var and standard path present (env wins, per resolution order)

## Dependencies

- None

## Risks

- RISK-001 (low): The single-null contract may already be the intended SPEC §10 behavior — the mission then completes on the not-a-defect verdict

## Open Questions

- Q-001: Does SPEC §10 require distinguishing stale-env from not-installed at the tool layer, or is one unavailable class correct? (open)
