import {
  OpenCodeGoAccessError,
  OpenCodeGoAllowanceExceededError,
  OpenCodeGoUsageLimitError,
  type OpenCodeGoModelItem,
  type OpenCodeGoUsageResponse,
} from "@nemesis-oss/ollama-sdk";
import {
  ProviderError,
  RateLimitError,
  type ChatMessage,
  type ChatOptions,
  type ChatResponse,
  type OllamaToolSchema,
} from "./provider.js";

const CHAT_SUFFIX_RE = /\/openai\/v1\/?$/;
export const FREE_ID_RE = /free/i;

export interface DiscoveredOpenCodeModel {
  id: string;
  routeBase: string;
  isFree: boolean;
  isGoCatalog: boolean;
  supportsTools: boolean;
  contextLimit: number;
}

export interface WireToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface PendingTool {
  id?: string;
  name: string;
  args: string;
}

type ToolCallOut = { id?: string; function: { name: string; arguments: unknown } };

export const stripSlash = (url: string): string => (url.endsWith("/") ? url.slice(0, -1) : url);

export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/sk-[A-Za-z0-9]{6,}/g, "[REDACTED]")
    .slice(0, 500);
}

export function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).hostname.toLowerCase() === new URL(b).hostname.toLowerCase();
  } catch {
    return false;
  }
}

function supportsChat(item: OpenCodeGoModelItem): boolean {
  if (item.type && item.type !== "chat") return false;
  return !item.api || Boolean(item.api["chat-completions"]);
}

function isFreeModel(item: OpenCodeGoModelItem): boolean {
  const text = (item.cost as { text?: { input?: { price?: number }; output?: { price?: number } } } | undefined)?.text;
  if (text?.input?.price === 0 && text?.output?.price === 0) return true;
  if (item.go?.monthly_usage === null) return true;
  return FREE_ID_RE.test(item.id);
}

function toDiscovered(item: OpenCodeGoModelItem, fallbackBase: string, isGoCatalog: boolean): DiscoveredOpenCodeModel {
  const rawBase = (item.api?.["chat-completions"] as { base_url?: string } | undefined)?.base_url;
  const routeBase =
    typeof rawBase === "string" && rawBase ? stripSlash(rawBase.replace(CHAT_SUFFIX_RE, "")) : stripSlash(fallbackBase);
  const tools = (item.capabilities as { tools?: { supported?: boolean } } | undefined)?.tools;
  return {
    id: item.id,
    routeBase,
    isFree: isFreeModel(item),
    isGoCatalog,
    supportsTools: tools?.supported !== false,
    contextLimit: item.limit?.context ?? 0,
  };
}

export function mergeCatalogs(
  goItems: readonly OpenCodeGoModelItem[],
  freeItems: readonly OpenCodeGoModelItem[],
  goBase: string,
): DiscoveredOpenCodeModel[] {
  const byId = new Map<string, DiscoveredOpenCodeModel>();
  const freeBase = stripSlash(goBase.replace(/\/go\/?$/, ""));
  for (const item of goItems) {
    if (supportsChat(item)) byId.set(item.id, toDiscovered(item, goBase, true));
  }
  for (const item of freeItems) {
    if (supportsChat(item) && !byId.has(item.id)) byId.set(item.id, toDiscovered(item, freeBase, false));
  }
  return [...byId.values()].sort(
    (a, b) => Number(b.isFree) - Number(a.isFree) || Number(b.isGoCatalog) - Number(a.isGoCatalog),
  );
}

export function extractReasoning(delta: Record<string, unknown> | undefined): string {
  if (!delta) return "";
  if (typeof delta.reasoning_content === "string") return delta.reasoning_content;
  if (!Array.isArray(delta.reasoning_details)) return "";
  return delta.reasoning_details
    .map((d) => (typeof d === "string" ? d : ((d as { text?: string })?.text ?? "")))
    .join("");
}

function parseToolArgs(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function toChatToolCalls(calls: readonly WireToolCall[] | undefined): ToolCallOut[] | undefined {
  const out: ToolCallOut[] = [];
  for (const tc of calls ?? []) {
    if (tc.type === "custom" || !tc.function?.name) continue;
    out.push({
      id: tc.id,
      function: { name: tc.function.name, arguments: parseToolArgs(tc.function.arguments ?? "") },
    });
  }
  return out.length ? out : undefined;
}

function convertAssistantMessage(
  msg: ChatMessage,
  nextId: () => string,
): { wire: Record<string, unknown>; ids: string[] } {
  if (!msg.tool_calls?.length) return { wire: { role: "assistant", content: msg.content }, ids: [] };
  const rawCalls = msg.tool_calls as Array<{ id?: string; function: { name: string; arguments: unknown } }>;
  const ids = rawCalls.map((tc) => tc.id ?? nextId());
  const tool_calls = rawCalls.map((tc, i) => ({
    id: ids[i],
    type: "function",
    function: {
      name: tc.function.name,
      arguments:
        typeof tc.function.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function.arguments ?? {}),
    },
  }));
  return { wire: { role: "assistant", content: msg.content || null, tool_calls }, ids };
}

export function toWireMessages(messages: readonly ChatMessage[]): Record<string, unknown>[] {
  const wire: Record<string, unknown>[] = [];
  let unmatched: string[] = [];
  let synthetic = 0;
  for (const m of messages) {
    if (m.role !== "assistant" && m.role !== "tool") {
      wire.push({ role: m.role, content: m.content });
      unmatched = [];
      continue;
    }
    if (m.role === "assistant") {
      const converted = convertAssistantMessage(m, () => `call_${synthetic++}`);
      unmatched = converted.ids;
      wire.push(converted.wire);
      continue;
    }
    const existingId = (m as ChatMessage & { tool_call_id?: string }).tool_call_id;
    const id = existingId ?? unmatched[0];
    if (!id) throw new ProviderError("Tool result has no tool_call_id and cannot be matched to a tool call");
    unmatched = unmatched.filter((u) => u !== id);
    wire.push({ role: "tool", tool_call_id: id, content: m.content });
  }
  return wire;
}

export function toWireTool(tool: OllamaToolSchema): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters,
    },
  };
}

function mergeToolDelta(pending: Map<string, PendingTool>, parts: readonly Record<string, unknown>[]): void {
  for (const raw of parts) {
    const p = raw as { index?: number; id?: string; function?: { name?: string; arguments?: string } };
    let key = String(p.index ?? 0);
    if (p.id && pending.get(key)?.id && pending.get(key)?.id !== p.id) key = `${key}:${p.id}`;
    const slot = pending.get(key) ?? { name: "", args: "" };
    if (p.id) slot.id = p.id;
    if (p.function?.name && !slot.name) slot.name = p.function.name;
    if (p.function?.arguments) slot.args += p.function.arguments;
    pending.set(key, slot);
  }
}

function finalizeStreamTools(pending: Map<string, PendingTool>): ToolCallOut[] | undefined {
  const calls: ToolCallOut[] = [];
  for (const slot of pending.values()) {
    if (!slot.name) continue;
    calls.push({ id: slot.id, function: { name: slot.name, arguments: parseToolArgs(slot.args) } });
  }
  return calls.length ? calls : undefined;
}

export async function consumeOpenCodeStream(
  stream: AsyncIterable<{
    usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
    choices?: readonly { delta?: unknown }[];
  }>,
  model: string,
  onChunk?: ChatOptions["onChunk"],
): Promise<ChatResponse> {
  // Avoid unhandled rejection if the caller aborts while iterating the async stream.
  (stream as { finalResult?: Promise<unknown> }).finalResult?.catch(() => undefined);
  let content = "";
  let thinking = "";
  let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
  const pending = new Map<string, PendingTool>();
  for await (const chunk of stream) {
    if (chunk.usage) usage = chunk.usage;
    const delta = chunk.choices?.[0]?.delta as Record<string, unknown> | undefined;
    if (!delta) continue;
    const text = typeof delta.content === "string" ? delta.content : "";
    const reasoning = extractReasoning(delta);
    if (text) content += text;
    if (reasoning) thinking += reasoning;
    if (text || reasoning) {
      onChunk?.({
        message: { role: "assistant", content: text, ...(reasoning ? { thinking: reasoning } : {}) },
        done: false,
      });
    }
    if (Array.isArray(delta.tool_calls)) mergeToolDelta(pending, delta.tool_calls as Record<string, unknown>[]);
  }
  const tool_calls = finalizeStreamTools(pending);
  return {
    message: { role: "assistant", content, ...(thinking ? { thinking } : {}), ...(tool_calls ? { tool_calls } : {}) },
    done: true,
    routedTier: "cloud",
    routedModel: model,
    ...(usage?.prompt_tokens !== undefined && usage?.completion_tokens !== undefined
      ? { prompt_eval_count: usage.prompt_tokens, eval_count: usage.completion_tokens }
      : {}),
  };
}

export function isModelUnavailable(err: unknown): boolean {
  if (err instanceof OpenCodeGoAccessError) return true;
  const status =
    (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
  return status === 403 || status === 404;
}

export function retryDelayMs(err: unknown, fallbackMs: number): number {
  const e = err as { retryAfterMs?: number; resetAt?: number };
  if (typeof e?.retryAfterMs === "number" && e.retryAfterMs > 0) return e.retryAfterMs;
  if (typeof e?.resetAt === "number" && e.resetAt > Date.now()) return e.resetAt - Date.now();
  return fallbackMs;
}

export function formatUsageWindows(res: OpenCodeGoUsageResponse): string {
  const { rolling, weekly, monthly } = res.usage;
  return `rolling ${rolling.percent}% (${rolling.status}), weekly ${weekly.percent}% (${weekly.status}), monthly ${monthly.percent}% (${monthly.status})`;
}

export function toNexumError(err: unknown): Error {
  if (err instanceof OpenCodeGoUsageLimitError || err instanceof OpenCodeGoAllowanceExceededError) {
    const retryAfterMs = (err as { retryAfterMs?: number }).retryAfterMs ?? null;
    return new RateLimitError(`OpenCode Go rate limited: ${redactSecrets(err.message)}`, retryAfterMs, err);
  }
  if (err instanceof Error) {
    return err instanceof ProviderError || err instanceof RateLimitError
      ? err
      : new ProviderError(`OpenCode Go error: ${redactSecrets(err.message)}`, err);
  }
  return new ProviderError(`OpenCode Go error: ${redactSecrets(String(err))}`);
}
