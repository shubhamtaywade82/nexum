# BUG-003: Pilot reconstruction must tolerate a torn trailing line in events.jsonl

## Overview

A crash mid-write can leave a torn (partial trailing) line in a mission's events.jsonl. Pilot reconstruction must skip the partial line, surface the skip, and still render the weekly report — not throw and not silently miscount.

## Problem

`src/orchestration/mission/pilot-report.ts` reconstructs missions from events.jsonl + checkpoint.json on disk alone (SPEC §6 rule 2); the events reader's behavior on a torn trailing line (crash mid-append) is unverified — a partial JSON line must not break the weekly report.

## Scope

In scope:

- The events reader's torn-line handling used by `pilot-report.ts`
- A truncated-store fixture test
- A surfaced (journaled/reported) skip of the partial line

Out of scope:

- Repairing or rewriting damaged stores (report-only skip)
- checkpoint.json corruption (separate concern)

## Actors

- Mission operator
- Pilot report (pilot-report.ts)

## Functional Requirements

- FR-001: A torn trailing events line is skipped, not parsed
- FR-002: The skip is surfaced in the report (never a silent miscount)
- FR-003: The report still renders for the truncated store

## Non-Functional Requirements

- NFR-001: Deterministic reconstruction (no LLM, SPEC §6 rule 2) is unchanged

## Acceptance Criteria

- ACC-001: A fixture store with a torn trailing events line renders a report
- ACC-002: The partial line is skipped and surfaced, not silently counted
- ACC-003: The pilot-report suite stays green

## Edge Cases

- A torn line in the middle of the file (full corruption — report the store unreadable, out of scope)
- An empty events file (valid: no events yet for that store)

## Dependencies

- None

## Risks

- RISK-001 (low): Distinguishing a torn trailing line from mid-file corruption

## Open Questions

- Q-001: Skip-and-surface vs fail-the-store semantics for torn lines (open)
