# FEAT-004: Compaction continuity and orphan-tool hardening

## Overview

Harden `CompactionService` (`src/compaction/index.ts`) so repeated compactions preserve original goals, prior `[Compacted History]` blocks, explicit constraints, and tool error results, and so standalone `HistoryReducer.reduce()` never leaves an orphaned `role: "tool"` message at the head of the retained tail.

## Problem

1. `RuleBasedSummaryProvider.summarize()` (`src/compaction/index.ts:207-250`) drops prior `[Compacted History]` system messages, explicit constraint lines, and tool errors when compacting repeatedly.
2. `HistoryReducer.reduce()` (`src/compaction/index.ts:258-277`) slices `messages.slice(decision.messagesToCompact)` directly without checking whether `toKeep[0]` is an orphaned `role: "tool"` result whose calling assistant turn was compacted.

## Reuse Decisions

| Capability                         | Decision | Evidence                                                     |
| ---------------------------------- | -------- | ------------------------------------------------------------ |
| Compaction summary & reducer       | extend   | `src/compaction/index.ts:205-277`                            |
| Compaction unit tests              | extend   | `tests/compaction/compaction-service.test.ts:1-180`          |
| Context compiler recovery contract | reuse    | `src/context/compiler.ts` + `tests/context/compiler.test.ts` |

## Scope

### In Scope

- Preserve prior `[Compacted History]` content in `RuleBasedSummaryProvider.summarize()` across repeated compactions.
- Explicitly retain constraint lines (`MUST`, `NEVER`, `constraint:`) and tool failure/error messages in the summary.
- Advance `splitIndex` in `HistoryReducer.reduce()` when `messages[splitIndex].role === "tool"` so the kept tail never begins with an orphaned tool result.
- Add contract tests in `tests/compaction/compaction-service.test.ts` covering repeated compaction (3×), constraint/error retention, orphan-tool prevention, and under-budget idempotency.

### Out of Scope

- Promoting `CompactionService` from Tier 2 to Tier 1 in `STABILITY.md`.
- Adding an LLM-based summary provider implementation.

## Acceptance Criteria

- ACC-001: Repeatedly compacting a transcript 3× retains the original goal, prior compacted summary markers, explicit constraint lines, and tool error messages.
- ACC-002: `HistoryReducer.reduce()` never produces a `toKeep` tail starting with `role: "tool"`.
- ACC-003: Under-budget conversations return unchanged without mutation.
- ACC-004: `tests/compaction/compaction-service.test.ts` passes with zero errors.
