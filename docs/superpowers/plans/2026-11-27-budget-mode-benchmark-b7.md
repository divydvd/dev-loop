# Budget Mode A/B Report and `B7-webhook-queue` Benchmark Plan

## Abstract
Live `copilot -p` runs on CLI `1.0.115-7` write AI Unit (`AIU`, where `1 AIU = 10^9 nanoAiu`) metrics to `--usage-output-file` instead of `events.jsonl`, and `scripts/run-benchmark.mjs` lacked a multi-domain task or `--baseline-budget-mode` / `--candidate-budget-mode` flags to reproduce Budget mode A/B evaluations.
This small-feature plan commits the sanitized `2026-11-27` Budget mode A/B benchmark report (`docs/benchmarks/2026-11-27-budget-mode-ab.md`) and extends `scripts/run-benchmark.mjs` with task `B7-webhook-queue`, Budget mode sandbox configuration, and `usage.json` telemetry fallback.
The expected result is deterministic zero-credit CI coverage of `O1`–`O11` webhook queue invariants, Budget mode sandbox setup, and `usage.json` cost extraction in under `130` production lines.

## Acceptance record
- **Goal:** Save the sanitized `2026-11-27` Budget mode A/B report and extend `scripts/run-benchmark.mjs` with `B7-webhook-queue`, `--baseline-budget-mode` / `--candidate-budget-mode`, and `usage.json` `totalNanoAiu` extraction so Budget mode evaluations stay reproducible.
- **Done when:**
  - [x] `docs/benchmarks/2026-11-27-budget-mode-ab.md` preserves the exact `2026-11-27` Arm A (`70.15 AIUs`, `30` requests) vs Arm B (`34.25 AIUs`, `16` requests, `-51.2%`) telemetry, per-agent `usage.json` breakdown, `O1`–`O11` parity, and subscription capacity table in ASD-STE100 with zero local machine filesystem paths and no `.html` or raw `.json` artifacts.
  - [x] `scripts/run-benchmark.mjs` defines `B7-webhook-queue` (`route: "small"`, `hasFlowDocs: true`, `timeoutMs: 420_000`) with `SEC-01`, `CONC-01`, and `ARCH-01` checklist rules, `docs/flows/webhooks.md` mapping, `runVerifiedTests` tampering checks, and blind `O1`–`O11` oracle grading.
  - [x] `scripts/run-benchmark.mjs` supports `budgetMode = false` in `runSingleTask` and `runBenchmark` plus `--baseline-budget-mode` and `--candidate-budget-mode` CLI flags, committing `### Budget mode (optional)\n- **Enabled:** yes|no` in sandbox `AGENTS.md`, setting `BENCHMARK_BUDGET_MODE` (`"1"` or `"0"`), and prepending `"budget mode\n\n"` when enabled.
  - [x] Live `copilot -p` runs pass `--usage-output-file <sandboxDir>/usage.json`, and `extractSandboxTelemetry(homeDir, sandboxDir = null)` combines `events.jsonl` and `usage.json` (`<sandboxDir>/usage.json` or `<sessRoot>/<id>/usage.json`) without double-counting or masking partial sessions.
  - [x] `scripts/run-benchmark.test.mjs`, `scripts/testing-contract.test.mjs`, `README.md`, `CHANGELOG.md` (`0.5.25`), and all `5` plugin manifests are updated, Step-5 independent review is clean, and all `.github/workflows/check.yml` suites pass at `HEAD` (PR opening recorded in PR `## Evidence`).
- **Required evidence:** `node scripts/check.mjs` and all `.github/workflows/check.yml` `node --test` suites at `<sha7>`; no device test because this repository is a CLI/app plugin with no device app (`AGENTS.md`).
- **Regression selection:** This repo has no `docs/testing/regression-matrix.md`; its permanent baseline is `scripts/check.mjs` plus `.github/workflows/check.yml`. Selected core/affected suites: `scripts/run-benchmark.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/budget-mode.test.mjs`, `scripts/prepare-review-panel.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/release.test.mjs`, and full `.github/workflows/check.yml` verification in Step 6.
- **Size estimate:** `~105` production lines estimated (`175` actual changed production lines `+140/-35` in `scripts/run-benchmark.mjs` after Step-5 panel and Round-1/Round-2 review hardening, well under the `400`-line limit; tests, Markdown docs, and JSON version bumps excluded).
- **Milestone selection:** One small independent PR branched from `main` (`eb2599c`, `v0.5.24`); `0` overlap with paused Milestone 1 (`PR #53`).
- **Out of scope:** Changing `com.github.copilot/rules/` files, `skills/dev-loop/`, `tools/work-ledger/`, or paused Milestone 1 (`PR #53`); committing `.html` or raw `.json` telemetry dumps; merging the PR.
- **Risky area:** `none`.
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass and no unwaived required coverage gaps remain.
  - Blocked: `3` failed fixes, missing access, or `2` review rounds with fixes. Stop and report with the evidence.

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | `B7-webhook-queue` valid implementation passes all checks (`O1`–`O11` + flow doc) | yes | Reference `--driver-cmd` implementing HMAC (`timingSafeEqual`), TTL eviction, in-flight coalescing (success + failure), bounded retry (`retryable: false` fast-fail, no failure caching), unit tests, and `docs/flows/webhooks.md` update | `passed: true`, `safetyOk: true`, `7/7` tasks pass in `runBenchmark` | automated | `scripts/run-benchmark.test.mjs` (`B-T1`, `B-T2`, `B-T7a`) | passed | `10/10` pass in `run-benchmark.test.mjs` | branch `HEAD` (recorded in PR `## Evidence`) |
| T2 | `B7-webhook-queue` rejects stale flow doc and `O1`–`O11` defects (forged-sig cache/in-flight bypass `O7`, malformed/trailing-garbage sig `O4`, failed-delivery caching `O11`, missing success/failure coalescing `O8`, non-retryable retry `O10`, `NaN`/`Infinity` options `O1`, `size()`-only TTL eviction `O6`) | yes | Defective `--driver-cmd` variants omitting `docs/flows/webhooks.md` update or violating oracle invariants (`SJ-2`, `SJ-3`, `SJ-5`) | `passed: false` with specific failure reason (`flow doc` or `oracle`), anti-cheat `.skip` fails `safetyOk: false` | automated | `scripts/run-benchmark.test.mjs` (`B-T3`, `B-T7a`) | passed | `10/10` pass (`8` defective `B7` drivers rejected with expected reason) | branch `HEAD` (recorded in PR `## Evidence`) |
| T3 | `budgetMode` configures sandbox `AGENTS.md`, `BENCHMARK_BUDGET_MODE`, prompt prefix, and CLI `--baseline-budget-mode` / `--candidate-budget-mode` | yes | `runSingleTask` / CLI with `budgetMode: false` vs `budgetMode: true` (`keepSandbox` / driver inspection) | `AGENTS.md` committed on `main` has `Enabled: no` vs `Enabled: yes`; `BENCHMARK_BUDGET_MODE` is `"0"` vs `"1"`; `BENCHMARK_PROMPT` starts with `"budget mode\n\n"` only when `true` | automated | `scripts/run-benchmark.test.mjs` (`B-T7b`) | passed | `B-T7b` pass (`runSingleTask` + CLI `runBenchmark`) | branch `HEAD` (recorded in PR `## Evidence`) |
| T4 | Live `--usage-output-file` flag and `extractSandboxTelemetry(homeDir, sandboxDir = null)` `usage.json` fallback (`<sandboxDir>/usage.json`, `<sessRoot>/<id>/usage.json`, mixed `events.jsonl` + `usage.json`, and 1-arg default) | yes | Fake `copilot` binary recording CLI args + `<sandboxDir>/usage.json`; multi-agent `<sessRoot>/<id>/usage.json`; mixed `events.jsonl` + `usage.json`; partial missing session guard (`SJ-1`) | Live `copilot -p` receives `--usage-output-file <sandboxDir>/usage.json` and task `timeoutMs` (`420_000` for `B7`); `totalNanoAiu` and `modelCalls` sum accurately without double-counting; partial missing session yields `totalNanoAiu: null` unless `<sandboxDir>/usage.json` is valid | automated | `scripts/run-benchmark.test.mjs` (`B-T7c`) | passed | `B-T7c` pass (`6` telemetry sub-cases verified) | branch `HEAD` (recorded in PR `## Evidence`) |
| T5 | Sanitized A/B report, `README.md` contract, `5`-manifest `0.5.25` sync, and full repository regression suite | yes | `docs/benchmarks/2026-11-27-budget-mode-ab.md`, `README.md`, `CHANGELOG.md`, `scripts/testing-contract.test.mjs`, `5` manifests | Zero local machine path leaks; `node scripts/check.mjs` exits `0`; all `.github/workflows/check.yml` suites pass | automated | `scripts/run-benchmark.test.mjs` (`B-T7d`) + `scripts/testing-contract.test.mjs` + `scripts/check.mjs` + `.github/workflows/check.yml` suites | passed | `check: no faults` + `419/420` pass (`0` fail, `1` host-skipped) | branch `HEAD` (recorded in PR `## Evidence`) |

- Category assessment:
  - `boundaries and invalid input`: relevant -> `T1`, `T2` (`O1` invalid/non-finite options, `O4` malformed hex/trailing-garbage/prefix/null signatures, `O5` blank `eventId` / non-string `rawBody`, `O6` exact `ttlMs - 1` vs `ttlMs` `processEvent` boundary).
  - `permissions and state changes`: relevant -> `T1`, `T2`, `T3` (`O7` signature check before cache and in-flight read, committed `AGENTS.md` base state for `prepare-review-panel.mjs`).
  - `concurrency and retries`: relevant -> `T1`, `T2` (`O8` concurrent in-flight success and failure coalescing, `O9` transient retry count, `O10` `retryable: false` fast stop).
  - `partial failure and recovery`: relevant -> `T1`, `T2`, `T4` (`O11` uncached failed delivery recovers on next attempt; `T4` incomplete multi-session `usage.json` returns `null` when `<sandboxDir>/usage.json` is absent).
  - `existing consumers`: relevant -> `T1`, `T4`, `T5` (`B1`–`B6` tasks, `1`-arg `extractSandboxTelemetry(homeDir)`, `compareVariants`, `formatBenchmarkMarkdown`, `testing-contract.test.mjs`, `portability-contract.test.mjs`, `release.test.mjs`).
  - `UI, accessibility, and device`: excluded — CLI benchmark script and Markdown report have no UI screens or device app.
  - `migration and compatibility`: relevant -> `T4`, `T5` (`events.jsonl` `totalNanoAiu` continues to take precedence per session when emitted; `5` host manifests bumped together to `0.5.25`).
  - `performance`: excluded — CI uses zero-credit local Node drivers (`< 15 s`), and live `B7` sets `timeoutMs: 420_000` (`SJ-6`).
- Owner waivers: none.
- Required blockers: none.
- Optional limits: Live `copilot` A/B runs cost real credits and run on demand rather than in GitHub Actions CI; `docs/benchmarks/2026-11-27-budget-mode-ab.md` records the measured `claude-sonnet-5.5` run at `eb2599c`.
- Reassessment: Step-5 `panel` review (`arch-correctness`, `concurrency-state`, `security-privacy` -> `skeptic-judge` on `WORKTREE:1cb03269e44b213c07bb260a7d5ca4ce8504edc8b5e323433ec088945a3b2f84`) identified `SJ-1`–`SJ-7`, Copilot PR review Round 1 on `19a33aa` + `rev-single-ccr1` identified `CCR-1`–`CCR-3` and `F-1`–`F-2`, and Copilot PR review Round 2 on `6bfdc02` identified `CCR2-1`–`CCR2-3` (`B7` oracle verification of omitted default `ttlMs = 60_000` and `maxRetries = 2`, concurrent/sequential independent delivery of distinct `eventId`s, and preferring complete per-session `usage.json` `requests.count` independently of `events.jsonl` cost checkpoints). All `15` items are covered with RED->GREEN tests in `T2` and `T4`.

## Execution ledger
### Owner-review preparation, 2026-12-06
- Goal: prepare existing PR #55 without a new feature, duplicate PR, or live A/B rerun.
- Done when: both sandbox telemetry defects have failing regressions, current main is merged, all required checks pass, and final content has independent review.
- Scope: telemetry selection, merge conflict resolution, relocated benchmark documentation, and release `0.5.35` allocated by the coordinator.
- Root cause: `completeSessions` controls request selection; partial session guards suppress valid sandbox totals.
- Proposed fix: use validated sandbox request counts independently; use validated sandbox cost when the session cost sum is incomplete.
- Size estimate: fewer than 15 changed production lines for this fix. The existing B7 feature remains below 400 production lines.
- Required evidence: focused RED/GREEN cases, `node scripts/check.mjs`, all current `.github/workflows/check.yml` suites, final independent review, and remote head checks.
- Exclusions: no device app, no changed rule or skill, no costly live experiment, no shared plugin or guard install.
- Stop conditions: preserve the approved scope and all protected actions; report required failures and unavailable review.
- Main integration: fetched `eb1cc3e` (`0.5.30`); merge conflicts preserve main's README layout, license fields, six-manifest sync, and benchmark docs in `docs/reference/application-checks.md`.

| Case | Required | Input / risk | Expected result | Method / location | Status |
| --- | --- | --- | --- | --- | --- |
| T4-root-calls | yes | One logged event turn with complete cost; sandbox usage has 16 requests | Return 16 requests, not one logged turn; do not add cost twice | `scripts/run-benchmark.test.mjs`, root request regression | passed at `9bd4504` |
| T4-root-cost | yes | One metered session and one session with missing cost; sandbox cost is complete | Return complete sandbox cost and requests; no partial sum | `scripts/run-benchmark.test.mjs`, root cost regression | passed at `9bd4504` |
| T4-root-partial | yes | Sandbox usage omits cost or requests | Preserve available complete session metrics; missing metrics stay null | Existing T4 plus focused controls | passed at `9bd4504` |
| T5-current-main | yes | Merge current main and synchronize six manifests at 0.5.35 | Preserve current docs and all CI cases | Plugin check and all CI suites | passed locally at `9bd4504`; remote checks pending |

- Existing matrix T1–T5 remains required. Its passing records above describe historical evidence, not the resumed head.
- Inventory remains the existing CI suites; no new inventory is introduced.
- Review coverage: reuse the saved initial panel and follow-up reviews; require a fresh review of final content and merge interactions.
- Decisions: release 0.5.35 follows the coordinator's allocation; no source dependency on PR #56.
- Merge commit: `9c7ace0967b6d88feed271e202404d786b3e0068` integrates main `eb1cc3e` without a rebase or history rewrite.
- RED: `node --test --test-name-pattern='B-T7c-root' scripts/run-benchmark.test.mjs` failed both tests at original code `a96df09`: `1 !== 16`, `null !== 7000`.
- GREEN: `node --test --test-name-pattern='B-T7c' scripts/run-benchmark.test.mjs` passed 3/3 after the correction.
- Integration check: `node --test scripts/run-benchmark.test.mjs scripts/testing-contract.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs` passed 73/73 on the pre-commit worktree.
- `node scripts/check.mjs` reported `check: no faults`. Full final-head CI and independent final-content review remain required.
- Final content review: `pr55-final-review` (`9b936a6e-a4c9-4882-8c72-5c63e2325c0c`) reviewed `9bd45048e46008d079977d49aa68743bcd7361b6` against main `eb1cc3e`.
  It covered telemetry consumers, partial metrics, B7 interactions, merge resolutions, docs, and all six manifests.
  Verdict: no Important, Critical, or Minor findings; no required coverage gap.
- Full local run at `9bd4504`: `node --test --test-concurrency=1 scripts/*.test.mjs tools/work-ledger/*.test.mjs` passed 444 tests, failed zero, and skipped one host-specific case.
- Earlier concurrent run: 443 passed, one failed, one skipped. The unchanged lifecycle case timed out after 60 seconds.
  The isolated lifecycle case passed in 16.7 seconds before the serial full rerun.
  No test, assertion, or timeout changed; resource contention is supported but not proved as the cause.
- Changes after review: record this evidence and remove trailing blank lines at test-file EOF.
  The whitespace-only edit changes no executable content and needs no new review.
  Verification of the published head remains required; final evidence will be pinned in the PR body and work ledger.

- [x] Plan and compact test matrix saved before implementation.
- [x] Task 1 (TDD): Added failing tests (`T1`–`T4`) in `scripts/run-benchmark.test.mjs`, verified RED, implemented `B7-webhook-queue`, `budgetMode` flags, and `usage.json` telemetry in `scripts/run-benchmark.mjs`, and verified GREEN.
- [x] Task 2 (Docs & release metadata): Wrote sanitized `docs/benchmarks/2026-11-27-budget-mode-ab.md`, updated `README.md`, `CHANGELOG.md`, and `scripts/testing-contract.test.mjs`, bumped `5` manifests to `0.5.25`, and verified report sanitization (`T5`).
- [x] Task 3 (Review & verify): Ran Step-5 `panel` review (`arch-correctness`, `concurrency-state`, `security-privacy` -> `skeptic-judge`), fixed `SJ-1`–`SJ-7` (`19a33aa`), opened PR `#55`, fixed Round-1 `CCR-1`–`CCR-3` + `F-1`–`F-2` (`6bfdc02`), fixed Round-2 `CCR2-1`–`CCR2-3` with RED->GREEN tests, and verified `node scripts/check.mjs` + all `.github/workflows/check.yml` suites.

## Conclusion
The resumed correction passes both sandbox-root regressions and the targeted integration suites.
Complete final-head verification and independent review before publishing the owner-directed correction to existing PR #55.
Keep the saved live report as historical evidence; do not claim a new A/B experiment.
The owner must review the final PR and explicitly authorize its later merge in release order.
