import type { PlanStep } from "./types.js";

const MARK: Partial<Record<PlanStep["status"], string>> = {
  completed: "✓",
  failed: "✗",
  blocked: "⊘",
  skipped: "–",
  rolledback: "↺",
};

const isUnverified = (s: PlanStep): boolean => s.status === "completed" && s.verified === false;

/** One-screen summary of a finished plan for the chat transcript. */
export function summarizePlan(steps: PlanStep[]): string {
  const done = steps.filter((s) => s.status === "completed").length;
  const failed = steps.filter((s) => s.status === "failed").length;
  const unverified = steps.filter(isUnverified).length;
  const head =
    failed > 0
      ? `Ran as a plan: ${done}/${steps.length} steps completed, ${failed} failed. /plan resumes what is left.`
      : `Ran as a plan: ${done}/${steps.length} steps completed.`;
  const note = unverified > 0 ? ` ${unverified} not verified.` : "";
  const lines = steps.map(
    (s) => `${MARK[s.status] ?? "·"} ${s.description}${isUnverified(s) ? " (not verified)" : ""}`,
  );
  return [`${head}${note}`, ...lines].join("\n");
}
