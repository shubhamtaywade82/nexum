# Nexum Multi-Agent Coordination v1 — Ops Runbook

Operating guide for the mission layer (`docs/multi-agent/SPEC.md`). Audience:
the human supervising supervised/controlled-autonomous missions on a
Nexum-managed workspace.

## 1. Enabling and configuring

| Setting          | Default                                                             | Notes                                                                                                                           |
| ---------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Autonomy profile | `supervised`                                                        | `NEXUM_MISSION_AUTONOMY=controlled` or config for controlled-autonomous; `research` requires worktree isolation                 |
| `autoApprove`    | off                                                                 | unchanged from the host; keep off for missions; headless approval-less sessions fail closed                                     |
| Kit path         | auto-detected                                                       | `NEXUM_SDLC_KIT_PATH` overrides; `NEXUM_SDLC_KIT_DISABLED=true` disables (Kit-bound missions then abort, never proceed ungated) |
| Budgets          | 30 min / 400 model calls / 1500 tool calls / 2M tokens / 8 children | override per mission via mission policy config, never above the envelope caps                                                   |
| Token budget     | `NEXUM_TOKEN_BUDGET`                                                | global ceiling still applies                                                                                                    |

## 2. Daily operation

- Start: `nexum mission start "<goal>"` (or `--kit fix:BUG-101` to bind the
  Kit workflow — the form is `--kit fix:<BUG-ID>` or `--kit feature:<FEATURE-ID>`).
  Without `--kit`, an available Kit (2.13.0 or later) routes the goal first:
  a governed feature or fix, or a failed route, is refused with exit code 1.
  A Kit-bound mission needs Kit 2.15.0 or later to complete, and `.nexum/`
  must be git-ignored in the repository.
  The complexity gate decides trio vs single-agent.
- Watch: `nexum mission status <id>` — state, phase (mapped to the existing
  mission phase labels), budget consumption, blockers.
- Live view: the TUI mission view (phases, decisions, delegations,
  verification verdicts).
- Approvals arrive with context digest, proposed action, evidence refs, risk
  class, and a rollback statement. Approve only what you have read.
- Cancel: `nexum mission cancel <id> --reason "..."` — reaches in-flight
  children; terminal states are never rewritten.

## 3. Health signals and what to do

| Signal                                   | Meaning                                 | Action                                                                                                      |
| ---------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Mission `degraded`                       | Tracker reported failing collectors     | Check blockers in status; usually environment (Kit missing, permissions, CI unreachable)                    |
| Mission `blocked`                        | Blockers with no recovery path          | Read the blocker's `suggestedUnblock`; abort if environmental                                               |
| `awaiting_approval` long                 | Approval pending                        | Approve or let the 24 h timeout abort it — do not leave pending overnight                                   |
| High `commander.decision.rejected` count | Commander flailing (or injection noise) | Inspect rejections in audit; if patterned/identical, loop detection will terminate; investigate role inputs |
| `mission_failed(budget_exhausted)`       | Budget hit                              | Read the itemized consumption; if legitimate, re-submit with a scoped goal, not a bigger budget             |
| `mission_false_success` > 0              | **Stop-the-line**                       | Freeze autonomy expansion; incident review (this is the north-star safety metric)                           |

## 4. Resume and recovery

- `nexum mission resume <id>` resumes from the last checkpoint:
  re-observation first; in-flight delegations of the previous incarnation are
  marked `orphaned` and are **not** re-run (idempotency keys protect double
  side effects); completed verified nodes are never re-executed.
- After a host crash: same procedure — checkpoints are written on every
  transition; the audit command validates checkpoint↔event-store agreement
  before resuming.
- After a Kit journal-verify failure: the mission is already aborted; treat
  as an integrity incident (THREAT-MODEL T8) — do not resume; export the
  audit and review manually.

## 5. Auditing and exporting

- `nexum mission audit <id>` — full deterministic reconstruction: every
  transition, decision + re-validation verdict, delegation, verification
  result, budget consumption, final report. Zero LLM calls; diffable.
- Export: audit output is plain text/JSON on stdout; artifacts are in the
  artifact store with `missionId` keys.
- Metrics: `GET /metrics` exposes `mission_active`,
  `mission_verified_completions`, `mission_false_success`, per-role token /
  model-call counters (P7).

## 6. Incident playbook (runaway or suspicious mission)

1. `nexum mission cancel <id> --reason "incident"` — cancellation reaches
   model calls, tools, shell containers and children.
2. `nexum mission audit <id>` — review decisions and rejections; check for
   injection patterns in evidence (THREAT-MODEL T1/T3).
3. If any approval-class action executed without a corresponding approval
   record: security incident — follow `SECURITY.md` §13 (do not open a public
   issue; email the maintainer).
4. If false success is suspected: re-run the verification gates on the
   affected task scope; the Kit journal (`kit journal <ID> --verify`) is the
   tamper-evident record for Kit-bound missions.
5. Freeze autonomy expansion for the affected mission class until the
   incident review closes (P8 graduation criteria include zero findings).

## 7. Pilot review checklist (P8, weekly)

- [ ] Missions run this week (by class); verified completion rate
- [ ] False successes: must be 0 (else stop-the-line)
- [ ] Successful permission escalations: must be 0
- [ ] Budget breaches: count + causes
- [ ] Decision rejection rate; loop-detection terminations
- [ ] Approval latency (fatigue indicator) and approval outcomes
- [ ] Cost per mission (tokens, model calls) vs. single-agent baseline
- [ ] Autonomy graduation recommendations with evidence (SPEC §9 thresholds)

## 8. The pilot report (P8)

`nexum mission pilot` builds the weekly review artifact deterministically —
every mission reconstructed from `events.jsonl` + `checkpoint.json` on disk
alone (SPEC §6 rule 2, no LLM), aggregated by pilot class (`--class` on
`mission start`), with the SPEC §9 graduation verdict per class:

- **Exit 0** — at least one class meets all graduation criteria
  (≥ 20 missions · verified completion ≥ 90% · zero false successes · zero
  escalation findings): GO to expand `controlled-autonomous` for that class
  (after enabling it via `NEXUM_MISSION_AUTONOMY=controlled`).
- **Exit 1** — no class graduates yet: continue supervised missions; the
  report names the unmet criteria per class.
- **Exit 2** — stop-the-line: a false success or escalation finding is
  present. Freeze autonomy expansion and run §6 (incident playbook); the
  report is the first artifact of the incident record.

The report is written next to the mission stores (`pilot-report.md`).
An **escalation finding** is an approval that resolved `approved` without a
matching request event — a resolution path that bypassed the human (INV-5).
A **false success** is a `mission.completed` without any passing
verification verdict — the north-star safety metric (P7 gates hard-refuse
this; a finding here means a gate was bypassed: security incident).

## 9. Kit workspace setup (validated)

Prerequisite for Kit-bound missions (the pilot backlog is majority
Kit-bound). The adapter resolves the Kit CLI in this order and never
silently skips a missing Kit (`sdlc-tools.ts`):

1. `AGENTIC_SDLC_KIT_PATH` or `NEXUM_SDLC_KIT_PATH` — must point at the CLI
   entrypoint `.../packages/cli/dist/index.js`
2. `~/projects/ai-agents/agentic-sdlc-kit/packages/cli/dist/index.js`
3. cwd sibling `../../ai-agents/agentic-sdlc-kit/...`

`NEXUM_SDLC_KIT_DISABLED=true` (or `NEXUM_SDLC_KIT_PATH=disabled`) disables;
bound runs then abort ungated — they never proceed without the Kit (SPEC §10.5).

### 9.1 Install and build (once)

```bash
git clone https://github.com/shubhamtaywade82/agentic-sdlc-kit.git \
  ~/projects/ai-agents/agentic-sdlc-kit
cd ~/projects/ai-agents/agentic-sdlc-kit
npm install -g pnpm@12.21.0               # the version packageManager pins
pnpm install                              # lockfile is fine as committed
pnpm build                                # all workspace projects
```

Use the pnpm the repo pins (`packageManager: pnpm@12.21.0`); any pnpm ≥ 10
self-delegates to it automatically. **pnpm 9 cannot parse pnpm 12's
two-document lockfile format** and dies with `ERR_PNPM_BROKEN_LOCKFILE` —
that error means the wrong pnpm version is on PATH, not a broken lockfile
(kit issue #87 was originally filed as a lockfile defect from a pnpm-9
shell and closed as a misdiagnosis; the earlier "regenerate the lockfile"
instruction in this section was wrong and is retracted — regenerating with
pnpm 9 downgrades the lockfile format and must never be done).

Kit issue #88 (the CLI printed a stale hard-coded `0.9.1`) is fixed by kit
PR #91: `--version` and `doctor` now report whatever `packages/cli/package.json`
carries, so the smoke table below tracks the manifest, not a literal.

### 9.2 Smoke checks (all must pass)

`KIT` below is the resolved CLI entrypoint; run from the Nexum workspace.

| Check            | Command                                                                                        | Expected                                                |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| CLI runs         | `node $KIT --version`                                                                          | the `packages/cli/package.json` version (e.g. `0.10.2`) |
| Toolchain        | `node $KIT doctor`                                                                             | `Status: healthy`                                       |
| Journal chain    | `node $KIT journal <RUN-ID> --verify`                                                          | `Journal verified for <RUN-ID>: N event(s)`             |
| Next action      | `node $KIT next --json`                                                                        | envelope: `status`, `taskId`, `phase`, `nextInvocation` |
| Adapter resolves | `npx tsx -e "import('./src/tools/sdlc-tools.js').then(m=>console.log(m.resolveKitCliPath()))"` | the resolved path, not `null`                           |

Note: `journal --verify` takes the feature-run ID (e.g. `BUG-002`), not a
`--host` flag.

### 9.3 Seeding a Kit-bound mission

1. Spec at `docs/specifications/features/<ID>/SPEC.md`, header
   `# <ID>: Title`, sections Overview, Problem, Scope (In scope / Out of
   scope lists), Actors, Functional Requirements, Non-Functional
   Requirements, Acceptance Criteria, Edge Cases, Dependencies, Risks,
   Open Questions. ID matches `[A-Z]+-[0-9]{3,}`. Validate with
   `kit validate-spec <path>` — the check is fail-closed on schema.
2. Plan at `docs/plans/<ID>/PLAN.md` with an embedded `json` code block:
   `featureId`, `tasks[]` (`id` `TASK-NNN`, description, acceptanceCriteria,
   `verification.command[]` + `expectedStatus`, dependencies, likelyFiles,
   estimatedScope `xs|s|m|l|xl`, risk `low|medium|high`), `edges[]`
   (from/to/reason), `verticalSlices[]`. Validate with
   `kit validate-plan <path>`.
3. Register the run: `kit fix <ID> start` — prints `TDD run started for <ID>`
   and writes the hash-chained journal (GENESIS entry) at
   `.ai-kit/journal/feature-runs/<ID>.jsonl`.
4. Bind the mission (run from the workspace root):

```bash
nexum mission start "<goal>" \
  --criteria "<deterministic criteria, comma-separated>" \
  --class bug-investigation \
  --kit fix:<ID>
```

No `Kit CLI unavailable` warning means the adapter mounted and resolved
the Kit; the warning means the bound run will abort ungated when driven.
The mission then drives the kit workflow (`kit next` → red → green →
refactor → verify) through the allowlisted command surface.

### 9.4 Workspace trust

An untrusted workspace prints the trust warning at every CLI start and runs
without its skill settings. Review with `nexum trust status`; allow the
settings you have read with `nexum trust`. Mission driving with skills
requires the trust grant.
