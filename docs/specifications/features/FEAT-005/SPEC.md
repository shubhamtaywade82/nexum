# FEAT-005: Plugin runtime capability revocation in sandbox

## Overview

Add host-side runtime capability revocation to `sandboxPlugin` (Tier 1) and `IsolatedPluginSandbox` (Tier 2) in `src/platform/plugins/sandbox.ts` so a host can revoke individual capability patterns or all grants post-setup and have subsequent bridged/guarded operations fail closed with `PluginSandboxViolation` and an audit entry.

## Problem

1. `STABILITY.md` explicitly documents that post-setup runtime capability-token enforcement inside the plugin sandbox is incomplete.
2. Currently `PluginSandboxHandle` (`src/platform/plugins/sandbox.ts:130-134`) exposes only `policy` and `audit()` — once a plugin passes allow-list checks, the host cannot revoke a capability grant or deny subsequent operations based on observed behavior.

## Reuse Decisions

| Capability                     | Decision | Evidence                                                                                  |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------- |
| Tier 1 & Tier 2 plugin sandbox | extend   | `src/platform/plugins/sandbox.ts:130-280`, `src/platform/plugins/sandbox.ts:595-690`      |
| Pattern matching               | reuse    | `src/mcp/trust.ts` (`matchesPattern`, already imported)                                   |
| Sandbox test suites            | extend   | `tests/platform/plugin-sandbox.test.ts`, `tests/platform/plugin-sandbox-isolated.test.ts` |

## Scope

### In Scope

- Add `revoke(operation, pattern)` and `revokeAll()` methods on `PluginSandboxHandle` (Tier 1) and `IsolatedPluginSandbox`'s sandbox handle (Tier 2).
- Check revocation state on every `provide`, `lookup`, and `declareCapability` call before checking allow-lists.
- When revoked, record an audit entry (`decision: "denied"`, `reason: "capability revoked"`), invoke `policy.onViolation`, and throw/reject with `PluginSandboxViolation` / denied bridge error.
- Add tests covering Tier 1 and Tier 2 revocation and `revokeAll()`.

### Out of Scope

- Replacing Node `--permission` or JS network lockdown.
- Sandboxing MCP servers or external-agent subprocesses (separate threat models per `SECURITY.md` §12).
- Claiming a formal security audit.

## Acceptance Criteria

- ACC-001: Calling `handle.revoke(op, pattern)` blocks subsequent matching `provide`, `lookup`, or `declareCapability` calls in Tier 1 `sandboxPlugin`, logs a denied audit entry containing `"revoked"`, and invokes `onViolation`.
- ACC-002: Calling `handle.revokeAll()` blocks all subsequent `provide`, `lookup`, and `declareCapability` calls in both Tier 1 and Tier 2 sandboxes.
- ACC-003: Non-revoked operations continue to work identically when another pattern is revoked.
- ACC-004: `tests/platform/plugin-sandbox.test.ts` and `tests/platform/plugin-sandbox-isolated.test.ts` pass with zero errors.
