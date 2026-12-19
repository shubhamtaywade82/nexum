/**
 * A run whose live fan-out fails still ends as completed: the event and the status
 * are persisted first, and live delivery is best-effort. A failed publish that
 * re-entered the failure path would overwrite a completed run with 'failed'.
 */
import { describe, it, expect, afterEach, jest } from "@jest/globals";
import { startRun, type RunServices } from "../../src/host/run-starter.js";
import { followRun } from "../../src/host/follow-run.js";
import { RunEventBridge } from "../../src/host/event-bridge.js";
import { CreateRunRequestSchema } from "../../src/protocol/types.js";
import type { Agent } from "../../src/cli/agent.js";

function fakeAgent(): Agent {
  return {
    on: () => undefined,
    startExecutionRun: () => "run-1",
    endExecutionRun: () => undefined,
    cancelExecutionRun: () => false,
    execution: { signal: undefined },
    conversation: { getMessages: () => [], presentationInstructions: "" },
    approvalMode: "ask",
    runUserMessage: async () => "the answer",
  } as unknown as Agent;
}

function services(publish: () => Promise<void>): {
  services: RunServices;
  runsComplete: jest.Mock;
  appended: string[];
} {
  const appended: string[] = [];
  const runsComplete = jest.fn(async () => undefined);
  const agent = fakeAgent();
  const bridge = new RunEventBridge(agent, {});
  const repos = {
    sessions: { touch: async () => undefined },
    messages: { append: async () => undefined },
    runs: {
      create: async (id: string, sessionId: string, goal: string) => ({ id, sessionId, goal, status: "running" }),
      complete: runsComplete,
    },
    events: {
      append: async (event: { type: string }) => {
        appended.push(event.type);
        return appended.length;
      },
    },
  };
  const registry = { getOrCreate: async () => ({ agent, bridge, lastUsedAt: Date.now() }) };
  return {
    services: {
      registry,
      repos,
      eventBus: { publish } as unknown as RunServices["eventBus"],
      runOwners: new Map(),
      activeRuns: new Set(),
      busySessions: new Set(),
    } as unknown as RunServices,
    runsComplete,
    appended,
  };
}

afterEach(() => jest.restoreAllMocks());

describe("a run during a Redis outage", () => {
  it("still ends completed when the live publish fails after the status is persisted", async () => {
    const outage = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    const {
      services: svc,
      runsComplete,
      appended,
    } = services(async () => {
      throw new Error("Redis publish timed out");
    });

    const started = await startRun(svc, "session-1", CreateRunRequestSchema.parse({ goal: "say hello" }));
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    await started.done;

    expect(runsComplete).toHaveBeenCalledTimes(1);
    expect(runsComplete.mock.calls[0][1]).toBe("completed");
    expect(appended).toContain("run.completed");
    expect(appended).not.toContain("run.failed");
    outage.mockRestore();
  });

  it("settles done and clears bookkeeping without rejecting when terminal event persistence fails", async () => {
    const stderr = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    const agent = fakeAgent();
    (agent as unknown as { runUserMessage: () => Promise<string> }).runUserMessage = async () => {
      throw new Error("aborted");
    };
    const bridge = new RunEventBridge(agent, {});
    const svc = {
      registry: { getOrCreate: async () => ({ agent, bridge, lastUsedAt: Date.now() }) },
      repos: {
        sessions: { touch: async () => undefined },
        messages: { append: async () => undefined },
        runs: {
          create: async (id: string, sessionId: string, goal: string) => ({ id, sessionId, goal, status: "running" }),
          complete: async () => undefined,
        },
        events: {
          append: async (event: { type: string }) => {
            if (event.type === "run.failed") {
              throw new Error('insert into "execution_events" violates foreign key constraint');
            }
            return 1;
          },
        },
      },
      eventBus: { publish: async () => undefined },
      runOwners: new Map<string, string>(),
      activeRuns: new Set<Promise<void>>(),
      busySessions: new Set<string>(),
    } as unknown as RunServices;

    const started = await startRun(svc, "session-fk", CreateRunRequestSchema.parse({ goal: "fail" }));
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    await expect(started.done).resolves.toBeUndefined();
    expect(svc.runOwners.size).toBe(0);
    expect(svc.busySessions.size).toBe(0);
    expect(svc.activeRuns.size).toBe(0);
    stderr.mockRestore();
  });

  it("stops followRun cleanly without unhandled rejections when watchdog sees missing run row or transient DB error", async () => {
    jest.useFakeTimers();
    try {
      const stderr = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
      let calls = 0;
      const events: string[] = [];
      const followPromise = followRun(
        {
          eventBus: { subscribe: async () => async () => undefined } as unknown as RunServices["eventBus"],
          repos: {
            events: { listByRun: async () => [] },
            runs: {
              get: async () => {
                calls++;
                if (calls === 1) throw new Error("pool temporarily closed");
                return null;
              },
            },
          } as unknown as RunServices["repos"],
        },
        "run-missing",
        (ev) => events.push(ev.type),
      );

      await jest.advanceTimersByTimeAsync(2_100);
      await jest.advanceTimersByTimeAsync(2_100);
      await expect(followPromise).resolves.toBeUndefined();
      expect(events).toEqual([]);
      stderr.mockRestore();
    } finally {
      jest.useRealTimers();
    }
  });
});
