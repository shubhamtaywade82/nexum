import { ChatMessage, ChatResponse, Tier } from "../models/adapters/provider.js";
import type { ChatPort } from "../models/gateway/inference-dispatcher.js";
import { readUsage } from "../models/usage-reading.js";
import { estimateCallCostUsd, loadPriceTable, type ModelPrice } from "../models/profiles/cloud-price-catalog.js";
import {
  AgenticBenchmarkCase,
  AgenticToolCall,
  AgenticTrajectory,
  BenchmarkCase,
  BenchmarkResult,
  SingleTurnBenchmarkCase,
} from "./types.js";

export interface BenchmarkTarget {
  model: string;
  tier: Tier;
  /**
   * Chat for this target. The model is pinned on each call by the port, so no provider state is mutated and
   * every benchmark call is dispatched and accounted like any other model call.
   */
  provider: ChatPort;
}

export interface CaseRunOutcome {
  pass: boolean;
  reason?: string;
  tokensPerSec: number | null;
  tokens: number;
  tokensEstimated: boolean;
  /** Models the harness actually called. Only the agent driver sets it: its router may pick models besides the target. */
  modelsUsed?: string[];
  toolCalls?: number;
  toolErrors?: number;
  turns?: number;
  promptTokens?: number;
  completionTokens?: number;
  cachedPromptTokens?: number;
  costUsd?: number;
  costUnknown?: boolean;
}

/** A tool result is an error when it carries a non-empty `error` string (the convention every case tool follows). */
export function countToolErrors(calls: AgenticToolCall[]): number {
  return calls.filter((call) => typeof call.result.error === "string" && call.result.error.length > 0).length;
}

/**
 * Runs one agentic case through something other than the runner's own model
 * loop. The agent driver (agent-driver.ts) runs it through the candidate's
 * `Agent`, so the score reflects the harness, not just the model.
 */
export type AgenticCaseDriver = (target: BenchmarkTarget, testCase: AgenticBenchmarkCase) => Promise<CaseRunOutcome>;

export interface BenchmarkProgressEvent {
  model: string;
  tier: Tier;
  caseId: string;
  index: number;
  total: number;
  status: "running" | "done";
  pass?: boolean;
  reason?: string;
  latencyMs?: number;
  error?: string;
}

export interface BenchmarkToolCallEvent {
  model: string;
  tier: Tier;
  caseId: string;
  turn: number;
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface RunBenchmarkOptions {
  /**
   * Per-case wall-clock ceiling. Local-tier requests have no built-in timeout
   * (Provider's timeoutMs defaults to 0/disabled for local — a stalled Ollama
   * server or a stuck model load hangs forever with zero signal otherwise).
   * Default 2 minutes — generous for a single real local inference call,
   * including a multi-turn agentic case's several sequential calls.
   */
  timeoutMs?: number;
  /**
   * Runs of each case. A single run is one sample: its pass or fail says little about a model that
   * passes some runs and not others. Each repeat rebuilds the case list through the factory, so
   * stateful cases do not carry state from one repeat into the next. Default 1.
   */
  repeats?: number;
  onProgress?: (event: BenchmarkProgressEvent) => void;
  /** Fires per tool call inside an agentic case, as it resolves — the only way
   * to see what's happening mid-case before it either finishes or times out. */
  onToolCall?: (event: BenchmarkToolCallEvent) => void;
  /**
   * Runs agentic cases through this driver instead of the runner's standalone
   * loop. Single-turn cases are skipped under a driver: they score one raw model
   * response, which no harness code touches.
   */
  agentDriver?: AgenticCaseDriver;
}

const DEFAULT_CASE_TIMEOUT_MS = 120_000;

// A plain array is reused as-is for every target. A factory is called fresh
// per target — required for any case whose `resolveTool` closes over mutable
// state (e.g. "error on the first call, succeed after"): without a fresh
// closure per target, that state would otherwise leak across different
// models' runs of the same case object.
export async function runBenchmark(
  targets: BenchmarkTarget[],
  cases: BenchmarkCase[] | (() => BenchmarkCase[]),
  opts: RunBenchmarkOptions = {},
): Promise<BenchmarkResult[]> {
  const results: BenchmarkResult[] = [];
  const timeoutMs = opts.timeoutMs ?? DEFAULT_CASE_TIMEOUT_MS;

  for (const target of targets) {
    const repeats = Math.max(1, Math.floor(opts.repeats ?? 1));
    const plan: Array<{ testCase: BenchmarkCase; sample: number }> = [];
    for (let sample = 0; sample < repeats; sample++) {
      const allCases = typeof cases === "function" ? cases() : cases;
      const caseList = opts.agentDriver ? allCases.filter((c) => c.kind === "agentic") : allCases;
      for (const testCase of caseList) plan.push({ testCase, sample });
    }
    const driver: BenchmarkResult["driver"] = opts.agentDriver ? "agent" : "model";
    const total = plan.length;
    let modelUnavailableError: string | null = null;

    for (let index = 0; index < plan.length; index++) {
      const { testCase, sample } = plan[index];
      const sampleTag = repeats > 1 ? { sample } : {};

      if (modelUnavailableError) {
        results.push({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          category: testCase.category,
          driver,
          ...sampleTag,
          pass: false,
          latencyMs: 0,
          tokensPerSec: null,
          tokens: 0,
          tokensEstimated: false,
          error: modelUnavailableError,
        });
        opts.onProgress?.({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          index,
          total,
          status: "done",
          pass: false,
          latencyMs: 0,
          error: modelUnavailableError,
        });
        continue;
      }

      opts.onProgress?.({
        model: target.model,
        tier: target.tier,
        caseId: testCase.id,
        index,
        total,
        status: "running",
      });

      const start = Date.now();
      try {
        const outcome = await withTimeout(
          testCase.kind === "agentic"
            ? opts.agentDriver
              ? opts.agentDriver(target, testCase)
              : runAgenticTurn(target, testCase, opts.onToolCall)
            : runSingleTurn(target, testCase),
          timeoutMs,
        );
        const latencyMs = Date.now() - start;
        results.push({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          category: testCase.category,
          driver,
          ...sampleTag,
          latencyMs,
          ...outcome,
        });
        opts.onProgress?.({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          index,
          total,
          status: "done",
          pass: outcome.pass,
          reason: outcome.reason,
          latencyMs,
        });
      } catch (e) {
        const latencyMs = Date.now() - start;
        const error = e instanceof Error ? e.message : String(e);
        if (error.includes("402") || error.includes("does not support chat")) {
          modelUnavailableError = error;
        }
        results.push({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          category: testCase.category,
          driver,
          ...sampleTag,
          pass: false,
          latencyMs,
          tokensPerSec: null,
          tokens: 0,
          tokensEstimated: false,
          error,
        });
        opts.onProgress?.({
          model: target.model,
          tier: target.tier,
          caseId: testCase.id,
          index,
          total,
          status: "done",
          pass: false,
          latencyMs,
          error,
        });
      }
    }
  }

  return results;
}

// ponytail: doesn't abort the underlying request on timeout, just stops
// waiting on it — the real fetch keeps running in the background until it
// finishes or errors on its own. Plumb an AbortSignal through Provider.chat
// if wasted background requests become a real problem (e.g. rate limits).
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    timer.unref?.();
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function runSingleTurn(target: BenchmarkTarget, testCase: SingleTurnBenchmarkCase): Promise<CaseRunOutcome> {
  const start = Date.now();
  const prices = loadPriceTable();
  const response = await target.provider.chat(testCase.messages, {
    tools: testCase.tools,
    stream: false,
  });
  const { pass, reason } = testCase.validate(response);
  const breakdown = usageBreakdown(response, prices, target.model);
  return {
    pass,
    reason,
    tokensPerSec: estimateTokensPerSec(response, Date.now() - start),
    ...usageFor(response),
    turns: 1,
    ...breakdown,
    // A single turn emits tool calls but executes none.
    toolCalls: 0,
    toolErrors: 0,
  };
}

// Standalone ReAct-style loop, deliberately not reusing Agent.runUserMessage —
// no conversation pruning, no capability routing, no tool registry side effects
// beyond what the case's own `resolveTool` does. Mirrors the shape of the real
// agent loop (src/cli/agent.ts) closely enough that findings here transfer.
async function runAgenticTurn(
  target: BenchmarkTarget,
  testCase: AgenticBenchmarkCase,
  onToolCall?: (event: BenchmarkToolCallEvent) => void,
): Promise<CaseRunOutcome> {
  const start = Date.now();
  const messages: ChatMessage[] = [...testCase.messages];
  const toolCallsMade: AgenticTrajectory["toolCallsMade"] = [];
  let finalContent = "";
  let hitMaxTurns = true;
  let turns = 0;
  let lastResponse: ChatResponse | undefined;
  // Every turn bills its full prompt again, so the case's cost is the sum over all turns.
  const prices = loadPriceTable();
  const acc = createUsageAccumulator();

  for (; turns < testCase.maxTurns; turns++) {
    const response = await target.provider.chat(messages, { tools: testCase.tools, stream: false });
    lastResponse = response;
    addUsage(acc, response, prices, target.model);
    const assistantMessage = response.message as {
      content?: string;
      tool_calls?: Array<{ function: { name: string; arguments: unknown } }>;
    };
    messages.push({
      role: "assistant",
      content: assistantMessage.content ?? "",
      tool_calls: assistantMessage.tool_calls,
    });

    const toolCalls = assistantMessage.tool_calls ?? [];
    if (!toolCalls.length) {
      finalContent = assistantMessage.content ?? "";
      hitMaxTurns = false;
      break;
    }

    for (const call of toolCalls) {
      const name = call.function.name;
      const rawArgs = call.function.arguments;
      const args =
        typeof rawArgs === "object" && rawArgs !== null
          ? (rawArgs as Record<string, unknown>)
          : typeof rawArgs === "string"
            ? (tryParseJson(rawArgs) ?? {})
            : {};
      const result = await testCase.resolveTool(name, args);
      toolCallsMade.push({ name, args, result });
      messages.push({ role: "tool", content: JSON.stringify(result) });
      onToolCall?.({ model: target.model, tier: target.tier, caseId: testCase.id, turn: turns, name, args, result });
    }
  }

  const trajectory: AgenticTrajectory = { finalContent, toolCallsMade, turns, hitMaxTurns };
  const { pass, reason } = testCase.validate(trajectory);
  return {
    pass,
    reason,
    tokensPerSec: lastResponse ? estimateTokensPerSec(lastResponse, Date.now() - start) : null,
    ...finalizeUsage(acc),
    turns: acc.turns,
    toolCalls: toolCallsMade.length,
    toolErrors: countToolErrors(toolCallsMade),
  };
}

interface UsageAccumulator {
  turns: number;
  tokens: number;
  tokensEstimated: boolean;
  promptTokens: number;
  completionTokens: number;
  cachedPromptTokens: number;
  hasCached: boolean;
  hasProviderCounts: boolean;
  costUsd: number;
  costUnknown: boolean;
}

function createUsageAccumulator(): UsageAccumulator {
  return {
    turns: 0,
    tokens: 0,
    tokensEstimated: false,
    promptTokens: 0,
    completionTokens: 0,
    cachedPromptTokens: 0,
    hasCached: false,
    hasProviderCounts: false,
    costUsd: 0,
    costUnknown: false,
  };
}

interface UsageBreakdown {
  promptTokens?: number;
  completionTokens?: number;
  cachedPromptTokens?: number;
  costUsd?: number;
  costUnknown: boolean;
}

function usageBreakdown(response: ChatResponse, prices: Map<string, ModelPrice>, model: string): UsageBreakdown {
  const reading = readUsage(response);
  if (reading.source !== "PROVIDER") {
    return { costUnknown: true };
  }
  const promptTokens = reading.promptTokens ?? 0;
  const completionTokens = reading.completionTokens ?? 0;
  const costUsd = estimateCallCostUsd(prices, model, promptTokens, completionTokens);
  return {
    promptTokens,
    completionTokens,
    ...(reading.cachedPromptTokens !== undefined ? { cachedPromptTokens: reading.cachedPromptTokens } : {}),
    ...(costUsd !== undefined ? { costUsd, costUnknown: false } : { costUnknown: true }),
  };
}

function addUsage(acc: UsageAccumulator, response: ChatResponse, prices: Map<string, ModelPrice>, model: string): void {
  acc.turns += 1;
  const usage = usageFor(response);
  acc.tokens += usage.tokens;
  acc.tokensEstimated ||= usage.tokensEstimated;
  const part = usageBreakdown(response, prices, model);
  if (part.promptTokens === undefined || part.completionTokens === undefined) {
    acc.costUnknown = true;
    return;
  }
  acc.hasProviderCounts = true;
  acc.promptTokens += part.promptTokens;
  acc.completionTokens += part.completionTokens;
  if (part.cachedPromptTokens !== undefined) {
    acc.hasCached = true;
    acc.cachedPromptTokens += part.cachedPromptTokens;
  }
  if (part.costUsd === undefined) acc.costUnknown = true;
  else acc.costUsd += part.costUsd;
}

function finalizeUsage(acc: UsageAccumulator) {
  const costUnknown = !acc.hasProviderCounts || acc.costUnknown;
  return {
    tokens: acc.tokens,
    tokensEstimated: acc.tokensEstimated,
    ...(acc.hasProviderCounts ? { promptTokens: acc.promptTokens, completionTokens: acc.completionTokens } : {}),
    ...(acc.hasCached ? { cachedPromptTokens: acc.cachedPromptTokens } : {}),
    ...(costUnknown ? { costUnknown: true } : { costUsd: Math.round(acc.costUsd * 1e6) / 1e6, costUnknown: false }),
  };
}

function tryParseJson(text: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Tokens one response consumed: the provider's prompt and completion counts
 * (Ollama's prompt_eval_count and eval_count). Only when the provider reports
 * neither does it fall back to a content-length estimate, which counts the
 * completion alone and so is a lower bound; `tokensEstimated` marks that case.
 */
export function usageFor(response: ChatResponse): { tokens: number; tokensEstimated: boolean } {
  const promptTokens = response.prompt_eval_count as number | undefined;
  const completionTokens = response.eval_count as number | undefined;
  if (typeof promptTokens === "number" && typeof completionTokens === "number") {
    return { tokens: promptTokens + completionTokens, tokensEstimated: false };
  }
  const content = response.message?.content ?? "";
  return { tokens: Math.ceil(content.length / 4), tokensEstimated: true };
}

// Ollama's /api/chat response includes eval_count/eval_duration (ns) on the
// final chunk when available; fall back to a rough content-length estimate
// (~4 chars/token) when a provider doesn't report them.
function estimateTokensPerSec(response: ChatResponse, latencyMs: number): number | null {
  const evalCount = response.eval_count as number | undefined;
  const evalDurationNs = response.eval_duration as number | undefined;
  if (typeof evalCount === "number" && typeof evalDurationNs === "number" && evalDurationNs > 0) {
    return evalCount / (evalDurationNs / 1e9);
  }
  if (latencyMs <= 0) return null;
  const content = response.message?.content ?? "";
  const estimatedTokens = content.length / 4;
  return estimatedTokens / (latencyMs / 1000);
}
