# FEAT-001: Benchmark efficiency, cost, and matrix metrics

## Overview

Extend Nexum's existing benchmark pipeline (`src/benchmark/`) to capture per-case turns (model calls), prompt/completion/cached token breakdowns, and estimated USD cost (using the existing `cloud-price-catalog.ts` and `usage-reading.ts`), and report success-normalized efficiency metrics (`steps/ok`, `tools/ok`, `tok/ok`, `$/ok`, `cache%`) plus a model-by-category matrix view.

## Problem

1. `src/benchmark/types.ts` omits `turns`, `promptTokens`, `completionTokens`, `cachedPromptTokens`, `costUsd`, and `costUnknown` on `BenchmarkResult`, and omits success-normalized efficiency metrics on `ModelScore`.
2. `src/benchmark/agent-driver.ts` counts `modelCalls` internally (line 101) but discards it instead of returning it on `CaseRunOutcome`.
3. `src/benchmark/runner.ts` parses raw token counters without reusing `readUsage()` or `estimateCallCostUsd()`, so cost per verified success and cache hit rate are unmeasurable.
4. `src/benchmark/score.ts` and `src/benchmark/report.ts` only report `passRate`, `avgLatencyMs`, and `avgTokensPerSec` — missing the steps-per-success and cost-per-success metrics correlated with real agent efficiency.

## Reuse Decisions

| Capability                      | Decision | Evidence                                                                                                                       |
| ------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Token & cache counter parsing   | reuse    | `src/models/usage-reading.ts:36-44` (`readUsage`)                                                                              |
| Cloud USD cost estimation       | reuse    | `src/models/profiles/cloud-price-catalog.ts:103-148` (`loadPriceTable`, `estimateCallCostUsd`)                                 |
| Benchmark runner & agent driver | extend   | `src/benchmark/runner.ts:21-383`, `src/benchmark/agent-driver.ts:26-167`                                                       |
| Benchmark scoring & reporting   | extend   | `src/benchmark/types.ts:57-103`, `src/benchmark/score.ts:1-46`, `src/benchmark/report.ts:1-34`, `src/benchmark/cli.ts:170-195` |
| Benchmark tests                 | extend   | `tests/benchmark/score-report.test.ts`, `tests/benchmark/runner.test.ts`, `tests/benchmark/agent-driver.test.ts`               |

## Scope

### In Scope

- Additive optional fields on `BenchmarkResult` and `CaseRunOutcome`: `turns`, `promptTokens`, `completionTokens`, `cachedPromptTokens`, `costUsd`, `costUnknown`.
- Preserve existing `usageFor()` return shape (`{ tokens, tokensEstimated }`) for backward compatibility with `tests/benchmark/usage.test.ts`.
- Extend `ModelScore` with `avgTurnsPerSuccess`, `avgToolCallsPerSuccess`, `avgTokensPerSuccess`, `totalCostUsd`, `costPerSuccessUsd`, `cacheHitRate` (`null` when unknown, never invented `0`).
- Add `scoreMatrix(results)` and `formatMatrixReport(cells)` grouping by `(tier, model, driver, category)`.
- Add `steps/ok`, `tools/ok`, `tok/ok`, `$/ok`, `cache%` columns to `formatReport()` (`n/a` when `null`).
- Print the matrix report in `src/benchmark/cli.ts` in human-readable mode when >1 model or >1 category is present; keep `--json` emitting the `BenchmarkResult[]` array.

### Out of Scope

- Running live benchmarks against cloud/local Ollama endpoints (deferred to WS6).
- Modifying `src/evolution/cli.ts` or promotion gates.
- Adding a second benchmark runner, usage store, or price table.
- Changing `usageFor()` return shape.

## Acceptance Criteria

- ACC-001: `runBenchmark()` populates `turns`, `promptTokens`, `completionTokens`, `cachedPromptTokens`, `costUsd`, and `costUnknown` on single-turn and standalone agentic results using `readUsage()` and `estimateCallCostUsd()`, setting `costUnknown: true` and `costUsd: undefined` whenever token counts or price entries are missing (never `$0`).
- ACC-002: `createAgentDriver()` returns `turns` equal to model calls executed plus `promptTokens`, `completionTokens`, and `cachedPromptTokens` when reported by `onModelUsed`.
- ACC-003: `scoreByModel()` computes `avgTurnsPerSuccess`, `avgToolCallsPerSuccess`, `avgTokensPerSuccess`, `totalCostUsd`, `costPerSuccessUsd`, and `cacheHitRate` (`null` when there are no passing cases or required counters are missing/unknown).
- ACC-004: `scoreMatrix()` groups results by `(tier, model, driver, category)` and `formatMatrixReport()` renders a readable table with `n/a` for unknown metrics.
- ACC-005: `formatReport()` includes `steps/ok`, `tools/ok`, `tok/ok`, `$/ok`, and `cache%` columns displaying `n/a` when values are `null`.
- ACC-006: `npx jest tests/benchmark/` passes with zero errors, and `usageFor()` contract in `tests/benchmark/usage.test.ts` remains unchanged.
