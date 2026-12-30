/**
 * Resume continues the same mission: what it already spent still counts, and it
 * runs under the autonomy profile it was started with.
 */

import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMissionCli } from "../../src/cli/mission-cli.js";
import { findWorkspaceRoot, workspaceStateDir } from "../../src/platform/paths.js";
import { MissionBudgetLedger } from "../../src/orchestration/mission/mission-budget.js";
import { MissionCheckpointStore, MissionLifecycle } from "../../src/orchestration/mission/mission-lifecycle.js";
import { profileDefaults, type MissionPolicy } from "../../src/orchestration/mission/mission-policy.js";

function fakeClock(): { now: () => number; advance: (ms: number) => void } {
  let t = 0;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** A mission that has spent part of its envelope, checkpointed mid-run. */
function spentMission(missionsDir: string, policy: MissionPolicy) {
  const clock = fakeClock();
  const ledger = new MissionBudgetLedger(policy, { now: clock.now });
  const lifecycle = MissionLifecycle.begin({ missionId: "ms_spent", policy, ledger, missionsDir, now: clock.now });
  lifecycle.transition("triaging", "complexity gate: multi-step");
  clock.advance(90_000);
  ledger.recordModelCall({ promptTokens: 40, completionTokens: 10 });
  ledger.recordToolCall();
  ledger.recordChild();
  ledger.requestReplan("t1");
  return { checkpoint: lifecycle.checkpoint(), spent: ledger.snapshot() };
}

describe("mission resume keeps what was already spent", () => {
  const policy = profileDefaults("supervised");

  it("restores wall clock, calls, tokens, children and replans into the new ledger", () => {
    const missionsDir = mkdtempSync(join(tmpdir(), "nexum-resume-budget-"));
    const { checkpoint, spent } = spentMission(missionsDir, policy);
    const clock = fakeClock();
    const ledger = new MissionBudgetLedger(policy, { now: clock.now });

    const resumed = MissionLifecycle.resume(checkpoint, { missionId: "ms_spent", policy, ledger, missionsDir });

    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(ledger.snapshot()).toEqual(spent);
    expect(resumed.lifecycle.record.replanCount).toBe(1);
    clock.advance(1_000);
    expect(ledger.snapshot().wallClockMsUsed).toBe(spent.wallClockMsUsed + 1_000);
  });
});

describe("nexum mission resume keeps the mission's profile", () => {
  const previous = process.env.NEXUM_MISSION_AUTONOMY;
  let cwd: string;
  let missionsDir: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "nexum-resume-cli-"));
    missionsDir = join(workspaceStateDir(findWorkspaceRoot(cwd)), "missions");
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    spentMission(missionsDir, profileDefaults("controlled-autonomous"));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (previous === undefined) delete process.env.NEXUM_MISSION_AUTONOMY;
    else process.env.NEXUM_MISSION_AUTONOMY = previous;
  });

  const saved = () => new MissionCheckpointStore(join(missionsDir, "ms_spent")).load();

  it("refuses to resume a wider profile that this deployment no longer enables", async () => {
    delete process.env.NEXUM_MISSION_AUTONOMY;

    expect(await runMissionCli(["resume", "ms_spent"], { cwd })).toBe(1);
  });

  it("resumes under the same profile when it is still enabled, without resetting the budget", async () => {
    process.env.NEXUM_MISSION_AUTONOMY = "controlled";

    expect(await runMissionCli(["resume", "ms_spent"], { cwd })).toBe(0);
    expect(saved()).toMatchObject({
      profile: "controlled-autonomous",
      budgetConsumed: { modelCalls: 1, toolCalls: 1, totalTokens: 50, children: 1, replans: 1 },
    });
  });

  it("cancelling keeps the record of what was spent and the profile", async () => {
    process.env.NEXUM_MISSION_AUTONOMY = "controlled";

    expect(await runMissionCli(["cancel", "ms_spent"], { cwd })).toBe(0);
    expect(saved()).toMatchObject({
      profile: "controlled-autonomous",
      budgetConsumed: { modelCalls: 1, toolCalls: 1, totalTokens: 50, children: 1, replans: 1 },
    });
  });
});
