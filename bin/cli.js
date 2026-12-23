#!/usr/bin/env node
// No `import 'dotenv/config'`: a workspace .env is repository content and is
// loaded only once the workspace is trusted (see src/cli/workspace-trust.ts).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// package.json "engines" declares Node >= 22, but npm only warns on other runtimes.
// Fail here with the reason instead of crashing later on an unsupported API.
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 22) {
  process.stderr.write(`nexum requires Node.js 22 or newer (this is ${process.versions.node}).\n`);
  process.exit(1);
}

// --yolo: approve every destructive tool call without prompting (sets
// NEXUM_AUTO_APPROVE, same as the env var). Stripped from argv before command
// parsing so it can appear anywhere, e.g. `nexum --yolo "task"` or `nexum fix --yolo "issue"`.
// Note: this only bypasses the confirmation prompt — policy denial rules
// (force push, secrets, .nexum mutation, etc.) still apply; see
// AGENTS.md §7.18 "first decision wins".
{
  const args = process.argv.slice(2);
  const yoloIndex = args.indexOf("--yolo");
  if (yoloIndex !== -1) {
    args.splice(yoloIndex, 1);
    process.env.NEXUM_AUTO_APPROVE = "true";
    process.argv = [process.argv[0], process.argv[1], ...args];
  }
}

const [command] = process.argv.slice(2);

// Harness evolution activates an accepted candidate by pointing nexum.harness.json
// at its commit. An agent-running command started from this checkout runs that
// commit instead of the installed code (src/platform/harness-launcher.ts).
// NEXUM_HARNESS=current opts out for one run.
{
  const { runActiveHarness } = await import("../dist/platform/harness-launcher.js");
  const exitCode = await runActiveHarness({
    command,
    argv: process.argv.slice(2),
    packageRoot: join(dirname(fileURLToPath(import.meta.url)), ".."),
  });
  if (exitCode !== null) process.exit(exitCode);
}

if (command === "--version" || command === "-v") {
  const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "../package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  console.log(`${pkg.name} v${pkg.version}`);
  process.exit(0);
}

if (command === "--help" || command === "-h") {
  console.log(`
Nexum — Autonomous Software Engineering Agent Runtime & Workspace

Usage:
  nexum                         Launch interactive terminal workspace
  nexum "<task>"                Start a mission for the specified task
  nexum fix "<issue>"           Investigate, plan, implement, and verify fix
  nexum issue <number>          Resolve GitHub issue end-to-end and prepare PR
  nexum rpc                     Start JSON-RPC agent server over stdio
  nexum serve                   Start the Nexum Local Host (HTTP + SSE)
  nexum session <list|show|attach>  Client commands against a running nexum serve
  nexum telegram [--url <host>] Relay a running nexum serve to a Telegram chat
  nexum ci-healer <tick|plan|status> --config <path>
                                Heal failing GitHub Actions runs (see src/domains/ci-healer)
  nexum doctor                  Run system, workspace, and model diagnostics
  nexum cloud-check             Verify Ollama Cloud connectivity, metering and budget guard
  nexum trust [status|revoke]   Review and trust this workspace's settings and .env
  nexum asl [validate|graph]    Architecture definition commands
  nexum mission <start|status|resume|cancel|audit>
                                Deterministic mission management surface (SPEC §14)
  nexum eval <dataset.json>     Score real agent runs against an evaluation dataset
  nexum benchmark [options]    Benchmark discovered models across built-in cases
  nexum evolve [options]        Harness evolution and self-development commands
  nexum plugins sandbox <file>  Trial-run a plugin in the worker sandbox
  nexum plugins verify [id…]    Re-verify installed marketplace plugins
  nexum marketplace keys …      Publisher trust store management
  nexum mcp trust …             MCP server trust approvals & policy preview
  nexum credentials …           Credential resolution preview (redacted)
  nexum capabilities …          Capability attestation authority & ledger

Options:
  -h, --help                    Show this help message
  -v, --version                 Show version
  --yolo                        Auto-approve confirmation prompts (NEXUM_AUTO_APPROVE);
                                 policy denial rules still apply
`);
  process.exit(0);
}

if (command === "trust") {
  const { runTrustCli } = await import("../dist/cli/trust.js");
  process.exit(await runTrustCli(process.argv.slice(3)));
}

// Settings a repository ships (.nexum/config.json, .env, …) apply only once the
// workspace is trusted. The interactive UI asks; every other command runs
// without them and says so on stderr.
{
  const nonInteractive = [
    "doctor",
    "evolve",
    "plugins",
    "marketplace",
    "mcp",
    "credentials",
    "capabilities",
    "rpc",
    "asl",
    "mission",
    "ci-healer",
    "cloud-check",
    "telegram",
  ];
  const { ensureWorkspaceTrust } = await import("../dist/cli/trust.js");
  await ensureWorkspaceTrust({ interactive: !nonInteractive.includes(command) });
  const { applyEnvFiles } = await import("../dist/cli/config.js");
  applyEnvFiles();
}

if (command === "doctor") {
  const { runDoctor } = await import("../dist/cli/doctor.js");
  const report = await runDoctor();
  console.log("=== Nexum Doctor ===");
  console.log(report.lines.join("\n"));
  process.exit(report.ok ? 0 : 1);
}

if (command === "cloud-check") {
  const { runCloudCheck } = await import("../dist/cli/cloud-check.js");
  const args = process.argv.slice(3);
  const noCall = args.includes("--no-call");
  const modelIdx = args.indexOf("--model");
  const costIdx = args.indexOf("--max-cost");
  const report = await runCloudCheck({
    noCall,
    model: modelIdx >= 0 ? args[modelIdx + 1] : undefined,
    maxCost: costIdx >= 0 ? Number(args[costIdx + 1]) : undefined,
  });
  console.log("=== Nexum Cloud Check ===");
  console.log(report.lines.join("\n"));
  process.exit(report.ok ? 0 : 1);
}

if (command === "eval") {
  const { runEvalCommand } = await import("../dist/evaluation/cli.js");
  process.exit(await runEvalCommand(process.argv.slice(3)));
}

if (command === "mission") {
  const { runMissionCli } = await import("../dist/cli/mission-cli.js");
  process.exit(await runMissionCli(process.argv.slice(3)));
}

if (command === "benchmark") {
  const { runBenchmarkCli } = await import("../dist/benchmark/cli.js");
  process.exit(await runBenchmarkCli(process.argv.slice(3)));
}

if (command === "evolve") {
  const { runEvolutionCli } = await import("../dist/evolution/cli.js");
  try {
    process.exit(await runEvolutionCli(process.argv.slice(3)));
  } catch (err) {
    // NEX-016: a thrown guard (e.g. candidate evaluation without --benchmark)
    // is a failed run, never an unhandled rejection with an arbitrary code.
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

// Trust & security command areas (plugins / marketplace / mcp / credentials /
// capabilities). Everything else falls through to the interactive UI.
if (["plugins", "marketplace", "mcp", "credentials", "capabilities"].includes(command)) {
  const { runSecurityCli } = await import("../dist/cli/security.js");
  const code = await runSecurityCli(command, process.argv.slice(3));
  process.exit(code);
}

if (command === "rpc") {
  const { main } = await import("../dist/cli/rpc.js");
  // main() returns once the server is wired; it must not exit here. The stdin 'end'
  // and SIGINT/SIGTERM handlers own process exit, so a premature exit(0) here would
  // kill the server before the first request is answered.
  await main(process.argv.slice(3));
}

if (command === "serve") {
  const { main } = await import("../dist/cli/serve.js");
  await main(process.argv.slice(3));
  // Blocks until SIGINT/SIGTERM; the cleanup handler calls process.exit(0).
}

// Non-interactive by design: a scheduled run must never prompt about workspace trust.
if (command === "ci-healer") {
  const { runCiHealerCli } = await import("../dist/domains/ci-healer/index.js");
  process.exit(await runCiHealerCli(process.argv.slice(3)));
}

if (command === "session") {
  const { main } = await import("../dist/cli/session.js");
  await main(process.argv.slice(3));
  process.exit(0);
}

if (command === "telegram") {
  const { main } = await import("../dist/cli/telegram.js");
  await main(process.argv.slice(3));
  // Returns when the poll loop stops (SIGINT/SIGTERM) or setup failed; exitCode says which.
  process.exit();
}

if (command === "chat") {
  const { runChatCli } = await import("../dist/cli/chat.js");
  await runChatCli(process.argv.slice(3));
  process.exit(0);
}

// rpc and serve keep running on their own handlers; only other commands reach the interactive UI.
if (command !== "rpc" && command !== "serve" && command !== "telegram") await import("../dist/ui/index.js");
