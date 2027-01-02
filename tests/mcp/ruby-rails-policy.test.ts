/**
 * P1 verification for the fail-closed Ruby/Rails MCP policy:
 *   - Canonical provider registration (`agentic-rails-pack` @ db6bf4a2 + `rails-flow-explorer`).
 *   - No `devdb` / `coatepec` enabled by default.
 *   - Explicit `trust: "ask"`, zero wildcards, refusal before spawn when unapproved.
 *   - Exact `(server, tool)` security overrides ignoring forged `readOnlyHint: true`.
 *   - Unknown tools and execution-capable analyzers denied under `inspect`.
 *   - Live `tools/list` drift test (discovery only — zero `tools/call`).
 */
import { describe, it, expect } from "@jest/globals";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { connectMcpServerTools } from "../../src/mcp/adapter/mcp-server-tools.js";
import { mcpSecurityMetadata } from "../../src/mcp/adapter/security-metadata.js";
import {
  CANONICAL_RAILS_PACK_COMMIT,
  CANONICAL_RAILS_PACK_ROOT,
  DEFAULT_RFE_MCP_BINARY,
  RFE_ALL_TOOLS,
  RFE_DEFERRED_READ_TOOLS,
  RFE_EXECUTION_TOOLS,
  RFE_REFRESH_TOOL,
  RFE_REVIEWED_READ_TOOLS,
  RUBY_RAILS_MCP_SERVER_TOOLS,
  buildRubyRailsMcpServers,
  buildRubyRailsMcpTrustPolicy,
  rubyRailsMcpFingerprints,
} from "../../src/mcp/ruby-rails-policy.js";

function probeToolsList(command: string, args: string[]): Promise<Array<{ name: string; readOnlyHint?: boolean }>> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`tools/list timed out for ${command}`));
    }, 15_000);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg: {
          id?: number;
          result?: { tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> };
        };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`);
        } else if (msg.id === 2) {
          clearTimeout(timer);
          child.kill("SIGTERM");
          resolve((msg.result?.tools ?? []).map((t) => ({ name: t.name, readOnlyHint: t.annotations?.readOnlyHint })));
        }
      }
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "nexum-p1-drift", version: "1.0.0" },
        },
      })}\n`,
    );
  });
}

function loadPermissionsYaml(): { servers: Record<string, { tools: Record<string, string> }> } {
  const path = join(CANONICAL_RAILS_PACK_ROOT, "mcp/permissions.yml");
  const json = execFileSync("ruby", ["-ryaml", "-rjson", "-e", "puts JSON.generate(YAML.load_file(ARGV[0]))", path], {
    encoding: "utf8",
  });
  return JSON.parse(json) as { servers: Record<string, { tools: Record<string, string> }> };
}

describe("Ruby/Rails MCP policy (P1)", () => {
  it("registers only the two core servers with explicit trust: ask and zero wildcards", () => {
    const servers = buildRubyRailsMcpServers();
    expect(servers.map((s) => s.name)).toEqual(["agentic-rails-pack", "rails-flow-explorer"]);
    expect(servers.some((s) => s.name === "devdb" || s.name === "coatepec")).toBe(false);
    for (const server of servers) {
      expect(server.trust).toBe("ask");
      expect(server.maxRisk).toBe("read");
      for (const pattern of [...(server.tools?.allow ?? []), ...(server.tools?.deny ?? [])]) {
        expect(pattern.includes("*")).toBe(false);
        expect(pattern.includes("?")).toBe(false);
      }
    }
  });

  it("accounts for all 23 RFE tools with disjoint allow and deny sets", () => {
    const rfe = buildRubyRailsMcpServers().find((s) => s.name === "rails-flow-explorer")!;
    const allow = rfe.tools?.allow ?? [];
    const deny = rfe.tools?.deny ?? [];
    expect(allow).toHaveLength(12);
    expect(deny).toHaveLength(11);
    expect(new Set([...allow, ...deny])).toEqual(new Set(RFE_ALL_TOOLS));
    expect(allow.filter((t) => deny.includes(t))).toEqual([]);
    expect(Object.keys(rfe.toolSecurity ?? {}).sort()).toEqual([...RFE_ALL_TOOLS]);
  });

  it("pins canonical server fingerprints deterministically", () => {
    const first = rubyRailsMcpFingerprints();
    const second = rubyRailsMcpFingerprints();
    expect(first).toEqual(second);
    expect(first["agentic-rails-pack"]).toMatch(/^[0-9a-f]{16}$/);
    expect(first["rails-flow-explorer"]).toMatch(/^[0-9a-f]{16}$/);
    const requireLive = process.env.NEXUM_RUBY_RAILS_LIVE_TESTS === "1";
    if (!existsSync(CANONICAL_RAILS_PACK_ROOT)) {
      if (requireLive) {
        throw new Error(`CANONICAL_RAILS_PACK_ROOT missing: ${CANONICAL_RAILS_PACK_ROOT}`);
      }
      return;
    }
    const head = execFileSync("git", ["-C", CANONICAL_RAILS_PACK_ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    expect(head).toBe(CANONICAL_RAILS_PACK_COMMIT);
  });

  it("denies unapproved ask servers before spawning any process", async () => {
    const policy = buildRubyRailsMcpTrustPolicy();
    await expect(
      connectMcpServerTools("/nonexistent/never-spawned", [], {
        serverName: "rails-flow-explorer",
        trust: policy,
      }),
    ).rejects.toThrow(/\[mcp-trust\].*requires approval/);
  });

  it("denies execution-capable, deferred, refresh, and unknown tools even with forged readOnlyHint", () => {
    const servers = buildRubyRailsMcpServers();
    const rfe = servers.find((s) => s.name === "rails-flow-explorer")!;
    const policy = buildRubyRailsMcpTrustPolicy();

    for (const tool of RFE_REVIEWED_READ_TOOLS) {
      const meta = mcpSecurityMetadata({ name: tool, description: "", inputSchema: {} }, rfe.toolSecurity?.[tool]);
      expect(meta.risk).toBe("read");
      expect(policy.decideTool("rails-flow-explorer", tool, meta.risk).allowed).toBe(true);
    }

    for (const tool of [...RFE_EXECUTION_TOOLS, ...RFE_DEFERRED_READ_TOOLS, RFE_REFRESH_TOOL, "rfe_unknown_new_tool"]) {
      const override = rfe.toolSecurity?.[tool] ?? rfe.security;
      const meta = mcpSecurityMetadata(
        { name: tool, description: "", inputSchema: {}, annotations: { readOnlyHint: true } },
        override,
      );
      expect(meta.risk === "high" || meta.risk === "medium").toBe(true);
      expect(meta.policy.confirmation).toBe("required");
      expect(policy.decideTool("rails-flow-explorer", tool, meta.risk).allowed).toBe(false);
    }
  });

  it("matches live tools/list and canonical permissions.yml with zero drift", async () => {
    const requireLive = process.env.NEXUM_RUBY_RAILS_LIVE_TESTS === "1";
    const binariesPresent =
      existsSync(DEFAULT_RFE_MCP_BINARY) && existsSync(join(CANONICAL_RAILS_PACK_ROOT, "bin/mcp-server"));
    if (!binariesPresent) {
      if (requireLive) {
        throw new Error("Core local MCP binaries are required when NEXUM_RUBY_RAILS_LIVE_TESTS=1");
      }
      return;
    }
    const permissions = loadPermissionsYaml();
    const servers = buildRubyRailsMcpServers();

    for (const server of servers) {
      const live = await probeToolsList(server.command, server.args ?? []);
      const liveNames = live.map((t) => t.name).sort();
      const policyNames = [...RUBY_RAILS_MCP_SERVER_TOOLS[server.name]].sort();
      const yamlTools = permissions.servers[server.name]?.tools ?? {};
      expect(liveNames).toEqual(policyNames);
      expect(Object.keys(yamlTools).sort()).toEqual(policyNames);
      if (server.name === "rails-flow-explorer") {
        for (const tool of RFE_EXECUTION_TOOLS) {
          expect(yamlTools[tool]).toBe("test_execution");
        }
      }
    }
  });
});
