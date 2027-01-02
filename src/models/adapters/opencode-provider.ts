import { randomUUID } from "node:crypto";
import {
  DEFAULT_OPENCODE_GO_BASE_URL,
  OllamaAuthError,
  OpenCodeGoAccessError,
  OpenCodeGoAllowanceExceededError,
  OpenCodeGoClient,
  OpenCodeGoUsageLimitError,
  type OpenCodeGoModelItem,
  type OpenCodeGoUsageResponse,
} from "@nemesis-oss/ollama-sdk";
import {
  ProviderError,
  type AccountBalance,
  type AccountUsage,
  type ChatMessage,
  type ChatOptions,
  type ChatResponse,
  type Tier,
} from "./provider.js";
import {
  FREE_ID_RE,
  consumeOpenCodeStream,
  extractReasoning,
  formatUsageWindows,
  isModelUnavailable,
  mergeCatalogs,
  redactSecrets,
  retryDelayMs,
  sameHost,
  stripSlash,
  toChatToolCalls,
  toNexumError,
  toWireMessages,
  toWireTool,
  type DiscoveredOpenCodeModel,
  type WireToolCall,
} from "./opencode-wire.js";

export type { DiscoveredOpenCodeModel };

const CATALOG_TTL_MS = 5 * 60_000;
const MODEL_COOLDOWN_MS = 10 * 60_000;

export type OpenCodeRoutingMode = "free-first" | "auto-free" | "paid" | "auto";

export interface OpenCodeGoProviderOptions {
  apiKeys: string[];
  baseUrl?: string;
  freeCatalogUrl?: string;
  defaultModel?: string;
  routingMode?: OpenCodeRoutingMode;
  useFreeModels?: boolean;
  models?: string[];
  userAgent?: string;
  cooldownMs?: number;
  timeoutMs?: number;
}

interface KeySlot {
  id: string;
  apiKey: string;
  clientsByBase: Map<string, OpenCodeGoClient>;
  inFlight: number;
  cooldownUntil: number;
  lastUsedAt: number;
  disabled: boolean;
}

export class OpenCodeGoProvider {
  private tier: Tier = "cloud";
  private model: string;
  private hostOverride: string | undefined;
  private readonly baseUrl: string;
  private readonly freeCatalogUrl: string;
  private readonly routingMode: OpenCodeRoutingMode;
  private readonly useFreeModels: boolean;
  private readonly configuredModels: string[];
  private readonly userAgent: string;
  private readonly cooldownMs: number;
  private readonly timeoutMs: number;
  private readonly slots: KeySlot[];
  private readonly unavailableModels = new Map<string, number>();
  private readonly sessionId = `ses_${randomUUID()}`;
  private catalog: DiscoveredOpenCodeModel[] = [];
  private catalogAt = 0;

  constructor(opts: OpenCodeGoProviderOptions) {
    const apiKeys = [...new Set(opts.apiKeys.map((k) => k.trim()).filter(Boolean))];
    if (!apiKeys.length) {
      throw new ProviderError(
        "OpenCode Go provider requires OPENCODE_API_KEY (and optional OPENCODE_API_KEY_2) in .env",
      );
    }
    this.baseUrl = stripSlash(opts.baseUrl || DEFAULT_OPENCODE_GO_BASE_URL);
    this.freeCatalogUrl = opts.freeCatalogUrl ?? "https://opencode.ai/inference/v1/models";
    this.model = opts.defaultModel || "auto";
    this.routingMode = opts.routingMode ?? "free-first";
    this.useFreeModels = opts.useFreeModels ?? true;
    this.configuredModels = opts.models ?? [];
    this.userAgent = opts.userAgent || "nexum/1.0.0";
    this.cooldownMs = Math.max(1000, opts.cooldownMs ?? 60_000);
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.slots = apiKeys.map((apiKey, i) => ({
      id: `key${i + 1}`,
      apiKey,
      clientsByBase: new Map(),
      inFlight: 0,
      cooldownUntil: 0,
      lastUsedAt: 0,
      disabled: false,
    }));
  }

  get currentModel(): string {
    return this.model;
  }

  get currentTier(): Tier {
    return this.tier;
  }

  get currentHost(): string {
    return this.hostOverride ?? this.baseUrl;
  }

  setModel(model: string): void {
    this.model = model;
  }

  setTier(tier: Tier): void {
    this.tier = tier;
  }

  setRuntimeHost(host: string): void {
    this.hostOverride = stripSlash(host);
  }

  private clientFor(slot: KeySlot, baseUrl: string): OpenCodeGoClient {
    const norm = stripSlash(baseUrl);
    const cached = slot.clientsByBase.get(norm);
    if (cached) return cached;
    // Keep allowanceGuard off so an exhausted paid window never blocks free models client-side.
    const client = new OpenCodeGoClient({
      apiKey: slot.apiKey,
      baseUrl: norm,
      userAgent: this.userAgent,
      timeoutMs: this.timeoutMs,
      allowanceGuard: false,
    });
    slot.clientsByBase.set(norm, client);
    return client;
  }

  private pickSlot(exclude: Set<string>): KeySlot | null {
    const now = Date.now();
    const ready = this.slots.filter((s) => !s.disabled && !exclude.has(s.id) && s.cooldownUntil <= now);
    if (!ready.length) return null;
    ready.sort((a, b) => a.inFlight - b.inFlight || a.lastUsedAt - b.lastUsedAt);
    return ready[0];
  }

  private async fetchFreeCatalog(signal?: AbortSignal): Promise<readonly OpenCodeGoModelItem[]> {
    if (!this.useFreeModels || !this.freeCatalogUrl) return [];
    const headers: Record<string, string> = { "User-Agent": this.userAgent };
    const slot = this.pickSlot(new Set());
    if (slot && sameHost(this.currentHost, this.freeCatalogUrl)) headers.Authorization = `Bearer ${slot.apiKey}`;
    try {
      const res = await fetch(this.freeCatalogUrl, { headers, signal });
      if (!res.ok) return [];
      const body = (await res.json()) as { data?: OpenCodeGoModelItem[] };
      return Array.isArray(body.data) ? body.data : [];
    } catch {
      return [];
    }
  }

  async discoverModels(signal?: AbortSignal, force = false): Promise<DiscoveredOpenCodeModel[]> {
    if (!force && this.catalog.length && Date.now() - this.catalogAt < CATALOG_TTL_MS) return this.catalog;
    const slot = this.pickSlot(new Set()) ?? this.slots[0];
    const [goRes, freeItems] = await Promise.all([
      this.clientFor(slot, this.currentHost)
        .listModels(signal)
        .catch(() => ({ data: [] as OpenCodeGoModelItem[] })),
      this.fetchFreeCatalog(signal),
    ]);
    this.catalog = mergeCatalogs(goRes.data ?? [], freeItems, this.currentHost);
    this.catalogAt = Date.now();
    return this.catalog;
  }

  async availableModels(): Promise<{ data: Array<{ id: string }> }> {
    const models = await this.discoverModels();
    const ids = models.length ? models.map((m) => m.id) : this.configuredModels;
    return { data: ids.map((id) => ({ id })) };
  }

  private async candidateModels(opts: ChatOptions): Promise<DiscoveredOpenCodeModel[]> {
    const catalog = await this.discoverModels(opts.signal);
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const fallback = (id: string): DiscoveredOpenCodeModel =>
      byId.get(id) ?? {
        id,
        routeBase: this.currentHost,
        isFree: FREE_ID_RE.test(id),
        isGoCatalog: true,
        supportsTools: true,
        contextLimit: 0,
      };
    const explicit = (opts.model ?? this.model).trim();
    if (explicit && explicit !== "auto" && explicit !== "auto-free") return [fallback(explicit)];
    const now = Date.now();
    const needsTools = Boolean(opts.tools?.length);
    const pool = catalog.filter(
      (m) => (this.unavailableModels.get(m.id) ?? 0) <= now && (!needsTools || m.supportsTools),
    );
    const free = pool.filter((m) => m.isFree);
    const goFree = pool.filter((m) => m.isGoCatalog && m.isFree);
    const paid = pool.filter((m) => !m.isFree);
    if (explicit === "auto-free") return goFree;
    if (this.configuredModels.length) return this.configuredModels.map(fallback);
    if (this.routingMode === "auto-free") return goFree;
    if (this.routingMode === "paid") return paid.length ? paid : pool;
    if (this.routingMode === "auto") return [...paid, ...free];
    return this.useFreeModels ? [...free, ...paid] : pool;
  }

  private handleSlotError(slot: KeySlot, err: unknown): boolean {
    if (err instanceof OllamaAuthError && !(err instanceof OpenCodeGoAccessError)) {
      slot.disabled = true;
      return true;
    }
    if (err instanceof OpenCodeGoUsageLimitError || err instanceof OpenCodeGoAllowanceExceededError) {
      slot.cooldownUntil = Date.now() + retryDelayMs(err, this.cooldownMs);
      return true;
    }
    return false;
  }

  private async tryModel<T>(
    model: DiscoveredOpenCodeModel,
    opts: ChatOptions,
    invoke: (client: OpenCodeGoClient, modelId: string) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    const tried = new Set<string>();
    let lastError: unknown;
    while (true) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? new Error("Aborted");
      const slot = this.pickSlot(tried);
      if (!slot) return { ok: false, error: lastError };
      tried.add(slot.id);
      slot.inFlight += 1;
      slot.lastUsedAt = Date.now();
      try {
        return { ok: true, value: await invoke(this.clientFor(slot, model.routeBase), model.id) };
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        if (isModelUnavailable(err)) {
          this.unavailableModels.set(model.id, Date.now() + MODEL_COOLDOWN_MS);
          return { ok: false, error: err };
        }
        if (!this.handleSlotError(slot, err)) throw err;
        lastError = err;
      } finally {
        slot.inFlight = Math.max(0, slot.inFlight - 1);
      }
    }
  }

  private async runWithFailover<T>(
    opts: ChatOptions,
    invoke: (client: OpenCodeGoClient, model: string) => Promise<T>,
  ): Promise<T> {
    const models = await this.candidateModels(opts);
    const explicit = (opts.model ?? this.model).trim();
    const freeOnly = explicit === "auto-free" || this.routingMode === "auto-free";
    if (!models.length) {
      throw new ProviderError(
        freeOnly
          ? "OpenCode Go found no available unlimited free chat-completions models"
          : "OpenCode Go found no available chat-completions models",
      );
    }
    let lastError: unknown;
    for (const model of models) {
      const attempt = await this.tryModel(model, opts, invoke);
      if (attempt.ok) return attempt.value;
      lastError = attempt.error ?? lastError;
    }
    throw lastError ? toNexumError(lastError) : new ProviderError("All OpenCode Go keys and models are unavailable");
  }

  private buildRequest(messages: ChatMessage[], opts: ChatOptions, model: string) {
    const temperature = typeof opts.options?.temperature === "number" ? opts.options.temperature : 0.7;
    return {
      model,
      messages: toWireMessages(messages) as never,
      ...(opts.tools?.length ? { tools: opts.tools.map(toWireTool) as never } : {}),
      temperature,
    };
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResponse> {
    if (opts.stream) {
      return this.runWithFailover(opts, async (client, model) => {
        const stream = await client
          .session({ id: this.sessionId })
          .chatStream(this.buildRequest(messages, opts, model), opts.signal);
        return consumeOpenCodeStream(stream, model, opts.onChunk);
      });
    }
    return this.runWithFailover(opts, async (client, model) => {
      const res = await client
        .session({ id: this.sessionId })
        .chatCompletions(this.buildRequest(messages, opts, model), opts.signal);
      const msg = res.choices?.[0]?.message as
        | {
            content?: string | null;
            tool_calls?: WireToolCall[];
            reasoning_content?: string | null;
            reasoning_details?: unknown;
          }
        | undefined;
      const thinking = extractReasoning(msg as Record<string, unknown> | undefined);
      const tool_calls = toChatToolCalls(msg?.tool_calls);
      return {
        message: {
          role: "assistant",
          content: msg?.content ?? "",
          ...(thinking ? { thinking } : {}),
          ...(tool_calls ? { tool_calls } : {}),
        },
        done: true,
        routedTier: "cloud",
        routedModel: model,
        ...(res.usage ? { prompt_eval_count: res.usage.prompt_tokens, eval_count: res.usage.completion_tokens } : {}),
      };
    });
  }

  async usage(signal?: AbortSignal): Promise<Array<{ key: string; usage?: OpenCodeGoUsageResponse; error?: string }>> {
    return Promise.all(
      this.slots.map(async (slot) => {
        try {
          return { key: slot.id, usage: await this.clientFor(slot, this.currentHost).usage(signal) };
        } catch (err) {
          return { key: slot.id, error: redactSecrets(err instanceof Error ? err.message : String(err)) };
        }
      }),
    );
  }

  async usageAll(): Promise<AccountUsage[]> {
    const rows = await this.usage();
    return rows.map((row) => ({ label: row.key, error: row.usage ? formatUsageWindows(row.usage) : row.error }));
  }

  async balanceAll(): Promise<AccountBalance[]> {
    return [{ label: "opencode-go", error: "OpenCode Go uses rolling/weekly/monthly usage windows — run /usage" }];
  }

  poolStatus() {
    const now = Date.now();
    return this.slots.map((s) => ({
      id: s.id,
      inFlight: s.inFlight,
      coolingDown: s.cooldownUntil > now,
      disabled: s.disabled,
    }));
  }
}
