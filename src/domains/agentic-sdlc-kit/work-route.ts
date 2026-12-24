/** `kit work route <goal> --json` (Kit >= 2.13.0): how the Kit classifies a goal. */

import { GovernedRunKindSchema, WORK_ROUTE_SCHEMA_VERSION } from "@agentic-sdlc-kit/contracts";
import { z } from "zod";

// Not the contract's strict WorkRouteSchema: a key added by a newer Kit must not refuse every mission.
const workRouteSchema = z.looseObject({
  schemaVersion: z.literal(WORK_ROUTE_SCHEMA_VERSION),
  governedRun: GovernedRunKindSchema.nullable(),
});

export const WORK_ROUTE_GOAL_REFUSAL = "work-route goal is empty or starts with '-'";

/** Goal → argv with the goal as one element; null when the Kit would read it as an option. */
export function workRouteArgv(goal: unknown): string[] | null {
  if (typeof goal !== "string") return null;
  const request = goal.trim();
  if (request.length === 0 || request.startsWith("-")) return null;
  return ["work", "route", request, "--json"];
}

/** True when the parsed output carries the route fields Nexum relies on. */
export function isWorkRoute(parsed: unknown): boolean {
  return workRouteSchema.safeParse(parsed).success;
}
