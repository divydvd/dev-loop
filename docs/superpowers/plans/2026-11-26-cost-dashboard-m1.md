# Ideation-to-Merge Cost Dashboard (M1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (per `dev-loop` Core Rule 7 for `<= 6` tasks) and superpowers:test-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `scripts/cost-dashboard.mjs` to measure ideation-to-merge feature cost (Copilot PRUs, USD, AIUs, tokens, model multipliers, subagent split, and optional GitHub Actions minutes) and generate a self-contained HTML dashboard with a monthly budget simulator.

**Architecture:** Import read-only PR route classification and base event parsing from `scripts/collect-metrics.mjs` (`0` edits to `collect-metrics.mjs`), layer cumulative-safe `accountingSnapshot` parsing and cycle-safe `1:1` parent-session linking on top, and emit escaped HTML, JSON, or Markdown reports. Key pull requests by `<repo>#<number>` so multi-repository runs never collide.

**Tech Stack:** Node.js 22 built-ins (`node:fs`, `node:path`, `node:os`, `node:util`, `node:url`, `node:child_process`, `node:test`, `node:assert/strict`), zero npm dependencies, inline Primer-aligned CSS and vanilla JS.

**Spec:** `docs/superpowers/specs/2026-11-26-cost-dashboard-m1-design.md`

**UI Mockup:** `/Users/divydwivedi/.copilot/session-state/b82edb50-044f-4813-b1ee-c8e04f78f7bb/files/cost-dashboard-and-budget-mode.html`

## Abstract
`dev-loop` tracks session time and `totalNanoAiu`, but it does not report billed Copilot Premium Requests (`PRU`), equivalent dollar spend, or parent ideation session cost per merged feature. This plan implements Milestone 1 (`scripts/cost-dashboard.mjs` and `scripts/cost-dashboard.test.mjs`) to compute ideation-to-merge cost chains and render an offline HTML dashboard with a `$10` / `$20` / `$39` / custom monthly budget simulator. Existing collector outputs, `core.mdc` rules, and startup byte budgets remain unchanged.

## Acceptance record
- **Goal:** Give the owner an exact ideation-to-merge feature cost report (HTML, JSON, and Markdown) with PRU, USD, AIU, parent-chain attribution, and an interactive monthly budget simulator.
- **Done when:**
  - [ ] `scripts/cost-dashboard.mjs` extracts the latest `accountingSnapshot` per session without summing checkpoints, preserves `snapshot_unavailable` (`null` PRU/USD) on older sessions, and classifies `main`, `review`, and `otherSubagents` AIU shares (`T1`, `T2`).
  - [ ] Direct PR matching (`unique`, `ambiguous`, `unmatched_non_copilot_or_missing_session`) and parent linking (`first` `user.message` `agent-<uuid>` kickoff plus creation tool results) roll up `exclusive_parent` chains, isolate `sharedCoordinators` and cyclic links, flag `partial_parent_snapshot_unavailable`, and separate `unscopedChatSpend` when `--repo` is set (`T3`, `T4`, `T5`).
  - [ ] Multi-repo runs (`--repo a/one --repo b/two`), date windows (`--from`, `--to`), and optional `--include-actions` (capped at `--max-actions-runs`, excluded from PRU simulator math) produce accurate route medians, model multiplier tables, and observed `1x`-cap vs slider savings (`T6`, `T7`).
  - [ ] HTML output is self-contained (no network dependencies, light/dark toggle, `prefers-reduced-motion`, empty/`n/a` states), escapes untrusted PR titles, repo names, and `<script>` JSON payloads, and rejects invalid numeric CLI flags with a non-zero exit code (`T8`, `T9`).
  - [ ] `node scripts/check.mjs`, `node --test scripts/cost-dashboard.test.mjs`, all existing CI suites in `.github/workflows/check.yml`, and independent Step-5 diff review pass at `HEAD` (`T10`).
- **Required evidence:** `node --test scripts/cost-dashboard.test.mjs`, `node scripts/check.mjs`, all CI test suites in `.github/workflows/check.yml`, real local read-only smoke run on `~/.copilot/session-state` outputting HTML to a temp file outside the repo, and independent review coverage; no device test (`AGENTS.md`: this repo has no app).
- **Test matrix:** Saved below before implementation under `references/testing.md`.
- **Regression selection:** No `docs/testing/regression-matrix.md` file exists in this repo (explicit inventory note: existing `scripts/*.test.mjs` suites and `.github/workflows/check.yml` serve as the repository regression suite). Selected existing suites: `scripts/check.mjs`, `scripts/collect-metrics.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs`, and `scripts/release.test.mjs` (plus full CI suite run at Verify). New permanent suite added in `.github/workflows/check.yml`: `scripts/cost-dashboard.test.mjs`.
- **UI reuse decision (`references/ui-reuse.md`):** This repository has no shared web UI library. Reuse the Primer-aligned CSS custom property palette, light/dark `[data-theme]` switcher, keyboard-focus styles, `prefers-reduced-motion` media query, and empty/`n/a` badge states established in `/Users/divydwivedi/.copilot/session-state/b82edb50-044f-4813-b1ee-c8e04f78f7bb/files/cost-dashboard-and-budget-mode.html`.
- **Size estimate:** Task 1: ~135 prod lines; Task 2: ~85 prod lines; Task 3: ~135 prod lines; Task 4: ~5 workflow lines. Total PR production code: ~360 lines (`<= 400` ceiling). Tests (`scripts/cost-dashboard.test.mjs`) and docs (`README.md`, `CHANGELOG.md`, specs/plans) excluded.
- **Milestone selection:** Two-milestone assignment (`M1` Cost Dashboard on `main` base `d5335e2`, followed by independent `M2` `Budget mode` switch after `M1` ships). `M1` delivers standalone value immediately without touching risky `core.mdc` instructions.
- **Out of scope:** Editing `com.github.copilot/rules/core.mdc`, `dev-loop-context.md`, `prepare-review-panel.mjs`, or active agent behavior (`M2`); npm dependencies; live web servers; modifying `scripts/collect-metrics.mjs` output fields.
- **Risky area:** None (`core.mdc`, approval points, and finish rules are untouched in `M1`).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, no device for an unwaived device check, or a product decision. Normally, stop and report with the evidence.

### Milestone record
| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1-cost-dashboard | Read-only ideation-to-merge cost analyzer + offline HTML/JSON/Markdown dashboard and budget simulator | `T1`–`T10`, `node scripts/check.mjs`, full CI suites, Step-5 review | None (`scripts/collect-metrics.mjs` exports already exist on `main`) | `divydvd-cost-dashboard-and-budget-mode` off `main` (`d5335e2`); standalone read-only tool | Workflow rules still use standard mode until `M2` adds the opt-in `Budget mode` switch | in_progress | none | Implement Tasks 1–4, verify, review, and open M1 PR |
| M2-budget-mode-switch | Opt-in `Budget mode` switch (`AGENTS.md`, `core.mdc`, `prepare-review-panel.mjs --budget`, skill guides, application checks) | `writing-skills` baseline/candidate checks, `check.mjs`, host sync, CLI smoke tests | Informed by `M1` cost baseline; touches `core.mdc` risky area (requires owner design + risky-plan review) | Separate branch/PR off `main` after `M1` | Not available after `M1` merge; simulator labels turn-reduction slider as projection until `M2` | planned | none | Start `M2` brainstorming/plan after `M1` PR is ready |

- Overall assignment: `M1` approved and entering build; `M2` deferred as the planned second PR so each PR stays single-concern and `<= 400` production lines.

### Compact test matrix
| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Latest `accountingSnapshot` without summing checkpoints; nested `tokenDetails`/`agentMetrics` schema; preserve `snapshot_unavailable` | yes | Session with checkpoints `10` then `25` PRUs + empty `session.shutdown`; nested real CLI `accountingSnapshot`; legacy session with only `totalNanoAiu` | Checkpoints report `pruCost: 25`; nested schema parses `tokenDetails.*.tokenCount` and `agentMetrics[*].modelMetrics`; legacy reports `pruCost: null`, `pruAttribution: "snapshot_unavailable"` | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T2 | Model multipliers and `main` / `review` / `otherSubagents` AIU split | yes | Snapshot with `claude-opus-5.5` (`cost: 30, count: 2 -> 15x`), `gpt-6.1-sol` (`cost: 4, count: 4 -> 1x`), `code-review` + `skeptic-judge` + `explore` subagents | Computes exact per-user-turn model multipliers (`15`, `1`) and splits AIUs into `main`, `review`, and `otherSubagents` | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T3 | Exclusive `1:1` parent chain (`agent-<uuid>` kickoff + creation tool) vs `sharedCoordinators` & unresolved wrapper IDs | yes | Parent `P1` spawns `C1` via first `user.message` `agent-P1`; `P2` calls `open_issue_session` twice (one unresolved wrapper UUID); `P3 <-> P4` cycle | `C1` chain sums `P1 + C1` (`exclusive_parent`); `P2`, `P3`, `P4` excluded from PR chains, listed in `sharedCoordinators`, zero infinite loop | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T4 | Partial parent snapshot (`partial_parent_snapshot_unavailable`) & shared/unmatched PR sessions | yes | Child `C` has `12` PRUs, exclusive parent `P` lacks `accountingSnapshot`; another session matches 2 PRs; Claude PR matches 0 sessions | Child row keeps `directPruCost: 12` but sets `chainPruCost: null` (`partial_parent_snapshot_unavailable`); 2-PR session is `ambiguous`; Claude PR is `unmatched_non_copilot_or_missing_session` | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T5 | `--repo`, `--from`, `--to`, and `unscopedChatSpend` isolation | yes | Pre-window exclusive parent + in-window PR session + repo-less standalone chat session, queried with and without `--repo` | Pre-window exclusive parent stays in PR chain; repo-less chat goes to `unscopedChatSpend` (excluded from repo total when `--repo` set, included when `--repo` omitted) | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T6 | Multi-repo same PR number (`org/a#12` vs `org/b#12`), route medians, and per-session `1x`-cap simulator baseline | yes | Two repos both containing PR `#12` (`small` vs `multi-task`), mixed `15x`, `1x`, and `0x` sessions | Both PRs preserved under `org/a#12` and `org/b#12`; `0x` sessions do not mask `15x` excess (`observedOneXCapSavingsRate === 0.70`) | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T7 | Optional `--include-actions` with `--max-actions-runs` cap and PRU simulator separation | yes | Mock `execFn` returning 3 workflow runs (`UBUNTU.total_ms`) capped at `--max-actions-runs 2` | Sums first 2 runs (`minutes`, `usdCost`), sets `truncated: true`, and leaves PRU simulator features/month unchanged | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T8 | Self-contained HTML escaping (`</script><img onerror=1>`), themes, simulator controls, and no raw prompt leaks | yes | Untrusted PR title/repo/model containing `</script><img src=x onerror=alert(1)>` and secret prompt text in `user.message` | Escapes HTML and `<\/script>` / `\u003c`, excludes `user.message` content, includes light/dark + `prefers-reduced-motion` + simulator controls, zero external URLs in `<link>`/`<script src>` | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`9/9` pass) | verified in Step 6 at final HEAD |
| T9 | CLI `--format html|json|markdown`, `--out`, and invalid flag rejection | yes | Spawn CLI with `--out <tmp>` for HTML/JSON/Markdown, and with `--pru-usd -1` or `--max-actions-runs 0` | Valid runs exit `0` and write expected output; invalid numeric flags exit non-zero with clear stderr error | automated (`node:test`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`10/10` pass) | verified in Step 6 at final HEAD |
| T10 | Repo check, existing collector/contract/release suites, and real read-only session-state smoke run | yes | Full repository + read-only run against local `~/.copilot/session-state` (`divydvd/dev-loop`) to `/tmp` + Browser canvas check | `node scripts/check.mjs` (`check: no faults`), `409/410` tests pass (`1` skipped), and `/tmp/dev-loop-cost-dashboard-smoke.html` renders `51/56` snapshots (`813.0` PRU = `$32.52`, `6.5` PRU median chain, `15.2%` review AIU share) | automated + CLI smoke + Browser canvas | `scripts/check.mjs`, `.github/workflows/check.yml` | passed | `node scripts/check.mjs && node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs` + Browser canvas DOM check | verified in Step 6 at final HEAD |
| T11 | Step-5 review-panel regressions (`SJ-1`–`SJ-17`) | yes | Repo-less PR guard, array `--prs-file` without `--repo`, partial `session.shutdown` snapshot, Actions `created=` query + `$0.008`/min default, legacy `null` (`n/a`) window totals, AIU rendering, and `node:vm` DOM simulator/sort controls | Rejects repo-less direct PR claims, infers repo from PR URL, preserves valid checkpoint, deduplicates paginated runs, renders `n/a` when `0` snapshots exist, formats AIUs, and updates `aria-pressed` + custom `$0` simulator states | automated (`node:test` + `node:vm`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`11/11` pass) | verified in Step 6 at final HEAD |
| T12 | Step-5 Panel-2 regressions (`AC-1`–`AC-3`, `CS-1`, `CS-3`–`CS-5`, `UI-2`–`UI-5`) | yes | `--prs-file` repo isolation without `--repo`, case-insensitive repo deduplication, post-`--to` merged PR session parity, `single-reviewer` / `code-reviewer` classification, 3-level pre-window coordinator trees, deterministic PR tie-breaking, PR truncation flag disclosure, legacy `n/a` share/savings rendering, `pruUsd: 0`, and numeric-first PRU sorting | Scopes sessions to `prsByRepo` keys, deduplicates `Owner/Repo` vs `owner/repo`, marks cross-window multi-PR sessions `ambiguous`, classifies `-reviewer` subagents under `review`, propagates multi-level coordinators, discloses `prsTruncated`, and verifies accessible DOM semantics | automated (`node:test` + `node:vm`) | `scripts/cost-dashboard.test.mjs` | passed | `node --test scripts/cost-dashboard.test.mjs` (`11/11` pass) | verified in Step 6 at final HEAD |

- Category assessment:
  - Boundaries and invalid input -> `T1`, `T4`, `T7`, `T9` (empty snapshots, zero/negative CLI numbers, run caps, window edges).
  - Existing consumers & migration/compatibility -> `T1`, `T4`, `T10` (older sessions without `accountingSnapshot`, `collect-metrics.mjs` untouched so `collect-metrics.test.mjs` and `mine-pr-evidence.mjs` stay intact).
  - UI and accessibility -> `T8` (light/dark tokens, `prefers-reduced-motion`, keyboard-focusable controls, escaped untrusted strings, empty/`n/a` states).
  - Security and privacy -> `T8` (script-breakout XSS prevention and exclusion of prompt/PR-body text).
  - Permissions/state, concurrency/retries, partial failure/recovery, device, performance -> excluded for `M1` because `scripts/cost-dashboard.mjs` is a single-process read-only CLI report generator with no daemon, shared mutable state, or mobile app (`T10` smoke-tests real `338+`-session directory speed).
- Owner waivers: none.
- Required blockers: none (`T1`–`T10` passing; final HEAD SHA recorded at Step 6).
- Optional limits: GitHub Actions minutes are reported at the repository-window level (`skills/infra-review/SKILL.md` contract) rather than per-PR branch attribution because offline PR fixtures omit `headRefName` and `main` push runs share workflows.
- Reassessment: Update after implementation and review if source or consumers change.

## Global Constraints
- Production code changed in this PR must stay `<= 400` lines (`Core Rule 11`).
- Zero npm dependencies; use Node 22 built-in modules only.
- `+0` bytes added to always-loaded startup files (`AGENTS.md`, `com.github.copilot/rules/core.mdc`, `dev-loop-context.md`).
- Do not modify existing `scripts/collect-metrics.mjs` return shapes.
- Never sum cumulative `accountingSnapshot` checkpoints inside one session; read the latest `session.usage_checkpoint` or `session.shutdown` that contains `accountingSnapshot`.
- Never link parent/child sessions by raw UUID substring search across `events.jsonl`.
- Escape all untrusted strings (`repo`, PR `title`, `modelId`, `agentName`) in HTML and inline `<script>` JSON; never include `user.message` prompt text or PR `body` text in the output.
- Strip `NODE_TEST_CONTEXT` and `GIT_*` env vars if spawning child `node` or `git` processes inside `node:test`.

## Review Focus
1. **Cyclic or mutual `agent-<uuid>` messages (`A -> B -> A`):** Cycle guard during ancestor traversal must terminate and classify cyclic nodes as non-exclusive (`sharedCoordinators`) instead of looping forever (`T3`).
2. **Trailing `session.shutdown` without `accountingSnapshot` after valid `session.usage_checkpoint`:** Parser must retain the last non-null `accountingSnapshot` rather than overwriting it with `null` on shutdown (`T1`).
3. **Inline `<script>` breakout via PR title (`</script><script>alert(1)</script>`):** JSON embedded in HTML must replace `<` with `\u003c` (and `\u2028`/`\u2029`) in addition to HTML entity escaping in markup (`T8`).
4. **Invalid CLI numeric flags (`--pru-usd NaN`, `--pru-usd -0.5`, `--max-actions-runs 0`):** CLI argument validation must throw/exit `1` before computing `$NaN` (`T9`).
5. **Multi-repo PR number collision (`org/a#12` and `org/b#12`):** PR maps, rows, and shared-session references must use canonical key `${repo}#${number}` (`T6`).

---

### Task 1: Session Accounting Parser & Parent-to-PR Chain Attribution

**Files:**
- Create: `scripts/cost-dashboard.mjs`
- Create: `scripts/cost-dashboard.test.mjs`

**Interfaces:**
- Consumes from `./collect-metrics.mjs`: `parseSessionEvents(eventsPath)`, `productionLinesChanged(pr)`, `classifyRoute(pr, { checkoutDir })`, `fetchMergedPrs(repo, opts)`
- Produces in `scripts/cost-dashboard.mjs`:
  - `parseCostSession(sessionId, wsPath, eventsPath) -> SessionCostRecord`
  - `attributeCostChains({ prsByRepo, sessionsDir, from, to, pruUsd, checkoutByRepo }) -> AttributionResult`

- [x] **Step 1: Write failing tests `T1`–`T5` in `scripts/cost-dashboard.test.mjs`**

Cover:
- `T1`: Two `session.usage_checkpoint` events (`10` then `25` PRUs) followed by `session.shutdown` without `accountingSnapshot` -> `pruCost === 25`, `usdCost === 1.0`; legacy session without `accountingSnapshot` -> `pruCost === null`, `pruAttribution === "snapshot_unavailable"`, `totalNanoAiu` preserved.
- `T2`: `modelMetrics` (`claude-opus-5.5` `30/2 = 15x`, `gpt-6.1-sol` `4/4 = 1x`) and `agentMetrics` (`main`, `code-review`/`skeptic-judge` -> `review`, `explore` -> `otherSubagents`).
- `T3`: Exclusive `1:1` parent via child's first `user.message` `data.source === "agent-<parentId>"` rolls into `chainPruCost`; parent with 2 `open_issue_session` calls (one unresolved wrapper UUID) goes to `sharedCoordinators`; `P3 <-> P4` cycle terminates and goes to `sharedCoordinators`.
- `T4`: Child with snapshot + exclusive parent without snapshot sets `directPruCost: 12`, `chainPruCost: null`, `chainPruStatus: "partial_parent_snapshot_unavailable"`, `chainNanoAiu` summed; 2-PR session sets `attribution: "ambiguous"`; unmatched PR sets `attribution: "unmatched_non_copilot_or_missing_session"`.
- `T5`: Pre-window exclusive parent remains in in-window PR's chain; repo-less standalone chat is isolated under `unscopedChatSpend` when `repos` filter is non-empty and included in workspace total when `repos` is empty.

- [x] **Step 2: Run `node --test scripts/cost-dashboard.test.mjs` to confirm RED failure**

Run: `node --test scripts/cost-dashboard.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/cost-dashboard.mjs`).

- [x] **Step 3: Implement `parseCostSession` and `attributeCostChains` in `scripts/cost-dashboard.mjs`**

Key rules:
- Parse `workspace.yaml` once across all entries in `sessionsDir` before applying `--repo` or `[from, to)` filters.
- Identify review subagents via `/\b(?:review|skeptic-judge|arch-correctness|concurrency-state|security-privacy|ui-a11y)\b/i` on `agentName` or `agentDisplayName`.
- Extract kickoff parent strictly from the **first** non-system `user.message` with `data.source` matching `/^agent-([0-9a-f-]{8,})$/i`, plus creation tool results (`create_session`, `open_issue_session`, `open_pr_session`, `fork_session`) matching `/(?:\bid:\s*|ghapp:\/\/sessions\/)([0-9a-f-]{8,})/i`. Count every creation tool call toward `spawnedChildCount` (deduplicating when the same child appears in both parent tool output and child first `user.message`).
- Key PRs as `${repo}#${pr.number}`.

- [x] **Step 4: Run `node --test scripts/cost-dashboard.test.mjs` to confirm GREEN**

Run: `node --test scripts/cost-dashboard.test.mjs`
Expected: PASS (`T1`–`T5` green).

- [x] **Step 5: Commit Task 1**

```bash
git add docs/superpowers/specs/2026-11-26-cost-dashboard-m1-design.md docs/superpowers/plans/2026-11-26-cost-dashboard-m1.md scripts/cost-dashboard.mjs scripts/cost-dashboard.test.mjs
git commit -m "feat: add session accounting parser and parent-chain attribution"
```

---

### Task 2: Multi-Repo Rollups, Route Medians, Simulator Math & Optional Actions Cost

**Files:**
- Modify: `scripts/cost-dashboard.mjs`
- Modify: `scripts/cost-dashboard.test.mjs`

**Interfaces:**
- Consumes: `attributeCostChains(...)` from Task 1
- Produces in `scripts/cost-dashboard.mjs`:
  - `fetchRepoActionsCost(repo, { from, to, maxRuns, usdPerMin, execFn }) -> ActionsCostSummary`
  - `buildCostDashboardReport(options) -> CostDashboardReport`

- [x] **Step 1: Add failing tests `T6` and `T7` in `scripts/cost-dashboard.test.mjs`**

Cover:
- `T6`: Multi-repo input (`org/a#12` `small` and `org/b#12` `multi-task`) preserves both PRs, computes `routeBuckets` (`trivial`, `small`, `multi-task` median `directPruCost`, `chainPruCost`, `chainUsdCost`, `chainNanoAiu`, `activeSec`), aggregates `modelBreakdown` with exact `multiplier = cost / count`, and computes `simulatorBaseline` (`observedOneXCapSavingsRate` from `1 - sum(userRequests) / sum(pruCost)` on snapshot sessions, `0` when all `1x`).
- `T7`: `fetchRepoActionsCost` with mocked `execFn` sums `billable.UBUNTU.total_ms / 60000`, honors `maxRuns: 2` (`truncated: true`), and keeps `simulatorBaseline` PRU counts independent of Actions USD.

- [x] **Step 2: Run `node --test scripts/cost-dashboard.test.mjs` to verify RED failure**

Run: `node --test scripts/cost-dashboard.test.mjs`
Expected: FAIL (`buildCostDashboardReport` / `fetchRepoActionsCost` not exported).

- [x] **Step 3: Implement `fetchRepoActionsCost` and `buildCostDashboardReport` in `scripts/cost-dashboard.mjs`**

Keep Actions lookup optional (`includeActions: false` default -> `{ status: "disabled", runsCounted: 0, truncated: false, ubuntuMinutes: null, usdCost: null }`). On `gh api` error, return `{ status: "unavailable", ... }` instead of crashing offline reports.

- [x] **Step 4: Run `node --test scripts/cost-dashboard.test.mjs` to verify GREEN**

Run: `node --test scripts/cost-dashboard.test.mjs`
Expected: PASS (`T1`–`T7` green).

- [x] **Step 5: Commit Task 2**

```bash
git add scripts/cost-dashboard.mjs scripts/cost-dashboard.test.mjs
git commit -m "feat: add multi-repo cost rollups, simulator baseline, and Actions summary"
```

---

### Task 3: Self-Contained HTML Dashboard, Markdown/JSON CLI & Input Hardening

**Files:**
- Modify: `scripts/cost-dashboard.mjs`
- Modify: `scripts/cost-dashboard.test.mjs`

**Interfaces:**
- Consumes: `buildCostDashboardReport(options)` from Task 2
- Produces in `scripts/cost-dashboard.mjs`:
  - `renderCostDashboardHtml(report) -> string`
  - `formatCostMarkdown(report) -> string`
  - `runCli(argv) -> { stdout: string, outPath: string | null }` (invoked when run as main script)

- [x] **Step 1: Add failing tests `T8` and `T9` in `scripts/cost-dashboard.test.mjs`**

Cover:
- `T8`: Pass untrusted `</script><img src=x onerror=alert(1)>` in PR `title`, `repo`, and `modelId`, plus secret text `"SECRET_PROMPT_TOKEN_99"` in `user.message`. Assert `renderCostDashboardHtml` escapes `<` in HTML and `<script>` JSON (`!html.includes("</script><img")`), omits `"SECRET_PROMPT_TOKEN_99"`, contains no `https://` `<script` or `<link` external assets, includes `[data-theme]`, `@media (prefers-reduced-motion: reduce)`, `$10` / `$20` / `$39` plan presets, turn-reduction slider (`default` `25`), route table, PR filter/sort controls, and empty/`n/a` badges.
- `T9`: Spawn `node scripts/cost-dashboard.mjs` (stripping `NODE_TEST_CONTEXT` and `GIT_*` env vars) with `--prs-file`, `--sessions-dir`, `--format json|markdown|html`, and `--out`; assert exit `0`. Spawn with `--pru-usd -0.05`, `--pru-usd nope`, and `--max-actions-runs 0`; assert exit `1` and descriptive stderr message.

- [x] **Step 2: Run `node --test scripts/cost-dashboard.test.mjs` to verify RED failure**

Run: `node --test scripts/cost-dashboard.test.mjs`
Expected: FAIL (`renderCostDashboardHtml` / CLI not implemented).

- [x] **Step 3: Implement `renderCostDashboardHtml`, `formatCostMarkdown`, and CLI entrypoint in `scripts/cost-dashboard.mjs`**

Verify `wc -l scripts/cost-dashboard.mjs` stays `<= 400` lines. Use compact semantic HTML + Primer CSS variables (light & dark themes), accessible `<button>` / `<label>` / `<input type="range">` / `<select>` controls, client-side plan simulator (`$10` `300` PRUs, `$20` `500` PRU-eq, `$39` `1500` PRUs, custom USD) combining exact `observedOneXCapSavingsRate` with the `0%`–`50%` turn-reduction slider (clearly badged `"Projected until M2 Budget Mode"`), and safe JSON serialization (`JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")`).

- [x] **Step 4: Run `node --test scripts/cost-dashboard.test.mjs` and check line count**

Run: `node --test scripts/cost-dashboard.test.mjs && wc -l scripts/cost-dashboard.mjs`
Expected: PASS (`T1`–`T9` green) and `scripts/cost-dashboard.mjs` `<= 400` lines.

- [x] **Step 5: Commit Task 3**

```bash
git add scripts/cost-dashboard.mjs scripts/cost-dashboard.test.mjs
git commit -m "feat: add self-contained HTML cost dashboard, Markdown output, and CLI"
```

---

### Task 4: CI Wiring, Documentation, Manifest Version Sync (`0.5.24`) & Verification

**Files:**
- Modify: `.github/workflows/check.yml`
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `plugin.json`
- Modify: `.github/plugin/marketplace.json`
- Modify: `.claude-plugin/plugin.json`
- Modify: `.claude-plugin/marketplace.json`
- Modify: `gemini-extension.json`

**Interfaces:**
- Consumes: `scripts/cost-dashboard.mjs` and `scripts/cost-dashboard.test.mjs` from Tasks 1–3
- Produces: CI registration, `README.md` table + `## Rule/check map` entry, synchronized `0.5.24` manifests + `CHANGELOG.md` entry, and `T10` verification evidence.

- [x] **Step 1: Add `scripts/cost-dashboard.test.mjs` to `.github/workflows/check.yml` and `scripts/testing-contract.test.mjs` suite list (if asserted)**

Check `scripts/testing-contract.test.mjs` around line 250; add `node --test scripts/cost-dashboard.test.mjs` to `.github/workflows/check.yml`, document `scripts/cost-dashboard.mjs` in `README.md` (`## What it contains` and `## Rule/check map` with valid Markdown links to `scripts/cost-dashboard.mjs` and `scripts/cost-dashboard.test.mjs`), bump the 5 manifests to `0.5.24`, and add `## 0.5.24 (2026-11-26)` to `CHANGELOG.md` with `What`, `Why`, and `Check`.

- [x] **Step 2: Run `node scripts/check.mjs` and all CI test suites (`T10`)**

Run: `node scripts/check.mjs && node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs`
Expected: PASS with zero faults and zero test failures.

- [x] **Step 3: Run read-only smoke test on real `~/.copilot/session-state` into `/tmp` and preview in Browser canvas**

Run `node scripts/cost-dashboard.mjs --repo divydvd/dev-loop --format html --out /tmp/dev-loop-cost-dashboard-smoke.html` (and a JSON summary check), confirm valid output and clean `git status`, then update the execution ledger in `docs/superpowers/plans/2026-11-26-cost-dashboard-m1.md` with exact tested results.

- [x] **Step 4: Commit Task 4**

```bash
git add .github/workflows/check.yml README.md CHANGELOG.md plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json docs/superpowers/plans/2026-11-26-cost-dashboard-m1.md
git commit -m "docs: register cost-dashboard suite in CI and update 0.5.24 release notes"
```

## Execution ledger
- Resume on 2026-12-06: merged main `eb1cc3e` with merge commit `b11b38d`; preserved its clock-relative outage fixture.
  The coordinator reserved release `0.5.36`. The approved M1 scope remains unchanged.
- Resume acceptance: confirm the five automatic findings at `b6fb2e7`, fix real faults, and extend independent review coverage.
  Required cases: T14 unresolved creation starts and duplicate completions; T15 missing, zero, and partial AIU totals;
  T16 mixed-model cap costs and unavailable turn counts; T17 matched current/capped feature medians and WIP isolation;
  T18 full-history CLI attribution and truncated-history disclosure.
  Each case uses `scripts/cost-dashboard.test.mjs`. All five are unrun before implementation.
  Required checks remain the plugin check, all CI suites, and a read-only HTML smoke report.
  Existing T1-T13 results are historical, not evidence for the resumed head.
  Expected source growth is about 30 lines. No rule, service, device, or installed plugin will change.
- T14-T18 RED: all five failed against `b11b38d` for the reported faults.
  GREEN: `node --test scripts/cost-dashboard.test.mjs` passed 17/17 after corrections.
  T12 retains the complete-history case-deduplication control and now expects ambiguity for truncated history.
  Mixed-model cap costs require observed model billing turns and reconciliation with session totals.
  Missing AIU counts disclose partial totals. Capped medians use the same complete features as current medians.
  The CLI fetches history without a display-window cutoff; its page limit remains disclosed and prevents unique claims.
  Final-head checks, independent review, and visible-flow evidence remain pending.
- Resume verification at `ca11e02e437d208d46d0b672dac5c0f1d3eee573`:
  `node scripts/check.mjs` passed (`check: no faults`).
  `node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs` passed 455/456, failed 0, skipped 1.
  T14-T18 passed; all 17 dashboard tests passed.
  `node scripts/cost-dashboard.mjs --repo divydvd/dev-loop --format html --out <temporary-report>` passed against real local sessions.
  The real report remains local and is not published.
- Independent review: `dashboard-follow-up-reviewer` (`single`) reviewed `ca11e02` and the merge resolution in `b11b38d`.
  It checked all five corrections, their source interactions, current collector exports, manifests, README, reference row, and CI registration.
  Verdict: no verified Important or Critical bugs.
  Historical panels cover the original content through `b6fb2e7`; this focused review extends that coverage.
  Optional regression additions remain for explicit model-cost reconciliation and shared-spend simulation; the reviewer checked both with probes.
- Visible-flow evidence at `ca11e02`: a dedicated headless Chrome session passed matched medians, presets, custom budget, slider, theme, filters, and zero budget.
  The 8.8-second recording uses synthetic data only. Start, transition, and end frames passed privacy inspection.
  Video: https://github.com/user-attachments/assets/73c1331c-ffb8-4757-8606-4ce374ba3dd6
  Light screenshot: https://github.com/user-attachments/assets/a63ccce7-382c-4eac-b6e0-65f39fec1053
  Dark screenshot: https://github.com/user-attachments/assets/3de18822-79d8-4c33-8a28-20fab29c0036
  Tool recovery: the initial recording stopped because Playwright's FFmpeg binary was missing.
  Installing that prerequisite in a temporary cache restored recording; no installed plugin or guard changed.
  Remaining gate: publish the final head and inspect its GitHub checks and automatic review.
- Round 1 head `7ec70d1`: GitHub CI passed. Automatic review confirmed the original five fixes and found five new faults.
  Round 2 required cases: T19 missing agent breakdown and observed zero; T20 supplied cross-repo history before scope filtering;
  T21 missing parent and missing ancestor above a resolved parent; T22 partial Actions warning in HTML and Markdown;
  T23 nonexistent explicit session directory rejects the CLI request.
  These cases are unrun before implementation. All remain within M1 data-honesty requirements.
  Round 2 is the final fix round. Read its resulting review, but do not start a third fix round.
- Round 2 RED: T19-T23 all failed against `7ec70d1` for the reported faults.
  GREEN: all 22 dashboard tests passed; `node scripts/check.mjs` reported no faults.
  Agent fields propagate null when coverage is missing. Supplied history remains available before row and total filtering.
  Missing parent links retain direct costs but exclude incomplete chains from medians. Actions subtotals disclose partial data.
  An invalid explicit session directory rejects the CLI request.
  The dashboard is 403 source lines, plus one CI step and release metadata, within the core rule's approximate 400-line concern limit.
  Required remaining work: focused review, final-head suite, fresh visible-flow recording, and one final publication/review.
- Round 2 independent review at `803930c`: `dashboard-round2-reviewer` confirmed reverse-scope parent consumption as Important.
  It also found an empty explicit directory option as Minor. Both cases reproduced with failing T20/T23 additions.
  Parent consumption now requires an in-window, in-scope report row. Empty explicit directories reject the request.
  T19 also checks partial agent fields. All 22 dashboard tests and the plugin check pass after these corrections.
  The focused reviewer must check these final corrections before publication.
- Final Round 2 source: `50b35c5e06fe9987b7a6baea7efefc224a1e9bdd`.
  `dashboard-corrections-reviewer` independently checked the two corrections and their scope/window interactions.
  Verdict: PASS, no verified bugs. It ran all 22 dashboard tests and the plugin check successfully.
  Earlier Round 2 review covered `803930c`; this focused recheck completes the changed-source coverage.
  The sync reviewer could not receive a follow-up message, so a fresh reviewer checked only the correction diff.
- Fresh visible-flow and real local telemetry smoke passed at `50b35c5`.
  The 6.48-second synthetic recording shows missing agent fields as n/a and passes all budget, theme, filter, and zero-budget controls.
  Start, transition, and end frames passed privacy inspection.
  Final video: https://github.com/user-attachments/assets/a69b80eb-fa39-4084-b359-a6db55fc689a
  Final light screenshot: https://github.com/user-attachments/assets/9f8da7c5-b76f-464e-9f28-8c4c873f1a50
  Final dark screenshot: https://github.com/user-attachments/assets/4db8e8c2-1806-4a49-a86f-d1d0ace72fa0
  These replace the earlier `ca11e02` media for current-flow evidence.
  Remaining gates: final committed-head full CI tier, final publication, and inspection of the final automatic review.
- Plan created and self-reviewed on 2026-11-26 against `docs/superpowers/specs/2026-11-26-cost-dashboard-m1-design.md` at base `d5335e2293019ae0d36d1d644b83f94c17a65185`.
- Execution method: Native inline (`executing-plans`) per `dev-loop` Core Rule 7 (`4` tasks, `0` risky areas).
- Task 1 (`4c4469c`): Implemented `parseCostSession` and `attributeCostChains` with `T1`–`T5` RED -> GREEN.
- Task 2 (`6cde04d`): Implemented `fetchRepoActionsCost` and `buildCostDashboardReport` with `T6`–`T7` RED -> GREEN.
- Task 3 (`2ab20d0`): Implemented `formatCostMarkdown`, `renderCostDashboardHtml`, and `runCli` with `T8`–`T9` RED -> GREEN.
- Ruling (Task 4 smoke test on real `~/.copilot/session-state`): Real Copilot CLI `accountingSnapshot` checkpoints nest token counts under `tokenDetails.{input,output,cache_read,cache_write}.tokenCount`, subagent requests under `agentMetrics[id].modelMetrics[model].requests`, and model `requests.count` as API round-trips rather than `totalUserRequests`. Updated `parseCostSession` and `buildCostDashboardReport` (with RED -> GREEN regressions in `T1` and `T6`) to support both nested and flat schemas, derive model billing multipliers only from unambiguous user-turn observations (`modelEntries.length === 1` or `sumApiReqs === totalUserRequests`), compute `agentBreakdown.share` from `totalNanoAiu` (fallback `pruCost`), and sum per-session `Math.max(0, pruCost - userRequests)` so `0x` sessions never offset `15x` excess.
- Task 4 (`9dd1334`): Registered `scripts/cost-dashboard.test.mjs` in `.github/workflows/check.yml`, updated `README.md`, `CHANGELOG.md`, and 5 manifests (`0.5.24`), passed `node scripts/check.mjs` + all CI suites (`408` pass, `0` fail, `1` skipped), and verified `/tmp/dev-loop-cost-dashboard-smoke.html` in Browser canvas (`51/56` snapshots, `813.0` PRU / `$32.52`, `6.5` PRU median feature chain, `23.5%` `1x`-cap savings, `77.6%` main / `15.2%` review / `7.2%` other subagent AIU share). Total production diff: `397` lines (`<= 400`).
- Ruling (Step 5 Review `SJ-10`): Legacy windows with `> 0` sessions and `0` `accountingSnapshot` checkpoints return `null` (`n/a`) for `scopedTotalPru` and `scopedTotalUsd` instead of `0.0`, while empty `0`-session windows return `0.0`.
- Step 5 Review Panel 1 & Fixes (`66bb0cb`): Ran proportional 4-specialist + `skeptic-judge` panel (`arch-correctness`, `concurrency-state`, `security-privacy`, `ui-a11y` -> `skeptic-judge`) at `9dd1334`; added `T11` (`RED -> GREEN`) and fixed all 17 findings (`SJ-1`–`SJ-17`: repo-less PR guard, array `--prs-file` inference, prompt text pre-filter removal, partial shutdown guard, `$0.008`/min Actions rate + `created=` window + run deduplication, dynamic `$20` PRU simulator math + `$0`/zero-median edge cases, dark-mode contrast + `aria-pressed` + `:focus-visible`, explicit AIU formatting, `ENOENT` archive guard, and prototype-safe maps). Compacted `scripts/cost-dashboard.mjs` to `383` lines (`398 <= 400` total production lines).
- Step 5 Review Panel 2 & Fixes (`cafce7b`): Because `9dd1334..66bb0cb` touched `163 > 120` production lines, ran full Panel 2 (`arch-correctness`, `concurrency-state`, `security-privacy`, `ui-a11y` -> `skeptic-judge`) at `66bb0cb`. `skeptic-judge` accepted `AC-1`/`SP-1`, `AC-2`, `AC-3`, `CS-1`/`AC-4`, `CS-3`–`CS-5`, and `UI-2`–`UI-5`, and rejected `CS-2` (claiming post-merge PR sessions would break session causality) and `UI-1` (`Math.min(med, 0.5)` is an intentional `0.5` PRU/feature realism floor).
- Step 5 Follow-Up Reviews (`87464ce`) & `22 GB` Streaming Fix: Ran focused `single (general-purpose)` reviews on `66bb0cb..cafce7b` and `cafce7b..87464ce`, fixing `SF-1`–`SF-3` and `SF2-1`–`SF2-3` (`countedSessionIds`-based coordinator child predicate, case-insensitive PR URL matching, and deduplicated `#repoFilter` options). During Step-6 smoke testing on the real `22 GB` `~/.copilot/session-state` directory, caught an OOM (`Killed: 9`) caused by retaining `base.lines` across all sessions in `linesById` and materializing out-of-scope `343 MB` `events.jsonl` logs. Added `T13` (`RED -> GREEN`), removed `_lines` / `linesById` retention, matched PR URLs in a single pass, and streamed out-of-scope or `> 32 MiB` `events.jsonl` files in `64 KiB` chunks (`402 MB` peak RSS in `30.33s` for `--repo divydvd/dev-loop`; `542 MB` peak RSS in `33.18s` across the full `22 GB` workspace). Kept `scripts/cost-dashboard.mjs` at `383` lines (`398 <= 400` total production lines).

## Conclusion
This plan builds Milestone 1 in four small test-driven tasks while keeping production code at or below `400` lines and startup instructions untouched. No new owner decision is needed before implementation because Milestone 1 was approved at the design gate and touches no risky areas. The main implementation risk is staying under `400` production lines while rendering rich HTML, which Task 3 controls by reusing `scripts/collect-metrics.mjs` exports and compact Primer CSS variables.
