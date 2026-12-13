/**
 * Telegram front end for a running `nexum serve`: the Telegram counterpart of
 * `src/cli/chat.ts`. A plain message from an owner starts a run in this chat's
 * session; progress is one edited message; approvals and clarifications become
 * inline buttons. The host stays the authority: this only relays.
 */

import type { NexumClient } from "../assistant/client/index.js";
import type { RunEventEnvelope } from "../protocol/types.js";
import type { TelegramCall, TelegramUpdate } from "./bot-api.js";
import { createProgress, type Progress } from "./progress.js";

const MESSAGE_CHUNK = 4_000;
const DETAIL_PREVIEW = 1_500;
const MAX_STREAM_ATTEMPTS = 5;
const HELP =
  "Send a task as a plain message to start a run.\n/status: host and run\n/cancel: stop the active run\n/new: start a fresh session";

export type BridgeClient = Pick<
  NexumClient,
  "baseUrl" | "health" | "createSession" | "createRun" | "cancelRun" | "resolveInteraction" | "streamEvents"
>;

export interface BridgeConfig {
  readonly chatId: string;
  readonly owners: ReadonlySet<string>;
}

export interface BridgeDeps {
  readonly client: BridgeClient;
  readonly call: TelegramCall;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
  readonly reconnectDelayMs?: number;
}

type Prompt =
  | { kind: "approval"; runId: string; interactionId: string; title: string }
  | { kind: "clarification"; runId: string; interactionId: string; options: Array<{ id: string; label: string }> };

interface Ctx {
  readonly config: BridgeConfig;
  readonly deps: BridgeDeps;
  readonly prompts: Map<string, Prompt>;
  sessionId?: string;
  activeRunId?: string;
  activeFollow?: Promise<void>;
  nextToken: number;
}

export interface TelegramBridge {
  handleUpdate(update: TelegramUpdate): Promise<void>;
  /** The follow loop of the active run, if any; tests await it. */
  readonly activeRun: Promise<void> | undefined;
}

export function createTelegramBridge(config: BridgeConfig, deps: BridgeDeps): TelegramBridge {
  const ctx: Ctx = { config, deps, prompts: new Map(), nextToken: 0 };
  return {
    handleUpdate: (update) => handleUpdate(ctx, update),
    get activeRun() {
      return ctx.activeFollow;
    },
  };
}

// Anyone else gets silence, so the bot does not reveal that it runs an agent
const isOwnerInChat = (config: BridgeConfig, fromId: number | undefined, chatId: number | undefined): boolean =>
  fromId !== undefined && config.owners.has(String(fromId)) && String(chatId) === config.chatId;

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const shortId = (id: string): string => id.slice(0, 8);

async function say(ctx: Ctx, text: string, extra: Record<string, unknown> = {}): Promise<number | undefined> {
  const reply = await ctx.deps.call("sendMessage", { chat_id: ctx.config.chatId, text, ...extra });
  return (reply.result as { message_id?: number } | undefined)?.message_id;
}

async function edit(ctx: Ctx, messageId: number | undefined, text: string): Promise<void> {
  if (messageId === undefined) return;
  await ctx.deps.call("editMessageText", { chat_id: ctx.config.chatId, message_id: messageId, text });
}

async function handleUpdate(ctx: Ctx, update: TelegramUpdate): Promise<void> {
  const { message, callback_query: query } = update;
  if (message?.text && isOwnerInChat(ctx.config, message.from?.id, message.chat.id)) {
    const text = message.text.trim();
    return text.startsWith("/") ? onCommand(ctx, text) : startRun(ctx, text);
  }
  if (query?.data && query.message && isOwnerInChat(ctx.config, query.from.id, query.message.chat.id)) {
    await ctx.deps.call("answerCallbackQuery", { callback_query_id: query.id });
    await onPress(ctx, query.data, query.message.message_id);
  }
}

async function onCommand(ctx: Ctx, text: string): Promise<void> {
  const command = text.split(/\s+/)[0].split("@")[0].toLowerCase();
  if (command === "/status") await say(ctx, await statusText(ctx));
  else if (command === "/cancel") await cancelActive(ctx);
  else if (command === "/new") await startFreshSession(ctx);
  else await say(ctx, HELP);
}

async function startFreshSession(ctx: Ctx): Promise<void> {
  if (ctx.activeRunId) {
    await say(ctx, "A run is active. /cancel it first.");
    return;
  }
  ctx.sessionId = undefined;
  await say(ctx, "The next task starts a fresh session.");
}

async function statusText(ctx: Ctx): Promise<string> {
  const health = await ctx.deps.client.health().then(
    (h) => h.status,
    (err: unknown) => `unreachable (${errorText(err)})`,
  );
  const run = ctx.activeRunId ? `running ${shortId(ctx.activeRunId)}` : "none";
  return `Host ${ctx.deps.client.baseUrl}: ${health}\nSession: ${ctx.sessionId ? shortId(ctx.sessionId) : "none yet"}\nActive run: ${run}`;
}

async function cancelActive(ctx: Ctx): Promise<void> {
  if (!ctx.activeRunId) {
    await say(ctx, "No active run.");
    return;
  }
  try {
    const { cancelled } = await ctx.deps.client.cancelRun(ctx.activeRunId);
    await say(ctx, cancelled ? "Cancelling…" : "The host did not cancel it.");
  } catch (err) {
    await say(ctx, `Cancel failed: ${errorText(err)}`);
  }
}

async function startRun(ctx: Ctx, goal: string): Promise<void> {
  if (ctx.activeRunId) {
    await say(ctx, `Busy with run ${shortId(ctx.activeRunId)}. /cancel it first.`);
    return;
  }
  try {
    ctx.sessionId ??= (await ctx.deps.client.createSession({ title: "Telegram" })).id;
    const run = await ctx.deps.client.createRun(ctx.sessionId, goal, { interactive: true });
    ctx.activeRunId = run.id;
    const progressId = await say(ctx, `▶ Run ${shortId(run.id)} started.`);
    ctx.activeFollow = followRun(ctx, run.id, progressId).finally(() => {
      ctx.activeRunId = undefined;
      ctx.activeFollow = undefined;
    });
  } catch (err) {
    await say(ctx, `Could not start the run: ${errorText(err)}`);
  }
}

/** Streams the run's events until a terminal one, reconnecting from the last seen sequence if the stream drops. */
async function followRun(ctx: Ctx, runId: string, progressId: number | undefined): Promise<void> {
  const progress = createProgress({
    label: `run ${shortId(runId)}`,
    editText: (text) => edit(ctx, progressId, text),
    now: ctx.deps.now,
  });
  let afterSeq = 0;
  for (let attempt = 0; attempt < MAX_STREAM_ATTEMPTS; attempt++) {
    try {
      for await (const envelope of ctx.deps.client.streamEvents(runId, { afterSeq })) {
        afterSeq = Math.max(afterSeq, envelope.seq);
        if (await onEvent(ctx, envelope, progress)) return;
      }
    } catch (err) {
      ctx.deps.log?.(`event stream for run ${runId} dropped: ${errorText(err)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, ctx.deps.reconnectDelayMs ?? 2_000));
  }
  await say(ctx, `Lost the event stream for run ${shortId(runId)}. Check it with \`nexum session\`.`);
}

/** Relays one event; true when the run is over. */
async function onEvent(ctx: Ctx, envelope: RunEventEnvelope, progress: Progress): Promise<boolean> {
  const event = envelope.payload;
  switch (event.type) {
    case "plan.updated":
      return progress.plan(event.steps).then(() => false);
    case "tool.started":
      return progress.tool(event.name).then(() => false);
    case "run.approval.required":
      return askApproval(ctx, event).then(() => false);
    case "run.clarification.required":
      return askClarification(ctx, event).then(() => false);
    case "run.mcp_elicitation.required":
      await say(
        ctx,
        `The run asks for MCP input (${event.serverName}: ${event.prompt}), which Telegram cannot answer. /cancel to stop.`,
      );
      return false;
    case "run.completed":
      await progress.finish("✅ Done");
      await sayLong(ctx, event.output.content || "(no output)");
      return true;
    case "run.failed":
      await progress.finish("❌ Failed");
      await say(ctx, `Run failed: ${event.error}`);
      return true;
    case "run.cancelled":
      await progress.finish("⏹ Cancelled");
      return true;
    case "run.interrupted":
      await progress.finish(`⚠ Interrupted: ${event.reason}`);
      return true;
    default:
      return false;
  }
}

async function sayLong(ctx: Ctx, text: string): Promise<void> {
  for (let start = 0; start < text.length; start += MESSAGE_CHUNK) {
    await say(ctx, text.slice(start, start + MESSAGE_CHUNK));
  }
}

function registerPrompt(ctx: Ctx, prompt: Prompt): string {
  // callback_data is capped at 64 bytes, too small for two UUIDs, so buttons carry a short token
  const token = String(ctx.nextToken++);
  ctx.prompts.set(token, prompt);
  return token;
}

async function askApproval(
  ctx: Ctx,
  event: { runId: string; interactionId: string; title: string; summary: string; detail?: string },
): Promise<void> {
  const token = registerPrompt(ctx, {
    kind: "approval",
    runId: event.runId,
    interactionId: event.interactionId,
    title: event.title,
  });
  const detail = event.detail ? `\n\n${event.detail.slice(0, DETAIL_PREVIEW)}` : "";
  await say(ctx, `🔐 Approval needed: ${event.title}\n${event.summary}${detail}`, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Approve", callback_data: `p:${token}:y` },
          { text: "Deny", callback_data: `p:${token}:n` },
        ],
      ],
    },
  });
}

async function askClarification(
  ctx: Ctx,
  event: { runId: string; interactionId: string; question: string; options: Array<{ id: string; label: string }> },
): Promise<void> {
  const options = event.options.map(({ id, label }) => ({ id, label }));
  const token = registerPrompt(ctx, {
    kind: "clarification",
    runId: event.runId,
    interactionId: event.interactionId,
    options,
  });
  await say(ctx, `❓ ${event.question}`, {
    reply_markup: { inline_keyboard: options.map((o, i) => [{ text: o.label, callback_data: `p:${token}:${i}` }]) },
  });
}

/** Answers one prompt button; each prompt answers once. */
async function onPress(ctx: Ctx, data: string, messageId: number): Promise<void> {
  const [, token = "", choice = ""] = data.split(":");
  const prompt = ctx.prompts.get(token);
  ctx.prompts.delete(token);
  if (!prompt) return edit(ctx, messageId, "This prompt was already answered.");
  try {
    if (prompt.kind === "approval") {
      const approved = choice === "y";
      await ctx.deps.client.resolveInteraction(prompt.runId, prompt.interactionId, { approved });
      return edit(ctx, messageId, `${approved ? "✅ Approved" : "🚫 Denied"}: ${prompt.title}`);
    }
    const option = prompt.options[Number(choice)];
    if (!option) return edit(ctx, messageId, "Unknown option.");
    await ctx.deps.client.resolveInteraction(prompt.runId, prompt.interactionId, { selectedId: option.id });
    await edit(ctx, messageId, `Answered: ${option.label}`);
  } catch (err) {
    await edit(ctx, messageId, `Could not send the answer: ${errorText(err)}`);
  }
}
