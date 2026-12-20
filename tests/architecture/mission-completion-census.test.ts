/**
 * TK-03 (Dec 19 ticket list, ECO-002 prefactor): one completion path.
 *
 * A Kit-governed task in Nexum is a mission. A mission reaches `completed`
 * in exactly one place, `src/orchestration/mission/mission-completion.ts`,
 * so the Kit completion gate (TK-04) has a single function to guard. This
 * census fails when any other source file moves a mission lifecycle to
 * `completed`, or when the orchestration plane builds a `completed` mission
 * outcome anywhere else.
 *
 * Limits (stated so nobody over-reads a green run): the scan is textual. It
 * catches literal `transition("completed" ...)` and `finish(..., "completed")`
 * calls, in any quote style. It does not catch a target state passed in a
 * variable. The Kit orchestration port's per-task `status` is out of scope:
 * it reports a delegated task's result back to the Kit, which owns
 * verification (ADR-0018 in the Kit repo).
 */
import { describe, it, expect } from "@jest/globals";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const SRC = resolve(process.cwd(), "src");
const COMPLETION_SITE = join("orchestration", "mission", "mission-completion.ts");

/** A lifecycle transition whose target state is the literal `completed`. */
const TRANSITION_TO_COMPLETED = /\.transition\(\s*["'`]completed["'`]/g;
/** A mission outcome built with the literal outcome `completed`. */
const FINISH_COMPLETED = /\bfinish\([^;]*?,\s*["'`]completed["'`]\s*\)/gs;

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

function hits(source: string, pattern: RegExp): number {
  return [...source.matchAll(pattern)].length;
}

function rel(file: string): string {
  return relative(SRC, file).split(sep).join("/");
}

describe("TK-03 mission completion census", () => {
  it("the census patterns detect the forms they claim to detect", () => {
    // Independent fixtures, not the code under test: each must be found.
    expect(hits(`this.transition("completed", "x")`, TRANSITION_TO_COMPLETED)).toBe(1);
    expect(hits(`lifecycle.transition( 'completed' , r)`, TRANSITION_TO_COMPLETED)).toBe(1);
    expect(hits(`return this.finish("done", "completed");`, FINISH_COMPLETED)).toBe(1);
    expect(hits(`return this.finish(\n  \`a, b\`,\n  'completed'\n);`, FINISH_COMPLETED)).toBe(1);
    // ...and these must not be.
    expect(hits(`this.transition("completing", "x")`, TRANSITION_TO_COMPLETED)).toBe(0);
    expect(hits(`return this.finish("why", "failed");`, FINISH_COMPLETED)).toBe(0);
  });

  it("only the completion site moves a mission lifecycle to completed", () => {
    const violations = sourceFiles(SRC)
      .filter((file) => rel(file) !== COMPLETION_SITE.split(sep).join("/"))
      .filter((file) => hits(readFileSync(file, "utf8"), TRANSITION_TO_COMPLETED) > 0)
      .map(rel);
    expect(violations).toEqual([]);
  });

  it("only the completion site builds a completed mission outcome in the orchestration plane", () => {
    const violations = sourceFiles(join(SRC, "orchestration"))
      .filter((file) => rel(file) !== COMPLETION_SITE.split(sep).join("/"))
      .filter((file) => hits(readFileSync(file, "utf8"), FINISH_COMPLETED) > 0)
      .map(rel);
    expect(violations).toEqual([]);
  });

  it("the completion site exists and is the path the coordinator uses", () => {
    const site = join(SRC, COMPLETION_SITE);
    expect(existsSync(site)).toBe(true);
    const source = readFileSync(site, "utf8");
    expect(hits(source, TRANSITION_TO_COMPLETED)).toBe(1);
    expect(hits(source, FINISH_COMPLETED)).toBe(1);
    const coordinator = readFileSync(join(SRC, "orchestration", "mission", "mission-coordinator.ts"), "utf8");
    expect(coordinator).toMatch(/from\s+["']\.\/mission-completion\.js["']/);
    expect(coordinator).toMatch(/\bcompleteMission\(/);
  });
});
