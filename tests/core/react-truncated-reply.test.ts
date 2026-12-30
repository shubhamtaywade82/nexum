import { testOnlyAllowAll } from "../support/policy.js";
import { ToolCatalog } from "../../src/tools/gateway/tool-catalog.js";
import { DefaultToolGateway } from "../../src/tools/gateway/tool-gateway.js";
import { ModelCapabilityRegistry } from "../../src/models/profiles/model-capability-registry.js";
import { createExecutionContext } from "../../src/runtime/context/execution-context.js";
import { DefaultAgentRuntime, devAgentDescriptor } from "../../src/runtime/agent/agent-runtime.js";
import type { ModelGateway } from "../../src/models/gateway/model-gateway.js";
import type { ExecutionRequest, ExecutionContext } from "../../src/core/types.js";

interface Reply {
  content: string;
  done_reason: "stop" | "length";
}

function scriptedModel(script: Reply[]): { gateway: ModelGateway; calls: () => number } {
  let calls = 0;
  const gateway: ModelGateway = {
    async route() {
      const reply = script[Math.min(calls, script.length - 1)];
      calls += 1;
      return {
        message: { role: "assistant", content: reply.content },
        done: true,
        done_reason: reply.done_reason,
      };
    },
    async routeToModel(_model, _tier, messages, opts) {
      return this.route("tools", messages, opts);
    },
    profiles: () => new ModelCapabilityRegistry(),
  };
  return { gateway, calls: () => calls };
}

async function run(script: Reply[], maxToolTurns?: number) {
  const model = scriptedModel(script);
  const runtime = new DefaultAgentRuntime();
  runtime.agents.register(devAgentDescriptor());
  const request: ExecutionRequest = {
    agentId: "devagent",
    task: { goal: "explain", input: "explain" },
  };
  const toolGateway = new DefaultToolGateway({ policyEngine: testOnlyAllowAll(), catalog: new ToolCatalog() });
  const ctx = createExecutionContext(request, { modelGateway: model.gateway, toolGateway }) as ExecutionContext;
  const result = await runtime.execute(request, ctx, maxToolTurns !== undefined ? { maxToolTurns } : undefined);
  return { result, ctx, calls: model.calls };
}

describe("ReActStrategy: a reply cut off at the length limit", () => {
  it("is not the final answer: the loop asks for the rest and joins the parts", async () => {
    const { result, ctx, calls } = await run([
      { content: "The first half, ", done_reason: "length" },
      { content: "and the second half.", done_reason: "stop" },
    ]);

    expect(calls()).toBe(2);
    expect(result.output).toBe("The first half, and the second half.");
    expect(result.metadata?.terminal).toBe("answered");
    const notes = ctx.context.messages().filter((m) => m.role === "system" && m.content.includes("cut off"));
    expect(notes).toHaveLength(1);
  });

  it("is reported as turn_budget, not answered, when no turns are left", async () => {
    const { result } = await run([{ content: "Still going", done_reason: "length" }], 2);

    expect(result.metadata?.terminal).toBe("turn_budget");
    expect(result.output).toBe("Still goingStill going");
  });

  it("keeps every cut-off piece when the continuation comes back empty and turns run out", async () => {
    const { result } = await run(
      [
        { content: "one, ", done_reason: "length" },
        { content: "two", done_reason: "length" },
        { content: "", done_reason: "stop" },
      ],
      3,
    );

    expect(result.metadata?.terminal).toBe("turn_budget");
    expect(result.output).toBe("one, two");
  });
});
