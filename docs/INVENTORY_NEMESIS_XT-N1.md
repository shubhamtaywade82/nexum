# XT-N1 Step 0 — nexum kit adapter inventory (NEMESIS program)

Recorded before any XT-N1 change (PROGRAM §6.7 step 0). The program aligns
nexum's existing kit adapter to the kit's `OrchestrationPort` contract
(CT-05, `@agentic-sdlc-kit/contracts` control-plane/ports.ts). This inventory
is the evidence base for that alignment. No code changes accompany it.

## Repository shape

- Language: TypeScript (ESM), jest with the ESM vm-modules runner
  (`NEXUM_TEST_NO_GLOBAL=true node --experimental-vm-modules …`).
- `main` is protected: 1 approving review + `Build & Test` (Node 22.x/24.x)
  required checks; no force pushes.
- The kit is consumed through its CLI. Nexum depends on
  `@agentic-sdlc-kit/contracts` only for types: the CT-05 port types in
  `src/orchestration/kit-orchestration-port.ts`. The CLI adapter's shapes
  are still mirrored structurally.

## Existing kit adapter (already on main)

`src/domains/agentic-sdlc-kit/adapter.ts` (432 lines) +
`tests/multiagent/kit-adapter.test.ts` (509 lines) — a **CLI-command
adapter**:

- Typed deny-by-default `SdlcKitCommand` union converted to `kit` argv;
  anything outside the union is refused (`kit host install*`, `kit new`,
  `kit evolve`, `kit memory` writes, npm mutation).
- Branded ids (`FeatureId`, `TaskId`) regex-validated before spawn; no
  shell, no string concatenation.
- Fail-closed `--json` parsing (parse failure = FAILURE with raw output
  preserved; unknown fields ignored for forwards compatibility).
- One command path shared with the five agent-facing `sdlc_*` tools
  (RISK-REGISTER R-06): the adapter wraps `executeKitCommand` /
  `resolveKitCliPath` from `src/tools/sdlc-tools.ts`.
- Layering enforced by `tests/architecture/mission-layering.test.ts`:
  the domain plane never imports ui/host/cli; the mission plane takes the
  adapter as an injected port and mirrors its surface structurally
  (`src/orchestration/mission/verification.ts`).

## The contract to align to (kit CT-05)

```ts
interface DelegatedTask {
  taskId: string;
  prompt: string;
}
interface StructuredResult {
  taskId: string;
  status: "completed" | "failed";
  summary: string;
}
interface OrchestrationPort {
  delegate(task: DelegatedTask): Promise<StructuredResult>;
  resume(checkpoint_ref: string): Promise<void>;
}
```

## Gap

The adapter is argv/CLI-shaped (TDD phase ops, inspect, doctor,
validate-spec). It exposes **no `delegate`/`resume` surface**, so nothing
in nexum satisfies `OrchestrationPort` structurally. nexum already owns the
machinery both methods would bind to:

- `delegate` → the mission plane (`src/orchestration/mission/`:
  mission-coordinator, mission-lifecycle, mission-budget, mission-policy)
  can run a delegated task to a structured outcome; `status` must be honest
  (`completed` only on verified success — ADR-0018: claims are not
  evidence).
- `resume` → the plan-level `CheckpointStore`
  (`src/runtime/checkpoint.ts`, with `sanitizeResumedSteps`) restores
  state from a checkpoint reference.

## Alignment plan (XT-N1 execution, next session)

1. Add an `OrchestrationPort`-shaped surface in the domain/mission seam —
   structurally compatible with the contracts interface (mirrored, not
   imported, per the existing layering pattern), wrapping the mission
   coordinator for `delegate` and `CheckpointStore` for `resume`.
2. Proving test `tests/multiagent/nexum.port.test.ts` (PROGRAM XT-N1 row):
   `delegate` returns a `StructuredResult` whose `status` is `failed`
   unless verification passed; `resume` restores from a checkpoint ref
   without guessing state.
3. Fail-closed everywhere: invalid `taskId`/`prompt` or an unknown
   checkpoint ref is an error, never a silent pass.

## Related nexum rows (context, not this inventory)

- T6.4 evolution bounds: landed on main (PR #119).
- T3.3n worktree lifecycle, T3.5 cross-session handoff, T6.2n scheduler,
  T6.5/XT-E1 evolution PR loop: pending, and can reuse the same
  checkpoint/mission machinery mapped above.
