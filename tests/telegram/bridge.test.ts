import { describe, expect, it } from "@jest/globals";
import { createTelegramBridge, type BridgeClient } from "../../src/telegram/bridge.js";
import type { TelegramUpdate } from "../../src/telegram/bot-api.js";
import { telegramConfigFromEnv } from "../../src/cli/telegram.js";
import type { NexumRunEvent, RunEventEnvelope } from "../../src/protocol/types.js";

const OWNER = 42;
const CHAT = -100777;
const RUN = "run-1234567890";

const message = (text: string, from = OWNER, chat = CHAT): TelegramUpdate => ({
  update_id: 1,
  message: { chat: { id: chat }, from: { id: from }, text },
});
const press = (data: string, from = OWNER): TelegramUpdate => ({
  update_id: 2,
  callback_query: { id: "q", from: { id: from }, data, message: { chat: { id: CHAT }, message_id: 77 } },
});

/** An event stream the test feeds; an Error item makes the current connection throw. */
function eventChannel() {
  const items: Array<RunEventEnvelope | Error> = [];
  let wake: () => void = () => {};
  let seq = 0;
  return {
    push(event: NexumRunEvent) {
      items.push({ seq: ++seq, runId: RUN, type: event.type, ts: 0, payload: event });
      wake();
    },
    drop() {
      items.push(new Error("socket closed"));
      wake();
    },
    async *iterate(): AsyncIterable<RunEventEnvelope> {
      for (;;) {
        while (items.length > 0) {
          const item = items.shift()!;
          if (item instanceof Error) throw item;
          yield item;
        }
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}

function harness() {
  const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
  const resolved: Array<{ interactionId: string; resolution: unknown }> = [];
  const streamAfter: Array<number | undefined> = [];
  const created: Array<{ sessionId: string; goal: string; opts: unknown }> = [];
  const cancelled: string[] = [];
  const events = eventChannel();
  let messageId = 100;
  const client: BridgeClient = {
    baseUrl: "http://127.0.0.1:3777",
    health: async () => ({ status: "ok" }),
    createSession: async () => ({ id: "session-abcdef", createdAt: 0 }),
    createRun: async (sessionId, goal, opts) => {
      created.push({ sessionId, goal, opts });
      return { id: RUN, sessionId, goal, status: "queued", startedAt: 0 };
    },
    cancelRun: async (runId) => (cancelled.push(runId), { cancelled: true }),
    resolveInteraction: async (_runId, interactionId, resolution) => {
      resolved.push({ interactionId, resolution });
      return { resolved: true, interactionId };
    },
    streamEvents: (_runId, opts) => (streamAfter.push(opts?.afterSeq), events.iterate()),
  };
  const bridge = createTelegramBridge(
    { chatId: String(CHAT), owners: new Set(["7", String(OWNER)]) },
    {
      client,
      call: async (method, body) => (sent.push({ method, body }), { ok: true, result: { message_id: messageId++ } }),
      reconnectDelayMs: 0,
      now: () => 0,
    },
  );
  const texts = (method = "sendMessage") => sent.filter((s) => s.method === method).map((s) => String(s.body.text));
  return { bridge, sent, texts, resolved, streamAfter, created, cancelled, events };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

const approvalRequired: NexumRunEvent = {
  type: "run.approval.required",
  runId: RUN,
  interactionId: "ia-1",
  title: "write_file src/a.ts",
  summary: "Writes 3 lines",
  ts: 0,
};

describe("Telegram bridge", () => {
  it("should stay silent for a non-owner or another chat", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("fix the build", 99));
    await h.bridge.handleUpdate(message("fix the build", OWNER, 555));
    expect(h.sent).toEqual([]);
    expect(h.created).toEqual([]);
  });

  it("should start an interactive run for a plain message and relay the final answer", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("review ollama-sdk"));
    expect(h.created).toEqual([
      { sessionId: "session-abcdef", goal: "review ollama-sdk", opts: { interactive: true } },
    ]);
    h.events.push({ type: "tool.started", runId: RUN, callId: "c1", name: "read_file", args: {}, ts: 0 });
    h.events.push({ type: "run.completed", runId: RUN, output: { format: "markdown", content: "All good." }, ts: 0 });
    await h.bridge.activeRun;
    expect(h.texts()).toEqual(["▶ Run run-1234 started.", "All good."]);
    expect(h.texts("editMessageText").at(-1)).toContain("✅ Done");
    expect(h.bridge.activeRun).toBeUndefined();
  });

  it("should refuse a second task while a run is active", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("task one"));
    await h.bridge.handleUpdate(message("task two"));
    expect(h.created).toHaveLength(1);
    expect(h.texts().at(-1)).toMatch(/^Busy with run run-1234/);
  });

  it("should resolve an approval from its button exactly once", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("edit a file"));
    h.events.push(approvalRequired);
    await flush();
    const prompt = h.sent.find((s) => s.body.reply_markup);
    expect(String(prompt?.body.text)).toContain("Approval needed: write_file src/a.ts");
    await h.bridge.handleUpdate(press("p:0:y"));
    await h.bridge.handleUpdate(press("p:0:y"));
    expect(h.resolved).toEqual([{ interactionId: "ia-1", resolution: { approved: true } }]);
    expect(h.texts("editMessageText").slice(-2)).toEqual([
      "✅ Approved: write_file src/a.ts",
      "This prompt was already answered.",
    ]);
  });

  it("should send a denial when Deny is pressed", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("edit a file"));
    h.events.push(approvalRequired);
    await flush();
    await h.bridge.handleUpdate(press("p:0:n"));
    expect(h.resolved).toEqual([{ interactionId: "ia-1", resolution: { approved: false } }]);
  });

  it("should ignore a button press from a non-owner", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("edit a file"));
    h.events.push(approvalRequired);
    await flush();
    await h.bridge.handleUpdate(press("p:0:y", 99));
    expect(h.resolved).toEqual([]);
    expect(h.sent.filter((s) => s.method === "answerCallbackQuery")).toEqual([]);
  });

  it("should answer a clarification with the chosen option id", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("set it up"));
    h.events.push({
      type: "run.clarification.required",
      runId: RUN,
      interactionId: "ia-2",
      question: "Which package manager?",
      options: [
        { id: "npm", label: "npm" },
        { id: "pnpm", label: "pnpm" },
      ],
      ts: 0,
    });
    await flush();
    await h.bridge.handleUpdate(press("p:0:1"));
    expect(h.resolved).toEqual([{ interactionId: "ia-2", resolution: { selectedId: "pnpm" } }]);
  });

  it("should cancel the active run on /cancel", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("long task"));
    await h.bridge.handleUpdate(message("/cancel@NexumBot"));
    expect(h.cancelled).toEqual([RUN]);
  });

  it("should reconnect after a dropped stream from the last seen sequence", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("task"));
    h.events.push({ type: "tool.started", runId: RUN, callId: "c1", name: "grep", args: {}, ts: 0 });
    h.events.drop();
    h.events.push({ type: "run.completed", runId: RUN, output: { format: "markdown", content: "done" }, ts: 0 });
    await h.bridge.activeRun;
    expect(h.streamAfter).toEqual([0, 1]);
    expect(h.texts().at(-1)).toBe("done");
  });

  it("should split an answer longer than one Telegram message", async () => {
    const h = harness();
    await h.bridge.handleUpdate(message("task"));
    h.events.push({
      type: "run.completed",
      runId: RUN,
      output: { format: "markdown", content: "x".repeat(9_000) },
      ts: 0,
    });
    await h.bridge.activeRun;
    expect(
      h
        .texts()
        .slice(1)
        .map((t) => t.length),
    ).toEqual([4_000, 4_000, 1_000]);
  });
});

describe("telegramConfigFromEnv", () => {
  it("should name every missing setting, and treat a blank owner list as missing", () => {
    const result = telegramConfigFromEnv(() => undefined);
    expect(result).toEqual({
      ok: false,
      missing: ["NEXUM_TELEGRAM_BOT_TOKEN", "NEXUM_TELEGRAM_CHAT_ID", "NEXUM_TELEGRAM_OWNER_IDS"],
    });
    const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "1", TELEGRAM_OWNER_IDS: " , " };
    expect(telegramConfigFromEnv((k) => env[k])).toEqual({ ok: false, missing: ["NEXUM_TELEGRAM_OWNER_IDS"] });
  });

  it("should parse owners into a set", () => {
    const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "1", TELEGRAM_OWNER_IDS: "7, 42" };
    const result = telegramConfigFromEnv((k) => env[k]);
    expect(result.ok && [...result.config.owners]).toEqual(["7", "42"]);
  });
});
