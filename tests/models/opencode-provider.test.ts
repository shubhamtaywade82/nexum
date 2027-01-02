import { jest } from "@jest/globals";
import { OpenCodeGoProvider } from "../../src/models/adapters/opencode-provider.js";
import { ProviderError, RateLimitError } from "../../src/models/adapters/provider.js";
import { ModelStack } from "../../src/cli/services/model-stack.js";
import type { CliConfig } from "../../src/cli/config.js";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function sseResponse(events: unknown[]): Response {
  const payload = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(payload, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

const GO_MODELS = {
  object: "list",
  data: [
    {
      id: "paid-model",
      type: "chat",
      go: { monthly_usage: 10 },
      api: { "chat-completions": { base_url: "https://opencode.ai/inference/go/openai/v1" } },
      capabilities: { tools: { supported: true } },
    },
    {
      id: "beam-contributor-free",
      type: "chat",
      go: { monthly_usage: null },
      api: { "chat-completions": { base_url: "https://opencode.ai/inference/go/openai/v1" } },
      capabilities: { tools: { supported: true } },
    },
  ],
};

describe("OpenCodeGoProvider", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("should throw ProviderError when apiKeys is empty", () => {
    expect(() => new OpenCodeGoProvider({ apiKeys: ["", "  "] })).toThrow(ProviderError);
  });

  it("should return OpenAI-style model list from availableModels", async () => {
    globalThis.fetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      return jsonResponse({
        data: [{ id: "zen-free", type: "chat", cost: { text: { input: { price: 0 }, output: { price: 0 } } } }],
      });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({ apiKeys: ["sk-test-1"] });
    const list = await provider.availableModels();
    expect(list.data.map((m) => m.id)).toEqual(["beam-contributor-free", "zen-free", "paid-model"]);
  });

  it("should route auto-free to Go unlimited free models and return Nexum ChatResponse with usage", async () => {
    let seenModel = "";
    let seenSession = "";
    globalThis.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      if (url.includes("/chat/completions")) {
        const headers = new Headers(init?.headers);
        seenSession = headers.get("x-opencode-session") ?? "";
        const body = JSON.parse(String(init?.body)) as { model: string };
        seenModel = body.model;
        return jsonResponse({
          id: "cmpl-1",
          model: body.model,
          choices: [
            {
              message: {
                role: "assistant",
                content: "hello",
                tool_calls: [
                  { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 5 },
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({
      apiKeys: ["sk-test-1"],
      defaultModel: "auto",
      routingMode: "auto-free",
    });

    const resp = await provider.chat([{ role: "user", content: "hi" }]);
    expect(seenModel).toBe("beam-contributor-free");
    expect(seenSession).toMatch(/^ses_/);
    expect(resp.message.content).toBe("hello");
    expect(resp.message.tool_calls).toEqual([
      { id: "call_1", function: { name: "read_file", arguments: { path: "a.ts" } } },
    ]);
    expect(resp.prompt_eval_count).toBe(12);
    expect(resp.eval_count).toBe(5);
    expect(resp.routedTier).toBe("cloud");
    expect(resp.routedModel).toBe("beam-contributor-free");
  });

  it("should disable a bad key on 401 and fail over to the second key", async () => {
    const auths: string[] = [];
    globalThis.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      if (url.includes("/chat/completions")) {
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        auths.push(auth);
        if (auth.includes("bad-key")) return jsonResponse({ error: { message: "invalid api key" } }, 401);
        return jsonResponse({
          id: "cmpl-2",
          model: "beam-contributor-free",
          choices: [{ message: { role: "assistant", content: "ok" } }],
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({
      apiKeys: ["bad-key", "good-key"],
      defaultModel: "auto",
      routingMode: "auto-free",
    });

    const resp = await provider.chat([{ role: "user", content: "ping" }]);
    expect(resp.message.content).toBe("ok");
    expect(auths).toEqual(["Bearer bad-key", "Bearer good-key"]);
    expect(provider.poolStatus().find((s) => s.id === "key1")?.disabled).toBe(true);
  });

  it("should surface RateLimitError when all keys are rate limited", async () => {
    globalThis.fetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      if (url.includes("/chat/completions")) {
        return jsonResponse({ error: { message: "rate limited" } }, 429, { "retry-after": "1" });
      }
      return jsonResponse({ data: [] });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({
      apiKeys: ["key-a"],
      defaultModel: "auto",
      routingMode: "auto-free",
    });

    await expect(provider.chat([{ role: "user", content: "hi" }])).rejects.toThrow(RateLimitError);
  });

  it("should emit streaming chunks and assemble streamed tool calls", async () => {
    globalThis.fetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      if (url.includes("/chat/completions")) {
        return sseResponse([
          { choices: [{ delta: { reasoning_content: "think" } }] },
          { choices: [{ delta: { content: "hel" } }] },
          { choices: [{ delta: { content: "lo" } }] },
          {
            choices: [
              { delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "ls", arguments: '{"dir":' } }] } },
            ],
          },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"."}' } }] } }] },
        ]);
      }
      return jsonResponse({ data: [] });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({
      apiKeys: ["sk-test-1"],
      defaultModel: "auto",
      routingMode: "auto-free",
    });

    const chunks: string[] = [];
    const thinking: string[] = [];
    const resp = await provider.chat([{ role: "user", content: "hi" }], {
      stream: true,
      onChunk: (c) => {
        if (c.message.content) chunks.push(c.message.content);
        if (c.message.thinking) thinking.push(c.message.thinking);
      },
    });

    expect(chunks.join("")).toBe("hello");
    expect(thinking.join("")).toBe("think");
    expect(resp.message.content).toBe("hello");
    expect(resp.message.thinking).toBe("think");
    expect(resp.message.tool_calls).toEqual([{ id: "t1", function: { name: "ls", arguments: { dir: "." } } }]);
    expect(resp.done).toBe(true);
  });

  it("should match tool results without tool_call_id to prior assistant tool calls", async () => {
    let sentMessages: Array<Record<string, unknown>> = [];
    globalThis.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/go/v1/models")) return jsonResponse(GO_MODELS);
      if (url.includes("/chat/completions")) {
        sentMessages = (JSON.parse(String(init?.body)) as { messages: Array<Record<string, unknown>> }).messages;
        return jsonResponse({
          id: "cmpl-3",
          model: "beam-contributor-free",
          choices: [{ message: { role: "assistant", content: "done" } }],
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof globalThis.fetch;

    const provider = new OpenCodeGoProvider({ apiKeys: ["sk-test-1"], defaultModel: "beam-contributor-free" });
    await provider.chat([
      { role: "user", content: "run" },
      { role: "assistant", content: "", tool_calls: [{ function: { name: "echo", arguments: { x: 1 } } }] },
      { role: "tool", content: "1" },
    ]);

    expect(sentMessages[1].tool_calls).toEqual([
      { id: "call_0", type: "function", function: { name: "echo", arguments: '{"x":1}' } },
    ]);
    expect(sentMessages[2]).toEqual({ role: "tool", tool_call_id: "call_0", content: "1" });
  });

  it("should wire OpenCodeGoProvider in ModelStack without Ollama availability checks", () => {
    const cfg: CliConfig = {
      model: "auto",
      workspaceRoot: process.cwd(),
      tier: "cloud",
      activeProvider: "opencode",
      opencode: {
        apiKeys: ["sk-test-1"],
        baseUrl: "https://opencode.ai/inference/go",
        freeCatalogUrl: "https://opencode.ai/inference/v1/models",
        defaultModel: "auto",
        routingMode: "auto-free",
        useFreeModels: true,
        models: [],
        userAgent: "nexum/test",
        cooldownMs: 60_000,
      },
      apiKeys: ["ollama-key"],
      enableAvailabilityCheck: true,
      workspaceTrust: { status: "trusted", trusted: true, withheldKeys: [], skippedEnvFiles: [] },
    };

    const stack = new ModelStack(cfg, () => undefined, { spendGuard: null });
    expect(stack.provider).toBeInstanceOf(OpenCodeGoProvider);
    expect(stack.availabilityChecker).toBeUndefined();
    expect(stack.keyManager).toBeUndefined();
    expect(stack.currentModel).toBe("auto");
    expect(stack.currentTier).toBe("cloud");
  });
});
