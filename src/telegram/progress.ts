import type { NexumPlanStepView } from "../protocol/types.js";

const EDIT_INTERVAL_MS = 3_000;
const TOOL_LINES = 6;

export interface Progress {
  plan(steps: NexumPlanStepView[]): Promise<void>;
  tool(name: string): Promise<void>;
  finish(status: string): Promise<void>;
}

export interface ProgressOptions {
  readonly label: string;
  readonly editText: (text: string) => Promise<void>;
  readonly now?: () => number;
}

/** One status message, edited at most every few seconds so a busy run stays inside Telegram's edit limits. */
export function createProgress(opts: ProgressOptions): Progress {
  const now = opts.now ?? Date.now;
  let steps: NexumPlanStepView[] = [];
  const tools: string[] = [];
  let lastEdit = 0;
  const render = (status: string): string => {
    const plan = steps.map((s) => `${s.done ? "☑" : "☐"} ${s.text}`);
    return [`${status} · ${opts.label}`, ...plan, ...tools.map((t) => `⚡ ${t}`)].join("\n");
  };
  const maybeEdit = async (): Promise<void> => {
    if (now() - lastEdit < EDIT_INTERVAL_MS) return;
    lastEdit = now();
    await opts.editText(render("▶ Running"));
  };
  return {
    plan: (next) => {
      steps = next;
      return maybeEdit();
    },
    tool: (name) => {
      tools.push(name);
      if (tools.length > TOOL_LINES) tools.shift();
      return maybeEdit();
    },
    finish: (status) => opts.editText(render(status)),
  };
}
