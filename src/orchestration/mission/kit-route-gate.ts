/** Decides whether a mission may start without a Kit feature/fix binding (SPEC §10.5). */

import { GovernedRunKindSchema } from "@agentic-sdlc-kit/contracts";
import { z } from "zod";
import type { KitOutcome } from "./verification.js";

export const KIT_BINDING_REQUIRED =
  "requireKitWorkflow mission has no Kit feature/fix binding — refused ungated (SPEC §10.5)";

/** Keeps raw Kit output well inside the mission.aborted summary limit. */
const MAX_FAILURE_DETAIL_CHARS = 500;

const routeAnswerSchema = z.looseObject({ governedRun: GovernedRunKindSchema.nullable() });

export interface KitRouteGateInput {
  requireKitWorkflow: boolean;
  isBound: boolean;
  /** The Kit's `work-route` outcome; null when no Kit was available to ask. */
  route: KitOutcome | null;
}

/** Returns the refusal reason, or null when the mission may proceed. */
export function kitRouteRefusal({ requireKitWorkflow, isBound, route }: KitRouteGateInput): string | null {
  if (isBound) return null;
  if (requireKitWorkflow) return KIT_BINDING_REQUIRED;
  if (route === null) return null;

  const answer = routeAnswerSchema.safeParse(route.parsed);
  if (!route.ok || !answer.success) return `kit work route failed: ${failureDetail(route)}`;

  const kind = answer.data.governedRun;
  if (kind === null) return null;
  return (
    `the Kit routes this goal as a governed ${kind}: run 'kit ${kind} <ID> start', ` +
    `then 'nexum mission start "<goal>" --kit ${kind}:<ID>'`
  );
}

function failureDetail(route: KitOutcome): string {
  const detail = route.stderr.trim() || "the answer is not a valid work route";
  return `${route.failure ?? "parse"}: ${detail.slice(0, MAX_FAILURE_DETAIL_CHARS)}`;
}
