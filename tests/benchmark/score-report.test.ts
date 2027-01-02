import { scoreByModel, scoreByCategory, scoreMatrix } from "../../src/benchmark/score.js";
import { formatReport, formatCategoryReport, formatMatrixReport } from "../../src/benchmark/report.js";
import { BenchmarkResult, ModelScore } from "../../src/benchmark/types.js";

function modelScore(overrides: Partial<ModelScore>): ModelScore {
  return {
    model: "m",
    tier: "local",
    cases: 1,
    passRate: 1,
    avgLatencyMs: 100,
    avgTokensPerSec: 10,
    avgTurnsPerSuccess: null,
    avgToolCallsPerSuccess: null,
    avgTokensPerSuccess: null,
    totalCostUsd: null,
    costPerSuccessUsd: null,
    cacheHitRate: null,
    ...overrides,
  };
}

function result(overrides: Partial<BenchmarkResult>): BenchmarkResult {
  return {
    model: "qwen3:8b",
    tier: "local",
    caseId: "c1",
    pass: true,
    latencyMs: 100,
    tokensPerSec: 20,
    tokens: 0,
    tokensEstimated: false,
    ...overrides,
  };
}

describe("scoreByModel", () => {
  it("groups results by tier+model and computes pass rate", () => {
    const results = [
      result({ model: "a", caseId: "c1", pass: true, latencyMs: 100, tokensPerSec: 10 }),
      result({ model: "a", caseId: "c2", pass: false, latencyMs: 200, tokensPerSec: 30 }),
      result({ model: "b", tier: "cloud", caseId: "c1", pass: true, latencyMs: 50, tokensPerSec: null }),
    ];

    const scores = scoreByModel(results);
    const a = scores.find((s) => s.model === "a")!;
    const b = scores.find((s) => s.model === "b")!;

    expect(a.cases).toBe(2);
    expect(a.passRate).toBe(0.5);
    expect(a.avgLatencyMs).toBe(150);
    expect(a.avgTokensPerSec).toBe(20);

    expect(b.tier).toBe("cloud");
    expect(b.passRate).toBe(1);
    expect(b.avgTokensPerSec).toBeNull();
  });

  it("returns an empty array for no results", () => {
    expect(scoreByModel([])).toEqual([]);
  });
});

describe("formatReport", () => {
  it("ranks by pass rate then latency, higher pass rate first", () => {
    const report = formatReport([
      modelScore({ model: "slow-perfect", cases: 2, passRate: 1, avgLatencyMs: 500, avgTokensPerSec: 10 }),
      modelScore({ model: "fast-imperfect", cases: 2, passRate: 0.5, avgLatencyMs: 50, avgTokensPerSec: 40 }),
    ]);

    const lines = report.split("\n");
    const perfectLine = lines.findIndex((l) => l.includes("slow-perfect"));
    const imperfectLine = lines.findIndex((l) => l.includes("fast-imperfect"));
    expect(perfectLine).toBeLessThan(imperfectLine);
    expect(report).toContain("100%");
    expect(report).toContain("50%");
  });

  it("displays efficiency and cost columns with n/a for unknown values", () => {
    const report = formatReport([
      modelScore({
        model: "gemma4",
        tier: "cloud",
        avgTurnsPerSuccess: 2.5,
        avgToolCallsPerSuccess: 4,
        avgTokensPerSuccess: 1200,
        costPerSuccessUsd: 0.0025,
        cacheHitRate: 0.25,
      }),
      modelScore({ model: "local-unknown", tier: "local" }),
    ]);
    expect(report).toContain("steps/ok");
    expect(report).toContain("tools/ok");
    expect(report).toContain("tok/ok");
    expect(report).toContain("$/ok");
    expect(report).toContain("cache%");
    expect(report).toContain("2.5");
    expect(report).toContain("$0.0025");
    expect(report).toContain("25%");
    expect(report).toContain("n/a");
  });

  it("handles no results", () => {
    expect(formatReport([])).toBe("(no benchmark results)");
  });
});

describe("efficiency and matrix scoring", () => {
  it("computes per-success efficiency metrics and cache hit rate", () => {
    const results = [
      result({
        model: "gemma4",
        tier: "cloud",
        caseId: "c1",
        pass: true,
        turns: 2,
        toolCalls: 3,
        tokens: 1000,
        promptTokens: 800,
        cachedPromptTokens: 200,
        costUsd: 0.002,
        costUnknown: false,
      }),
      result({
        model: "gemma4",
        tier: "cloud",
        caseId: "c2",
        pass: true,
        turns: 4,
        toolCalls: 5,
        tokens: 2000,
        promptTokens: 1600,
        cachedPromptTokens: 400,
        costUsd: 0.004,
        costUnknown: false,
      }),
      result({
        model: "gemma4",
        tier: "cloud",
        caseId: "c3",
        pass: false,
        turns: 6,
        toolCalls: 9,
        tokens: 3000,
        promptTokens: 1600,
        cachedPromptTokens: 400,
        costUsd: 0.006,
        costUnknown: false,
      }),
    ];

    const [score] = scoreByModel(results);
    expect(score.avgTurnsPerSuccess).toBe(3);
    expect(score.avgToolCallsPerSuccess).toBe(4);
    expect(score.avgTokensPerSuccess).toBe(1500);
    expect(score.totalCostUsd).toBeCloseTo(0.012, 6);
    expect(score.costPerSuccessUsd).toBeCloseTo(0.006, 6);
    expect(score.cacheHitRate).toBeCloseTo(0.2, 6);
  });

  it("leaves cost and efficiency metrics null when unknown or when no cases pass", () => {
    const results = [result({ pass: false, turns: 3, toolCalls: 2, tokens: 500, costUnknown: true })];
    const [score] = scoreByModel(results);
    expect(score.avgTurnsPerSuccess).toBeNull();
    expect(score.avgToolCallsPerSuccess).toBeNull();
    expect(score.avgTokensPerSuccess).toBeNull();
    expect(score.totalCostUsd).toBeNull();
    expect(score.costPerSuccessUsd).toBeNull();
    expect(score.cacheHitRate).toBeNull();
  });

  it("groups matrix cells by tier, model, driver, and category and formats them", () => {
    const results = [
      result({
        model: "gemma4",
        tier: "cloud",
        driver: "model",
        category: "tool-calling",
        pass: true,
        turns: 1,
        toolCalls: 0,
        costUsd: 0.001,
        costUnknown: false,
      }),
      result({
        model: "gemma4",
        tier: "cloud",
        driver: "agent",
        category: "tool-calling",
        pass: false,
        turns: 2,
        toolCalls: 2,
        costUnknown: true,
      }),
    ];
    const cells = scoreMatrix(results);
    expect(cells).toHaveLength(2);
    const modelCell = cells.find((c) => c.driver === "model")!;
    const agentCell = cells.find((c) => c.driver === "agent")!;
    expect(modelCell.passRate).toBe(1);
    expect(modelCell.costPerSuccessUsd).toBeCloseTo(0.001, 6);
    expect(agentCell.passRate).toBe(0);
    expect(agentCell.costPerSuccessUsd).toBeNull();

    const formatted = formatMatrixReport(cells);
    expect(formatted).toContain("cloud/gemma4");
    expect(formatted).toContain("agent");
    expect(formatted).toContain("tool-calling");
    expect(formatted).toContain("n/a");
  });
});

describe("scoreByCategory", () => {
  it("groups results by category (flat across models) and computes pass rate", () => {
    const results = [
      result({ category: "tool-calling", pass: true }),
      result({ category: "tool-calling", pass: false }),
      result({ model: "b", category: "reasoning", pass: true }),
    ];

    const scores = scoreByCategory(results);
    const toolCalling = scores.find((s) => s.category === "tool-calling")!;
    const reasoning = scores.find((s) => s.category === "reasoning")!;

    expect(toolCalling.cases).toBe(2);
    expect(toolCalling.passRate).toBe(0.5);
    expect(reasoning.passRate).toBe(1);
  });

  it("groups uncategorized results together", () => {
    const scores = scoreByCategory([result({ category: undefined, pass: true })]);
    expect(scores).toEqual([{ category: "uncategorized", cases: 1, passRate: 1 }]);
  });

  it("returns an empty array for no results", () => {
    expect(scoreByCategory([])).toEqual([]);
  });
});

describe("formatCategoryReport", () => {
  it("ranks by pass rate, highest first", () => {
    const report = formatCategoryReport([
      { category: "tool-calling", cases: 4, passRate: 0.5 },
      { category: "reasoning", cases: 2, passRate: 1 },
    ]);
    const lines = report.split("\n");
    expect(lines.findIndex((l) => l.includes("reasoning"))).toBeLessThan(
      lines.findIndex((l) => l.includes("tool-calling")),
    );
  });

  it("handles no results", () => {
    expect(formatCategoryReport([])).toBe("(no category results)");
  });
});
