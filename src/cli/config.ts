import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename, isAbsolute, relative, resolve } from "node:path";
import { DEFAULT_OPENCODE_GO_BASE_URL } from "@nemesis-oss/ollama-sdk";
import type { OpenCodeRoutingMode } from "../models/adapters/opencode-provider.js";
import { envIs, readEnv, readEnvFlag } from "../platform/environment.js";
import { THEME_ORDER, ThemeName } from "../runtime/types.js";
import { findWorkspaceRoot, globalStateDir, workspaceStateDir } from "../platform/paths.js";
import type { McpServerTrustConfig, McpToolRule } from "../mcp/trust.js";
import type { McpSecurityOverride } from "../mcp/adapter/security-metadata.js";

export interface LanguageOverride {
  enabled?: boolean;
  serverCommand?: string;
  serverArgs?: string[];
}

export interface LspCliConfig {
  idleTimeoutMs?: number;
  maxServers?: number;
  prewarm?: string[];
}

export interface OpenCodeConfig {
  apiKeys: string[];
  baseUrl: string;
  freeCatalogUrl: string;
  defaultModel: string;
  routingMode: OpenCodeRoutingMode;
  useFreeModels: boolean;
  models: string[];
  userAgent: string;
  cooldownMs: number;
}

export interface CliConfig {
  model: string;
  workspaceRoot: string;
  tier: "local" | "cloud";
  /** Active LLM backend selected via AGENT_PROVIDER (default: "ollama"). */
  activeProvider?: "ollama" | "opencode";
  /** OpenCode Go configuration (populated from OPENCODE_* env vars). */
  opencode?: OpenCodeConfig;
  host?: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Run-level spend ceiling in USD the dispatcher enforces: cloud calls whose
   * worst-case cost cannot fit in the remaining budget are refused BEFORE they
   * bill (admission), and every returned call's estimated cost counts against
   * it. NEXUM_MAX_COST_USD / maxCostUsd in .nexum/config.json. Unset = no
   * spend ceiling (tokens and call counts still apply). */
  maxCostUsd?: number;
  /** Cross-session monthly cloud-spend budget (USD) enforced by MonthlySpendGuard:
   * once the ledger shows spend >= monthlyBudgetUsd - reserveUsd this month, new
   * automated cloud calls are refused at admission. NEXUM_MONTHLY_BUDGET_USD /
   * monthlyBudgetUsd in .nexum/config.json. Default 48; unset disables nothing
   * (the guard uses the default) — set reserveUsd: 0 to disable the reserve. */
  monthlyBudgetUsd?: number;
  /** Credit held back from automated spend within the monthly budget (USD) —
   * manual/emergency headroom. NEXUM_RESERVE_USD / reserveUsd. Default 12. */
  reserveUsd?: number;
  /** Max in-flight cloud-tier model calls for the whole process (the dispatcher's
   * per-tier gate). NEXUM_CLOUD_CONCURRENCY / cloudConcurrency. Default 3. */
  cloudConcurrency?: number;
  systemPrompt?: string;
  shellImage?: string;
  shellTimeoutSec?: number;
  sandbox?: boolean;
  /** Absolute directory file-mutating tools are confined to (inside workspaceRoot). Unset = the whole workspace. */
  writeScope?: string;
  /** Mount the Docker tool by default in trusted workspaces (daemon access is root-equivalent). */
  dockerTool?: boolean;
  /** Allow Docker-tool containers network egress by default in trusted workspaces (bridge network; loopback ports only). */
  dockerEgress?: boolean;
  languages?: Record<string, LanguageOverride>;
  lsp?: LspCliConfig;
  toolSelectionMode?: "heuristic" | "llm" | "hybrid";
  maxActiveTools?: number;
  /** Pool of Ollama Cloud API keys (e.g. separate accounts) — Provider rotates to the
   * next key on a 429 before giving up. Ollama Cloud only, not a multi-vendor router. */
  apiKeys?: string[];
  /** apiKey → display label, resolved from the config file's structured
   * `accounts`. Names the rows /usage and /balance print; keys without a
   * label fall back to a masked suffix of the key itself. */
  accountLabels?: Record<string, string>;
  /** Preferred local model name (substring match) for the "quick" capability,
   * e.g. "minicpm5" — see ModelCatalog.modelsFor. */
  quickModel?: string;
  /** Preferred model for independent code review and verification (e.g. "glm-5.3"). */
  reviewerModel?: string;

  // ── Hybrid local-cloud architecture ──────────────────────────────────────
  /** Route trivial tasks through a local worker. On by default; uses quickModel
   * when configured and the local primary model otherwise. Disable with NEXUM_LOCAL_WORKER=false. */
  enableLocalWorker?: boolean;
  /** Run a critic pass after local generation to catch confident-wrong answers.
   * On by default, using quickModel when configured and the local primary model
   * otherwise. Disable only with NEXUM_VERIFIER=false. This adds model calls. */
  enableVerifier?: boolean;
  /** For 'unknown' heuristic decisions, draw N samples and check agreement.
   * On by default. Disable with NEXUM_SELF_CONSISTENCY=false. */
  enableSelfConsistency?: boolean;
  /** Number of self-consistency samples. Default 3. */
  selfConsistencyN?: number;
  /** Agreement threshold below which to escalate. Default 0.5. */
  selfConsistencyThreshold?: number;
  /** TTL (ms) for the ModelAvailabilityChecker cache. Default 86_400_000 (24 h). */
  availabilityCheckTtlMs?: number;
  /** Pre-check cloud model subscription access at startup.
   * Default true when apiKeys are configured. Disable with NEXUM_AVAIL_CHECK=false. */
  enableAvailabilityCheck?: boolean;
  /** Layer-1 heuristic gate: skip the quick-model attempt entirely when the
   * prompt matches an explicit complexity trigger (debug/architecture/proof/
   * multi-step/etc.), escalating straight to the primary model instead.
   * Default true. Disable with NEXUM_HEURISTIC_GATE=false. */
  enableHeuristicGate?: boolean;
  /** Ollama itself has no published per-token price (subscription/GPU-time
   * billing) — this only computes a cost estimate if you supply your own
   * real rate. Omit to leave cost tracking off (the honest default). */
  pricing?: { inputPerMillion: number; outputPerMillion: number };
  /** Approve confirmation-required tool calls without prompting. Off by
   * default: destructive workspace operations prompt for approval, and
   * headless consumers with no approval listener are denied (fail-closed).
   * Unattended execution is an explicit opt-in — NEXUM_AUTO_APPROVE=true,
   * autoApprove in config, or the --yolo flag. Keep sandboxing enabled and
   * run only in a trusted, bounded workspace when enabling it. */
  autoApprove?: boolean;
  /** How a top-level multi-step request is handled: "always" (default) uses the
   * checkpointed plan orchestrator, "ask" waits for approval, "off" never routes.
   * NEXUM_AUTO_PLAN. */
  autoPlan?: "ask" | "always" | "off";
  /** Color theme for the TUI: one of the built-in THEME_ORDER names.
   * Set in .nexum/config.json ("theme") or NEXUM_THEME; defaults to "default". */
  theme?: ThemeName;
  /** External MCP (Model Context Protocol) servers to connect at startup —
   * each spawns `command args...` over stdio and registers its tools.
   * Configure in .nexum/config.json; there is no in-session "/mcp add".
   * The P2 trust fields (trust/tools/maxRisk) are optional gates — see
   * docs/guide/mcp.md § Trust policy. */
  mcpServers?: McpCliServerConfig[];
  /** Whether the workspace's own settings were applied (see workspace-trust.ts). */
  workspaceTrust: {
    status: WorkspaceTrustStatus;
    trusted: boolean;
    /** Workspace config keys ignored because the workspace is not trusted. */
    withheldKeys: string[];
    /** Workspace .env files not loaded because the workspace is not trusted. */
    skippedEnvFiles: string[];
  };

  // ── Decision Plane (System One) ───────────────────────────────────────────
  /** Enable the bounded Decision Plane (System One). On by default in the local
   * tier. System One is an optimization/decision aid, never a mandatory runtime
   * dependency: a failed call falls back to the deterministic path. Disable with
   * NEXUM_DECISION=false. When the runtime tier is
   * `cloud`, the decision plane stays disabled automatically (System One is
   * local-only — see contracts/overlays/systemone.yaml in the upstream SDK). */
  enableDecision?: boolean;
  /** Plugin/settings profile the agent host mounts (built-in: nexum-cli, nexum-server, nexum-crypto-bot; or a user profile id). */
  profile?: string;
  /** Dedicated model used for bounded decisions (classification/scoring/
   * gating/routing). Independent of the primary generation `model` — the
   * primary model handles reasoning/coding/generation; the decision model
   * handles small bounded decisions. Default: `tev1` (the 4B System One
   * model from Together AI, published at https://ollama.com/library/tev1;
   * NOT claimed to be universally best — `tev1:0.8b` is the smaller-memory
   * alternative; tunable via NEXUM_DECISION_MODEL). */
  decisionModel?: string;
}

/** One config-listed MCP server. Listing a server is consent to connect it:
 * entries without trust fields keep the connect-freely behavior. */
export interface McpCliServerConfig {
  name: string;
  command: string;
  args?: string[];
  trust?: McpServerTrustConfig["trust"];
  tools?: McpToolRule;
  maxRisk?: McpServerTrustConfig["maxRisk"];
  /** Local classification for every tool of this server. A server's own annotations are never trusted. */
  security?: McpSecurityOverride;
  /** Local classification per tool name, e.g. { "query_rows": { "risk": "read", "confirmation": "never" } }. */
  toolSecurity?: Record<string, McpSecurityOverride>;
  /** Extra environment for the server process; `credential:NAME` values resolve via CredentialService. */
  env?: Record<string, string>;
}

interface ConfigFile {
  model?: string;
  tier?: string;
  theme?: string;
  host?: string;
  apiKey?: string;
  timeoutMs?: number;
  systemPrompt?: string;
  shellImage?: string;
  shellTimeoutSec?: number;
  sandbox?: boolean;
  /** Write scope, relative to the workspace root (or absolute). */
  writeScope?: string;
  dockerTool?: boolean;
  dockerEgress?: boolean;
  toolSelectionMode?: string;
  maxActiveTools?: number;
  apiKeys?: string[];
  /** Structured form of `apiKeys`: each key paired with the name shown by
   * /usage and /balance. Preferred over the flat list — the pairing cannot
   * drift — but both may be present. */
  accounts?: Array<{ apiKey: string; label?: string }>;
  quickModel?: string;
  /** Preferred model for independent code review and verification (e.g. "glm-5.3"). */
  reviewerModel?: string;
  enableLocalWorker?: boolean;
  enableVerifier?: boolean;
  enableSelfConsistency?: boolean;
  selfConsistencyN?: number;
  selfConsistencyThreshold?: number;
  availabilityCheckTtlMs?: number;
  enableAvailabilityCheck?: boolean;
  enableHeuristicGate?: boolean;
  autoApprove?: boolean;
  autoPlan?: string;
  /** Ollama itself has no published per-token price (subscription/GPU-time
   * billing) — this only computes a cost estimate if you supply your own
   * real rate. Omit to leave cost tracking off (the honest default). */
  pricing?: { inputPerMillion: number; outputPerMillion: number };
  /** Run-level spend ceiling (USD) — see CliConfig.maxCostUsd. */
  maxCostUsd?: number;
  /** Cross-session monthly budget / reserve / cloud concurrency — see CliConfig. */
  monthlyBudgetUsd?: number;
  reserveUsd?: number;
  cloudConcurrency?: number;
  mcpServers?: McpCliServerConfig[];
  enableDecision?: boolean;
  /** Plugin/settings profile the agent host mounts (built-in: nexum-cli, nexum-server, nexum-crypto-bot; or a user profile id). */
  profile?: string;
  decisionModel?: string;
}

const DEFAULT_SYSTEM_PROMPT = `You are a focused coding assistant operating in a local workspace. \
Adhere strictly to Clean Code, KISS (Keep It Simple), YAGNI (You Aren't Gonna Need It), and SOLID principles. \
Prefer minimal, surgical, and robust changes. Keep functions small, focused, and well-structured. \
Do not introduce speculative abstractions, unused interfaces, or dead code. \
Use the provided tools to edit code, inspect files, and run commands from the workspace root when the user's request calls for it. \
If a command or test fails, inspect the error diagnostics and fix the exact cause rather than performing broad unneeded refactors.`;

const GLOBAL_CONFIG_DIR = globalStateDir();

/** Remove `//` and `/* *`/ comments, leaving string literals (URLs, prompts)
 * untouched. Only ever applied after a strict JSON.parse has already failed,
 * so a valid config is never handed to it. */
/** Positive finite number from env-or-file value; anything else = undefined. */
function finitePositive(raw: string | number | undefined): number | undefined {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Non-negative finite number (0 allowed — it is a valid "disable" for reserves); else undefined. */
function finiteNonNegative(raw: string | number | undefined): number | undefined {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Integer >= 1 from env-or-file value; anything else = undefined (default applies). */
function intAtLeastOne(raw: string | number | undefined): number | undefined {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

function stripJsonComments(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inString) {
      out += c;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i++;
      out += "\n"; // keep the line count stable
    } else if (c === "/" && raw[i + 1] === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
      i++;
      out += " ";
    } else {
      out += c;
    }
  }
  return out;
}

/** Parse a config JSON file, tolerating absence and malformed content.
 * `//` comments are accepted (config.example.jsonc ships with them), but only
 * once plain JSON.parse has rejected the file — a comment typo then costs you
 * the whole file, exactly as any other syntax error would. */
function readConfigFile(p: string): ConfigFile {
  if (!existsSync(p)) return {};
  const raw = readFileSync(p, "utf8");
  for (const candidate of [raw, stripJsonComments(raw)]) {
    try {
      const parsed = JSON.parse(candidate) as ConfigFile;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // try the next candidate
    }
  }
  return {};
}

function loadGlobalConfig(): ConfigFile {
  if (envIs("TEST_NO_GLOBAL", "true")) return {};
  return readConfigFile(join(GLOBAL_CONFIG_DIR, "config.json"));
}

// Workspace-root discovery lives in platform/paths.ts: walk up from cwd to
// the nearest `.git`, with `.nexum` as fallback marker for non-git workspaces — a real repo needs no prior session to be
// "found", so the first run in a new project never falls back to cwd and
// starts a disconnected history/config.
function loadWorkspaceConfig(root: string): ConfigFile {
  return readConfigFile(join(workspaceStateDir(root), "config.json"));
}

export function saveWorkspaceConfig(
  root: string,
  partial: Partial<ConfigFile>,
  trustStore: WorkspaceTrustStore = WorkspaceTrustStore.global(),
): void {
  const dir = workspaceStateDir(root);
  const p = join(dir, "config.json");
  try {
    // a save the user makes keeps a trusted workspace trusted, and never
    // makes an untrusted one trusted
    preservingTrust(root, trustStore, () => {
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      const current = loadWorkspaceConfig(root);
      const merged = { ...current, ...partial };
      writeFileSync(p, JSON.stringify(merged, null, 2), "utf8");
    });
  } catch {
    // Non-fatal if directory is not writable
  }
}

export function saveGlobalConfig(partial: Partial<ConfigFile>): void {
  const dir = GLOBAL_CONFIG_DIR;
  const p = join(dir, "config.json");
  try {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    const current = loadGlobalConfig();
    const merged = { ...current, ...partial };
    writeFileSync(p, JSON.stringify(merged, null, 2), "utf8");
  } catch {
    // Non-fatal if directory is not writable
  }
}

function loadAgentsFile(root: string): string {
  for (const name of ["AGENTS.md", "NEXUM.md"]) {
    const p = join(root, name);
    if (!existsSync(p)) continue;
    try {
      return readFileSync(p, "utf8").trim();
    } catch {
      // skip unreadable file
    }
  }
  return "";
}

import { config as dotenvConfig } from "dotenv";
import {
  partitionWorkspaceConfig,
  preservingTrust,
  withholdUserOnlyKeys,
  workspaceTrustState,
  WorkspaceTrustStore,
  type WorkspaceTrustStatus,
} from "./workspace-trust.js";

/**
 * Load `.env` files into Nexum's own process. The global one is the user's;
 * the workspace/cwd ones are repository content and load only when the
 * workspace is trusted (they can set PATH, NODE_OPTIONS, NEXUM_SANDBOX…).
 * Returns the workspace files that were skipped.
 */
function loadEnvFiles(workspaceRoot: string, workspaceTrusted: boolean): string[] {
  const resolvedRoot = resolve(workspaceRoot);
  const resolvedCwd = resolve(process.cwd());
  const rel = relative(resolvedRoot, resolvedCwd);
  const cwdInside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  const cwdEnv = cwdInside ? join(resolvedCwd, ".env") : undefined;
  const workspaceEnv = join(resolvedRoot, ".env");
  const candidateFiles = cwdEnv && cwdEnv !== workspaceEnv ? [cwdEnv, workspaceEnv] : [workspaceEnv];
  const skipped = workspaceTrusted ? [] : candidateFiles.filter((f) => existsSync(f));
  if (envIs("TEST_NO_GLOBAL", "true")) return skipped;
  const globalEnv = join(GLOBAL_CONFIG_DIR, ".env");
  if (existsSync(globalEnv)) {
    dotenvConfig({ path: globalEnv, override: false, quiet: true } as any);
  }
  if (!workspaceTrusted) return skipped;
  if (cwdEnv && existsSync(cwdEnv)) {
    dotenvConfig({ path: cwdEnv, override: true, quiet: true } as any);
  }
  if (existsSync(workspaceEnv) && workspaceEnv !== cwdEnv) {
    dotenvConfig({ path: workspaceEnv, override: true, quiet: true } as any);
  }
  return skipped;
}

/**
 * Load the global .env and — only for a trusted workspace — the workspace
 * .env files. The CLI entry calls this for every command (it replaces the
 * unconditional `dotenv/config`); loadConfig() does the same on its own.
 */
export function applyEnvFiles(opts: LoadConfigOptions = {}): void {
  const workspaceRoot = findWorkspaceRoot(process.cwd());
  const trust = workspaceTrustState(workspaceRoot, opts.trustStore ?? WorkspaceTrustStore.global());
  loadEnvFiles(workspaceRoot, trust.trusted);
}

export interface LoadConfigOptions {
  /** Where workspace trust is recorded (default: ~/.nexum/trusted-workspaces.json). */
  trustStore?: WorkspaceTrustStore;
  /** Explicit workspace root (default: findWorkspaceRoot(process.cwd())). */
  workspaceRoot?: string;
}

/** "ask" | "always" | "off"; NEXUM_PLAN_HINT=0 means "off". Unknown values use the always-plan default. */
export function parseAutoPlan(value: string | undefined, planHint?: string): "ask" | "always" | "off" {
  const v = value?.trim().toLowerCase();
  if (v === "ask" || v === "always" || v === "off") return v;
  if (planHint === "0") return "off";
  return "always";
}

export function loadConfig(opts: LoadConfigOptions = {}): CliConfig {
  const workspaceRoot = opts.workspaceRoot ?? findWorkspaceRoot(process.cwd());
  const trust = workspaceTrustState(workspaceRoot, opts.trustStore ?? WorkspaceTrustStore.global());
  const skippedEnvFiles = loadEnvFiles(workspaceRoot, trust.trusted);
  const globalFile = loadGlobalConfig();
  const rawWorkspaceFile = loadWorkspaceConfig(workspaceRoot);
  const { safe, withheld } = partitionWorkspaceConfig(rawWorkspaceFile);
  // Trusted workspaces apply everything except user-only keys (e.g. pricing): trust does not
  // let a repo set the policy that budget enforcement reads.
  const { kept: trustedFile, withheld: userOnlyWithheld } = withholdUserOnlyKeys(rawWorkspaceFile);
  const workspaceFile: ConfigFile = trust.trusted ? trustedFile : safe;
  // Workspace config overrides global, env vars override both.
  const file = { ...globalFile, ...workspaceFile };

  const rawTimeout = readEnv("TIMEOUT_MS") || String(file.timeoutMs ?? "");
  const timeoutMs = rawTimeout && Number.isFinite(Number(rawTimeout)) ? Number(rawTimeout) : undefined;
  const rawShellTimeout = readEnv("SHELL_TIMEOUT_SEC") || String(file.shellTimeoutSec ?? "");
  const shellTimeoutSec =
    rawShellTimeout && Number.isFinite(Number(rawShellTimeout)) ? Number(rawShellTimeout) : undefined;

  const basePrompt = readEnv("SYSTEM_PROMPT") || file.systemPrompt || DEFAULT_SYSTEM_PROMPT;
  const agentsMd = loadAgentsFile(workspaceRoot);
  const folderName = basename(workspaceRoot);
  const workspaceContext = `## Current Workspace Context\n- Workspace Name: ${folderName}\n- Workspace Root Directory: ${workspaceRoot}`;
  const systemPrompt = agentsMd
    ? `${basePrompt}\n\n${workspaceContext}\n\n## Project Rules\n\n${agentsMd}`
    : `${basePrompt}\n\n${workspaceContext}`;

  const rawMaxActiveTools = readEnv("MAX_ACTIVE_TOOLS") || String(file.maxActiveTools ?? "");
  const maxActiveTools =
    rawMaxActiveTools && Number.isFinite(Number(rawMaxActiveTools)) ? Number(rawMaxActiveTools) : undefined;
  // Default to "hybrid": pure heuristic keyword/tag scoring can't tell that
  // e.g. "what does the map method do" needs search_docs — its content words
  // ("map", "method") don't appear in any tool's own name/tags/description.
  // Hybrid tries heuristic first and falls back to a real quick-tier model
  // classification call when heuristic is weak/ambiguous.
  const toolSelectionMode = (readEnv("TOOL_SELECTION_MODE") || file.toolSelectionMode || "hybrid") as
    "heuristic" | "llm" | "hybrid";

  // Pool of Ollama Cloud keys: primary single key, comma-separated OLLAMA_API_KEYS,
  // and any keys listed in the config file, deduped in that priority order.
  // OLLAMA_* are provider-convention variables, not product variables — they
  // keep their upstream names (see docs/REBRANDING.md §3).
  const primaryApiKey = process.env.OLLAMA_API_KEY || file.apiKey;
  const envKeys = (process.env.OLLAMA_API_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  const apiKeys = [...new Set([...(primaryApiKey ? [primaryApiKey] : []), ...envKeys, ...(file.apiKeys ?? [])])];

  // Structured `accounts` pair each key with the name /usage and /balance
  // print. Labels are keyed by apiKey — not by position — so a key listed
  // twice, or through both forms, resolves to exactly one label.
  const accountLabels: Record<string, string> = {};
  for (const account of file.accounts ?? []) {
    const label = typeof account?.label === "string" ? account.label.trim() : "";
    if (account?.apiKey && label) accountLabels[account.apiKey] = label;
    if (account?.apiKey && !apiKeys.includes(account.apiKey)) apiKeys.push(account.apiKey);
  }

  // Number() on a malformed value yields NaN, which is not nullish and so
  // sails straight past every `?? default` downstream. Validate here instead.
  const positiveNumber = (raw: string | undefined, fallback: number): number => {
    const n = Number(raw);
    return raw !== undefined && raw !== "" && Number.isFinite(n) && n > 0 ? n : fallback;
  };

  const selfConsistencyN = positiveNumber(readEnv("SC_N") || String(file.selfConsistencyN ?? ""), 3);
  const selfConsistencyThreshold = positiveNumber(
    readEnv("SC_THRESHOLD") || String(file.selfConsistencyThreshold ?? ""),
    0.5,
  );
  const availabilityCheckTtlMs = positiveNumber(
    readEnv("AVAIL_TTL_MS") || String(file.availabilityCheckTtlMs ?? ""),
    86_400_000,
  );

  const inputPerMillion = Number(readEnv("PRICE_INPUT_PER_M") || String(file.pricing?.inputPerMillion ?? ""));
  const outputPerMillion = Number(readEnv("PRICE_OUTPUT_PER_M") || String(file.pricing?.outputPerMillion ?? ""));
  const pricing =
    Number.isFinite(inputPerMillion) &&
    Number.isFinite(outputPerMillion) &&
    (inputPerMillion > 0 || outputPerMillion > 0)
      ? { inputPerMillion, outputPerMillion }
      : undefined;

  // Run-level spend ceiling (USD): env NEXUM_MAX_COST_USD wins, then the config
  // file. Positive finite number only — anything else means "no ceiling".
  const maxCostRaw = Number(readEnv("NEXUM_MAX_COST_USD") || String(file.maxCostUsd ?? ""));
  const maxCostUsd = Number.isFinite(maxCostRaw) && maxCostRaw > 0 ? maxCostRaw : undefined;

  const activeProvider = parseActiveProvider(process.env.AGENT_PROVIDER);
  const opencode = loadOpenCodeConfig();
  const tier: CliConfig["tier"] =
    activeProvider === "opencode" ? "cloud" : (readEnv("TIER") || file.tier) === "cloud" ? "cloud" : "local";

  // Quick model: env var wins, then config file. When absent, localWorker and
  // verifier use the configured local primary model rather than staying disabled.
  const quickModel = readEnv("QUICK_MODEL") || file.quickModel;
  const reviewerModel = readEnv("REVIEWER_MODEL") || file.reviewerModel || (tier === "cloud" ? "glm-5.3" : undefined);

  // Theme: env var wins, then config file; unknown values fall back to
  // "default" so a typo can never crash the TUI on startup.
  const rawTheme = (readEnv("THEME") || file.theme || "").trim().toLowerCase();
  const theme = (THEME_ORDER as readonly string[]).includes(rawTheme) ? (rawTheme as ThemeName) : undefined;

  return {
    model: activeProvider === "opencode" ? opencode.defaultModel : readEnv("MODEL") || file.model || "qwen3.5:4b",
    workspaceRoot,
    tier,
    activeProvider,
    opencode,
    theme,
    // OLLAMA_HOST is the local-Ollama convention, so it only applies to the
    // local tier. It used to be returned regardless, which meant a user with
    // OLLAMA_HOST set (normal for a local Ollama install) who switched to
    // NEXUM_TIER=cloud silently sent Cloud requests -- Bearer token and all
    // -- to their own localhost. An explicit `host` in config still wins for
    // either tier, since that is a deliberate choice.
    host: file.host || (tier === "local" ? process.env.OLLAMA_HOST : undefined),
    apiKey: primaryApiKey,
    timeoutMs,
    systemPrompt,
    shellImage: readEnv("SHELL_IMAGE") || file.shellImage,
    shellTimeoutSec,
    sandbox: readEnvFlag("SANDBOX", file.sandbox ?? true),
    // Docker daemon access is root-equivalent: default it on only after this
    // workspace is trusted. A global config or explicit environment value still
    // represents an operator decision and can override the default.
    dockerTool: readEnvFlag("DOCKER_TOOL", file.dockerTool ?? trust.trusted),
    dockerEgress: readEnvFlag("DOCKER_EGRESS", file.dockerEgress ?? trust.trusted),
    writeScope: resolveWriteScope(readEnv("WRITE_SCOPE") || file.writeScope, workspaceRoot),
    toolSelectionMode,
    maxActiveTools,
    apiKeys: apiKeys.length ? apiKeys : undefined,
    accountLabels: Object.keys(accountLabels).length ? accountLabels : undefined,
    quickModel,
    reviewerModel,
    // Hybrid architecture flags
    enableLocalWorker: readEnvFlag("LOCAL_WORKER", file.enableLocalWorker ?? true),
    // An explicit env value wins in BOTH directions. The previous
    // `env === "true" || file` form meant NEXUM_VERIFIER=false could not
    // switch off a config-file `true`, which is the opposite of how every
    // sibling flag here behaves.
    //
    // The critic is always active by default. When quickModel is configured it
    // critiques quick-model drafts; otherwise ModelStack uses the local primary
    // model. A failed verifier call degrades to the normal answer path.
    enableVerifier: readEnvFlag("VERIFIER", file.enableVerifier ?? true),
    enableSelfConsistency: readEnvFlag("SELF_CONSISTENCY", file.enableSelfConsistency ?? true),
    selfConsistencyN,
    selfConsistencyThreshold,
    availabilityCheckTtlMs,
    enableAvailabilityCheck: readEnvFlag("AVAIL_CHECK", file.enableAvailabilityCheck ?? true),
    enableHeuristicGate: readEnvFlag("HEURISTIC_GATE", file.enableHeuristicGate ?? true),
    autoApprove: readEnvFlag("AUTO_APPROVE", file.autoApprove ?? false),
    autoPlan: parseAutoPlan(readEnv("AUTO_PLAN") ?? file.autoPlan, readEnv("PLAN_HINT")),
    pricing,
    maxCostUsd,
    // Monthly guardrails: positive finite values only; env wins over the file.
    // readEnv already prefixes NEXUM_, so the keys below are bare. Defaults are
    // applied downstream (MonthlySpendGuard: 48 / 12) so an unset value still
    // guards; reserveUsd: 0 can disable the reserve explicitly.
    monthlyBudgetUsd: finitePositive(readEnv("MONTHLY_BUDGET_USD") ?? file.monthlyBudgetUsd),
    reserveUsd: finiteNonNegative(readEnv("RESERVE_USD") ?? file.reserveUsd),
    cloudConcurrency: intAtLeastOne(readEnv("CLOUD_CONCURRENCY") ?? file.cloudConcurrency),
    mcpServers: file.mcpServers,
    // Decision Plane (System One): on by default in the local tier; auto-disabled
    // in a cloud tier (System One is local-only — the gateway itself enforces this
    // too, but disabling at config time means no adapter is even built).
    enableDecision: readEnvFlag("DECISION", file.enableDecision ?? true),
    profile: readEnv("PROFILE") || file.profile || "nexum-cli",
    decisionModel: readEnv("DECISION_MODEL") || file.decisionModel || "tev1",
    workspaceTrust: {
      status: trust.status,
      trusted: trust.trusted,
      withheldKeys: trust.trusted ? userOnlyWithheld : withheld,
      skippedEnvFiles,
    },
  };
}

function resolveWriteScope(raw: string | undefined, workspaceRoot: string): string | undefined {
  if (!raw) return undefined;
  return isAbsolute(raw) ? raw : resolve(workspaceRoot, raw);
}

function parseActiveProvider(raw: string | undefined): "ollama" | "opencode" {
  return raw?.trim().toLowerCase() === "opencode" ? "opencode" : "ollama";
}

function parseOpenCodeRouting(raw: string | undefined): OpenCodeRoutingMode {
  const mode = raw?.trim().toLowerCase();
  if (mode === "auto-free" || mode === "paid" || mode === "auto" || mode === "free-first") return mode;
  return "free-first";
}

function loadOpenCodeConfig(): OpenCodeConfig {
  const apiKeys = [process.env.OPENCODE_API_KEY, process.env.OPENCODE_API_KEY_2]
    .map((k) => k?.trim())
    .filter((k): k is string => Boolean(k));
  const useFreeRaw = process.env.OPENCODE_USE_FREE_MODELS?.trim().toLowerCase();
  const cooldownRaw = Number(process.env.OPENCODE_COOLDOWN_MS);
  const models = (process.env.OPENCODE_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return {
    apiKeys: [...new Set(apiKeys)],
    baseUrl: process.env.OPENCODE_BASE_URL?.trim() || DEFAULT_OPENCODE_GO_BASE_URL,
    freeCatalogUrl: process.env.OPENCODE_FREE_CATALOG_URL?.trim() || "https://opencode.ai/inference/v1/models",
    defaultModel: process.env.OPENCODE_MODEL?.trim() || "auto",
    routingMode: parseOpenCodeRouting(process.env.OPENCODE_ROUTING),
    useFreeModels: useFreeRaw !== "false" && useFreeRaw !== "0",
    models,
    userAgent: process.env.OPENCODE_USER_AGENT?.trim() || "nexum/1.0.0",
    cooldownMs: Number.isFinite(cooldownRaw) && cooldownRaw >= 1000 ? cooldownRaw : 60_000,
  };
}
