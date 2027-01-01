/**
 * Fail-closed Nexum MCP registration & trust policy for the core Ruby/Rails
 * providers (`agentic-rails-pack` and `rails-flow-explorer`).
 *
 * Security invariants (ADR-0001, P1):
 *   - Explicit `trust: "ask"` on every server (never implicit `"trusted"`).
 *   - Exact `tools.allow` and `tools.deny` lists — zero wildcards.
 *   - Explicit per-tool `toolSecurity` overrides; server `readOnlyHint` is
 *     never consulted for authorization.
 *   - Unreviewed/deferred RFE tools and execution-capable analyzers remain
 *     denied under `inspect` (and never enabled without explicit opt-in).
 *   - No database MCP (`devdb`) and no `coatepec` are registered by default.
 */

import { join } from "node:path";
import type { McpCliServerConfig } from "../cli/config.js";
import type { McpSecurityOverride } from "./adapter/security-metadata.js";
import {
  mcpServerFingerprint,
  mcpTrustPolicyFromConfig,
  type McpTrustPolicy,
  type McpTrustPolicyOptions,
} from "./trust.js";

export const CANONICAL_RAILS_PACK_ROOT = "/home/nemesis/projects/nemesis-workspace/agentic-rails-pack";
export const CANONICAL_RAILS_PACK_COMMIT = "db6bf4a217e5b4fa0cef62d54bfd43ddef5d6778";
export const DEFAULT_RFE_MCP_BINARY = "/home/nemesis/.local/bin/rfe-mcp";

export const RAILS_PACK_TOOLS = [
  "get_skill",
  "list_companions",
  "list_skills",
  "route_cross_pack",
  "route_prompt",
] as const;

export const RFE_REVIEWED_READ_TOOLS = [
  "rfe_explain_edge",
  "rfe_find_path",
  "rfe_get_capabilities",
  "rfe_get_changed_impact",
  "rfe_get_feature_graph",
  "rfe_get_repository",
  "rfe_get_source",
  "rfe_get_symbol",
  "rfe_health",
  "rfe_impact_analysis",
  "rfe_list_repositories",
  "rfe_search_feature",
] as const;

export const RFE_REFRESH_TOOL = "rfe_refresh_graph" as const;

export const RFE_DEFERRED_READ_TOOLS = [
  "rfe_complexity_report",
  "rfe_dead_code",
  "rfe_dependency_cycles",
  "rfe_design_patterns",
  "rfe_quality_gate",
  "rfe_solid_audit",
  "rfe_test_quality",
] as const;

/** Spawn local analyzers/checks; RFE annotates these readOnlyHint: true, so local policy MUST isolate them. */
export const RFE_EXECUTION_TOOLS = [
  "rfe_external_quality_report",
  "rfe_rails_checks_report",
  "rfe_rubycritic_report",
] as const;

export const RFE_ALL_TOOLS = [
  ...RFE_REVIEWED_READ_TOOLS,
  RFE_REFRESH_TOOL,
  ...RFE_DEFERRED_READ_TOOLS,
  ...RFE_EXECUTION_TOOLS,
].sort();

export const RUBY_RAILS_MCP_SERVER_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "agentic-rails-pack": RAILS_PACK_TOOLS,
  "rails-flow-explorer": RFE_ALL_TOOLS,
});

const READ_OVERRIDE: McpSecurityOverride = Object.freeze({
  risk: "read",
  confirmation: "never",
  networkRequired: false,
  externalMutation: false,
  idempotent: true,
});

const CACHE_WRITE_OVERRIDE: McpSecurityOverride = Object.freeze({
  risk: "medium",
  confirmation: "required",
  networkRequired: false,
  externalMutation: false,
  idempotent: true,
});

const EXECUTION_OVERRIDE: McpSecurityOverride = Object.freeze({
  risk: "high",
  confirmation: "required",
  networkRequired: false,
  externalMutation: false,
  idempotent: false,
});

const FAIL_CLOSED_FALLBACK: McpSecurityOverride = Object.freeze({
  risk: "high",
  confirmation: "required",
  networkRequired: false,
  externalMutation: true,
  idempotent: false,
});

function mapOverrides(tools: readonly string[], override: McpSecurityOverride): Record<string, McpSecurityOverride> {
  return Object.fromEntries(tools.map((name) => [name, { ...override }]));
}

export interface RubyRailsMcpOptions {
  railsPackRoot?: string;
  rfeBinary?: string;
  rubyBinary?: string;
}

function railsPackServerConfig(opts: RubyRailsMcpOptions): McpCliServerConfig {
  const railsPackRoot = opts.railsPackRoot ?? CANONICAL_RAILS_PACK_ROOT;
  return {
    name: "agentic-rails-pack",
    command: opts.rubyBinary ?? "ruby",
    args: [join(railsPackRoot, "bin/mcp-server")],
    trust: "ask",
    maxRisk: "read",
    tools: { allow: [...RAILS_PACK_TOOLS], deny: [] },
    security: { ...FAIL_CLOSED_FALLBACK },
    toolSecurity: mapOverrides(RAILS_PACK_TOOLS, READ_OVERRIDE),
  };
}

function rfeServerConfig(opts: RubyRailsMcpOptions): McpCliServerConfig {
  return {
    name: "rails-flow-explorer",
    command: opts.rfeBinary ?? DEFAULT_RFE_MCP_BINARY,
    args: [],
    trust: "ask",
    maxRisk: "read",
    tools: {
      allow: [...RFE_REVIEWED_READ_TOOLS],
      deny: [RFE_REFRESH_TOOL, ...RFE_DEFERRED_READ_TOOLS, ...RFE_EXECUTION_TOOLS],
    },
    security: { ...FAIL_CLOSED_FALLBACK },
    toolSecurity: {
      ...mapOverrides(RFE_REVIEWED_READ_TOOLS, READ_OVERRIDE),
      [RFE_REFRESH_TOOL]: { ...CACHE_WRITE_OVERRIDE },
      ...mapOverrides(RFE_DEFERRED_READ_TOOLS, { ...FAIL_CLOSED_FALLBACK }),
      ...mapOverrides(RFE_EXECUTION_TOOLS, EXECUTION_OVERRIDE),
    },
  };
}

export function buildRubyRailsMcpServers(opts: RubyRailsMcpOptions = {}): McpCliServerConfig[] {
  return [railsPackServerConfig(opts), rfeServerConfig(opts)];
}

export function buildRubyRailsMcpTrustPolicy(
  opts: RubyRailsMcpOptions & Pick<McpTrustPolicyOptions, "approver" | "approvals"> = {},
): McpTrustPolicy {
  const servers = buildRubyRailsMcpServers(opts);
  return mcpTrustPolicyFromConfig(servers, {
    approver: opts.approver,
    approvals: opts.approvals,
  });
}

export function rubyRailsMcpFingerprints(opts: RubyRailsMcpOptions = {}): Record<string, string> {
  const entries = buildRubyRailsMcpServers(opts).map((server) => [
    server.name,
    mcpServerFingerprint({ kind: "stdio", command: server.command, args: server.args ?? [] }),
  ]);
  return Object.fromEntries(entries);
}
