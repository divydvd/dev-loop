# Pre-Push Guard, No-SHA-Chase Contract, and Revert-to-Red Verification (`M1`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `<= 6` tasks) and superpowers:test-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Post-verification plan commits that chase the prior commit SHA (`docs/superpowers/plans/`) move `HEAD` and trigger extra CI and Copilot review rounds, while bug-fix tests prove only that `HEAD` passes, not that the unpatched base branch fails. This plan implements Milestone `M1` in the `dev-loop` plugin while keeping `Standard mode` (`4`-specialist review panel, fresh `builder-check`, and full test matrix) as the repository default: add `skills/dev-loop/scripts/pre-push-check.mjs` (`dev-loop pre-push`) with isolated `Revert-to-Red` verification, and update `SKILL.md`, `references/testing.md`, and host guides so agents record final `HEAD` SHAs in the PR body and `work_ledger_record` without trailing commits. The expected result is one focused pull request (`~235` production lines, `+0` startup bytes) that blocks wasted pushes and mechanically proves bug-fix fault detection.

**Goal:** Add `skills/dev-loop/scripts/pre-push-check.mjs` (`dev-loop pre-push`) for clean-worktree, SHA-chase, diff-budget, review-round, and isolated `Revert-to-Red` checks, and update the `dev-loop` skill and host guides to stop trailing SHA-chase commits.

**Architecture:** Build a zero-dependency Node.js ESM script `skills/dev-loop/scripts/pre-push-check.mjs` (re-exported at `scripts/pre-push-check.mjs` and wired to `dev-loop pre-push` in `scripts/dev-loop-cli.mjs`) that reuses `computeDiffMoveStats` from `diff-move-budget.mjs` and `sanitizeSecretText` from `pack-loader.mjs`. Materialize `<mergeBaseSha>` in a detached `os.tmpdir()` git worktree to overlay `HEAD` test files without touching the live checkout. Align `SKILL.md`, `references/testing.md`, `references/hosts/{README,claude,gemini}.md`, and plan templates (`assets/acceptance-record.md`, `assets/test-matrix.md`) so planned test matrices commit before Step 6 `Verify` and final `HEAD` results live in `## Evidence`, `## Test coverage`, and `work_ledger_record`.

**Tech Stack:** Node.js `>=20` ESM (`node:child_process`, `node:fs`, `node:os`, `node:path`, `node:util`, `node:test`, `node:assert/strict`), Git CLI, GitHub CLI (`gh`), zero external npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-28-speed-and-revert-to-red-design.md`

## Global Constraints
- Keep `AGENTS.md`, `com.github.copilot/rules/core.mdc`, and `dev-loop-context.md` untouched (`0` diff lines against `main`, `+0` startup bytes; `Standard mode` stays default).
- Keep total changed production lines `<= 400` (`~235` estimated production lines).
- Strip inherited `NODE_TEST_CONTEXT`, `NODE_OPTIONS`, and `GIT_*` environment variables on all child `git`, `gh`, and test-runner spawns, and always pass `shell: false` on `git` and `gh` invocations.
- Never mutate, stash, or dirty the live working tree during `Revert-to-Red`; always remove temporary detached worktrees in `finally`.
- Treat runner failures (`ENOENT`, timeout, or shell exit `126`/`127`) and exit `0` on base code as `Revert-to-Red` failures; only exit `1..125` passes `Revert-to-Red`.
- In `skills/*/SKILL.md`, every inline backtick starting with `assets/`, `scripts/`, or `references/` must resolve to an existing file under that skill directory (`scripts/check.mjs`).
- Never use `git rebase`, `git commit --amend`, `git push --force`, or `gh pr merge`; include `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>` on every commit.
- Write at least 80% of prose in ASD-STE100 Simplified Technical English.

## Review Focus
1. **Legitimate reviewer-requested prose edits to `docs/superpowers/{plans,specs}/**`:** A commit touching only `docs/superpowers/plans/foo.md` or `docs/superpowers/specs/foo.md` after code commits must **pass** `no_sha_chase_commit` when its added lines fix prose without referencing prior branch commit SHAs (`<mergeBase>..<head>~1`) or updating `Tested identity` / `passed at` / `tested at` cells (`M1-T2`).
2. **Bug route with zero changed test files and no `--skip-revert-to-red`:** Running `pre-push-check.mjs --route bug` on a diff that changes only `src/app.js` with `0` test-file edits must **fail** (`missing_bug_regression_test`) rather than silently skipping `Revert-to-Red` (`M1-T4`).
3. **Mistyped test command (`exit 127`) or timeout during `Revert-to-Red`:** Running `--route bug --test-cmd "nonexistent-runner-xyz"` (`exit 127`) or exceeding `--timeout-ms` must **fail** (`revert_to_red_runner_error`), never pass as a false red test (`M1-T5`).
4. **Symlink escape or deleted test file in `HEAD` during `Revert-to-Red`:** If `HEAD` introduces a symlinked test path pointing outside the temporary `<mergeBaseSha>` worktree, `Revert-to-Red` must reject it fail-closed (`revert_to_red_unsafe_path`); if `HEAD` deletes an obsolete test file while adding a new regression test, the deleted test file must also be removed in `<tmpDir>` (`M1-T5`).
5. **Untracked files and `git worktree` cleanup on crash/failure:** `clean_worktree` must catch untracked files (`git status --porcelain --untracked-files=all`), and `Revert-to-Red` must remove `<tmpDir>` and prune the detached worktree registration even when the test fails or errors (`M1-T1`, `M1-T5`).

---

## Acceptance record
- **Goal:** Give agents a single deterministic `dev-loop pre-push` check (including `Revert-to-Red` base-branch fault proof for bug fixes) and remove post-verification SHA-chase commits across `dev-loop` instructions and host guides.
- **Done when:**
  - [ ] `skills/dev-loop/scripts/pre-push-check.mjs` (re-exported at `scripts/pre-push-check.mjs` and wired to `dev-loop pre-push` in `scripts/dev-loop-cli.mjs`) checks `clean_worktree`, signature-based `no_sha_chase_commit`, route-aware `size_budget` (`feature`/`bug` `<= 400`, `refactor` move budget, `trivial` `0` prod lines), open-PR `review_round_cap` (`< 3` Copilot rounds unless `--owner-extra-round`), and isolated `revert_to_red` (`exit 1..125` in detached `$TMPDIR` worktree).
  - [ ] `skills/dev-loop/SKILL.md`, `skills/dev-loop/references/testing.md`, `skills/dev-loop/references/hosts/{README,claude,gemini}.md`, `skills/dev-loop/assets/acceptance-record.md`, and `skills/dev-loop/assets/test-matrix.md` instruct agents to commit planned matrices before Step 6 `Verify`, run `scripts/pre-push-check.mjs` before pushing, and record final `HEAD` statuses/SHAs in the PR body and `work_ledger_record` without trailing SHA-chase commits.
  - [ ] Fresh consuming-agent `writing-skills` / `docs/reference/application-checks.md` runs before (`RED`) and after (`GREEN`) instruction edits prove agents use `pre-push-check.mjs`, preserve `testing.md` coverage/waiver honesty, and avoid post-verification SHA-chase commits.
  - [ ] `.github/workflows/check.yml` includes `node --test scripts/pre-push-check.test.mjs`, all `7` version manifests (`package.json` + `6` plugin manifests) bump to `0.5.37` with a `CHANGELOG.md` entry, `docs/reference/application-checks.md` and `README.md` document `dev-loop pre-push`, `node scripts/check.mjs` and temporary `COPILOT_HOME` install smoke checks pass, and `AGENTS.md` + `core.mdc` + `dev-loop-context.md` stay at `0` diff lines.
- **Required evidence:**
  - `node --test scripts/pre-push-check.test.mjs scripts/dev-loop-cli.test.mjs scripts/testing-contract.test.mjs scripts/portability-contract.test.mjs`
  - `node scripts/check.mjs` and `npm test` (all CI suites in `.github/workflows/check.yml`)
  - Temporary `COPILOT_HOME` install smoke test (`copilot plugin install .`, `copilot instruction list`, `copilot skill list`)
  - Fresh-agent `writing-skills` / `docs/reference/application-checks.md` `RED -> GREEN` verification
  - Per-task `Core Rule 7` independent reviews on risky tasks (`Task 1`, `Task 2`) plus Step-5 `panel` + `skeptic-judge` review at final `HEAD`
  - No device test (`AGENTS.md`: this repo has no app).
- **Test matrix:** Saved below before implementation under `skills/dev-loop/references/testing.md`.
- **Regression selection:** `AGENTS.md` check tier: `node scripts/check.mjs` (manifest sync, skill path links, startup byte ceiling, offline safety canaries), `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/dev-loop-cli.test.mjs`, and temporary-home Copilot CLI smoke install. No `docs/testing/regression-matrix.md` file exists in `divydvd/dev-loop` (`scripts/check.mjs` + `scripts/*.test.mjs` hold permanent checks).
- **Size estimate:** Task 1: `~210` prod lines (`skills/dev-loop/scripts/pre-push-check.mjs`, `scripts/pre-push-check.mjs`, `scripts/dev-loop-cli.mjs`); Task 2: `~25` prod/operational lines (`SKILL.md`, `references/*`, `assets/*`, `.github/workflows/check.yml`); Task 3: `~0` code lines (manifests + `CHANGELOG.md` + `README.md` + `docs/reference/application-checks.md`). Total for `M1`: `~235` production lines (`<= 400`, `Core Rule 11`).
- **Milestone selection:** Milestone `M1` of 2 independent `main`-based milestones (`M1` in `dev-loop` plugin, `M2` in `tools/work-ledger`); zero shared files or runtime imports between `M1` and `M2`.
- **Out of scope:** Enabling `Budget mode` in `AGENTS.md` (explicitly excluded by owner to keep full `Standard mode` review quality), `events.jsonl` timestamp auditing, and `tools/work-ledger` runtime push blocking (delivered in independent Milestone `M2`).
- **Risky area:** Yes — modifies finish and push stop rules (`AGENTS.md`: *"The approval points and the finish rules: they decide when an agent stops or merges"*). Requires `Core Rule 6` owner plan review before implementation and `Core Rule 7` independent review on risky tasks (`Task 1`, `Task 2`) plus Step-5 `panel` + `skeptic-judge`.
- **Stop conditions:**
  - Done: all "Done when" items have head-commit evidence, `M1` PR is open against `main`, CI and Copilot review rounds stop cleanly, and Step-5 independent `panel` + `skeptic-judge` review covers final `HEAD`.
  - Blocked: 3 failed fixes on the same fault, `core.mdc` or `AGENTS.md` byte/line drift, or production diff exceeding `400` lines.

### Milestone record

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M1` | `dev-loop pre-push` (`pre-push-check.mjs` + `Revert-to-Red`) and no-SHA-chase contract across `dev-loop` skill and host guides | `M1-T1`..`M1-T8`, `node scripts/check.mjs`, `npm test`, temp `COPILOT_HOME` smoke test | None (`skills/dev-loop/` and `scripts/` have zero imports from `tools/work-ledger/`) | `divydvd-stunning-sniffle` against `main` (independent) | Runtime `work-ledger` hook enforcement on `git push` ships in independent PR `M2` | planned | none | Not published; awaiting `Core Rule 6` plan approval |
| `M2` | Hard `tools/work-ledger` runtime `git push` block on open PRs at `>= 3` Copilot review rounds (`docs/superpowers/plans/2026-12-28-work-ledger-push-cap-m2.md`) | `M2-T1`..`M2-T7`, `node --test tools/work-ledger/*.test.mjs`, `real-host-acceptance.py`, `node scripts/check.mjs` | None (`tools/work-ledger/` has zero imports from `skills/dev-loop/`) | Dedicated worktree branch against `main` (independent) | Plugin `Revert-to-Red` and Step-6/7 skill instructions ship in independent PR `M1` | planned | none | Not published; awaiting `Core Rule 6` plan approval |

- Overall assignment: `planned` (`2` independent milestones, `M1` and `M2`; `0` merged yet; no extra cross-milestone integration PR needed because code paths and tests are disjoint and both run under `.github/workflows/check.yml`).

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M1-T1` | `clean_worktree` and CLI validation (`dev-loop pre-push`) | yes | Clean git repo vs repo with modified/untracked file; invalid `--route` or missing `--repo-root` | Clean repo passes `cleanWorktree`; dirty/untracked repo exits `1` (`dirty_worktree`); bad CLI flags exit `2`; `dev-loop pre-push --help` and subcommand dispatch work | automated | `scripts/pre-push-check.test.mjs`, `scripts/dev-loop-cli.test.mjs` | not run | none | none |
| `M1-T2` | Signature-based `no_sha_chase_commit` blocks SHA-chasing plan commits while allowing genuine prose fixes | yes | Branch with code commit `c1` followed by plan-only commit `c2` referencing `c1`'s SHA or `Tested identity` / `passed at`, vs plan-only commit fixing prose, vs initial plan commit before code | SHA-chasing trailing plan commit exits `1` (`sha_chase_commit`); prose-only plan fix and initial plan commit pass (`ok: true`) | automated | `scripts/pre-push-check.test.mjs` | not run | none | none |
| `M1-T3` | Route-aware `size_budget` (`feature`, `bug`, `refactor`, `trivial`) | yes | `405`-line feature diff, `600`-line moved + `40`-line glue refactor diff, and `2`-line prod diff on `--route trivial` | `feature` > `400` fails (`size_budget_exceeded`); `refactor` within move budget passes; `trivial` with `> 0` prod lines fails | automated | `scripts/pre-push-check.test.mjs` | not run | none | none |
| `M1-T4` | Open-PR `review_round_cap` and `gh` error handling | yes | Fake `gh` binary returning `"no pull requests found"`, `OPEN` PR with `2` deduplicated `copilot-pull-request-reviewer` OIDs, `OPEN` PR with `3` OIDs (`+/- --owner-extra-round`), and `gh` auth failure (`+/- --offline`) | No PR passes (`no_open_pr`); `2` rounds passes; `3` rounds fails (`review_round_cap_reached`) unless `--owner-extra-round`; `gh` auth error fails closed unless `--offline` | automated | `scripts/pre-push-check.test.mjs` | not run | none | none |
| `M1-T5` | Isolated `revert_to_red` fault proof, `missing_bug_regression_test`, runner error (`127`/timeout), symlink containment, and temp worktree cleanup | yes | `--route bug` with: (a) `0` test files changed, (b) test failing on base (`exit 1`) & passing on `HEAD`, (c) weak test passing on base (`exit 0`), (d) bad runner (`exit 127`) / timeout, (e) symlinked test escaping worktree, (f) `--skip-revert-to-red "reason"` | (a) fails `missing_bug_regression_test`; (b) passes `proven_red_on_base`; (c) fails `revert_to_red_passed_on_base`; (d) fails `revert_to_red_runner_error`; (e) fails `revert_to_red_unsafe_path`; (f) records `skipped_with_reason`; live worktree stays `100%` clean and `git worktree list` has `1` entry | automated | `scripts/pre-push-check.test.mjs` | not run | none | none |
| `M1-T6` | Instruction & portability contract (`SKILL.md`, `testing.md`, `hosts/*.md`, `acceptance-record.md`, `test-matrix.md`) | yes | Updated skill/reference/template Markdown files | `testing-contract.test.mjs`, `portability-contract.test.mjs`, and `budget-mode.test.mjs` pass; `collect-metrics.mjs` evidence contract stays intact | automated | `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs` | not run | none | none |
| `M1-T7` | Fresh-agent `writing-skills` + `docs/reference/application-checks.md` `RED -> GREEN` check | yes | Dispatch fresh subagent before and after `Task 2` edits on a bug-fix + Step-6/7 push scenario | Baseline (`RED`) misses `pre-push-check.mjs` / `Revert-to-Red` or makes trailing SHA-chase plan commit; updated skill (`GREEN`) commits matrix pre-Verify, runs `pre-push-check.mjs --route bug`, and records final `HEAD` SHA in PR body without a trailing commit while preserving risk-based test honesty | subagent scenario | `docs/reference/application-checks.md` | not run | none | none |
| `M1-T8` | Repo check, manifest sync (`0.5.37`), CI suite list, `+0` startup bytes, and temporary `COPILOT_HOME` smoke install | yes | Run `node scripts/check.mjs`, all `.github/workflows/check.yml` suites, and install plugin into `mktemp -d` `COPILOT_HOME` | `check: no faults`, `AGENTS.md` + `core.mdc` + `dev-loop-context.md` have `0` diff lines, all suites pass, and `copilot instruction list` + `copilot skill list` list `dev-loop` cleanly | automated + CLI smoke | `scripts/check.mjs`, `.github/workflows/check.yml` | not run | none | none |

- Category assessment:
  - `boundaries and invalid input` -> `M1-T1`, `M1-T3`, `M1-T5` (`0` test files, `400`/`405` line boundary, exit `0` vs `1..125` vs `126`/`127`).
  - `permissions and state changes` -> `M1-T4`, `M1-T5` (`--owner-extra-round`, symlink containment, detached worktree isolation).
  - `partial failure and recovery` -> `M1-T4`, `M1-T5` (`gh` auth error fail-closed, timeout `SIGKILL`, `finally` worktree cleanup).
  - `existing consumers` -> `M1-T1`, `M1-T6`, `M1-T8` (`dev-loop-cli.mjs`, `testing-contract.test.mjs`, `portability-contract.test.mjs`, `collect-metrics.mjs`).
  - `stateful models and statecharts` -> excluded (`pre-push-check.mjs` is a stateless single-invocation CLI check over immutable git commits, not a multi-step persistent state machine).
  - `concurrency and retries`, `UI, accessibility, and device`, `migration and compatibility`, `performance` -> excluded with reason (`pre-push-check.mjs` uses isolated `mkdtempSync` directories per process, has no UI/device surface or persistent schema, and runs in `< 5s` covered by `M1-T5` timeout test).
- Owner waivers: none.
- Required blockers: none (`Core Rule 6` plan approval required before starting `Task 1`).
- Optional limits: Live GitHub network calls in `M1-T4` use a deterministic local stub `gh` executable in `PATH` (`GH_BIN` / `ghBin` option); live `gh` runs during Step 7 when opening the real PR.
- Reassessment: none yet (initial plan).

---

### Task 1 [RISKY]: Implement `pre-push-check.mjs`, Repo Wrapper, and `dev-loop pre-push` CLI

**Files:**
- Create: `skills/dev-loop/scripts/pre-push-check.mjs`
- Create: `scripts/pre-push-check.mjs`
- Modify: `scripts/dev-loop-cli.mjs:11-58`
- Test: `scripts/pre-push-check.test.mjs`, `scripts/dev-loop-cli.test.mjs`

**Interfaces:**
- Consumes:
  - `computeDiffMoveStats({ repoRoot, mergeBaseSha, head })` and `isProductionFile` / `isTestOrGeneratedFile` patterns from `./diff-move-budget.mjs`
  - `sanitizeSecretText(text, maxLen)` from `./pack-loader.mjs`
  - `isDirectCliExecution(metaUrl, argv1)` from `../../scripts/init-project.mjs` (or local `realpathSync` check inside `skills/dev-loop/scripts/pre-push-check.mjs` so the skill script stays self-contained when copied into an installed plugin!)
- Produces:
  - `skills/dev-loop/scripts/pre-push-check.mjs`:
    - `runPrePushCheck({ repoRoot, base = "origin/main", head = "HEAD", route, testCmd = null, skipRevertToRed = null, repo = null, pr = null, offline = false, ownerExtraRound = false, timeoutMs = 60_000, ghBin = "gh" }) -> { ok: boolean, route: string, base: string, mergeBaseSha: string, headSha: string, checks: { cleanWorktree, shaChase, sizeBudget, reviewRounds, revertToRed }, failures: Array<{ code: string, message: string }> }`
    - `runPrePushCli(argv = process.argv.slice(2), io = {}) -> number` (`0` pass, `1` gate failure, `2` CLI usage/ref error)
  - `scripts/pre-push-check.mjs`: `export * from "../skills/dev-loop/scripts/pre-push-check.mjs";` + direct CLI entrypoint
  - `scripts/dev-loop-cli.mjs`: routes `dev-loop pre-push ...` to `runPrePushCli(argv.slice(1), io)` and lists `pre-push` in `USAGE` and unknown-command error text.

> **Important self-containment note:** `skills/dev-loop/scripts/` is packaged inside the installed Copilot/Claude/Gemini plugin directory (`skills/dev-loop/scripts/{diff-move-budget,pack-loader,prepare-review-panel,scan-slop-escapes}.mjs`). Import only sibling modules inside `skills/dev-loop/scripts/` (`./diff-move-budget.mjs` and `./pack-loader.mjs`), never `../../../scripts/*`, so `pre-push-check.mjs` works inside temporary-home installed plugins!

- [ ] **Step 1: Write failing unit tests in `scripts/pre-push-check.test.mjs` and `scripts/dev-loop-cli.test.mjs` (`M1-T1`..`M1-T5`)**

Cover all 5 matrix cases and Review Focus items in `scripts/pre-push-check.test.mjs` using isolated `mkdtempSync` git repos (`GIT_*` and `NODE_TEST_CONTEXT` stripped):
- `M1-T1`: clean repo passes; untracked/modified file at `HEAD` fails with `code === "dirty_worktree"`; invalid `--route foo` returns exit `2`; `runDevLoopCli(["pre-push", "--help"])` returns `0`.
- `M1-T2`: code commit `c1` + `docs/superpowers/plans/p.md` commit `c2` containing `c1.slice(0, 7)` or `| passed | ... | tested at` fails with `code === "sha_chase_commit"`; prose-only fix in `docs/superpowers/plans/p.md` passes; initial plan commit before code passes.
- `M1-T3`: `405` added lines in `src/a.js` fails `size_budget_exceeded` on `--route feature`; `600`-line moved + `40`-line glue refactor passes on `--route refactor`; `2` prod lines fails `size_budget_exceeded` on `--route trivial`.
- `M1-T4`: fake executable `gh` in temp dir: `"no pull requests found"` -> `reviewRounds.status === "no_open_pr"`; `2` `copilot-pull-request-reviewer[bot]` OIDs (plus duplicate comment on same OID) -> `copilotRounds === 2`, passes; `3` distinct OIDs -> fails `review_round_cap_reached`, passes when `--owner-extra-round` is set; `gh` exit `1` `"HTTP 401"` -> fails `review_lookup_failed` unless `--offline`.
- `M1-T5`: `--route bug`:
  - `0` changed test files without `--skip-revert-to-red` -> fails `missing_bug_regression_test`;
  - `--skip-revert-to-red "Markdown-only skill fix"` -> passes with `revertToRed.status === "skipped_with_reason"`;
  - changed `src/calc.mjs` + `test/calc.test.mjs` where test fails (`exit 1`) on `<mergeBase>` and passes on `HEAD` -> `revertToRed.status === "proven_red_on_base"`, live checkout `git status --porcelain` is empty, and `git worktree list --porcelain` shows `1` worktree;
  - weak test passing (`exit 0`) on `<mergeBase>` -> fails `revert_to_red_passed_on_base`;
  - `--test-cmd "definitely-missing-cmd-xyz"` (`exit 127`) and `--timeout-ms 100` on `node -e "setTimeout(()=>{},5000)"` -> both fail `revert_to_red_runner_error`;
  - committed symlink test file targeting `/etc/passwd` (or `../../outside`) -> fails `revert_to_red_unsafe_path`; deleted obsolete test file in `HEAD` is deleted in `<tmpDir>` during overlay.

- [ ] **Step 2: Run the new tests to verify they fail (`RED`)**

Run: `node --test scripts/pre-push-check.test.mjs scripts/dev-loop-cli.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/pre-push-check.mjs`).

- [ ] **Step 3: Implement `skills/dev-loop/scripts/pre-push-check.mjs`, `scripts/pre-push-check.mjs`, and `scripts/dev-loop-cli.mjs`**

Implement the exact gate order from Spec §`M1.3`:
1. Validate CLI options (`--repo-root`, `--base`, `--head`, `--route` in `feature|bug|refactor|trivial`, `--test-cmd`, `--skip-revert-to-red`, `--repo`, `--pr`, `--offline`, `--owner-extra-round`, `--timeout-ms`, `--json`, `-h`/`--help`); exit `2` on invalid flags or unresolvable `--repo-root` / `--base` / `--head` (falling back from `origin/main` to `main` when `--base` is omitted and `origin/main` does not exist locally).
2. `clean_worktree`: when `head === "HEAD"`, run `git status --porcelain --untracked-files=all --ignore-submodules=none` (`shell: false`).
3. `no_sha_chase_commit`: inspect `git rev-list --first-parent <mergeBaseSha>..<headSha>`; when `>= 2` commits exist and `<headSha>~1..<headSha>` touches only `docs/superpowers/{plans,specs}/**` while `<mergeBaseSha>..<headSha>~1` touched any path outside `docs/superpowers/{plans,specs}/**`, check added `+` lines in `git diff -U0 <headSha>~1 <headSha>` for any `7..40`-char hex prefix of an ancestor SHA in `<mergeBaseSha>..<headSha>~1` or `/(?:\btested\s+at\b|\bpassed\s+at\b|\|\s*passed\s*\|.*`[0-9a-f]{7,40}`)/i`.
4. `size_budget`: reuse `computeDiffMoveStats({ repoRoot, mergeBaseSha, head: headSha })` from `./diff-move-budget.mjs`.
5. `review_round_cap`: unless `offline`, invoke `gh pr view [<pr>|<branch>] [-R <repo>] --json number,state,headRefOid,reviews` (`shell: false`), distinguish `/no pull requests found|could not resolve to a PullRequest/i` (`no_open_pr`) from auth/network failures (`review_lookup_failed`), deduplicate `/^copilot-pull-request-reviewer(?:\[bot\])?$/i` reviews by non-empty `commit.oid`, and enforce `< 3` unless `ownerExtraRound`.
6. `revert_to_red`: classify changed test files (`/(?:^|\/)(?:tests?|__tests__)\//i` or /\.(?:test|spec)\.[A-Za-z0-9]+$/i or `*Test.*`, excluding `docs/**` and `.dev-loop/**`); enforce `missing_bug_regression_test` and `missing_revert_to_red_cmd` on `route === "bug"` without `skipRevertToRed`; run `git worktree add --detach <tmpDir> <mergeBaseSha>`, validate realpath containment and reject symlinks (`git ls-tree -r <headSha> -- <testFiles>` mode `120000` -> `revert_to_red_unsafe_path`), overlay modified/added test blobs via `git show <headSha>:<relPath>` and unlink deleted test paths, symlink top-level `node_modules`/`.venv`/`vendor` when present, execute `testCmd` with cleaned env and `timeoutMs` (`killSignal: "SIGKILL"`), require exit `1..125`, and always clean up `<tmpDir>` via `git worktree remove --force <tmpDir>` + `rmSync` in `finally`.
7. Wire `pre-push` into `scripts/dev-loop-cli.mjs`.

- [ ] **Step 4: Run tests to verify `GREEN`**

Run: `node --test scripts/pre-push-check.test.mjs scripts/dev-loop-cli.test.mjs`
Expected: PASS (`0` failures).

- [ ] **Step 5: Commit Task 1 and run `Core Rule 7` independent task review**

```bash
git add skills/dev-loop/scripts/pre-push-check.mjs scripts/pre-push-check.mjs scripts/dev-loop-cli.mjs scripts/pre-push-check.test.mjs scripts/dev-loop-cli.test.mjs
git commit -m "feat(dev-loop): add pre-push-check script with Revert-to-Red verification

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```
Then dispatch one fresh `code-review` / `general-purpose` reviewer subagent on Task 1's commit (`Core Rule 7` risky-area task review) and fix any confirmed Critical/Important findings before Task 2.

---

### Task 2 [RISKY]: Update `SKILL.md`, `testing.md`, Host Guides, Templates, and CI Workflow (`RED -> GREEN` Skill Verification)

**Files:**
- Modify: `skills/dev-loop/SKILL.md:160-205`
- Modify: `skills/dev-loop/references/testing.md:15-35,175-215`
- Modify: `skills/dev-loop/references/hosts/README.md:20-28`
- Modify: `skills/dev-loop/references/hosts/claude.md:45-55`
- Modify: `skills/dev-loop/references/hosts/gemini.md:50-62`
- Modify: `skills/dev-loop/assets/acceptance-record.md:40-52`
- Modify: `skills/dev-loop/assets/test-matrix.md:18-32`
- Modify: `.github/workflows/check.yml:12-33`
- Modify: `scripts/testing-contract.test.mjs`

**Interfaces:**
- Consumes: `skills/dev-loop/scripts/pre-push-check.mjs` CLI contract from Task 1 (`node <dev-loop-skill-dir>/scripts/pre-push-check.mjs --repo-root <repo-root> --base <base> --route <feature|bug|refactor|trivial> [--test-cmd "<cmd>"] [--skip-revert-to-red "<reason>"] [--owner-extra-round] --json`).
- Produces: Updated Step-6/Step-7 workflow instructions across `SKILL.md`, `references/testing.md`, `references/hosts/{README,claude,gemini}.md`, and plan templates, plus contract assertions in `scripts/testing-contract.test.mjs` and CI execution in `.github/workflows/check.yml`.

- [ ] **Step 1: Run fresh-agent `RED` baseline skill scenario (`M1-T7` per `AGENTS.md` & `writing-skills`) + add failing assertions in `scripts/testing-contract.test.mjs`**

1. Dispatch a fresh consuming subagent reading the **unmodified** `skills/dev-loop/SKILL.md` and `skills/dev-loop/references/testing.md` on a bug-fix scenario Ready-to-Verify/Ship prompt, and record its baseline choices (`RED`: does not run `pre-push-check.mjs` / `Revert-to-Red`, and either leaves stale SHA or makes a post-Verify plan commit to record `HEAD`'s SHA).
2. Add assertions to `scripts/testing-contract.test.mjs` verifying that `SKILL.md` and `references/testing.md` require committing the planned matrix *before* Step 6 `Verify`, forbid standalone post-verification SHA-chase commits to `docs/superpowers/plans/`, and run `scripts/pre-push-check.mjs` (`Revert-to-Red` on `Bug` changes) while preserving all existing status/waiver honesty rules.

- [ ] **Step 2: Run `scripts/testing-contract.test.mjs` to verify `RED`**

Run: `node --test scripts/testing-contract.test.mjs`
Expected: FAIL on the new `pre-push-check.mjs` / no-SHA-chase contract assertions.

- [ ] **Step 3: Edit `SKILL.md`, `testing.md`, `hosts/{README,claude,gemini}.md`, `assets/{acceptance-record,test-matrix}.md`, and `.github/workflows/check.yml`**

Make concise ASD-STE100 edits:
- `skills/dev-loop/SKILL.md` (Step 6 & Step 7):
  - Commit the planned test matrix and all code/doc changes **before** Step 6 `Verify` so the tree is clean at `HEAD`.
  - Run `scripts/pre-push-check.mjs` (`node <dev-loop-skill-dir>/scripts/pre-push-check.mjs --repo-root <repo-root> --base <base> --route <feature|bug|refactor|trivial> [--test-cmd "<targeted-test>"] [--skip-revert-to-red "<reason>"] --json`) during Step 6 / before each `git push` in Step 7 (adding `--owner-extra-round` only after a direct owner chat request).
  - Record final Step-6 `HEAD` case statuses, actual results, and tested commit SHAs in the PR body (`## Evidence` and `## Test coverage`) and `work_ledger_record` (when available). Never create a standalone post-verification commit only to copy `HEAD`'s SHA or pass counts into `docs/superpowers/plans/`.
- `skills/dev-loop/references/testing.md`, `references/hosts/{README,claude,gemini}.md`, `assets/acceptance-record.md`, and `assets/test-matrix.md`:
  - Align wording so `docs/superpowers/plans/` holds the committed pre-verification matrix (and any prior-round updates folded into real code/test fix commits), while `assets/pr-body.md` (`## Evidence` / `## Test coverage`) and `work_ledger_record` hold the final `HEAD` execution SHAs without trailing plan commits.
- `.github/workflows/check.yml`: add `- run: node --test scripts/pre-push-check.test.mjs`.

- [ ] **Step 4: Run contract tests + fresh-agent `GREEN` skill scenario (`M1-T6`, `M1-T7`)**

1. Run: `node --test scripts/testing-contract.test.mjs scripts/portability-contract.test.mjs scripts/budget-mode.test.mjs && node scripts/check.mjs`
   Expected: PASS (`check: no faults`, all backtick skill links valid).
2. Dispatch a fresh consuming subagent reading the **updated** `SKILL.md` and `references/testing.md` on the same scenario (`GREEN`) plus a baseline risk-based testing control scenario from `docs/reference/application-checks.md`, confirming `pre-push-check.mjs --route bug` usage, zero trailing SHA-chase commits, and preserved coverage/waiver honesty.

- [ ] **Step 5: Commit Task 2 and run `Core Rule 7` independent task review**

```bash
git add skills/dev-loop/SKILL.md skills/dev-loop/references/testing.md skills/dev-loop/references/hosts/README.md skills/dev-loop/references/hosts/claude.md skills/dev-loop/references/hosts/gemini.md skills/dev-loop/assets/acceptance-record.md skills/dev-loop/assets/test-matrix.md .github/workflows/check.yml scripts/testing-contract.test.mjs
git commit -m "feat(dev-loop): stop post-verify SHA-chase commits and wire pre-push check

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```
Then dispatch one fresh independent reviewer subagent on Task 2's commit (`Core Rule 7`) and resolve any confirmed Critical/Important findings.

---

### Task 3: Sync Version `0.5.37`, Update Docs & `CHANGELOG.md`, Commit Spec/Plan, and Run Full Verification (`M1-T8`)

**Files:**
- Modify: `package.json`, `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json` (`0.5.36` -> `0.5.37`)
- Modify: `CHANGELOG.md`
- Modify: `docs/reference/application-checks.md`
- Modify: `README.md`
- Commit: `docs/superpowers/specs/2026-12-28-speed-and-revert-to-red-design.md`, `docs/superpowers/plans/2026-12-28-pre-push-revert-to-red-m1.md`

**Interfaces:**
- Consumes: Completed Tasks 1–2 and `M1-T7` `RED -> GREEN` evidence.
- Produces: Synchronized `0.5.37` manifests (`6` manifests across `package.json`, Copilot, Claude Code, and Gemini CLI), `CHANGELOG.md` entry (`What`, `Why`, `Check`), updated `README.md` CLI overview and `docs/reference/application-checks.md` pre-push/`Revert-to-Red` scenario, clean `HEAD` commit ready for Step-5 `panel` + `skeptic-judge` review and Step-6/7 verification.

- [ ] **Step 1: Bump all 6 manifests to `0.5.37` and update `CHANGELOG.md`, `README.md`, and `docs/reference/application-checks.md`**

- Bump `version` (and `metadata.version` / `plugins[0].version`) from `0.5.36` to `0.5.37` across `package.json`, `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `gemini-extension.json`.
- Add `## 0.5.37 (2026-12-28)` at the top of `CHANGELOG.md` with `What`, `Why` (citing 30-day telemetry + `M1-T7` `RED -> GREEN` evidence), and `Check`.
- Document `dev-loop pre-push` in `README.md` and add the `Pre-push checks and Revert-to-Red` application scenario to `docs/reference/application-checks.md`.

- [ ] **Step 2: Commit docs, spec, and `M1` plan before final Step-6 verification (zero trailing commits!)**

Ensure `docs/superpowers/plans/2026-12-28-work-ledger-push-cap-m2.md` is moved outside this worktree (to `$TMPDIR` for `M2`'s session) before committing so `M1`'s branch stays `100%` scoped to `M1`:
```bash
git add package.json plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json CHANGELOG.md README.md docs/reference/application-checks.md scripts/testing-contract.test.mjs docs/superpowers/specs/2026-12-28-speed-and-revert-to-red-design.md docs/superpowers/plans/2026-12-28-pre-push-revert-to-red-m1.md
git commit -m "docs(dev-loop): release 0.5.37 changelog and pre-push application checks

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```

- [ ] **Step 3: Run Step-5 `prepare-review-panel.mjs` (`panel` + `skeptic-judge`), Step-6 full test tier, `pre-push-check.mjs`, and temporary `COPILOT_HOME` smoke test**

Run:
1. `node scripts/check.mjs && npm test`
2. `git diff origin/main -- AGENTS.md com.github.copilot/rules/core.mdc dev-loop-context.md` (expect `0` lines)
3. `node skills/dev-loop/scripts/pre-push-check.mjs --repo-root . --base origin/main --route feature --offline --json` (expect `"ok": true`)
4. Temporary `COPILOT_HOME` install smoke test: install `.` into `$(mktemp -d)` and verify `copilot instruction list` and `copilot skill list`.
5. Run `node skills/dev-loop/scripts/prepare-review-panel.mjs --repo-root . --base origin/main --head HEAD --out-dir "$(mktemp -d)" --json` and dispatch the routed specialist subagents + `skeptic-judge` in fresh contexts (`Core Rule 23`).

- [ ] **Step 4: Push `M1` branch and open the `M1` Pull Request (`Core Rule 8`)**

Push once, open the PR using `skills/dev-loop/assets/pr-body.md` (with `0` Copilot assessment blocks per session settings), record `validated` and review `note` entries via `work_ledger_record` at exact `HEAD` SHA, and monitor CI + `copilot-pull-request-reviewer`.

## Conclusion
This plan delivers Milestone `M1` in three focused tasks (`~235` production lines) while keeping `Standard mode` review depth untouched (`0` diff lines in `AGENTS.md` and `core.mdc`). Because `M1` updates push and finish rules (`### Risky areas`), execution waits for your `Core Rule 6` plan approval before `Task 1` starts. The main implementation risk is rejecting valid reviewer-requested prose edits in `docs/superpowers/plans/`; `M1-T2` locks signature-based SHA-chase detection so prose edits pass without `amend` or `rebase`.
