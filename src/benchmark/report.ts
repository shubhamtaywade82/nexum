import { CategoryScore, MatrixCell, ModelScore } from "./types.js";

function renderTable(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const formatRow = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join("  ");
  return [formatRow(header), formatRow(widths.map((w) => "-".repeat(w))), ...rows.map(formatRow)].join("\n");
}

function fmtNum(value: number | null, digits = 1): string {
  return value !== null ? value.toFixed(digits) : "n/a";
}

function fmtUsd(value: number | null): string {
  return value !== null ? `$${value.toFixed(4)}` : "n/a";
}

function fmtPct(value: number | null): string {
  return value !== null ? `${Math.round(value * 100)}%` : "n/a";
}

export function formatReport(scores: ModelScore[]): string {
  if (scores.length === 0) return "(no benchmark results)";

  const ranked = [...scores].sort((a, b) => b.passRate - a.passRate || a.avgLatencyMs - b.avgLatencyMs);
  const rows = ranked.map((s) => [
    `${s.tier}/${s.model}`,
    fmtPct(s.passRate),
    `${Math.round(s.avgLatencyMs)}ms`,
    s.avgTokensPerSec !== null ? `${s.avgTokensPerSec.toFixed(1)} tok/s` : "n/a",
    fmtNum(s.avgTurnsPerSuccess),
    fmtNum(s.avgToolCallsPerSuccess),
    s.avgTokensPerSuccess !== null ? String(Math.round(s.avgTokensPerSuccess)) : "n/a",
    fmtUsd(s.costPerSuccessUsd),
    fmtPct(s.cacheHitRate),
    String(s.cases),
  ]);

  return renderTable(
    ["model", "pass rate", "avg latency", "avg tok/s", "steps/ok", "tools/ok", "tok/ok", "$/ok", "cache%", "cases"],
    rows,
  );
}

export function formatCategoryReport(scores: CategoryScore[]): string {
  if (scores.length === 0) return "(no category results)";

  const ranked = [...scores].sort((a, b) => b.passRate - a.passRate);
  const rows = ranked.map((s) => [s.category, fmtPct(s.passRate), String(s.cases)]);
  return renderTable(["category", "pass rate", "cases"], rows);
}

export function formatMatrixReport(cells: MatrixCell[]): string {
  if (cells.length === 0) return "(no matrix results)";

  const sorted = [...cells].sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.driver.localeCompare(b.driver) ||
      b.passRate - a.passRate ||
      a.model.localeCompare(b.model),
  );
  const rows = sorted.map((c) => [
    `${c.tier}/${c.model}`,
    c.driver,
    c.category,
    fmtPct(c.passRate),
    fmtNum(c.avgTurnsPerSuccess),
    fmtNum(c.avgToolCallsPerSuccess),
    fmtUsd(c.costPerSuccessUsd),
    String(c.cases),
  ]);
  return renderTable(["model", "driver", "category", "pass rate", "steps/ok", "tools/ok", "$/ok", "cases"], rows);
}
