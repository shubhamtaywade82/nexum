# FEAT-003: Ledger cache/cost aggregation and mission execution report

## Overview

Expose KV prompt-cache hit rate and known-cost accounting in `ModelUsageLedger.aggregate()`, and add a compact deterministic per-mission execution report built from `events.jsonl` via `readMissionPilotRecord()` and `nexum mission status --report`.

## Problem

1. `src/models/observability/usage-ledger.ts:185-249` records `cachedPromptTokens` per call (line 137) but drops it in `aggregate()`, so cache hit rate cannot be observed.
2. `src/orchestration/mission/pilot-report.ts:34-138` reconstructs outcome/verification/escalation/budget booleans from `events.jsonl`, but omits deterministic counts (`modelCalls`, `toolCalls`, `retries`, `escalations`, `compactions`, `humanInterventions`, `unverifiedTasks`) and a compact formatted mission execution report.
3. `src/cli/mission-cli.ts:199-218` has no `--report` flag on `status`.

## Reuse Decisions

| Capability                   | Decision | Evidence                                                                     |
| ---------------------------- | -------- | ---------------------------------------------------------------------------- |
| Per-call usage ledger        | extend   | `src/models/observability/usage-ledger.ts:75-249`                            |
| Mission pilot reconstruction | extend   | `src/orchestration/mission/pilot-report.ts:34-140`                           |
| Mission CLI status command   | extend   | `src/cli/mission-cli.ts:199-218`                                             |
| Ledger & pilot tests         | extend   | `tests/models/usage-ledger.test.ts`, `tests/multiagent/pilot-report.test.ts` |

## Scope

### In Scope

- Extend `UsageAggregate` with `totalCachedPromptTokens: number`, `cacheHitRate: number | null`, and `costPerRecordUsd: number | null` (`null` whenever any record has `costUnknown: true` or zero records).
- Extend `MissionPilotRecord` with deterministic optional counts extracted from `events.jsonl`: `modelCalls`, `toolCalls`, `retries`, `escalations`, `compactions`, `humanInterventions`, `unverifiedTasks`.
- Add `formatMissionReport(record)` in `src/orchestration/mission/pilot-report.ts`.
- Add `--report` flag to `nexum mission status <missionId> [--report]` in `src/cli/mission-cli.ts` reusing `readMissionPilotRecord()` and `formatMissionReport()`.

### Out of Scope

- Creating a new telemetry database or event store.
- Calling an LLM during audit or report generation.
- Changing existing exit codes or graduation thresholds in `buildPilotReport()`.

## Acceptance Criteria

- ACC-001: `ModelUsageLedger.aggregate()` computes `totalCachedPromptTokens`, `cacheHitRate` (`cached / (prompt + cached)`, `null` when denominator is 0), and `costPerRecordUsd` (`null` when any record has `costUnknown: true` or there are 0 records).
- ACC-002: `readMissionPilotRecord()` extracts deterministic counts for `modelCalls`, `toolCalls`, `retries`, `escalations`, `compactions`, `humanInterventions`, and `unverifiedTasks` from `events.jsonl` without LLM calls.
- ACC-003: `formatMissionReport()` prints mission id, outcome, verification verdict, and all counters cleanly.
- ACC-004: `tests/models/usage-ledger.test.ts` and `tests/multiagent/pilot-report.test.ts` pass with zero errors.
