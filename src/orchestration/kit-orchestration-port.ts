/**
 * NEMESIS XT-N1 — the kit's OrchestrationPort surface, mirrored structurally
 * (CT-05, @agentic-sdlc-kit/contracts control-plane/ports.ts). nexum has no npm
 * dependency on the kit: like the mission plane mirrors the CLI adapter, this
 * module mirrors the port's shapes and binds them to nexum machinery —
 * `delegate` to the worker delegation path (Delegator semantics), `resume` to
 * the mission checkpoint store.
 *
 * Fail-closed (the inventory's rules): an invalid taskId/prompt or an unknown
 * checkpoint ref is an error, never a silent pass. `status: "completed"` only
 * when the worker reported completed — an honest result, never a guess
 * (ADR-0018 in the kit repo: claims are not evidence).
 *
 * Layering: orchestration plane. It must not import ui, agents or domains
 * (tests/architecture/mission-layering.test.ts).
 */

import type { DelegationRequest } from "./delegation/delegator.js";
import type { MissionCheckpoint } from "./mission/mission-lifecycle.js";

// ── CT-05 mirror (structural typing; the kit's interface, verbatim shape) ──

/** The task a caller hands to nexum: one id plus the work's prompt. */
export interface DelegatedTask {
  readonly taskId: string;
  readonly prompt: string;
}

/** The honest outcome of a delegated task. */
export interface StructuredResult {
  readonly taskId: string;
  readonly status: "completed" | "failed";
  readonly summary: string;
}

/** Kit CT-05 OrchestrationPort, mirrored. */
export interface OrchestrationPort {
  delegate(task: DelegatedTask): Promise<StructuredResult>;
  resume(checkpoint_ref: string): Promise<void>;
}

// ── Injected machinery (production wiring; tests script them) ─────────────

/** What the worker plane returns for one delegation (WorkerPort delegate shape). */
export interface WorkerResult {
  status: "completed" | "failed";
  output?: string;
  error?: string;
}

export interface KitOrchestrationPortDeps {
  /** Runs one delegation (mission WorkerPort `delegate`). */
  delegateWorker(request: DelegationRequest): Promise<WorkerResult>;
  /** Loads the checkpoint a ref names, or null when it does not exist. */
  loadCheckpoint(ref: string): MissionCheckpoint | null;
}

/** One plain identifier: no separators, no traversal, no control bytes. */
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function assertRef(kind: "taskId" | "ref", value: string): void {
  if (value === "") throw new Error(`${kind} must not be empty`);
  if (!REF_PATTERN.test(value)) throw new Error(`invalid ${kind}: ${value}`);
}

/**
 * The kit OrchestrationPort, bound to nexum machinery: `delegate` runs one
 * DelegatedTask through the injected worker (the mission plane's WorkerPort
 * path), `resume` restores a mission checkpoint by ref. Fail-closed on
 * invalid input; `completed` only when the worker completed.
 */
export function createKitOrchestrationPort(deps: KitOrchestrationPortDeps): OrchestrationPort {
  return {
    async delegate(task) {
      assertRef("taskId", task.taskId);
      if (task.prompt === "") throw new Error("prompt must not be empty");
      const result = await deps.delegateWorker({
        goal: task.prompt,
        metadata: { taskId: task.taskId },
      });
      const summary = result.output ?? result.error ?? "";
      return { taskId: task.taskId, status: result.status, summary };
    },
    async resume(checkpointRef) {
      assertRef("ref", checkpointRef);
      const checkpoint = deps.loadCheckpoint(checkpointRef);
      if (checkpoint === null) throw new Error(`unknown checkpoint: ${checkpointRef}`);
    },
  };
}
