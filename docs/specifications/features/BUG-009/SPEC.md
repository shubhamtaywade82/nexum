# BUG-009: Fix double-escaped numstat splitting in evolution 400-line mutation bound

## Overview

`GitWorktreeMutationExecutor.verify()` computes `totalLines` from `git diff --numstat` using double-escaped literals `numstat.split("\\n")` and `.split(/\\s+/)`. Because `git diff --numstat` emits real newline and tab characters, `totalLines` always evaluates to `0`, silently disabling the 400-line T6.4 evolution mutation bound.

## Problem

1. `src/evolution/mutation/mutation-executor.ts:381-382` runs `numstat.split("\\n")` and `line.trim().split(/\\s+/)`, which match literal backslash-`n` and backslash-`s` instead of newlines and whitespace.
2. `tests/evolution/evolution-bounds.test.ts:47-74` only tests the 8-file cap and has no test for the 400-line cap.

## Expected Behavior

- `src/evolution/mutation/mutation-executor.ts` splits `numstat` on `"\n"` and each line on `/\s+/`.
- Mutations whose diff exceeds 400 added+removed lines fail closed with `scopeRespected: false` and a `boundsViolations` entry containing `"400-line bound"`.
- A regression test in `tests/evolution/evolution-bounds.test.ts` proves >400-line diffs are blocked.

## Actual Behavior

- `totalLines` evaluates to `0` regardless of diff size, so >400-line mutations pass the T6.4 bound.

## Reproduction

1. Prepare a mutation workspace editing a single file with >400 lines in `tests/evolution/evolution-bounds.test.ts`.
2. Call `executor.verify(ws, rogue)`: `verification.scopeRespected` stays `true` and `boundsViolations` is empty.

## Reuse Decisions

| Capability                  | Decision | Evidence                                              |
| --------------------------- | -------- | ----------------------------------------------------- |
| Evolution mutation verifier | extend   | `src/evolution/mutation/mutation-executor.ts:375-390` |
| Evolution bounds test suite | extend   | `tests/evolution/evolution-bounds.test.ts:1-74`       |

## Scope

### In Scope

- Fix `numstat.split("\\n")` -> `numstat.split("\n")` and `.split(/\\s+/)` -> `.split(/\s+/)` in `src/evolution/mutation/mutation-executor.ts`.
- Add a >400-line regression test in `tests/evolution/evolution-bounds.test.ts`.

### Out of Scope

- Changing the 8-file or 400-line thresholds themselves.
- Refactoring `GitWorktreeMutationExecutor`.

## Acceptance Criteria

- ACC-001: A mutation changing >400 lines in <=8 files causes `verify()` to return `scopeRespected: false` with a `boundsViolations` message containing `"400-line bound"`.
- ACC-002: Existing 8-file bound test continues to pass.
- ACC-003: `tests/evolution/evolution-bounds.test.ts`, `kit journal BUG-009 --verify`, and `kit verify` pass with zero errors.
