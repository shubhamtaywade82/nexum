# Changelog

## 3.0.1 (2026-12-24)

Patch release: Kit-bound missions complete again (a 3.0.0 regression), and the Docker shell sandbox mounts `.ai-kit/` read-only.

### Security

- The Docker shell sandbox mounts an existing `.ai-kit/` read-only, beside `.nexum/`. A sandboxed agent could otherwise rewrite the Kit journal, run state or criteria lock that decide whether a Kit-bound mission may complete. `.ai-kit/` is not created when missing; a sandboxed agent can no longer edit `.ai-kit/project.yml` either.

### Fixed

- Kit-bound missions no longer fail at `complete` with `evidence_reused_or_missing`. `verify` read the Kit journal tail before calling `kit next`, which records a new `next.offered` event, so the evidence hash always moved before `complete` compared it. `next` is now asked first.

## 3.0.0 (2026-12-23)

Major release: breaking removals of DevAgent-era compatibility (Tier-1 `WorkspaceManager` methods, the `nexum migrate` command, `DEVAGENT_*` fallbacks) and the Kit governance gates (NX-B route gate, NX-C completion verdict gate; Kit-bound completion needs Kit 2.15.0 or later and a target repository that git-ignores `.nexum/`).

### Security

- Cleared 10 production `npm audit` advisories (9 high): the DevDocs ingester (`src/docs/ingest.ts`) now parses HTML with `htmlparser2` 12 and `domutils` 4 instead of `cheerio` (whose latest release still pulls vulnerable `domutils`, `parse5`, `css-what` and `css-select`), and `es-toolkit` is updated to 1.54.0.

### Removed

- All DevAgent-era compatibility: `DEVAGENT_*` env fallbacks and their deprecation warnings, the `.devagent/` workspace and `~/.devagent/` global state fallbacks, `.devagent_history`, `DEVAGENT.md`, the `devagent-sandbox:latest` image fallback, and the `nexum migrate` command with its migration code. Only `NEXUM_*` variables and `.nexum/` state are read.
- `WorkspaceManager.detect()`/`migrate()`/`hasMigrationMarker()` and the global-state migration helper; `WorkspaceManager.ensure()` now only creates `.nexum/`.
- `CLOUD_TOKEN_BUDGET` fallback; `NEXUM_TOKEN_BUDGET` is the only token-budget variable.

### Changed

- A Kit-bound mission now completes only on the Kit's approved completion verdict (`completionVerdict` in `kit journal <ID> --verify --json`; ECO-002, D11). `verify` fails the journal gate on a `pending`, `rejected`, malformed, missing or wrong-run verdict and shows the Kit's reason; before, a valid hash chain was enough. `complete` asks the Kit again and refuses when the code (`stale_evidence_after_code_change`), the locked criteria (`acceptance_criteria_tampered`) or the evidence (`evidence_reused_or_missing`) changed since `verify`. A journal chain violation found at `complete` aborts with the T8 escalation, as at `verify`; an unapproved verdict on a valid chain does not. The verdict is unsigned: Nexum trusts it because it runs the Kit binary itself (GAP-001, staged; see `docs/KIT_HANDOFF_CONTRACT.md`). `@agentic-sdlc-kit/contracts` is now `^2.15.0`.
- `nexum mission start` without `--kit` now asks an available Kit to classify the goal (`kit work route`, Kit 2.13.0 or later). A goal the Kit routes as a governed feature or fix is refused, with the `kit feature|fix <ID> start` and `--kit` commands to use; before, a single-step one ran ungoverned on the single-agent path. A route that fails while the Kit is available also refuses, as does a route call that throws, and a mission resumed from a checkpoint taken before the route gate finished is routed again. Refused missions end `aborted` and the command exits 1. Without a Kit nothing changes.
- A mission with a Kit binding but no reachable Kit, and without `requireKitWorkflow`, no longer completes. Completion now treats every bound mission as Kit-bound, so `complete` needs a passed Kit journal-verify and the mission ends `failed` (SPEC §10.4; the Kit's decision D5, Kit unreachable refuses). Before, it ran in the SPEC §10.5 degraded mode and could complete on the generic verifier.
- `completeMission` now refuses instead of reporting success (TK-04). A `complete` decision outside `verifying`, a Kit-bound mission without a passed Kit journal-verify (checked before any lifecycle transition), and a refused `verifying -> completed` transition all end the mission `failed`; before, the outcome read `completed` while the lifecycle stayed in another state. A Kit-bound mission (a Kit binding, or `requireKitWorkflow`) whose goal scores single-step no longer falls back to single-agent. A second delegation after a verification now returns through `planning` (it used to fail the lifecycle silently while the mission carried on), and a refused transition there ends the mission. A new delegation clears earlier verification results and Kit journal-verify, so `complete` needs a verify after the last delegation. The ECO-002 completion gate refuses empty or blank values. Still open: the completion census cannot see a target state held in a variable.
- A mission now reaches `completed` through one function, `completeMission` in `src/orchestration/mission/mission-completion.ts`, and an architecture census test fails if any other file moves a mission to `completed`. No behaviour change; this is the prefactor for the Kit completion gate (TK-03).
- Test split: `npm test` runs the non-server suites in parallel, then `npm run test:server` runs `tests/server` and `tests/protocol` serially, so HTTP harness timeouts no longer fail under load.
- The Kit's `OrchestrationPort`, `DelegatedTask` and `StructuredResult` types now come from the published `@agentic-sdlc-kit/contracts` package (new dependency, `^2.13.0`) instead of a local copy, so a Kit change that breaks them fails the build. No behaviour change. `@nemesis-oss/ollama-sdk` already depended on the package, so the lockfile now resolves one shared copy instead of 2.9.1.

### Migration note

- Kit-bound missions need Kit 2.15.0 or later. An older Kit cannot complete one: `verify` fails with `kit_too_old_for_completion_verdict` or, for Kit 2.14, `invalid_completion_verdict`.
- A repository that runs Kit-bound missions must git-ignore `.nexum/`. The Kit hashes every file Git does not ignore, so Nexum's own mission files would otherwise change the code state after `verify` and every `complete` would refuse with `stale_evidence_after_code_change`.
- Anyone who used a pre-release build with `DEVAGENT_*` variables or a `.devagent/` directory must rename them to `NEXUM_*` and `.nexum/` by hand.

### Documentation

- Versioning note: the `v2.3.x`/`v2.4` labels in code comments, earlier entries below, and `docs/HARNESS_EVOLUTION.md` name internal evolution-series milestones, not package releases. Those features shipped inside the published `2.0.0` line; no `v2.3` package release exists.

## 2.0.0 (2026-11-22)

### Production Stable (`@nemesis-oss/nexum@2.0.0`)

- **General Availability (GA)**:
  - Nexum 2.0.0 is the first production stable release, published under npm `latest` dist-tag.
  - Full API stability guarantee live for Tier 1 exports under Semantic Versioning (see [STABILITY.md](./STABILITY.md)).
  - Migration guide finalized for consumers and preview adopters (see [docs/MIGRATION-2.0.md](./docs/MIGRATION-2.0.md)).
  - All Phase 1–5 release gates closed and verified across clean-room environments, package validation, and 385 automated test suites.

## 2.0.0-rc.1 (2026-11-22)

### Release Candidate 1 — API Freeze (`@nemesis-oss/nexum@2.0.0-rc.1`)

- **Phase 4 Gates Closed**:
  - **API Surface Freeze**: Verified all Tier 1 Stable runtime exports in `tests/package-surface.test.ts` (passing 7/7 suites). Status promoted to PASS in `docs/API-FREEZE-AUDIT.md`.
  - **Tier 1 Stability Finalized**: Promoted `DevAgent` (built-in coding assistant), `WorkspaceGuard` (`PathEscapeError`, `SensitivePathError`), and strategy boundary contracts (`ExecutionRequest`, `ExecutionResult`) to Tier 1 Stable in `STABILITY.md`.
  - **Brand Audit Closed (B5)**: Formal brand and trademark audit closed in `docs/REBRANDING.md` and `docs/BRAND-AUDIT.md`, confirming "Nexum" as the finalized brand name.
  - **Workspace Trust & Config Boundary Hardening**: Guarded `.env` resolution in `src/cli/workspace-trust.ts` and `src/cli/config.ts` so `cwd` environment files outside the workspace root are not misattributed to empty or non-parent workspaces.
- **Verification & Release Readiness**:
  - 100% green pass on `npm run release:check` across all 385 test suites (3,833 unit and contract tests), ESLint, Prettier, TypeScript compilation, and clean-room package validation.

## 2.0.0-beta.1 (2026-11-21)

### Feature Complete (`@nemesis-oss/nexum@2.0.0-beta.1`)

- **Phase 3 Gates Closed**:
  - **Plugin Capability Enforcement**: Sandbox process isolation and capability quotas enforced via `DefaultPluginHost` and `IsolatedPluginSandbox`.
  - **Linux Keychain Integration**: Automated live integration test using `secret-tool` and D-Bus session keyring verified nightly via `.github/workflows/nightly.yml`.
  - **MCP Prompt-Injection Review & Mitigation**: Completed comprehensive audit (`docs/SECURITY-AUDIT-MCP.md`). Landed nonce-fenced `<tool_result nonce="...">` model boundaries and system prompt clause 8 designating all tool outputs as untrusted data.
- **Phase 4 API Freeze Groundwork Closed**:
  - Verified all 40 Tier-1 Stable symbols with contract tests in `tests/package-surface.test.ts`. Freeze audit status promoted to **PASS ✅**.
  - Re-exported `CorrelationIds` and `EventEnvelope` from the entry barrel.
  - Resolved `defineToolPack`, `PlanExecuteStrategy`, `GraphStrategy`, and `newTaskId` behavior tests.
- **Release Pipeline Hardening**:
  - Wired PostgreSQL and Redis services to `.github/workflows/release.yml`.
  - Enforced serial `--runInBand` release validation tests with 6GB heap headroom to eliminate parallel DB test collisions.
  - Full hybrid release authentication supporting Automation Tokens and npm tokenless OIDC provenance.

### First Public npm Release Candidate (`@nemesis-oss/nexum@2.0.0-alpha.5`)

- **Release Blockers Closed**:
  - **B1 (`autoApprove` default)**: Now defaults to `false`. Confirmation-required tool calls prompt for approval; headless sessions without listeners fail closed. Unattended execution requires explicit opt-in (`NEXUM_AUTO_APPROVE=true` or `--yolo`).
  - **B2 (CLI bin aliases)**: Removed legacy `devagent` and `devagent-ts` bin aliases; `nexum` is the sole binary published in `package.json`.
  - **B3 (Repository metadata URLs)**: Corrected `package.json` repository, homepage, and issues URLs to point to the active GitHub repository (`shubhamtaywade82/nexum`).
  - **B4 (Dist-tag routing)**: Automated `next` tag resolution in `.github/workflows/release.yml` so prereleases do not overwrite `latest`.
  - **B6 (Tarball & packaging audit)**: Clean-room packaging audit and smoke installation verified in `/tmp/nexum-smoke`.
  - **B7 (Developer preview positioning)**: Documentation clearly identifies Developer Preview status with explicit stability tiers (see [STABILITY.md](./STABILITY.md)).

### Breaking Changes

- **Evolution Generalization Gate Required**: `ClosedLoopEngine` now defaults to `generalizationPolicy: "required"`. Candidate mutations with zero held-out evidence are rejected rather than promoted.
- **Fail-Closed Third-Party Plugin Loading**: `DefaultPluginHost.start()` throws if a third-party plugin is registered without process/container sandbox isolation.
- **Browser SSRF Mitigation**: `BrowserManager` enforces strict scheme policies, blocks private and loopback IP ranges, and blocks DNS-rebinding attacks at network request time.
- **`@nemesis-oss/nexum/core` Layering**: Core entry point no longer re-exports runtime implementations; import from `@nemesis-oss/nexum/runtime` instead.
- **`SubagentHandle` State Immutability**: `state` is read-only and governed solely by `SubagentSession`. Call `interrupt()` to stop a child.

### CLI: one executable

- The `devagent` and `devagent-ts` bin aliases are removed; `nexum` is the only command the package installs. No DevAgent-era npm package was ever published to npm (registry verified 2026-11-10), so the aliases had no users to carry — and after the first publication they would have become a compatibility promise. See `docs/REBRANDING.md` §1/§5/§7.
- `DEVAGENT_*` environment fallbacks and `.devagent/` → `.nexum/` workspace migration are unchanged and stay supported for one major version.

### Security: interactive approval by default

- `autoApprove` now defaults to `false`. Confirmation-required tool calls — including destructive workspace operations — prompt for approval, and headless sessions with no approval listener are denied (fail-closed, via `ApprovalManager`). Supersedes the auto-approve default described in "Default-on capabilities" below.
- Unattended execution is an explicit opt-in: `NEXUM_AUTO_APPROVE=true`, `autoApprove: true` in config, or the `--yolo` flag.
- The `nexum-server` automation profile keeps `policy.autoApprove: true` as its explicit, documented opt-in.

### Removed: the unused multi-agent subsystem

- `src/multiagent` (message bus, shared state, consensus, supervisor loop), its tests, its `@nemesis-oss/nexum/multiagent` subpath, and the package-root exports are removed. No CLI command, host endpoint, TUI view or runtime path used them.
- To restore them: `git checkout 01b42ab -- src/multiagent tests/multiagent`, then re-add the exports.

### Subagents: one lifecycle owner, no terminal-state overwrites

- Every provider now reports through `SubagentSession` (`src/subagents/session.ts`). Transitions follow one table and a terminal state never changes: a late `interrupt()` on a completed child keeps it `completed`. Previously the ACP and process providers overwrote it with `cancelled`.
- **Breaking for `SubagentHandle` consumers:** `state` is read-only. Only the owning session moves it; callers that assigned `handle.state` must call `interrupt()` instead.
- New `handle.terminated` resolves once with the terminal state, for one-shot and continuable children alike. The service frees a slot on it, so a continuable child whose process dies no longer holds a slot until `cancel()`.
- A continuable child whose process exits while live fails its session. Every terminal transition stops its process, so a failed session cannot leave a process running.
- The process provider watches `close` rather than `exit`, so a response written just before the child exits is delivered.
- The ACP provider posts a one-shot task in the background and returns the handle at once, matching the other providers. Previously `spawn()` waited for the whole remote task.

### Prompt: edits compose, and a paste moves the cursor past itself

- Two keystrokes delivered before a re-render now both apply. Two backspaces in one tick removed one character, because each read the cursor from the last render.
- A paste moves the cursor past the text it inserted. Previously the next typed character landed before the paste.
- The prompt's text, cursor and paste bursts live in `PromptSession` (`src/ui/input/prompt-session.ts`), tested without rendering. The App keeps key routing and rendering.

### Layering: the core plane depends on no plane above it

- **Breaking for `@nemesis-oss/nexum/core` consumers:** the core entry point no longer re-exports runtime implementations (`DefaultAgentRuntime`, the strategies, `BudgetTracker` and the budget errors, the execution-context helpers, the registries). They are exported from `@nemesis-oss/nexum/runtime`, which is where they live.
- Kernel contracts now live in core: `PlanStep`, `StepStatus`, `StepOutcome`, `HistoryEntry` (`core/plan`), `LoopDetector` (`core/loop`), `StrategyHooks` (`core/strategies`), and the `KernelEvent` and `BudgetMeter` ports. `EventSink.publish` accepts any event with a `type`, so the runtime's event unions are no longer a kernel dependency.
- `tests/architecture/layering.test.ts` enforces the documented plane rules on the import graph.

### Sandbox image runs as a non-root user

- `docker/nexum-sandbox` now sets `USER node`. The shell tool already passes the host uid at run time, so model-issued commands are unaffected.
- **Breaking for images built FROM `nexum-sandbox`:** a `RUN` step now runs as `node` unless the derived Dockerfile says `USER root`. Add that line before any step that needs root (package installs, writes outside the workspace).

### Trust covers skills, and learned skills keep trust

- A workspace's `.nexum/skills` are part of its trust digest. Workspace skills load only once the workspace is trusted, so an existing trusted workspace with skills needs one `nexum trust` after upgrading. Until then its workspace settings are withheld as well, down to the safe keys.
- Nexum's own writes into the skill tree (learned skills, the legacy migration) keep an existing trust decision and never create one.

### Evolution: one champion per cycle

- `--parallel n` now runs n candidate attempts concurrently and selects one champion. The champion is chosen only from attempts that passed the engine's own eligibility gate, ranked by development deltas (capability, then reliability, then efficiency), with a deterministic tie-break on slot. Held-out results can only veto an attempt; they never rank one.
- Only the champion reaches GitHub delivery and runtime activation. Candidate engines have neither a GitHub adapter nor an activation controller, so they cannot deliver or activate.
- Runtime activation is a compare-and-swap. It switches only while the runtime still executes the harness the caller expected, under a lock beside the manifest. Two competing activations cannot both land.
- Automatic merge is off by default (`DEFAULT_MERGE_ON_ACCEPT = false`). A human merges the approved PR. Enabling merge is an explicit decision.
- `combineCycleResults` (ok if any attempt succeeded) is replaced by champion selection.

### Default-on capabilities and verified evolution delivery

- Model-side capabilities, the local verifier, self-consistency, automatic multi-step planning, and auto-approval are enabled by default. Auto-approval bypasses prompts for confirmation-required and destructive workspace actions; keep the sandbox enabled and use a trusted, bounded workspace.
- The Docker daemon tool and container egress are enabled by default in trusted workspaces. Untrusted workspaces keep them off unless the operator explicitly enables them. Docker daemon access remains root-equivalent; the shell sandbox remains enabled by default and independently configurable.
- GitHub evolution delivery runs automatically when `NEXUM_GITHUB_OWNER` and `NEXUM_GITHUB_REPO` are configured; `--no-github` keeps a run local. The production verification profile and production generalization policy apply to configured delivery.
- An approved candidate is merged automatically only after CI passes and a human approves the exact candidate head SHA. Runtime activation is enabled by default, but fails closed unless GitHub confirms the merge and read-back verifies the merge commit and candidate content. `--no-activate-runtime` disables the final runtime switch for a run.
- A missing GitHub destination means local mutation only; no runtime activation. Reviewer/CI/merge evidence is never inferred from missing data.
- Experiment artifacts record `reviewApproved`, `mergeStatus`, `mergeCommitSha` and `contentVerified`. The sha256 in an artifact is a self-hash that detects accidental edits; it is not tamper-proof. GitHub branch protection remains a separate repository-admin control.

### CI healer and nexum rpc

- New command `nexum ci-healer <tick|plan|status> --config <path>`. It heals failing GitHub Actions runs: each repair runs in an isolated worktree, the change is verified in a sandbox, and a draft PR is opened. Start with `plan`, which only reads. See `src/domains/ci-healer/README.md`.
- `nexum rpc` no longer exits right after it starts. Before this fix, every JSON-RPC request went unanswered.

### Security — the host refuses browser-driven requests

A loopback `nexum serve` with no `NEXUM_SERVER_TOKEN` accepted any request that reached its socket, including a page open in the user's browser. Two requests from a foreign origin created a session with a 201: a cross-site `text/plain` POST, and a request whose `Host` named an attacker's domain (DNS rebinding). Every host route now runs `checkRequestGuard` before authentication:

- **Host.** On a loopback bind, the `Host` header must name `localhost`, `127.0.0.1` or `[::1]`. Refused with `403 forbidden_host`.
- **Origin.** An `Origin` header must be listed in `NEXUM_ALLOWED_ORIGINS`, an exact `scheme://host[:port]` list. Refused with `403 forbidden_origin`.
- **Body type.** A request with a body must be `application/json`. Refused with `415 unsupported_media_type`.

The token comparison is now constant-time. Non-browser clients send none of these headers, so the SDK, the `nexum chat` client and the existing tests are unaffected. The loopback token default in the next section closes the remaining gap for local processes.

### Security — loopback token by default, browser origins, scoped idempotency

- **Loopback token by default.** `nexum serve` on a loopback bind creates a per-user bearer token at `~/.nexum/server-token` (mode 0600) and local clients read it automatically. The client sends that token only to a loopback base URL. `nexum serve --no-token` restores the token-less mode, in which any local process can call the host. `NEXUM_SERVER_TOKEN` overrides the file. Library callers of `createNexumHost` keep explicit control, and no token is generated for them.
- **Browser origins can call the host.** The preflight from an origin listed in `NEXUM_ALLOWED_ORIGINS` is answered with `204` and no credentials, and its responses name the origin. The guard's refusal already told users to add an origin to call the host from a browser, but the host never answered the preflight, so a browser could not call it.
- **Idempotency-Key is bound to its body and route.** Reusing a key with a different body returns `422 idempotency_key_reused`. Before, it silently replayed the first response. A duplicate that arrives while the first request is still running returns `409 idempotency_in_progress`. Only 2xx responses are stored, and a refused attempt releases its key. Entries expire after 24 h and at most 10 000 are kept.
- **Auto-merge is pinned to the reviewed commit.** An evolution PR's approval counts only when it was given on the PR's head commit, and the merge names that commit's SHA, so a commit pushed after approval is not merged unreviewed. `syncReviewFeedback`, `getLatestReview` and `mergePullRequest` now take the head SHA.
- **Calculator.** Names inherited from `Object.prototype`, such as `constructor`, are rejected. Before, `constructor(1)*2` evaluated to `2`.
- **Identifiers.** Approval, run, grant, webhook, clarification, hypothesis and decision ids use `randomUUID()`, not `Math.random()`.
- **Keyword index.** The FTS5 table name must be a plain SQL identifier.
- **Dependencies.** `@modelcontextprotocol/client` `^2.0.0` → `^2.4.0` and `zod` `^4.4.3` → `^4.6.7`, both fixing security advisories. Transitive updates: `undici` 7.30.1, `js-yaml` 3.15.2, `follow-redirects` 1.16.1, `body-parser` 2.4.0, `fast-uri` 3.1.9, `ip-address` 10.7.5 and `@modelcontextprotocol/sdk` 1.32.2. `npm audit --omit=dev` reports no vulnerabilities.

### Changed — evolution decides on development tasks; held-out is reported

The strict-test protocol of _Can LLMs Improve Their Own Harness?_ (arXiv:2610.30499) is now enforced in code. Held-out tasks no longer influence acceptance, the selector, or the generalization gate.

- **Frozen split.** Held-out membership is a hash of the case id (`heldout-split-v1`, one case in five), replacing the `reasoning`/`thinking` category label.
- **Decision inputs are development-only.** Stage A/B, the validity check and the transfer gate read development results. A held-out regression no longer blocks a promotion. The held-out gain is recorded in `ExperimentOutcome.heldOut` and the experiment record.
- **Real token counts.** Benchmark cases sum the provider's reported prompt and completion tokens over every turn. The fixed `tokens: 1500` is gone. Estimates are marked `tokensEstimated`.
- **The evaluator is fixed across a lineage.** Mutations may not read or edit `src/evolution/` or `src/benchmark/`. This is enforced in the agent's worktree view (symlinks included), the proposal check, and the executor's planned and actual-diff checks. The default `execution` and `lifecycle` scopes no longer include `src/evolution/`. The `routing` and `verification` scopes pointed at a non-existent `src/provider/` and now point at `src/models/`; `execution` names `src/orchestration/`, not the non-existent `src/orchestrator/`.
- **The benchmark runs the candidate's own agent.** `nexum benchmark --driver agent` runs each agentic case through a fresh `Agent`. Its tools are replaced by the case's tools, and the case's turn budget is enforced. Evolution uses it, so mutations to prompts, tool selection, routing, loop control and context can move the score; the standalone model loop could not. Results record `driver` and `modelsUsed`. The background summary reports its tokens via `onBackgroundModelUsage`, and `Agent.whenIdle()` waits for it.
- **27 more agentic benchmark cases (33 in total).** `src/benchmark/cases-harness.ts` adds 23 scripted cases, each measuring one harness behaviour: multi-step chaining, pagination, aggregation, branching, choosing tools among distractors, not calling tools when none is needed, recovering from bad arguments, rate limits and truncated results, reporting a missing document instead of inventing it, preferring tool data over priors, resolving conflicting sources by timestamp, ignoring instructions injected into tool output, strict output formats, stopping when done, and not escalating a lookup. Four more execution cases run the real `read_file` and `search_code` tools: reading two files, searching then reading, picking the defining file among similar ones, and reporting a missing file. The held-out split now takes 6 cases across 6 categories, where it previously took 1.
- **The running agent loads the activated harness.** `bin/cli.js` now consumes the `nexum.harness.json` pointer (`src/platform/harness-launcher.ts`). An agent command started from the harness checkout runs the activated commit: it is materialized once into `~/.nexum/harnesses/<sha>` as a worktree, with dependencies installed with scripts off and a build, and run with the same arguments and terminal. Control commands such as `evolve` and `doctor` always run the installed code. A `frozen` rollback marker refuses agent starts with exit 75. Preparation failures fail closed; `NEXUM_HARNESS=current` opts out. The artifact records `consumedByRuntime: true`.

### Changed — `@nemesis-oss/ollama-sdk` 1.9 → 1.22 wired through

`@nemesis-oss/ollama-sdk` moves from `^1.9.0` to `^1.22.0`, the latest published
release. The SDK releases between those versions are wired into the places that
already did this work by hand, or that had no equivalent before:

- **Typed errors reach the router.** A connection-level failure (refused,
  reset, DNS) is now `TransportFailure` instead of a generic `ProviderError`,
  so the router fails over to the next candidate; before, it was fatal for the
  whole turn. HTTP 402 is `PaymentRequiredError` (billing, not credentials) and
  is routable. `RateLimitError.retryAfterMs` carries the server's `Retry-After`.
- **Account probes are bounded.** `/usage` and `/balance` run under a 30 s
  deadline. The SDK sleeps the server's `Retry-After` verbatim on a 429, which
  could otherwise hold the command for the whole window.
- **`/usage [24h|7d|30d] [model]`** shows the per-model breakdown
  (`groupBy=model`), with the server's remainder roll-up.
- **`/pull <model>`** downloads from the registry with live progress: percent,
  transfer speed and ETA, one notification per second (`Provider.pullModel`
  over `models.pull({ stream: true })` + `onProgress`).
- **Native context windows.** The catalog reads `model_info.*.context_length`
  (falling back to the Modelfile's `num_ctx`) from the same `/api/show` call it
  already made for capabilities. Local models are sized to their real window,
  not the 128k default that every profile used to get.
- **Decision plane cloud floor and deadlines.** A `:cloud` decision model served
  by a local server needs Ollama 0.40.5+. The SDK's `systemOne` enforces that
  floor and reports a refusal as `OllamaCloudModelVersionError`, which the
  gateway maps to `DecisionUnavailableError`. The adapter calls
  `OllamaClient.systemOne(request, { signal })` (`@nemesis-oss/ollama-sdk@1.21.0`),
  so a decision's deadline covers the gate and the wire request. Before 1.21.0
  the SDK dropped per-call signals in its failover layer, so the decision plane
  never enforced its deadline; 1.21.0 fixes that (SDK ADR 0037).
- **Embeddings batch.** `OllamaEmbedder` sends 32 inputs per `/api/embed`
  request with 3 in flight (`batchEmbed`), instead of one unbounded request.
- **Wire contract tested over a real socket.** `tests/models/ollama-wire.test.ts`
  runs the SDK's transport against a local server that speaks the Ollama
  endpoints: 402, `Retry-After`, a refused connection with router failover,
  `/api/show` context discovery, streamed pulls, and embedding batches.

Declined, with reasons: the SDK's web tools (nexum's SSRF-guarded fetch and
policy gates stay authoritative), SDK conversation compaction and history
sanitizing (nexum's compaction pipeline is plugin-integrated), the SDK
model-affinity scheduler (`KeyManager` already binds cloud keys to models; the
SDK's routing is host-level), `minConfidence` / `minProbability` gates
(`decision-policy.ts` already applies a per-choice threshold), and the SDK's
agent tool-loop and draft-benchmark helpers.

### Changed — TUI renderer is `@nemesis-oss/termina-core`

The TUI now renders through `@nemesis-oss/termina-core` 0.1.0 (the published
termina fork of Ink 8) instead of `ink` 7. `react` moves to ^19.3.0 and
`@types/react` to ^19.3.0, which termina's peer ranges require. `ink` and
`ink-testing-library` are removed. The test renderer is `tests/ui/wide-render.ts`.

- A lone Escape key press is delivered after termina's 40 ms flush window (`escapeFlushDelayMilliseconds`), so a split escape sequence is not mistaken for Esc.

### Wired — previously unreachable implementation

A reachability audit (entry points: `bin/cli.js`, npm scripts, TUI, host;
package `exports` as SDK roots) found ~15.6K lines of implementation no
entry point reached, plus services constructed on every `Agent` and never
called. Everything is now either wired into a live path or removed; the
audit reports **0 dead modules**. 13 modules remain SDK-only package exports
(product agents, multiagent, kernel planner/executor/step runners, judge
calibration, event families).

- **Turn path**: per-turn model budget (tool cap + token-aware compaction),
  plan steps via `VerifiedStepRunner` (compiled briefs, `verify` commands
  through the verification gate, escalation policy on retry), decision-plane
  consumers (`enableDecision`), opt-in critic (`NEXUM_VERIFIER`), HookEngine
  (prompt/pre-tool/post-tool, exposed to plugins), provider context notes.
- **Persistence & audit**: durable run logs per message (`.nexum/runs`),
  session/run history tools (`session_search`, `session_events`,
  `session_trace`), oversized tool outputs as artifacts (`artifact_read`),
  screenshots as attachments, credential redaction for persisted
  transcripts and memory.
- **Tools**: `web_fetch` + `internet_search` (SSRF-guarded WebService),
  edit syntax checks on every file mutation.
- **Ops**: process-wide telemetry + `GET /metrics`, `NEXUM_TOKEN_BUDGET`
  enforced, webhook `agent.run` actions on a durable job queue,
  `mcpServers[].env` `credential:NAME` references, `NEXUM_PROFILE`, built-in
  plugins backed by the agent's live services.
- **CLI/TUI**: `nexum eval`, kernel-supervised `nexum evolve --strategy agent`,
  diff previews + test results in the conversation, Ctrl+Y execution DAG.
- **Fixes found while wiring**: `apply_patch`/`edit_file_lines` wrote files on
  `dry_run`; `CompactionPolicy` ignored `minMessagesToCompact`; the DAG
  overlay showed hard-coded demo nodes; the workspace credentials file
  overrode env credentials in untrusted workspaces; `FileReferenceProvider`
  read absolute/sensitive paths; handler-less webhook rules were accepted and
  never delivered.
- **Removed (superseded)**: `intelligence/{router,provider,context-builder}`
  (WorkspaceKnowledgeEngine), `validation/patch-safety` & co (WorkspaceGuard +
  edit-check), `session-replay` + `ExecutionNodeGraph` (run logs), unused
  conversation cards (ConversationView), `tools/mutations/transactional`
  (CAS editor + git), `evolution/plane`, compat shims and dead barrels, and 32
  unused vendored termcn components (re-vendor on demand with
  `node scripts/vendor-termcn.mjs <name>`; the registry cache is checked in).

### Added — model-aware Context Compiler & verification gate

- **`budgetForProfile`** (`src/models/profiles/context-budget.ts`): derives a
  per-call context/tool budget from a `ModelProfile` (small / standard /
  frontier size classes), clamped to the real context window minus an output
  reserve. `ModelConstraints` gains optional `preferredContextTokens` and
  `maxToolCount`.
- **`ContextCompiler`** (`src/context/compiler.ts`): compiles task node,
  constraints, success criteria, evidence (via `ContextPacker`), failures,
  decisions, facts, artifact references and a ranked tool pack into one
  budgeted, deterministic prompt block with a full exclusion manifest.
- **`gateTaskCompletion`** (`src/runtime/verification-gate.ts`) and
  **`expectCommandSucceeds`**: a task moves `running → completed` only when
  its deterministic verification contract passes.

See `docs/guide/context-compiler.md`.

### Added — ink-ui (termcn) component layer & theme system (`src/tui/ui/`)

Nexum's TUI presentation layer migrates from hand-rolled Ink primitives onto
a vendored, Nexum-owned copy of the [termcn (ink-ui)](https://github.com/shadcn-labs/termcn)
component registry (shadcn-style copy-paste install via
`scripts/vendor-termcn.mjs`), while all business logic — the runtime store,
keybindings, picker/prompt engines — stays put.

- **Theme system**: 15 built-in semantic themes (default/midnight/solarized
  - dracula, nord, github, gruvbox, tokyo-night, monokai, catppuccin,
    one-dark, vercel, high-contrast, high-contrast-light, matrix), a
    compiler-enforced `ThemeName → Theme` registry, and a `ThemeProvider`
    wired to the runtime's `theme.changed` event for instant live switching.
- **`/theme`**: no-arg now opens an interactive picker with per-theme color
  swatches; direct names Tab-complete. Selections persist to
  `.nexum/config.json`; `NEXUM_THEME` and config `theme` bootstrap the
  initial palette.
- **Component kit**: Badge, Spinner, StatusMessage, ProgressBar,
  KeyboardShortcuts, Alert, InfoBox, Heading, KeyValue, Divider, Tag,
  Dialog, Confirm, Select, MultiSelect, Toast, Markdown, Code, DiffView,
  DirectoryTree, StreamingText, ChatMessage, ThinkingBlock, TokenUsage,
  Gauge, Sparkline, JSON, Table, DataGrid, ScrollView + interaction hooks.
- **Adoption**: Help overlay (KeyboardShortcuts), model/skills/sessions/tools
  empty+loading states (StatusMessage/Spinner), Context Inspector
  (Gauge + TokenUsage); every zone, overlay, view and panel now renders
  through semantic theme tokens.
- **Compat**: default-theme output is byte-identical with the previous
  hardcoded ANSI palette (all snapshot tests unchanged).

### Added — Closed-Loop Self-Development v2 (`src/evolution/`)

Implements the deeper closed-loop RSI layers on top of the HarnessDev-style
v1 foundation, informed by the Self-Developing Agents research (Aspire /
S³Gym / HarnessDev):

- **Evolution lifecycle state machine** (`state-machine.ts`): 13 progressive
  states (`OBSERVED → … → ACTIVE`) with explicit failure paths
  (`REJECTED`, `CI_FAILED`, `CHANGES_REQUESTED`, `REGRESSED`, `ROLLBACK`)
  and recovery transitions. Declared promotions are structurally impossible.
- **TargetEngine** (`targets/target-engine.ts`): Aspire-style target
  formation between diagnosis and planning — answers "what capability is
  actually failing?" before "which file should I change?"; refuses vague
  targets with weak evidence.
- **Experience engine** (`experience/`): `ExperienceStore` (SQLite),
  `TrajectoryAnalyzer`, `EvidenceAggregator`, `TransferAnalyzer` —
  evidence-grounded experience records bound to verifier evidence, executor
  model, and harness version; multi-representation digests (raw trajectory /
  summary / aggregated statistics) selected per task class per the S³Gym
  finding that no single representation wins.
- **Two-stage candidate selection** (`comparison/two-stage-selector.ts`):
  Stage A statistical/execution validity (sample size, verifier coverage,
  catastrophic regressions) separated from Stage B improvement validity
  (capability/reliability gain, held-out, transfer, cost).
- **Fixed-executor evaluation protocol** (`evaluation/fixed-executor.ts`) and
  **GeneralizationGate** (`generalization/generalization-gate.ts`): evaluator
  model, harness candidate, and task suite as independent variables; held-out
  - transfer gates with executor-sensitivity and direction-agreement metrics.
- **Mutation scope escalation** (`mutation/mutation-scope.ts`): single
  component by default; explicit compound hypothesis after repeated
  single-component failures against the same capability.
- **Experiment provenance** (`experiments/`): persistent `ExperimentRecord`
  schema + SQLite store + `ExperimentController`; evolution PRs embed a
  machine-readable YAML provenance block making the PR a persistent
  experiment log (CI status and review state included).
- **AcceptanceController** (`acceptance/acceptance-controller.ts`): explicit
  evidence-gated pipeline `candidate → validated → eligible → delivered →
accepted → active`.
- **First-class loop health metrics** (`metrics.ts`): promotion precision,
  false promotion rate, retention/regression/rollback rates, experience→
  improvement correlation, executor sensitivity, visible/held-out/transfer
  gains.
- **`ClosedLoopEngine`** (`engine-v2.ts`): wires the full v2 loop —
  episodes → diagnosis → target formation → hypothesis → experiment →
  two-stage gates → generalization gate → delivery → CI/review feedback →
  active/rollback.
- **v2 CLI**: `nexum evolve --target | --experience | --experiments | --report`.

The v1 `EvolutionEngine` API remains fully backward compatible.

### Added — v2.1: The Self-Development Actuator, Real Delivery & Post-Activation Monitoring

Closes the gaps identified in the v2 architecture review — Nexum moves from
self-evaluating to self-developing:

- **HarnessMutationExecutor** (`mutation/mutation-executor.ts`): the missing
  actuator. `prepareWorkspace → inspectTarget → implement → verify →
finalize` turns a formed target into a verifiable candidate commit inside
  an isolated git worktree. `MutationStrategy` is pluggable (default:
  deterministic heuristic; real self-modification plugs in the agent
  runtime/LLM). Every edit is scope-guarded at the filesystem boundary and
  must survive the configured verification commands.
- **`ClosedLoopEngine.runEvolutionCycle()`**: the full self-development cycle
  — mutation → candidate commit → benchmark callback → two-stage +
  generalization gates → delivery — with per-stage failure reporting
  (`prepare` / `implement` / `verify` / `finalize` / `evaluate`) and
  artifacts preserved for rework.
- **GitHubDeliveryAdapter** (`delivery/github-adapter.ts`): performs the
  real Git/GitHub delivery loop (commit → push → PR) and feeds external
  results back into the `ExperimentController`: CI check-run polling
  (`syncCiFeedback`), latest-review polling (`syncReviewFeedback`), and
  merge support. Git and HTTP are injectable; a polling timeout reports
  `pending` honestly instead of fabricating a verdict.
- **Explicit CI/review lifecycle states** (v2.1 state machine): `CI_PENDING`,
  `CI_PASSED`, `REVIEW_PENDING`, `APPROVED` — a CI verdict ALWAYS advances
  the experiment (DELIVERED → CI_PENDING → CI_FAILED | CI_PASSED →
  REVIEW_PENDING), and a review verdict always advances it (REVIEW_PENDING →
  APPROVED | CHANGES_REQUESTED). Fixes the v2.0 bug where a passing CI run
  left the lifecycle parked at DELIVERED. `normalizeLegacyState()` maps old
  persisted `REVIEWED` records onto `REVIEW_PENDING`.
- **Generalization policy** (`ClosedLoopEngineOptions.generalizationPolicy`):
  `optional` (development, the v2.0 behavior) | `required` (research: the
  fixed-executor matrix MUST be supplied and pass) | `required-for-production`
  (research + transfer-executor evidence). Policy-blocked candidates walk
  VALIDATED → GENERALIZED → REJECTED with the reason in the audit trail.
- **ActivationMonitor** (`monitoring/activation-monitor.ts`): post-activation
  regression detection from operational telemetry (success rate, false
  success rate, tool error rate, loop aborts, verification failures, token
  consumption, latency, task-class distribution drift) against a
  performance envelope derived from the parent harness at activation time.
  `healthy → degrading → regressed`, with `regressed` auto-driving
  ACTIVE → REGRESSED → ROLLBACK.
- **Two-stage rejection path**: candidates rejected by Stage A/B now walk
  EVALUATING → REJECTED explicitly instead of being left stuck in EVALUATING.
- **v2.1 CLI**: `nexum evolve --mutate --repo <path> [--parent <sha>]`
  (self-development actuator) and `nexum evolve --monitor --harness <id>
--telemetry <file.jsonl>` (post-activation health).

### Added — v2.2: Real Autonomous Mutation, Canonical Delivery Path & Runtime Rollback

Closes the remaining gaps from the v2.1 review — Nexum moves from
self-modifying to genuinely self-developing:

- **AgentMutationStrategy** (`mutation/agent-mutation.ts`): real autonomous
  code mutation. An injectable `EngineeringAgentRuntime` (Nexum's own
  engineering runtime, an LLM, or a sandboxed coding agent) inspects the
  candidate worktree (`AgentWorkspaceView`), consults experience/telemetry
  digests, and proposes concrete edits to the ACTUAL implementation — the
  benchmark suite then evaluates mutated runtime behavior, not a policy
  manifest. Agents only propose; the executor applies, verifies, and
  commits. `ScriptedAgentRuntime` provides a deterministic handler-based
  runtime for tests and dry runs; `AgentDeclinedError` aborts cleanly and
  a `maxEdits` envelope stops runaway responses.
- **Scope guard v2 — actual-diff verification**: `verify()` now audits what
  ACTUALLY changed on disk (`git diff` vs the parent commit + untracked
  files, snapshotted before verification commands run) and fails when a
  changed path was never declared in the plan — closing the side-effect
  hole where a strategy could smuggle undeclared files while presenting a
  clean plan. Enforced invariant: `actual changed files ⊆ allowed mutation
paths`.
- **Canonical production path (engine-integrated delivery)**:
  `runEvolutionCycle({ github })` continues past eligibility through real
  delivery inside the workspace lifetime — push the actual mutation branch
  (the DeliveryReport branch is overridden with the real one), open the PR,
  poll CI, poll review, auto-accept on approval, merge. CI/review verdicts
  feed the lifecycle in-cycle; `beginRework()` re-enters the loop from
  `CI_FAILED` / `CHANGES_REQUESTED` to `CANDIDATE`.
- **Workspace lifecycle ownership**: the evolution cycle disposes the
  worktree via `try/finally` on every exit path (success, stage failure,
  benchmark failure) while the candidate branch/commit survive in the
  repository; `retainWorkspace` + `disposeWorkspace()` support manual
  delivery flows. Autonomous operation no longer leaks `/tmp` worktrees.
- **Runtime activation rollback** (`monitoring/runtime-activation.ts`):
  registry rollback now has a runtime counterpart.
  `RuntimeRollbackOrchestrator` performs freeze → switch → health-verify →
  persist (`REGRESSED → ROLLBACK → ACTIVE` + registry rollback). A failed
  switch or failed post-switch health probe restores the original harness
  and leaves the experiment honestly at REGRESSED. Engine wiring:
  `rollbackActive()`, `evaluateActivationLive()` (production monitor tick),
  and `activateOnRuntime()` (runtime half of acceptance).
- **Fix: `GitHubDeliveryAdapter` default git runner** spawned bare
  subcommands (`rev-parse`, `push`) without the `git` prefix, so the
  non-injected production path could never execute; subcommands are now
  normalized onto `git`.

### Added — v2.3: Production Agent Wiring (`NexumEngineeringAgentRuntime`)

Closes the final question from the v2.2 review — what actually implements
`EngineeringAgentRuntime` in production:

- **NexumEngineeringAgentRuntime** (`mutation/nexum-agent-runtime.ts`):
  Nexum's own engineering loop as a bounded, tool-calling chat cycle over
  the same `Provider` surface the interactive agent uses, pointed at the
  confined candidate worktree. Tools: `list_files` / `read_file` (read-only
  inspection), `propose_edit` (queues FULL file content + rationale),
  `finish`, `decline`. Accepts tool arguments as objects (Ollama) or JSON
  strings (other providers).
- **Layered safety**: prompted propose-only contract → queue-time scope
  rejection with agent-readable tool errors (self-correction) → fail-closed
  final re-audit → `maxTurns` / `maxProposals` / `maxEditBytes` envelopes →
  strategy attribution → executor actual-diff audit. The runtime is
  deliberately read+propose only (no writes, no shell): the executor stays
  the sole writer, so the verification pipeline cannot be bypassed.
- **Honest outcomes**: `finish` with zero proposals returns `declined`
  (no fabricated candidates); `decline` aborts the cycle without one.
- **Production factories**: `chatClientFromProvider(provider, model?)` and
  `agentMutationStrategyFromProviderOptions(...)` (inherits the interactive
  agent's `loadConfig()` defaults). Engine option `agentRuntime` (+ optional
  `agentVerifyCommands`) auto-builds the agent-backed
  `GitWorktreeMutationExecutor` when no explicit `mutationExecutor` is set.
  CLI: `nexum evolve --mutate --agent` (opt-in; default stays heuristic).

### Added — v2.3.3: Experience Feed & Runtime Activation

Closes the last two deferred seams from the v2.3.1/v2.3.2 reviews: the
S³Gym experience engine had no production call site (`ingestExperience` was
dead code — every `--mutate` run built an `ExperienceStore` that nothing
wrote to), and the `RuntimeActivationController` seam had no production
implementation (rollback fell back to a registry pointer move; accepted
candidates were never switched onto the live runtime).

- **Experience feed** (`cli.ts` `ingestParentExperience`): the mutate path
  converts the graded parent-harness episodes it loads for diagnosis into
  experience records keyed by the resolved parent commit SHA, before the
  cycle runs. Idempotent (episode id is the store's primary key) and
  best-effort — evidence accumulation must never break a mutation cycle.
  `--experience`, `--report` (experience→improvement correlation), and
  transfer analysis now operate on measured evidence.
- **`ManifestRuntimeActivationController`**
  (`monitoring/manifest-runtime-activation.ts`): the production runtime
  half of activation. The harness manifest (`nexum.harness.json`) becomes
  the activation contract: `switchTo(H(n))` resolves the harness id to a
  commit (registry lineage first, then any git-resolvable ref), verifies
  the commit exists (`git cat-file`), atomically writes the
  `activeHarness` pointer (tmp + rename, strategy-written policy fields
  preserved), and re-reads it to verify the switch landed. Fail-closed on
  unknown harnesses; corrupt manifests are never clobbered; `harnessHealth`
  probes the repository, not self-report, so the runtime rollback
  orchestrator's post-switch verification is external reality. A successful
  switch clears the freeze marker.
- **CLI `--activate-runtime`** (explicit opt-in, default OFF): wires the
  controller plus the harness registry into the mutate path. After a cycle
  whose candidate was ACCEPTED (GitHub delivery, CI passed, review
  approved), the live runtime is switched onto the candidate via
  `ClosedLoopEngine.activateOnRuntime()`; honest skips (experiment not
  ACTIVE) and failures are logged and recorded. The experiment artifact
  gains an `activation` section (controller, harness id, commit, outcome).
- Without `--activate-runtime` the mutate path is byte-identical to v2.3.2.

### Added — v2.3.2: Experiment Persistence & Immutable Artifacts

Before this change the `--mutate` path ran the ENTIRE experiment lifecycle
in-memory (`ExperimentController` defaults to no store), so every record was
lost at process exit while `--experiments` and the health report read an
empty `experiments.db`. v2.3.2 makes every autonomous mutation a persistent,
scientifically inspectable record:

- **Persisted experiment provenance**: `nexum evolve --mutate` now wires a
  store-backed `ExperimentController` (`<workspace>/state/experiments.db`),
  so target, hypothesis, executor, evaluation, two-stage decision, lifecycle
  transitions, CI, and review state survive the run and feed `--experiments`
  and the promotion-precision report.
- **Immutable experiment artifacts** (`experiments/experiment-artifact.ts`):
  one frozen JSON file per cycle (default
  `<workspace>/state/experiments/<experimentId>.json`, override with
  `--experiment-dir`) carrying the full scientific tree — target, diagnosis,
  hypothesis, model/executor identity, mutation proposals (with rejected
  edits), changed files, per-gate verification results, baseline B(H0) and
  candidate B(H1) aggregates WITH raw per-run rows, held-out/transfer
  results, delivery/CI/review outcome, and the two-stage decision. The
  envelope is written exclusively (`wx` — never overwritten) and carries a
  sha256 integrity hash over the payload.
- **Stage failures are first-class results**: declined mutations and
  prepare/implement/verify/finalize/evaluate failures produce artifacts too
  (`decision.verdict: "failed"` with the stage and reason) — a mutation that
  never became a candidate is still evidence.
- **Bug fix — silent empty `changedFiles`/`diffStat`**: `prepareWorkspace`
  stored the LITERAL parent ref (default `HEAD`), so `finalize`'s
  `git diff --name-only HEAD` executed AFTER the candidate commit diffed the
  commit against itself: candidate artifacts reported no changed files for
  every default `--parent HEAD` run since v2.2. The parent is now resolved
  to its SHA once at workspace creation; the verify-time actual-diff audit
  (pre-commit) was unaffected.

### Added — v2.3.1: CLI Production Wiring (evaluation, verification, delivery)

Closes the three integration seams that still blocked the first genuine
end-to-end autonomous cycle after v2.3 (the throwing `evaluateCandidate`
stub, the `node --version`-only verification gate, and the delivery adapter
that no production path constructed):

- **Real candidate evaluation** (`--benchmark`): the mutation cycle now
  benchmarks the candidate worktree through a SUBPROCESS
  (`src/benchmark/cli.ts --json`, `cwd` = worktree) instead of failing at the
  evaluate stage — in-process evaluation would benchmark the host module
  graph, not the mutated code. The parent repository is benchmarked FIRST
  for a real baseline delta B(H0) vs B(H1) (`--skip-baseline` opts out);
  `parseBenchmarkJson` maps held-out splits and loop-abort detection.
- **EvolutionVerificationProfile** (`mutation/verification-profile.ts`):
  repository-defined verification gates replacing the smoke default —
  `smoke` (node liveness, historical default), `fast` (format + lint +
  typecheck; the new CLI default), `full` (fast + `npm test`, CI-equivalent;
  automatic when `--github` is set). `nexum evolve --mutate
--verify-profile <name>`; unknown names fail loudly.
- **Worktree toolchain linking**: `GitWorktreeMutationExecutor`
  `linkNodeModulesFrom` symlinks the host `node_modules` into fresh
  worktrees so real gates (tsc/eslint/jest) can execute — `git worktree add`
  brings history, not dependencies. Dependency dirs are gitignored, so the
  actual-diff scope audit is unaffected.
- **Canonical GitHub delivery** (`--github`): builds `GitHubDeliveryAdapter`
  from the environment (`NEXUM_GITHUB_OWNER` + `NEXUM_GITHUB_REPO` required;
  `NEXUM_GITHUB_TOKEN`, `NEXUM_GITHUB_BASE_BRANCH` optional) and enables the
  full path: push mutation branch → PR → CI poll → review poll → auto-accept
  → merge, with rework re-entry.
- **CLI strategy unification**: `--strategy agent|heuristic` (unknown names
  throw) with `--agent` kept as an alias; the CLI always passes an explicit
  executor (strategy + profile + linking in one place), while the engine's
  `agentRuntime` auto-wiring remains available to API users.
- **Segment-aware scope containment** (`mutation/path-scope.ts`):
  `pathWithinAllowedPrefix` replaces bare `startsWith` at every scope layer
  (runtime proposal checks, strategy attribution, executor planned/actual
  audits) so allowed prefix `src/evolution` no longer admits the sibling
  `src/evolution2/...`.
- **Bounded worktree view**: `AgentWorkspaceView.listFiles` excludes
  dependency/build directories (`node_modules`, `dist`, `coverage`, …) and
  caps at `maxListEntries` (default 400); `readFile` truncates at
  `maxReadBytes` (default 64 KiB). The agent's context budget is now a
  function of the configured envelope, not of the worktree size.
- **Benchmark CLI `--json`**: machine-readable mode (single JSON array on
  stdout, progress suppressed) for the subprocess evaluator.
- **Tests**: +18 (`evolution-cli-wiring`); full suite 1311 passed /
  14 network-skipped; lint/format/build/docs green.

## 2.0.0 (2026-08-30)

DevAgent TS is now **Nexum** — same runtime, new name. This is a breaking
product migration: package, CLI, environment variables, and workspace state
directory all change, with one-major-version compatibility aliases so nothing
of yours is lost. Full contract: [docs/REBRANDING.md](docs/REBRANDING.md).

### Breaking

- Package renamed: `@nemesis-oss/devagent-ts` → `@nemesis-oss/nexum`
- CLI renamed: `nexum` (bin aliases `devagent` and `devagent-ts` retained for
  one major version)
- Workspace state moved: `.devagent/` → `.nexum/` — migrated automatically on
  first run (atomic copy, idempotent, never deletes the original); `nexum
migrate` prints an explicit migration report
- Global state moved: `~/.devagent/` → `~/.nexum/` (legacy read as fallback)
- Environment variables renamed: `DEVAGENT_*` → `NEXUM_*` (legacy names still
  honored as deprecated aliases — they warn on stderr and lose to the
  canonical name; suppress with `NEXUM_NO_DEPRECATION_WARNINGS=1`)

### Added

- `src/platform/` layer — `brand.ts` (single source of truth for product
  identity), `environment.ts` (canonical-then-legacy env resolution with
  deprecation warnings), `paths.ts` (state-dir resolution, workspace-root
  discovery), `workspace.ts` (`WorkspaceManager`: detect / migrate /
  initialize / resolve; global-state migration)
- `nexum migrate` command with structured report (workspace entries, history
  file, global state, active legacy env variables)
- `nexum doctor` now reports workspace-state health, legacy `.devagent`
  presence, deprecated `DEVAGENT_*` variables, and the sandbox image
- `docs/REBRANDING.md` — the authoritative DevAgent → Nexum migration contract
- Default sandbox image `nexum-sandbox:latest` (Dockerfile now node:22-slim;
  legacy `devagent-sandbox:latest` still honored when configured explicitly)

### Fixed

- CI push trigger now also covers `rename/**` branches (PRs against `main`
  were already covered)
- Node.js version documented consistently as >= 22 everywhere (AGENTS.md said
  > = 20; sandbox image was node:20-slim)

## 1.0.0 (2026-08-29)

Final DevAgent TS baseline (tagged `v1.0.0`). See git history.

## 0.1.0 (2026-08-28)

### Added

- Public API surface with typed exports (`Agent`, `Provider`, `ModelCatalog`, `Router`)
- Conditional exports map for ESM consumers
- `prepare` npm script to build before publish
- `.npmignore` to ship only compiled output
- MIT LICENSE file
- `src/index.ts` barrel entry re-exporting core classes
- `testTimeout` and `forceExit` in Jest config for reliable CI runs

### Fixed

- Removed unused imports that caused lint errors (`Capability`, `ChatMessage`, `ChatResponse`, `CommandEffect`, `existsSync`)
- CI workflow Node version aligned to `>=22` (was 20)
- App.test.tsx no longer hangs indefinitely — extracted `useStdout()` into a lazily-rendered `TerminalSizeListener` component so tests that provide explicit dimensions never attach Ink's stdout listener
- Skipped bracketed-paste integration test that sets `process.stdin.isTTY = true` (leaves open handle on real stdin)
- Eliminated all 23 `as any` type casts — replaced with proper interfaces and type guards

### Changed

- `package.json` no longer marked `private` — package is publishable to npm
- `useTerminalSize` hook in App.tsx avoids calling `useStdout()` when both dimensions are provided
- `ChatResponse.message` now includes optional `thinking` field for extended Ollama streaming responses
