# FEAT-002: Empirical model profiles from benchmark results

## Overview

Hydrate `ModelCapabilityRegistry` with empirically measured benchmark scores and cloud price metadata instead of relying solely on binary `1`/`0` name heuristics in `profileFromLegacy()`.

## Problem

1. `src/models/profiles/model-profile.ts:81-105` maps legacy tags as binary `1`/`0` (`structuredOutput: 0.5`) with no provenance marker distinguishing heuristic vs measured scores.
2. `src/models/profiles/model-capability-registry.ts:53-56` (`syncFromLegacy`) never attaches cost metadata from `cloud-price-catalog.ts`, leaving `estimateCostUsd()` undefined unless a caller populates `cost` manually.
3. `src/benchmark/cli.ts` has no option to persist measured scores into a reusable profile override file (`~/.nexum/model-profiles.json` or `NEXUM_MODEL_PROFILES_FILE`).

## Reuse Decisions

| Capability                | Decision | Evidence                                                                            |
| ------------------------- | -------- | ----------------------------------------------------------------------------------- |
| Model profile contract    | extend   | `src/models/profiles/model-profile.ts:50-105`                                       |
| Model capability registry | extend   | `src/models/profiles/model-capability-registry.ts:26-108`                           |
| Cloud price catalog       | reuse    | `src/models/profiles/cloud-price-catalog.ts:103-131` (`loadPriceTable`, `priceFor`) |
| Benchmark matrix scoring  | reuse    | `src/benchmark/score.ts` (`scoreMatrix`, from FEAT-001)                             |
| Benchmark CLI             | extend   | `src/benchmark/cli.ts` (`--save-profiles`)                                          |
| Registry tests            | extend   | `tests/core/models-and-events.test.ts:14-73`                                        |

## Scope

### In Scope

- Add optional `provenance` (`{ source: "heuristic" | "measured"; measuredAt?: string; benchmarkRef?: string }`) on `ModelProfile`.
- Add `applyMeasuredScores(profile, measured)` helper in `src/models/profiles/model-profile.ts` that merges only supplied `0..1` scores and optional constraints (`preferredContextTokens`, `maxToolCount`) and stamps `provenance.source = "measured"`.
- In `ModelCapabilityRegistry.syncFromLegacy()`, attach `cost` from `loadPriceTable()` / `priceFor()` when available.
- Add `ModelCapabilityRegistry.mergeMeasuredProfiles(records)` and `loadMeasuredProfiles(filePath?)` helper (soft-fail on missing/corrupt file, mirroring `loadPriceTable()`).
- Add `--save-profiles [path]` flag in `src/benchmark/cli.ts` writing measured category scores (`golden-coding`/`execution` → `coding`, `reasoning`/`thinking` → `reasoning`, `tool-calling` → `toolCalling`, `output-format` → `structuredOutput`).

### Out of Scope

- Running live model benchmarks against Ollama/cloud endpoints (deferred to WS6).
- Modifying `budgetForProfile()` defaults or router algorithms.
- Storing synthetic or assumed capability scores.

## Acceptance Criteria

- ACC-001: `applyMeasuredScores()` merges supplied `0..1` capability scores and validated constraints onto a `ModelProfile`, leaves unmeasured dimensions unchanged, and sets `provenance.source = "measured"`.
- ACC-002: `syncFromLegacy()` attaches `cost` from `cloud-price-catalog.ts` for known cloud models and leaves `cost` undefined for unknown models (never `$0`).
- ACC-003: `loadMeasuredProfiles()` loads JSON overrides from the given path (or `NEXUM_MODEL_PROFILES_FILE`), ignores corrupt/missing files safely, and `mergeMeasuredProfiles()` applies them cleanly to existing profiles.
- ACC-004: `tests/core/models-and-events.test.ts` and `tests/models/context-budget.test.ts` pass with zero errors.
