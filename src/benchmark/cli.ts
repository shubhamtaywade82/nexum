#!/usr/bin/env node
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { Provider } from "../models/adapters/provider.js";
import { InferenceDispatcher } from "../models/gateway/inference-dispatcher.js";
import { ModelCatalog, isEmbeddingModel } from "../models/catalog.js";
import { loadConfig } from "../cli/config.js";
import { Agent } from "../cli/agent.js";
import { createAgentDriver } from "./agent-driver.js";
import { runBenchmark, BenchmarkTarget } from "./runner.js";
import { BUILTIN_CASES } from "./cases.js";
import { buildAgenticCases } from "./cases-agentic.js";
import { buildHarnessCases } from "./cases-harness.js";
import { buildExecutionCases } from "./cases-execution.js";
import { buildGoldenCodingCases } from "./cases-golden-coding.js";
import { BenchmarkCase } from "./types.js";
import { scoreByModel, scoreByCategory, scoreMatrix } from "./score.js";
import { formatReport, formatCategoryReport, formatMatrixReport } from "./report.js";

/**
 * CLI entry for `nexum benchmark`. Exported so bin/cli.js can dispatch to the
 * compiled dist/ module; the isDirectRun guard at the bottom keeps
 * `npm run benchmark` (tsx src/benchmark/cli.ts) working unchanged.
 */
export async function runBenchmarkCli(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string", short: "m" },
      // "cloud" or "local": benchmark only that tier's models.
      tier: { type: "string" },
      category: { type: "string", short: "c" },
      timeout: { type: "string", short: "t" },
      verbose: { type: "boolean", short: "v" },
      json: { type: "boolean" },
      // "agent" runs agentic cases through the harness's own Agent; "model" (default) calls the model directly.
      driver: { type: "string" },
      // Runs per case. One run is one sample; the evolution loop uses several so a flaky case shows as flaky.
      repeats: { type: "string" },
    },
  });
  const repeats = values.repeats === undefined ? 1 : Number(values.repeats);
  if (!Number.isInteger(repeats) || repeats < 1) {
    console.error(`--repeats must be a positive integer (got "${values.repeats}").`);
    return 2;
  }
  const driverName = values.driver ?? "model";
  if (driverName !== "model" && driverName !== "agent") {
    console.error(`Unknown --driver "${driverName}" (expected "model" or "agent").`);
    return 1;
  }
  const timeoutMs = values.timeout ? Number(values.timeout) : undefined;
  const verbose = values.verbose ?? false;

  const cfg = loadConfig();

  const local = new Provider({ tier: "local", model: cfg.model, host: cfg.tier === "local" ? cfg.host : undefined });
  const cloud = cfg.apiKey
    ? new Provider({
        tier: "cloud",
        model: cfg.model,
        apiKey: cfg.apiKey,
        apiKeys: cfg.apiKeys,
        host: cfg.tier === "cloud" ? cfg.host : undefined,
      })
    : undefined;

  const catalog = new ModelCatalog(local, cloud, cfg.quickModel, cfg.tier);
  const allModels = (await catalog.refresh()).filter((m) => m.capabilities.length > 0 && !isEmbeddingModel(m.name));

  const modelFilter = values.model?.toLowerCase();
  const tierFilter = values.tier;
  if (tierFilter !== undefined && tierFilter !== "cloud" && tierFilter !== "local") {
    console.error(`Unknown --tier "${tierFilter}" (expected "cloud" or "local").`);
    return 2;
  }
  const models = allModels.filter(
    (m) => (!modelFilter || m.name.toLowerCase().includes(modelFilter)) && (!tierFilter || m.tier === tierFilter),
  );

  if (allModels.length === 0) {
    console.error("No models discovered (local Ollama unreachable and no cloud API key configured).");
    return 1;
  }
  if (models.length === 0) {
    console.error(
      `No discovered model matches --model "${values.model}". Available: ${allModels.map((m) => m.name).join(", ")}`,
    );
    return 1;
  }

  // Every benchmark call is dispatched and accounted, with the target's model pinned on each call.
  const dispatcher = new InferenceDispatcher({ lanes: { local, cloud } });
  const targets: BenchmarkTarget[] = models.map((m) => ({
    model: m.name,
    tier: m.tier,
    provider: dispatcher.port({ lane: m.tier === "local" ? "local" : "cloud", purpose: "benchmark", model: m.name }),
  }));

  // Execution cases spin up a real (shared, read-only) temp workspace once —
  // safe to reuse across targets since they don't mutate state, unlike the
  // agentic cases' error-recovery case, which needs a fresh call-count
  // closure per target (see buildAgenticCases/runBenchmark's factory note).
  const executionCases = await buildExecutionCases();
  const goldenCodingCases = await buildGoldenCodingCases();
  const categoryFilter = values.category;
  const buildCases = (): BenchmarkCase[] => {
    const all = [
      ...BUILTIN_CASES,
      ...buildAgenticCases(),
      ...buildHarnessCases(),
      ...executionCases,
      ...goldenCodingCases,
    ];
    return categoryFilter ? all.filter((c) => c.category === categoryFilter) : all;
  };

  // One fresh Agent per case, built from this workspace's own config: the harness under test.
  // The quick model is pinned to the target so routing does not swap the executor mid-case;
  // any other model the router still picks is reported in the result's modelsUsed.
  const agentDriver =
    driverName === "agent"
      ? createAgentDriver(({ workspaceRoot, target, events }) => {
          const agent = new Agent({
            config: {
              ...cfg,
              workspaceRoot,
              model: target.model,
              tier: target.tier,
              quickModel: target.model,
              autoApprove: false,
            },
            events,
          });
          agent.approvalMode = "auto-edit";
          return agent;
        })
      : undefined;

  const caseCount = buildCases().filter((c) => !agentDriver || c.kind === "agentic").length;
  if (caseCount === 0) {
    console.error(`No case matches --category "${values.category}".`);
    return 1;
  }

  if (!values.json) console.log(`Benchmarking ${models.length} model(s) across ${caseCount} case(s)...\n`);

  const results = await runBenchmark(targets, buildCases, {
    timeoutMs,
    repeats,
    agentDriver,
    onProgress: values.json
      ? undefined
      : (e) => {
          if (e.status === "running") {
            console.log(`  [${e.index + 1}/${e.total}] ${e.tier}/${e.model} — ${e.caseId} ...`);
          } else {
            const outcome = e.error ? `ERROR: ${e.error}` : e.pass ? "pass" : "fail";
            const reasonSuffix = verbose && e.reason ? ` — ${e.reason}` : "";
            console.log(
              `  [${e.index + 1}/${e.total}] ${e.tier}/${e.model} — ${e.caseId} -> ${outcome} (${e.latencyMs}ms)${reasonSuffix}`,
            );
          }
        },
    onToolCall: verbose
      ? (e) => {
          console.log(`      turn ${e.turn + 1}: ${e.name}(${JSON.stringify(e.args)}) -> ${JSON.stringify(e.result)}`);
        }
      : undefined,
  });
  // Machine-readable mode: the evolution CLI's subprocess evaluator consumes
  // exactly this array (see evolution/cli.ts parseBenchmarkJson). One JSON
  // array on stdout, nothing else printed.
  if (values.json) {
    console.log(JSON.stringify(results));
    return 0;
  }

  console.log();
  const failures = results.filter((r) => !r.pass);

  console.log(formatReport(scoreByModel(results)));
  const categoryScores = scoreByCategory(results);
  console.log("\nBy category:\n");
  console.log(formatCategoryReport(categoryScores));
  if (models.length > 1 || categoryScores.length > 1) {
    console.log("\nMatrix (model x driver x category):\n");
    console.log(formatMatrixReport(scoreMatrix(results)));
  }

  if (failures.length) {
    console.log("\nFailures:");
    for (const f of failures) {
      console.log(`  ${f.tier}/${f.model} — ${f.caseId}: ${f.error ?? f.reason ?? "unknown"}`);
    }
  }
  return failures.length ? 1 : 0;
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  runBenchmarkCli(process.argv.slice(2))
    .catch((e) => {
      console.error(e);
      return 1;
    })
    .then((code) => {
      // A timed-out case's underlying fetch may still be in flight (withTimeout
      // stops waiting on it but doesn't abort it) — force exit instead of
      // letting a dangling request/socket keep the process alive indefinitely.
      process.exit(code ?? 0);
    });
}
