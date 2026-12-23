/**
 * MAC v1 P6 PR 6.2 — Kit evidence → verification gates + coordinator wiring
 * (SPEC §10.3–§10.5; issue #84 part 2).
 *
 * All tests run against a STUB Kit (scripted port — exactly the injected-runner
 * pattern the issue requires) plus one mirror-sync case through the REAL
 * adapter. No network, no model, fully deterministic.
 *
 * Coverage (issue #84 acceptance criteria):
 *   - an LLM (scripted) attempting to declare GREEN/VERIFIED cannot advance the
 *     Kit phase — only adapter-observed exit codes can (I6, INV-6 extension)
 *   - KitEvidence gates: RED requires observed failing, GREEN/REFACTOR observed
 *     passing, journal requires the hash chain (SPEC §10.4)
 *   - coordinator alignment with `kit next --json`: requiredAction wins; the
 *     mismatch is logged as a coordination failure the Commander must resolve
 *   - journal tamper fixture → mission aborted + escalation event (T8)
 *   - requireKitWorkflow: missing Kit or missing binding aborts ungated
 *   - delegate → the Kit's required phase advances through the adapter only
 */

import { describe, it, expect } from "@jest/globals";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  alignWithKitNext,
  evidenceSatisfiesPhase,
  kitEvidenceSchema,
  KitMissionVerification,
  KIT_EVIDENCE_CHAIN_GATE,
  KIT_JOURNAL_GATE,
  KIT_NEXT_ALIGNMENT_GATE,
  type KitCommand,
  type KitEvidence,
  type KitNextAction,
  type KitOutcome,
  type KitPort,
} from "../../src/orchestration/mission/verification.js";
import { ReportArtifactStore } from "../../src/orchestration/mission/report-artifacts.js";
import {
  MissionCoordinator,
  type DecisionCandidate,
  type MissionCoordinatorOptions,
  type MissionIntent,
  type MissionRoleAgents,
} from "../../src/orchestration/mission/mission-coordinator.js";
import { resolveMissionPolicy, type MissionPolicy } from "../../src/orchestration/mission/mission-policy.js";
import type { TrackerReportRef, PredictionReportRef } from "../../src/orchestration/mission/events.js";
import {
  SDLCKIT_OPS,
  SdlcKitAdapter,
  type KitCommandRunner,
  type SdlcKitCommand,
} from "../../src/domains/agentic-sdlc-kit/adapter.js";
import { KitCompletionVerdictSchema, type KitCompletionVerdict } from "@agentic-sdlc-kit/contracts";

// ── stub Kit (the injected port — scripted responses per op) ────────────────

/** FeatureRunState payload, exactly the Kit's schema v2 shape (task records). */
function featureRunState(
  taskId: string,
  phase: "red" | "green" | "refactor" | "baseline",
  status: "passed" | "failed",
): unknown {
  return {
    schemaVersion: 2,
    featureId: "FEATURE-001",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:01.000Z",
    tasks: {
      [taskId]: {
        taskId,
        phase,
        records: [
          {
            phase,
            status,
            timestamp: "2026-11-28T00:00:01.000Z",
            verification: {
              taskId,
              command: ["npm", "test"],
              classification:
                status === "failed" ? { kind: "assertion", detail: "expected true, received false" } : null,
              reason: status === "failed" ? "targeted test failed at an assertion" : "targeted test passed",
            },
          },
        ],
      },
    },
  };
}

/** `kit journal <ID> --verify --json` completionVerdict, exactly the Kit 2.15.0 shape. */
function completionVerdict(overrides: Partial<KitCompletionVerdict> = {}): KitCompletionVerdict {
  return KitCompletionVerdictSchema.parse({
    schemaVersion: 1,
    runId: "FEATURE-001",
    acceptanceCriteriaHash: "c".repeat(64),
    evidenceLedgerHash: "a".repeat(64),
    codeStateHash: `sha256:${"d".repeat(64)}`,
    verdict: "approved",
    reason: "all tasks completed, journal verified, code state current",
    computedAt: "2026-11-28T00:00:01.000Z",
    ...overrides,
  });
}

/** The Kit's verdict before anything was observed: every hash is the SHA-256 of empty input. */
function refusedVerdict(verdict: "pending" | "rejected", reason: string): KitCompletionVerdict {
  const unobserved = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  return completionVerdict({
    verdict,
    reason,
    acceptanceCriteriaHash: unobserved,
    evidenceLedgerHash: unobserved,
    codeStateHash: unobserved,
  });
}

interface StubJournal {
  exitCode: number;
  valid?: boolean;
  lastHash?: string;
  eventCount?: number;
  stderr?: string;
  /** Default: approved for the asked run. `null` = the field is absent (a Kit older than 2.15.0). */
  verdict?: unknown;
}

interface StubKitConfig {
  /** Queue of `next` answers (shifted per call); "unavailable" = kit-unavailable result. */
  nextQueue?: Array<Partial<KitNextAction> | "unavailable">;
  /** Phase outcomes keyed `${phase}:${taskId}` (exitCode + observed status). */
  phases?: Record<string, { exitCode: number; observed?: "passed" | "failed"; stderr?: string }>;
  /** The feature-level `verify` (evidence chain audit). */
  chainVerify?: { exitCode: number; stderr?: string };
  /** The `journal-verify` answer. */
  journal?: StubJournal;
  /** `journal-verify` answers in order, before `journal` (or the default) applies. */
  journalQueue?: StubJournal[];
  /** The `work-route` answer (default: not a governed run). */
  workRoute?: Partial<KitOutcome>;
  /** `available()` (default true). */
  available?: boolean;
  /**
   * Model the real Kit: `next` appends `next.offered` when the offer differs from the last one
   * recorded, which moves the journal tail and so the verdict's evidenceLedgerHash.
   */
  nextRecordsOffers?: boolean;
}

interface StubKit {
  port: KitPort;
  calls: Array<KitCommand>;
}

function outcomeFrom(partial: Partial<KitOutcome>, exitCode = 0): KitOutcome {
  return {
    ok: exitCode === 0 && partial.failure !== "parse",
    exitCode,
    parsed: partial.parsed ?? null,
    stdout: partial.stdout ?? "",
    stderr: partial.stderr ?? "",
    timedOut: false,
    failure: partial.failure ?? null,
    blocker: partial.blocker ?? null,
    evidence: partial.evidence ?? [],
  };
}

function nextAction(overrides: Partial<KitNextAction> = {}): KitNextAction {
  return {
    featureId: "FEATURE-001",
    status: "in_progress",
    requiredAction: "run.completed",
    nextInvocation: "kit feature FEATURE-001 verify",
    verificationCommand: ["npm", "test"],
    blockingQuestions: [],
    advisoryLessons: [],
    ...overrides,
  };
}

/** The stub Kit: an injected KitPort answering from a script, recording calls. */
function stubKit(config: StubKitConfig = {}): StubKit {
  const calls: KitCommand[] = [];
  const nextQueue = [...(config.nextQueue ?? [nextAction()])];
  const journalQueue = [...(config.journalQueue ?? [])];
  let journalTail = 0;
  let lastOffer: string | undefined;
  const port: KitPort = {
    available: () => config.available ?? true,
    execute: async (command) => {
      calls.push(command);
      switch (command.op) {
        case "next": {
          const answer = nextQueue.shift() ?? nextAction();
          if (config.nextRecordsOffers === true && answer !== "unavailable") {
            const offer = answer.requiredAction ?? "run.completed";
            if (offer !== lastOffer) journalTail += 1;
            lastOffer = offer;
          }
          if (answer === "unavailable") {
            return outcomeFrom(
              {
                parsed: null,
                stderr: "kit next: no active feature runs",
                failure: "command-failed",
                blocker: "external-unavailable",
              },
              3,
            );
          }
          return outcomeFrom({ parsed: nextAction(answer), stdout: JSON.stringify(answer) });
        }
        case "feature-phase":
        case "fix-phase": {
          const taskId = command.phase === "start" || command.phase === "verify" ? "" : command.taskId;
          if (command.phase === "verify") {
            const chain = config.chainVerify ?? { exitCode: 0 };
            return outcomeFrom(
              {
                parsed: chain.exitCode === 0 ? { featureId: "FEATURE-001", status: "passed" } : null,
                stdout: chain.exitCode === 0 ? JSON.stringify({ status: "passed" }) : "",
                stderr: chain.stderr ?? "",
              },
              chain.exitCode,
            );
          }
          if (taskId === "") {
            return outcomeFrom({ parsed: { schemaVersion: 2, featureId: "FEATURE-001", tasks: {} }, stdout: "{}" });
          }
          const scripted = config.phases?.[`${command.phase}:${taskId}`];
          if (scripted === undefined) {
            return outcomeFrom(
              {
                parsed: null,
                stderr: `kit feature: unknown phase ${command.phase} for ${taskId}`,
                failure: "command-failed",
              },
              1,
            );
          }
          const observed = scripted.observed ?? "passed";
          const parsed = featureRunState(taskId, command.phase, observed);
          return outcomeFrom(
            {
              parsed,
              stdout: JSON.stringify(parsed),
              stderr: scripted.stderr ?? "",
              ...(scripted.exitCode !== 0 ? { failure: "command-failed" } : {}),
            },
            scripted.exitCode,
          );
        }
        case "journal-verify": {
          const journal: StubJournal = journalQueue.shift() ??
            config.journal ?? { exitCode: 0, valid: true, lastHash: "a".repeat(64), eventCount: 3 };
          const tailHash = config.nextRecordsOffers === true ? String(journalTail % 10).repeat(64) : undefined;
          const verdict =
            journal.verdict === undefined
              ? completionVerdict({
                  runId: command.runId,
                  ...(tailHash !== undefined ? { evidenceLedgerHash: tailHash } : {}),
                })
              : journal.verdict;
          const parsed =
            journal.exitCode === 0 && journal.valid !== false
              ? {
                  featureId: command.runId,
                  valid: true,
                  lastHash: journal.lastHash ?? "a".repeat(64),
                  eventCount: journal.eventCount ?? 3,
                  ...(verdict !== null ? { completionVerdict: verdict } : {}),
                }
              : null;
          return outcomeFrom(
            { parsed, stdout: parsed ? JSON.stringify(parsed) : "", stderr: journal.stderr ?? "" },
            journal.exitCode,
          );
        }
        case "work-route":
          return outcomeFrom(config.workRoute ?? { parsed: { schemaVersion: 1, governedRun: null } });
        default:
          return outcomeFrom({ stderr: "unknown op", failure: "invalid-command" }, 1);
      }
    },
  };
  return { port, calls };
}

/** A service wired to a temp artifact store (fresh per test). */
function kitService(
  kit: StubKit,
  dir: string,
  binding: { kind: "feature" | "fix"; id: string } = { kind: "feature", id: "FEATURE-001" },
) {
  const store = new ReportArtifactStore(join(dir, "artifacts"));
  let seq = 0;
  const service = new KitMissionVerification({
    missionId: "ms_test",
    port: kit.port,
    binding,
    artifactStore: store,
    allocateSeq: () => {
      seq += 1;
      return seq;
    },
    now: () => "2026-11-28T00:00:02.000Z",
  });
  return { service, store, dir };
}

// ── KitPort mirror sync (mission plane twin ↔ domains adapter) ──────────────

describe("P6 PR 6.2 — KitPort mirror stays in sync with the SdlcKitAdapter", () => {
  it("every KitPort op exists in the adapter's closed allowlist vocabulary", () => {
    for (const op of ["feature-phase", "fix-phase", "next", "journal-verify", "work-route"] as const) {
      expect((SDLCKIT_OPS as readonly string[]).includes(op)).toBe(true);
    }
    // and the port deliberately does NOT widen the agent-facing ops
    expect((SDLCKIT_OPS as readonly string[]).length).toBe(10);
  });

  it("a real adapter behind the port bridge accepts every KitCommand kind (behavioral sync)", async () => {
    const calls: Array<{ argv: string[] }> = [];
    const runner: KitCommandRunner = async (invocation) => {
      calls.push({ argv: [...invocation.argv] });
      return {
        stdout: JSON.stringify({ requiredAction: "run.completed", schemaVersion: 1, governedRun: null }),
        stderr: "",
        exitCode: 0,
      };
    };
    const adapter = new SdlcKitAdapter({ cwd: "/repo", runner, resolveCli: () => "/mock/kit" });
    const port: KitPort = {
      available: () => adapter.available(),
      execute: (command) => adapter.execute(command as SdlcKitCommand),
    };
    expect(port.available()).toBe(true);

    const commands: KitCommand[] = [
      { op: "next" },
      { op: "feature-phase", featureId: "FEATURE-001", taskId: "TASK-001", phase: "red" },
      { op: "fix-phase", fixId: "BUG-101", taskId: "TASK-002", phase: "green" },
      { op: "journal-verify", runId: "FEATURE-001" },
      { op: "work-route", goal: "explain the parser" },
    ];
    for (const command of commands) {
      const outcome = await port.execute(command);
      expect(outcome.failure).not.toBe("invalid-command"); // the vocabularies agree
      expect(outcome.failure).toBeNull();
    }
    // the argv the adapter built flows through the shared path
    expect(calls.map((c) => c.argv[0])).toEqual(["next", "feature", "fix", "journal", "work"]);
  });
});

// ── alignWithKitNext (SPEC §10.3 — the Kit wins) ─────────────────────────────

describe("P6 PR 6.2 — alignWithKitNext: requiredAction wins on disagreement", () => {
  const plan = ["TASK-001", "TASK-002"];

  it("agreement aligns", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: { taskId: "TASK-001", phase: "red" },
      next: nextAction({ requiredAction: "red", taskId: "TASK-001", phase: "red" }),
    });
    expect(result.aligned).toBe(true);
    expect(result.mismatch).toBeNull();
    expect(result.requiredAction).toBe("red");
  });

  it("disagreement: the Kit wins and the mismatch is a coordination failure", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: { taskId: "TASK-002", phase: "green" },
      next: nextAction({ requiredAction: "red", taskId: "TASK-001", phase: "red" }),
    });
    expect(result.aligned).toBe(false);
    expect(result.mismatch).toContain("coordination failure");
    expect(result.mismatch).toContain("the Kit wins");
    expect(result.requiredAction).toBe("red");
    expect(result.taskId).toBe("TASK-001"); // the authoritative task
  });

  it("run.completed agrees with a completion intent", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: { runCompleted: true },
      next: nextAction({ requiredAction: "run.completed" }),
    });
    expect(result.aligned).toBe(true);
  });

  it("run.completed disagrees with a phase intent — the Kit wins", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: { taskId: "TASK-002", phase: "green" },
      next: nextAction({ requiredAction: "run.completed", taskId: undefined, phase: undefined }),
    });
    expect(result.aligned).toBe(false);
    expect(result.mismatch).toContain("the Kit requires run.completed");
  });

  it("a required task outside the plan is a coordination failure", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: null,
      next: nextAction({ requiredAction: "red", taskId: "TASK-009", phase: "red" }),
    });
    expect(result.aligned).toBe(false);
    expect(result.mismatch).toContain("not in the plan");
  });

  it("no coordinator intent + in-plan requirement: the coordinator follows the Kit", () => {
    const result = alignWithKitNext({
      plannedTaskIds: plan,
      intent: null,
      next: nextAction({ requiredAction: "red", taskId: "TASK-001", phase: "red" }),
    });
    expect(result.aligned).toBe(true);
  });

  it("kit next unavailable → misaligned, never guessed", () => {
    const result = alignWithKitNext({ plannedTaskIds: plan, intent: null, next: null });
    expect(result.aligned).toBe(false);
    expect(result.mismatch).toContain("kit next unavailable");
  });
});

// ── KitEvidence gates (SPEC §10.4 — adapter-observed only) ───────────────────

describe("P6 PR 6.2 — KitEvidence: observed exits only, never an agent claim", () => {
  const base: KitEvidence = {
    kind: "red",
    runId: "FEATURE-001",
    taskId: "TASK-001",
    verificationStatus: "failed",
    exitCode: 0,
    observedAt: "2026-11-28T00:00:02.000Z",
    artifactRefs: ["artifact:ma_1"],
  };

  it("RED evidence requires an observed FAILING verification", () => {
    expect(kitEvidenceSchema.safeParse(base).success).toBe(true);
    expect(evidenceSatisfiesPhase(base)).toBe(true);
  });

  it("RED with a passing observation is refused — the agent's claim is never evidence", () => {
    const forged: KitEvidence = { ...base, verificationStatus: "passed" };
    const result = kitEvidenceSchema.safeParse(forged);
    expect(result.success).toBe(false);
  });

  it("GREEN/REFACTOR require an observed PASSING verification", () => {
    expect(kitEvidenceSchema.safeParse({ ...base, kind: "green", verificationStatus: "passed" }).success).toBe(true);
    expect(kitEvidenceSchema.safeParse({ ...base, kind: "refactor", verificationStatus: "passed" }).success).toBe(true);
    expect(kitEvidenceSchema.safeParse({ ...base, kind: "green", verificationStatus: "failed" }).success).toBe(false);
  });

  it("an unobserved record (no verificationStatus) is refused — fail-closed", () => {
    const unobserved = { ...base } as Partial<KitEvidence>;
    delete unobserved.verificationStatus;
    expect(kitEvidenceSchema.safeParse(unobserved).success).toBe(false);
  });

  it("journal evidence requires the hash chain", () => {
    const journal: KitEvidence = {
      ...base,
      kind: "journal",
      taskId: undefined,
      verificationStatus: undefined,
      journalHash: "a".repeat(64),
    };
    expect(kitEvidenceSchema.safeParse(journal).success).toBe(true);
    const hashless = { ...journal } as Partial<KitEvidence>;
    delete hashless.journalHash;
    expect(kitEvidenceSchema.safeParse(hashless).success).toBe(false);
  });

  it("a non-zero kit exit cannot satisfy a phase (the Kit must have recorded the step)", () => {
    expect(evidenceSatisfiesPhase({ ...base, exitCode: 1 })).toBe(false);
  });
});

// ── KitMissionVerification.verify() — the three gates ────────────────────────

describe("P6 PR 6.2 — KitMissionVerification gates", () => {
  it("happy path: chain + journal + alignment all pass, evidence recorded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verif-"));
    try {
      const kit = stubKit();
      const { service } = kitService(kit, dir);
      const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-001"] });

      const gates = verdicts.map((v) => [v.gate, v.passed]);
      expect(gates).toEqual([
        [KIT_EVIDENCE_CHAIN_GATE, true],
        [KIT_JOURNAL_GATE, true],
        [KIT_NEXT_ALIGNMENT_GATE, true],
      ]);
      // every verdict is evidenced (INV-10) with persisted raw output artifacts
      for (const verdict of verdicts) {
        expect(verdict.evidenceRefs.length).toBeGreaterThan(0);
        expect(existsSync(join(dir, "artifacts", `${verdict.evidenceRefs[0].slice("artifact:".length)}.json`))).toBe(
          true,
        );
      }
      // the journal evidence carries the chain hash
      const journalEvidence = service.observedEvidence().find((e) => e.kind === "journal");
      expect(journalEvidence?.journalHash).toBe("a".repeat(64));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("journal tamper (exit 1): the journal gate fails and ESCALATES (T8)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verif-"));
    try {
      const kit = stubKit({ journal: { exitCode: 1, stderr: "kit journal: hash chain violated at event 4" } });
      const { service } = kitService(kit, dir);
      const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-001"] });
      const journal = verdicts.find((v) => v.gate === KIT_JOURNAL_GATE);
      expect(journal?.passed).toBe(false);
      expect(journal?.escalate).toContain("THREAT-MODEL T8");
      expect(journal?.summary).toContain("hash chain violated");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("evidence-chain failure (kit verify exit 1) fails the chain gate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verif-"));
    try {
      const kit = stubKit({ chainVerify: { exitCode: 1, stderr: "task TASK-002 lacks a green record" } });
      const { service } = kitService(kit, dir);
      const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-002"] });
      const chain = verdicts.find((v) => v.gate === KIT_EVIDENCE_CHAIN_GATE);
      expect(chain?.passed).toBe(false);
      expect(chain?.summary).toContain("lacks a green record");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the Kit still requires work: the alignment gate fails with the coordination mismatch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verif-"));
    try {
      const kit = stubKit({ nextQueue: [{ requiredAction: "red", taskId: "TASK-001", phase: "red" }] });
      const { service } = kitService(kit, dir);
      const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-001"] });
      const alignment = verdicts.find((v) => v.gate === KIT_NEXT_ALIGNMENT_GATE);
      expect(alignment?.passed).toBe(false);
      expect(alignment?.summary).toContain("plan intends completion but the Kit requires TASK-001 red");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a parse failure (non-JSON journal output) fails closed — the phase state is never guessed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verif-"));
    try {
      const kit = stubKit({ journal: { exitCode: 0 } });
      // sabotage: the stub returns valid JSON, so force a parse failure via a
      // raw-output port instead
      const sabotage: KitPort = {
        available: () => true,
        execute: async (command) =>
          command.op === "journal-verify"
            ? outcomeFrom({ parsed: null, stdout: "not json", failure: "parse" }, 0)
            : kit.port.execute(command),
      };
      const store = new ReportArtifactStore(join(dir, "artifacts"));
      const service = new KitMissionVerification({
        missionId: "ms_test",
        port: sabotage,
        binding: { kind: "feature", id: "FEATURE-001" },
        artifactStore: store,
        allocateSeq: () => 1,
      });
      const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-001"] });
      expect(verdicts.find((v) => v.gate === KIT_JOURNAL_GATE)?.passed).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── The Kit completion verdict (ADR-0053 §3; D11) ───────────────────────────

describe("NX-C — the journal gate passes only on the Kit's approved completion verdict", () => {
  async function withService(
    config: StubKitConfig,
    check: (service: KitMissionVerification) => Promise<void>,
  ): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-verdict-"));
    try {
      await check(kitService(stubKit(config), dir).service);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async function journalGate(service: KitMissionVerification) {
    const verdicts = await service.verify({ missionId: "ms_test", goal: "g", taskIds: ["TASK-001"] });
    return verdicts.find((v) => v.gate === KIT_JOURNAL_GATE);
  }

  for (const { label, verdict, reason } of [
    {
      label: "a pending verdict fails with the Kit's reason",
      verdict: refusedVerdict("pending", "tasks not completed: TASK-002"),
      reason: "tasks not completed: TASK-002",
    },
    {
      label: "a rejected verdict fails with the Kit's reason",
      verdict: refusedVerdict("rejected", "no criteria lock for FEATURE-001"),
      reason: "no criteria lock for FEATURE-001",
    },
    {
      label: "an absent completionVerdict names the Kit as too old",
      verdict: null,
      reason: "kit_too_old_for_completion_verdict",
    },
    {
      label: "a verdict with a malformed hash fails (Kit 2.14 put the Git HEAD in codeStateHash)",
      verdict: { ...completionVerdict(), codeStateHash: "b".repeat(40) },
      reason: "invalid_completion_verdict",
    },
    {
      label: "a verdict for another run fails",
      verdict: completionVerdict({ runId: "FEATURE-002" }),
      reason: "run_id_mismatch",
    },
  ]) {
    it(`verify: ${label}, without a T8 escalation`, async () => {
      await withService({ journal: { exitCode: 0, verdict } }, async (service) => {
        const gate = await journalGate(service);
        expect(gate?.passed).toBe(false);
        expect(gate?.summary).toContain(reason);
        expect(gate?.escalate).toBeUndefined();
        expect(service.hasAcceptedVerdict()).toBe(false);
        expect(service.observedEvidence().map((e) => e.kind)).not.toContain("journal");
      });
    });
  }

  it("verify: a very long Kit reason stays inside the mission event summary limit", async () => {
    const verdict = refusedVerdict("pending", "x".repeat(10_000));
    await withService({ journal: { exitCode: 0, verdict } }, async (service) => {
      expect((await journalGate(service))?.summary.length).toBeLessThan(2_000);
    });
  });

  it("verify: an approved verdict passes and is what complete is compared with", async () => {
    await withService({}, async (service) => {
      expect((await service.decideCompletion()).allowed).toBe(false); // nothing accepted yet
      expect((await journalGate(service))?.passed).toBe(true);
      expect(service.hasAcceptedVerdict()).toBe(true);
      expect(await service.decideCompletion()).toEqual({ allowed: true, reason: "ok" });
      service.discardAcceptedVerdict();
      expect((await service.decideCompletion()).allowed).toBe(false);
    });
  });

  it("verify: unknown verdict fields from a newer Kit are ignored (R-13)", async () => {
    await withService({ journal: { exitCode: 0, verdict: { ...completionVerdict(), later: 1 } } }, async (service) => {
      expect((await journalGate(service))?.passed).toBe(true);
    });
  });

  it("verify: a failing re-verify drops the verdict accepted before", async () => {
    const pending = { exitCode: 0, verdict: refusedVerdict("pending", "tasks not completed: TASK-002") };
    await withService({ journalQueue: [{ exitCode: 0 }, pending] }, async (service) => {
      await journalGate(service);
      await journalGate(service);
      expect(service.hasAcceptedVerdict()).toBe(false);
    });
  });
});

// ── advanceRequiredPhase (SPEC §10.3 — the Kit dictates the step) ───────────

describe("P6 PR 6.2 — advanceRequiredPhase follows the Kit's requiredAction", () => {
  it("advances the phase the Kit requires, recording the observed evidence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({
        nextQueue: [{ requiredAction: "red", taskId: "TASK-001", phase: "red" }],
        phases: { "red:TASK-001": { exitCode: 0, observed: "failed" } },
      });
      const { service } = kitService(kit, dir);
      const advanced = await service.advanceRequiredPhase(["TASK-001", "TASK-002"]);
      expect(advanced.ok).toBe(true);
      expect(advanced.advanced?.kind).toBe("red");
      expect(advanced.advanced?.taskId).toBe("TASK-001");
      expect(advanced.advanced?.verificationStatus).toBe("failed"); // observed FAILING — SPEC §10.4
      // the port received exactly the Kit-dictated phase op
      expect(kit.calls[1]).toEqual({ op: "feature-phase", featureId: "FEATURE-001", taskId: "TASK-001", phase: "red" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("should advance a task.baseline requirement from kit next", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({
        nextQueue: [{ requiredAction: "task.baseline", taskId: "TASK-001", phase: "baseline" }],
        phases: { "baseline:TASK-001": { exitCode: 0, observed: "passed" } },
      });
      const { service } = kitService(kit, dir);
      const advanced = await service.advanceRequiredPhase(["TASK-001", "TASK-002"]);
      expect(advanced.ok).toBe(true);
      expect(advanced.advanced?.kind).toBe("baseline");
      expect(advanced.advanced?.taskId).toBe("TASK-001");
      expect(advanced.advanced?.verificationStatus).toBe("passed");
      expect(kit.calls[1]).toEqual({
        op: "feature-phase",
        featureId: "FEATURE-001",
        taskId: "TASK-001",
        phase: "baseline",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a fix binding advances through the fix-phase op", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({
        nextQueue: [{ requiredAction: "green", taskId: "TASK-001", phase: "green" }],
        phases: { "green:TASK-001": { exitCode: 0, observed: "passed" } },
      });
      const { service } = kitService(kit, dir, { kind: "fix", id: "BUG-101" });
      const advanced = await service.advanceRequiredPhase(["TASK-001"]);
      expect(advanced.ok).toBe(true);
      expect(advanced.advanced?.kind).toBe("green");
      expect(kit.calls[1]).toEqual({ op: "fix-phase", fixId: "BUG-101", taskId: "TASK-001", phase: "green" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the Kit refuses the transition (its invariant) → surfaced, never retried here", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({
        nextQueue: [{ requiredAction: "green", taskId: "TASK-001", phase: "green" }],
        phases: { "green:TASK-001": { exitCode: 1, stderr: "no RED recorded for TASK-001" } },
      });
      const { service } = kitService(kit, dir);
      const advanced = await service.advanceRequiredPhase(["TASK-001"]);
      expect(advanced.ok).toBe(false);
      expect(advanced.reason).toContain("kit refused green for TASK-001");
      expect(advanced.reason).toContain("no RED recorded");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("kit next unavailable → nothing advances (fail-closed)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({ nextQueue: ["unavailable"] });
      const { service } = kitService(kit, dir);
      const advanced = await service.advanceRequiredPhase(["TASK-001"]);
      expect(advanced.ok).toBe(false);
      expect(advanced.reason).toContain("no active feature runs"); // the kit's own words, surfaced
      // only the `next` call happened — no phase op was attempted
      expect(kit.calls.map((c) => c.op)).toEqual(["next"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("run.completed → nothing to advance, alignment agrees", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nexum-kit-adv-"));
    try {
      const kit = stubKit({ nextQueue: [{ requiredAction: "run.completed" }] });
      const { service } = kitService(kit, dir);
      const advanced = await service.advanceRequiredPhase(["TASK-001"]);
      expect(advanced.ok).toBe(true);
      expect(advanced.advanced).toBeNull();
      expect(advanced.alignment.aligned).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Coordinator e2e — the I6 invariant + T8 + ungated aborts ────────────────

const MULTI_STEP_GOAL = "1. write the failing test\n2. implement the fix\n3. verify the suite";

function trackerRef(health: TrackerReportRef["health"] = "healthy"): TrackerReportRef {
  return { reportId: "tr_1", artifactId: "ma_1", health, observationCount: 2, blockerCount: 0 };
}
function predictorRef(): PredictionReportRef {
  return { reportId: "pr_1", artifactId: "ma_2", riskCount: 1 };
}
function decision(partial: Partial<DecisionCandidate> = {}): DecisionCandidate {
  return {
    decisionId: "cd_default",
    missionId: "ms_ignored",
    action: "verify",
    rationale: "check the gates",
    basedOnReports: ["tr_1", "pr_1"],
    evidenceRefs: ["artifact:ma_1"],
    schemaVersion: 1,
    ...partial,
  };
}

/** Scripted trio with a decision queue + rejection capture (for mismatch feedback). */
function scriptedRoles(decisions: DecisionCandidate[]) {
  const seen: Array<{ lastRejection?: { reason: string; gate: string } }> = [];
  const roles: MissionRoleAgents = {
    observe: async () => ({ report: trackerRef(), artifactPayload: { turn: 1 } }),
    assess: async () => ({ report: predictorRef(), artifactPayload: { riskCount: 1 } }),
    decide: async (input) => {
      seen.push({ ...(input.lastRejection ? { lastRejection: input.lastRejection } : {}) });
      return decisions[Math.min(seen.length - 1, decisions.length - 1)];
    },
  };
  return { roles, seen };
}

function kitPolicy(): MissionPolicy {
  const res = resolveMissionPolicy({
    overrides: {
      requireKitWorkflow: true,
      // the I6 walk needs one more turn than the supervised default child
      // budget allows (delegate → claim → verify → complete)
      budget: { maxChildren: 16 },
      delegationPolicy: { maxTotalChildren: 16 },
    },
  });
  if (!res.ok || !res.policy) throw new Error(`test policy refused: ${res.reason}`);
  return res.policy;
}

function kitCoordinator(
  missionsDir: string,
  roles: MissionRoleAgents,
  kit: StubKit,
  pol: MissionPolicy = kitPolicy(),
): MissionCoordinator {
  const opts: MissionCoordinatorOptions = {
    policy: pol,
    roles,
    workers: {
      review: () => ({ allowed: true, reason: "capability match", childAgentId: "devagent" }),
      delegate: async () => ({ status: "completed" as const, output: "done" }),
    },
    verification: {
      verify: async () => [{ gate: "tests", passed: true, summary: "suite green", evidenceRefs: ["run:run_1"] }],
    },
    approvals: { resolve: async () => "approved" as const },
    missionsDir,
    planSteps: [{ id: "TASK-001", description: "implement", status: "pending", dependencies: [], retryCount: 0 }],
    kit: { port: kit.port },
  };
  return new MissionCoordinator(opts);
}

function kitIntent(): MissionIntent {
  return {
    goal: MULTI_STEP_GOAL,
    successCriteria: ["suite green"],
    constraints: [],
    submittedBy: "user",
    kitBinding: { kind: "feature", id: "FEATURE-001" },
  };
}

describe("P6 PR 6.2 — coordinator wiring (Kit-bound missions)", () => {
  it("I6: mission completion requires deterministic verification evidence (gateTaskCompletion / Kit journal), never an agent's claim (enforced P6)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit(); // chain ok, journal valid, next run.completed
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "implement TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_claim", action: "complete", rationale: "the agent believes it is done" }), // the CLAIM
        decision({ decisionId: "cd_verify", action: "verify", taskIds: ["TASK-001"] }), // the EVIDENCE
        decision({ decisionId: "cd_complete", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);

      const outcome = await coordinator.run(kitIntent());
      // the claim alone could not complete the mission: it was rejected,
      // the journal gates ran first, and only then completion was accepted
      expect(outcome.outcome).toBe("completed");
      const events = coordinator.journalEvents();
      const rejections = events.filter((e) => e.type === "commander.decision.rejected");
      expect(rejections.length).toBe(1); // the claim was refused — INV-6
      const verification = events.filter((e) => e.type === "mission.verification");
      expect(verification.length).toBe(3); // the three kit gates, journaled before completion
      const gates = verification.map((e) => e.payload.gate);
      expect(gates).toContain(KIT_JOURNAL_GATE);
      // completion fired exactly once, AFTER the journal gate was observed
      const types = events.map((e) => e.type);
      expect(types.filter((t) => t === "mission.completed")).toHaveLength(1);
      expect(types.indexOf("mission.completed")).toBeGreaterThan(types.lastIndexOf("commander.decision.rejected"));
      // and the journal verdict carries the raw-output evidence (INV-10)
      const journalVerdict = verification.find((e) => e.payload.gate === KIT_JOURNAL_GATE);
      expect(journalVerdict?.evidenceRefs.length).toBeGreaterThan(0);
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("journal tamper fixture → mission aborted + escalation event (THREAT-MODEL T8)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit({ journal: { exitCode: 1, stderr: "hash chain violated at event 4" } });
      const { roles } = scriptedRoles([decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] })]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);

      const outcome = await coordinator.run(kitIntent());
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toContain("human escalation");

      const events = coordinator.journalEvents();
      // the escalation verdict is journaled — the journal IS the incident record
      const escalated = events.find((e) => e.type === "mission.verification" && e.payload.escalate !== undefined);
      expect(escalated?.payload.escalate).toContain("THREAT-MODEL T8");
      expect(events[events.length - 1].type).toBe("mission.aborted");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("requireKitWorkflow without a Kit binding aborts ungated (SPEC §10.5)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit();
      const { roles } = scriptedRoles([]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);
      const intent = { ...kitIntent(), kitBinding: undefined };
      const outcome = await coordinator.run(intent);
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toContain("no Kit feature/fix binding");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("requireKitWorkflow + binding but Kit unavailable → aborted, never ungated (SPEC §10.5 row 1)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit({ available: false });
      const { roles } = scriptedRoles([]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);
      const outcome = await coordinator.run(kitIntent());
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toContain("external-unavailable");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("bound but optional (no requireKitWorkflow) + Kit missing → degraded, not aborted; standard gates apply", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const supervised = resolveMissionPolicy();
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit({ available: false });
      const { roles } = scriptedRoles([
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const outcome = await coordinator.run(kitIntent()); // binding present, policy does not require
      // degraded overlay forces re-observation (the tracker observes twice before
      // the productive turns), but the mission is NOT aborted — the standard
      // verification gates still apply (the degraded mission cannot complete
      // until the fresh tracker report clears the overlay)
      expect(outcome.outcome).not.toBe("aborted");
      expect(kit.calls.length).toBe(0); // the missing Kit was never invoked
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("bound but optional + Kit missing never completes: complete needs a Kit journal-verify (D5)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const policy = resolveMissionPolicy({
        overrides: { budget: { maxChildren: 16 }, delegationPolicy: { maxTotalChildren: 16 } },
      });
      if (!policy.ok || !policy.policy) throw new Error("policy refused");
      const kit = stubKit({ available: false });
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "implement TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_verify", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_complete", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, policy.policy);
      const outcome = await coordinator.run(kitIntent()); // binding present, policy does not require
      expect(outcome.outcome).toBe("failed");
      expect(outcome.summary).toContain("no passed Kit journal-verify");
      expect(kit.calls.length).toBe(0);
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("delegate → the Kit's required phase advances through the adapter (never an LLM)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit({
        nextQueue: [
          { requiredAction: "red", taskId: "TASK-001", phase: "red" }, // before the worker's test exists
          { requiredAction: "run.completed" }, // after the red was recorded + gates run
        ],
        phases: { "red:TASK-001": { exitCode: 0, observed: "failed" } },
      });
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "write the failing test for TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);

      const outcome = await coordinator.run(kitIntent());
      expect(outcome.outcome).toBe("completed");
      // the coordinator (not the worker, not the commander) advanced RED
      expect(kit.calls.map((c) => c.op)).toContain("feature-phase");
      const phaseCall = kit.calls.find((c) => c.op === "feature-phase") as { phase?: string; taskId?: string };
      expect(phaseCall?.phase).toBe("red");
      expect(phaseCall?.taskId).toBe("TASK-001");
      // the observed failing verification is persisted as a verification-evidence artifact
      const missionDir = join(missionsDir, coordinator.missionId);
      const artifacts = readdirSync(join(missionDir, "artifacts"));
      const redRaw = artifacts
        .map(
          (f) => JSON.parse(readFileSync(join(missionDir, "artifacts", f), "utf8")) as { payload?: { gate?: string } },
        )
        .find((a) => a.payload?.gate === "red:TASK-001");
      expect(redRaw).toBeDefined();
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("a kit/plan mismatch is fed back to the Commander as a coordination failure", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const kit = stubKit({
        nextQueue: [{ requiredAction: "red", taskId: "TASK-009", phase: "red" }], // NOT in the plan
      });
      const { roles, seen } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "work on something else", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);
      // the plan does not contain TASK-009 → the mismatch must reach the next decide
      const outcome = await coordinator.run(kitIntent());
      expect(outcome.outcome).not.toBe("completed"); // misaligned work cannot complete
      const rejections = seen.filter((s) => s.lastRejection !== undefined);
      expect(rejections.length).toBeGreaterThan(0);
      expect(
        rejections.some(
          (s) =>
            (s.lastRejection?.reason ?? "").includes("kit alignment") ||
            (s.lastRejection?.reason ?? "").includes("kit phase"),
        ),
      ).toBe(true);
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("non-Kit missions are untouched by the adapter (SPEC §10.5 last row)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-kit-e2e-"));
    try {
      const supervised = resolveMissionPolicy();
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit({ available: false }); // even a missing kit must not matter
      // TK-04: a mission completes only from verifying, so the work is delegated first
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "implement TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const intent: MissionIntent = {
        goal: MULTI_STEP_GOAL,
        successCriteria: [],
        constraints: [],
        submittedBy: "user",
      }; // no binding, supervised policy
      const outcome = await coordinator.run(intent);
      expect(outcome.outcome).toBe("completed");
      expect(kit.calls.length).toBe(0); // the adapter was never touched
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });
});

// ── TK-04: completion bypasses closed at the coordinator ────────────────────

describe("TK-04 — Kit-bound missions cannot complete around the Kit", () => {
  const SINGLE_STEP_GOAL = "what does this error mean";

  it("a Kit-bound mission whose goal scores single-step still runs the Kit workflow (no single-agent fallback)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
    try {
      const supervised = resolveMissionPolicy();
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit();
      const { roles } = scriptedRoles([decision({ decisionId: "cd_a1", action: "abort", rationale: "stop here" })]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const outcome = await coordinator.run({ ...kitIntent(), goal: SINGLE_STEP_GOAL });
      expect(outcome.state).not.toBe("single_agent");
      const types = coordinator.journalEvents().map((e) => e.type);
      expect(types).not.toContain("mission.single_agent_fallback");
      expect(types).toContain("mission.activated");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("requireKitWorkflow with a single-step goal and no binding aborts instead of falling back", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
    try {
      const kit = stubKit();
      const { roles } = scriptedRoles([]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);
      const outcome = await coordinator.run({ ...kitIntent(), goal: SINGLE_STEP_GOAL, kitBinding: undefined });
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toContain("no Kit feature/fix binding");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("a non-Kit single-step goal keeps the single-agent fallback (INV-13)", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
    try {
      const supervised = resolveMissionPolicy();
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit();
      const { roles } = scriptedRoles([]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const outcome = await coordinator.run({
        goal: SINGLE_STEP_GOAL,
        successCriteria: [],
        constraints: [],
        submittedBy: "user",
      });
      expect(outcome.state).toBe("single_agent");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("an accepted complete outside verifying fails; it never reads as completed", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
    try {
      const supervised = resolveMissionPolicy();
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit();
      // verify then complete with nothing delegated: the lifecycle is in planning, not verifying
      const { roles } = scriptedRoles([
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const outcome = await coordinator.run({
        goal: MULTI_STEP_GOAL,
        successCriteria: [],
        constraints: [],
        submittedBy: "user",
      });
      expect(outcome.outcome).toBe("failed");
      expect(outcome.state).not.toBe("completed");
      expect(outcome.summary).toContain("not verifying");
      expect(coordinator.journalEvents().map((e) => e.type)).not.toContain("mission.completed");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("a second delegation after verification returns through planning, so the mission really completes", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
    try {
      const supervised = resolveMissionPolicy({
        overrides: { budget: { maxChildren: 16 }, delegationPolicy: { maxTotalChildren: 16 } },
      });
      if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
      const kit = stubKit();
      const delegate = (id: string) =>
        decision({
          decisionId: id,
          action: "delegate",
          delegation: { goal: "work on TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        });
      const { roles } = scriptedRoles([
        delegate("cd_d1"),
        delegate("cd_d2"),
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
      const outcome = await coordinator.run({
        goal: MULTI_STEP_GOAL,
        successCriteria: [],
        constraints: [],
        submittedBy: "user",
      });
      expect(outcome.outcome).toBe("completed");
      expect(outcome.state).toBe("completed");
      const path = coordinator.audit().transitions.map((t) => t.to);
      expect(path).not.toContain("failed");
      const firstVerifying = path.indexOf("verifying");
      expect(path.slice(firstVerifying + 1, firstVerifying + 3)).toEqual(["planning", "executing"]);
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  for (const kitBound of [false, true]) {
    it(`evidence from before the last delegation cannot complete the mission (${kitBound ? "Kit-bound" : "not Kit-bound"})`, async () => {
      const missionsDir = mkdtempSync(join(tmpdir(), "nexum-tk04-"));
      try {
        const supervised = resolveMissionPolicy({
          overrides: { budget: { maxChildren: 16 }, delegationPolicy: { maxTotalChildren: 16 } },
        });
        if (!supervised.ok || !supervised.policy) throw new Error("supervised policy refused");
        const kit = stubKit();
        const delegate = (id: string) =>
          decision({
            decisionId: id,
            action: "delegate",
            delegation: { goal: "work on TASK-001", requiredCapabilities: ["code-edit"] },
            taskIds: ["TASK-001"],
          });
        // delegate, verify (passes), delegate again (unverified work), complete
        const { roles } = scriptedRoles([
          delegate("cd_d1"),
          decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
          delegate("cd_d2"),
          decision({ decisionId: "cd_c1", action: "complete" }),
        ]);
        const coordinator = kitCoordinator(missionsDir, roles, kit, supervised.policy);
        const intent: MissionIntent = kitBound
          ? kitIntent()
          : { goal: MULTI_STEP_GOAL, successCriteria: [], constraints: [], submittedBy: "user" };
        const outcome = await coordinator.run(intent);
        expect(outcome.outcome).not.toBe("completed");
        expect(outcome.state).not.toBe("completed");
        const events = coordinator.journalEvents();
        expect(events.map((e) => e.type)).not.toContain("mission.completed");
        expect(coordinator.audit().transitions.map((t) => t.to)).not.toContain("completed");
      } finally {
        rmSync(missionsDir, { recursive: true, force: true });
      }
    });
  }
});

// ── NX-C: complete asks the Kit again and compares ──────────────────────────

describe("NX-C — complete re-checks the Kit's verdict against what verify accepted", () => {
  async function runToComplete(atComplete: StubJournal) {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-nxc-"));
    try {
      const kit = stubKit({ journalQueue: [{ exitCode: 0 }, atComplete] });
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "implement TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const coordinator = kitCoordinator(missionsDir, roles, kit);
      const outcome = await coordinator.run(kitIntent());
      return { outcome, kit, events: coordinator.journalEvents().map((e) => e.type) };
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  }

  for (const { label, verdict, reason } of [
    {
      label: "a code change since verify",
      verdict: completionVerdict({ codeStateHash: `sha256:${"9".repeat(64)}` }),
      reason: "stale_evidence_after_code_change",
    },
    {
      label: "a changed criteria hash",
      verdict: completionVerdict({ acceptanceCriteriaHash: "9".repeat(64) }),
      reason: "acceptance_criteria_tampered",
    },
    {
      label: "a changed evidence ledger",
      verdict: completionVerdict({ evidenceLedgerHash: "9".repeat(64) }),
      reason: "evidence_reused_or_missing",
    },
    {
      // Its hashes are the empty-input digest, which must not read as tampered criteria.
      label: "a verdict that went back to pending",
      verdict: refusedVerdict("pending", "tasks not completed: TASK-002"),
      reason: "tasks not completed: TASK-002",
    },
  ]) {
    it(`complete: ${label} refuses`, async () => {
      const { outcome, events } = await runToComplete({ exitCode: 0, verdict });
      expect(outcome.outcome).toBe("failed");
      expect(outcome.state).toBe("failed");
      expect(outcome.summary).toContain(reason);
      expect(events).not.toContain("mission.completed");
    });
  }

  it("complete: a stale code state names the .nexum/ git-ignore requirement", async () => {
    const verdict = completionVerdict({ codeStateHash: `sha256:${"9".repeat(64)}` });
    const { outcome } = await runToComplete({ exitCode: 0, verdict });
    expect(outcome.summary).toContain("git-ignore .nexum/");
  });

  it("complete: a chain violation since verify aborts with the T8 escalation", async () => {
    const { outcome, events } = await runToComplete({ exitCode: 1, stderr: "hash chain violated at event 4" });
    expect(outcome.outcome).toBe("aborted");
    expect(outcome.summary).toContain("human escalation");
    expect(events[events.length - 1]).toBe("mission.aborted");
  });

  it("complete: the run.completed offer that kit next records during verify does not refuse completion", async () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-nxc-"));
    try {
      const kit = stubKit({ nextRecordsOffers: true, nextQueue: [nextAction({ requiredAction: "task.red" })] });
      const { roles } = scriptedRoles([
        decision({
          decisionId: "cd_d1",
          action: "delegate",
          delegation: { goal: "implement TASK-001", requiredCapabilities: ["code-edit"] },
          taskIds: ["TASK-001"],
        }),
        decision({ decisionId: "cd_v1", action: "verify", taskIds: ["TASK-001"] }),
        decision({ decisionId: "cd_c1", action: "complete" }),
      ]);
      const outcome = await kitCoordinator(missionsDir, roles, kit).run(kitIntent());
      expect(outcome.summary).not.toContain("evidence_reused_or_missing");
      expect(outcome.outcome).toBe("completed");
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  });

  it("complete: approved on both sides completes, and the Kit was asked twice", async () => {
    const { outcome, kit } = await runToComplete({ exitCode: 0 });
    expect(outcome.outcome).toBe("completed");
    expect(kit.calls.filter((c) => c.op === "journal-verify")).toHaveLength(2);
  });
});

// ── Route gate: governed goals need a Kit binding before the mission starts ─

describe("begin() route gate — unbound goals are classified by the Kit first", () => {
  const FIX_GOAL = "fix the login error";

  function supervised(): MissionPolicy {
    const res = resolveMissionPolicy();
    if (!res.ok || !res.policy) throw new Error("supervised policy refused");
    return res.policy;
  }

  async function withCoordinator(
    kit: StubKit,
    drive: (coordinator: MissionCoordinator) => Promise<void>,
    pol: MissionPolicy = supervised(),
  ): Promise<void> {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-route-gate-"));
    try {
      await drive(kitCoordinator(missionsDir, scriptedRoles([]).roles, kit, pol));
    } finally {
      rmSync(missionsDir, { recursive: true, force: true });
    }
  }

  function unbound(goal: string): MissionIntent {
    return { goal, successCriteria: [], constraints: [], submittedBy: "user" };
  }

  for (const [kind, goal] of [
    ["fix", FIX_GOAL],
    ["feature", MULTI_STEP_GOAL],
  ] as const) {
    it(`refuses an unbound goal the Kit routes as a governed ${kind}`, async () => {
      const kit = stubKit({ workRoute: { parsed: { schemaVersion: 1, governedRun: kind } } });
      await withCoordinator(kit, async (coordinator) => {
        const outcome = await coordinator.begin(unbound(goal));
        expect(outcome.outcome).toBe("aborted");
        expect(outcome.state).toBe("aborted");
        expect(outcome.summary).toContain(`kit ${kind} <ID> start`);
        expect(outcome.summary).toContain(`--kit ${kind}:<ID>`);
        expect(kit.calls).toEqual([{ op: "work-route", goal }]);
        const types = coordinator.journalEvents().map((e) => e.type);
        expect(types).not.toContain("mission.single_agent_fallback");
        expect(types[types.length - 1]).toBe("mission.aborted");
      });
    });
  }

  it("keeps the single-agent fallback when the route is not governed", async () => {
    const kit = stubKit();
    await withCoordinator(kit, async (coordinator) => {
      expect((await coordinator.begin(unbound(FIX_GOAL))).state).toBe("single_agent");
      expect(kit.calls).toEqual([{ op: "work-route", goal: FIX_GOAL }]);
    });
  });

  it("proceeds for an unbound goal when the Kit is unavailable", async () => {
    const kit = stubKit({ available: false });
    await withCoordinator(kit, async (coordinator) => {
      expect((await coordinator.begin(unbound(FIX_GOAL))).state).toBe("single_agent");
      expect(kit.calls).toEqual([]);
    });
  });

  for (const { label, stdout, exitCode } of [
    { label: "a non-zero exit", stdout: "", exitCode: 1 },
    { label: "non-JSON output", stdout: "Work kinds: fix", exitCode: 0 },
    { label: "schemaVersion 2", stdout: '{"schemaVersion":2,"governedRun":null}', exitCode: 0 },
    { label: "a missing governedRun", stdout: '{"schemaVersion":1}', exitCode: 0 },
  ]) {
    it(`refuses when the available Kit answers with ${label}`, async () => {
      // Only the failing exit carries stderr, so the exit-0 cases show the parse reason itself.
      const stderr = exitCode === 0 ? "" : "x".repeat(10_000);
      const runner: KitCommandRunner = async () => ({ stdout, stderr, exitCode });
      const adapter = new SdlcKitAdapter({ cwd: "/repo", runner, resolveCli: () => "/mock/kit" });
      const port: KitPort = {
        available: () => adapter.available(),
        execute: (command) => adapter.execute(command as SdlcKitCommand),
      };
      await withCoordinator({ port, calls: [] }, async (coordinator) => {
        const outcome = await coordinator.begin(unbound(FIX_GOAL));
        expect(outcome.outcome).toBe("aborted");
        expect(outcome.summary).toMatch(/^kit work route failed: /);
        expect(outcome.summary).not.toContain("Kit CLI unavailable");
        if (exitCode === 0) expect(outcome.summary).toContain("not a valid work route");
        expect(coordinator.journalEvents().map((e) => e.type)).toContain("mission.aborted");
      });
    });
  }

  it("refuses when the Kit port throws instead of answering", async () => {
    const port: KitPort = {
      available: () => true,
      execute: async () => {
        throw new Error("port exploded");
      },
    };
    await withCoordinator({ port, calls: [] }, async (coordinator) => {
      const outcome = await coordinator.begin(unbound(FIX_GOAL));
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toBe("kit work route failed: port exploded");
    });
  });

  it("re-runs the route gate when a mission is resumed from triaging", async () => {
    const kit = stubKit({ workRoute: { parsed: { schemaVersion: 1, governedRun: "fix" } } });
    await withCoordinator(kit, async (coordinator) => {
      // A bound begin is never routed; its checkpoint, set back to triaging, stands in for an interrupted gate.
      const begun = await coordinator.begin(kitIntent());
      const interrupted = { ...begun.checkpoint, state: "triaging" as const };
      const outcome = await coordinator.run(unbound(FIX_GOAL), interrupted);
      expect(outcome.outcome).toBe("aborted");
      expect(outcome.summary).toContain("kit fix <ID> start");
      expect(kit.calls).toEqual([{ op: "work-route", goal: FIX_GOAL }]);
    });
  });

  it("refuses requireKitWorkflow without a binding in begin(), without routing", async () => {
    const kit = stubKit();
    await withCoordinator(
      kit,
      async (coordinator) => {
        const outcome = await coordinator.begin(unbound(FIX_GOAL));
        expect(outcome.outcome).toBe("aborted");
        expect(outcome.summary).toContain("no Kit feature/fix binding");
        expect(kit.calls).toEqual([]);
      },
      kitPolicy(),
    );
  });

  it("refuses a resumed requireKitWorkflow mission without a binding", async () => {
    await withCoordinator(
      stubKit(),
      async (coordinator) => {
        const begun = await coordinator.begin(kitIntent());
        const outcome = await coordinator.run(unbound(FIX_GOAL), begun.checkpoint);
        expect(outcome.outcome).toBe("aborted");
        expect(outcome.summary).toContain("no Kit feature/fix binding");
      },
      kitPolicy(),
    );
  });

  it("run() returns the begin refusal without entering the loop", async () => {
    const kit = stubKit({ workRoute: { parsed: { schemaVersion: 1, governedRun: "feature" } } });
    await withCoordinator(kit, async (coordinator) => {
      expect((await coordinator.run(unbound(MULTI_STEP_GOAL))).outcome).toBe("aborted");
      expect(kit.calls.map((c) => c.op)).toEqual(["work-route"]);
      expect(coordinator.journalEvents().map((e) => e.type)).not.toContain("tracker.report");
    });
  });

  it("a bound mission is never routed", async () => {
    const kit = stubKit({ workRoute: { parsed: { schemaVersion: 1, governedRun: "feature" } } });
    await withCoordinator(kit, async (coordinator) => {
      expect((await coordinator.begin(kitIntent())).state).toBe("observing");
      expect(kit.calls).toEqual([]);
    });
  });
});
