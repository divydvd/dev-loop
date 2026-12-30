# PR Speed Optimization and Revert-to-Red Bug Verification Design (`M1` and `M2`)

## Abstract

Objective 30-day metrics on `divydvd/dev-loop` show `100%` verified merges and `90.9%` durable first-pass yield, but `multi-task` pull requests spend a median of `242.3` active minutes (`130.8` minutes after the pull request opens) and reach only a `23.1%` first-push green rate. Two workflow leaks cause most of that post-open delay: post-verification commits to `docs/superpowers/plans/` invalidate `HEAD` and trigger extra CI and review cycles, and automatic GitHub Copilot reviews run on every `git push` without hitting `work-ledger`'s `3`-round cap. In addition, bug-fix pull requests prove that tests pass on `HEAD`, not that the changed tests actually fail on the unpatched base branch.

This design splits the upgrade into two independent pull requests while keeping `Standard mode` (`4`-specialist panel + fresh `builder-check` + full test matrix) as the repository default:
- **`M1` (`dev-loop` plugin):** Stop trailing SHA-chase commits in `SKILL.md`, `references/testing.md`, and host guides, and add `skills/dev-loop/scripts/pre-push-check.mjs` (`dev-loop pre-push`) for pre-push round/size/SHA-chase checks plus isolated `Revert-to-Red` fault proof on `Bug` pull requests.
- **`M2` (`tools/work-ledger`):** Enforce a hard runtime `git push` block on open pull requests after `3` completed Copilot review rounds unless an unconsumed `"review again #<N>"` grant or confirmed `review-limit` pause is active.

The expected result is zero wasted post-verification pushes, hard enforcement of the `2`-fix-round cap (`Core Rule 20`), full `Standard mode` review quality, and mechanical proof that bug-fix tests catch the fault on the base branch while keeping `com.github.copilot/rules/core.mdc` and `AGENTS.md` at `0` changed lines.

## Definitions

- **SHA-chase commit:** A trailing commit made after Step 6 `Verify` that edits only `docs/superpowers/plans/` or `docs/superpowers/specs/` to record the previous `HEAD` commit SHA or test result, moving `HEAD` without changing production code or tests.
- **Revert-to-Red check:** A mechanical check that overlays `HEAD`'s changed test files onto a temporary detached checkout of `<merge-base>` and verifies that the targeted test command fails (`exit !== 0`) against the unpatched base code.
- **Copilot review round:** One completed review posted by `copilot-pull-request-reviewer` (or `copilot-pull-request-reviewer[bot]`) on a pull request, deduplicated by reviewed commit OID (`commit.oid`).
- **Extra-round grant:** An active owner approval created in `work-ledger` when the owner types `"review again #<N>"` in chat (`kind: "review"`), which authorizes one more review push above `reviewCap`.
- **Budget mode:** The existing cost-aware routing mode in `skills/dev-loop/references/budget-mode.md` that uses `single` Step-5 review up to `400` production lines on non-risky diffs while preserving all approvals, test tiers, risky-area panels, and independent review.

## Intent and Why Now

Thirty-day telemetry from `node scripts/dev-loop-cli.mjs metrics --repo divydvd/dev-loop --checkout . --target-ref origin/main --days 30` (`13` merged pull requests, `#54`..`#82`) established four facts:
1. **Quality is already above the `90%` threshold required by `infra-review` before optimizing cost and speed:** `13/13` (`100%`) ledger-verified merges, `10/11` (`90.9%`) durable first-pass yield, and `0` owner repeat-rule messages.
2. **Post-open review churn dominates completion time:** `multi-task` pull requests spend `130.8` median active minutes in `prOpen` (`modelSec` `147.2m`, `subagentSec` `92.4m`, `pollSec` `16.2m`, `buildTestSec` `11.5m` across the session). Pull request `#79` accumulated `9` Copilot reviews (`44` post-open commits) and `#80` accumulated `6` Copilot reviews (`7` post-open commits) despite `Core Rule 20`'s `2`-fix-round cap.
3. **Why `work-ledger` did not stop `#79` or `#80`:** `tools/work-ledger/lib/policy.mjs` checks `config.reviewCap` (`3`) only in `onReview()` when an agent runs `gh pr edit <N> --add-reviewer @copilot`. Because GitHub repository rulesets trigger `copilot-pull-request-reviewer` automatically on every `git push`, feature-branch pushes bypassed `onReview()` completely.
4. **Why timestamp TDD auditing is the wrong fix for bug tests:** Checking `events.jsonl` timestamps proves only that some command failed earlier in chat (for example, a syntax error), is unavailable in CI or non-Copilot hosts, and breaks legitimate `Budget mode` slice-batched TDD and `Refactor` characterization tests. Running `Revert-to-Red` on `<merge-base> + <HEAD test changes>` for `Bug` pull requests proves directly in `< 5` seconds that the test catches the real fault on the base code.

## Owner Decisions (Confirmed)

1. **Selected upgrade scope (`speed_and_tdd` + `keep_standard_default`):** Keep `Standard mode` by default in `divydvd/dev-loop/AGENTS.md` (preserving `4`-specialist panels, `skeptic-judge`, fresh `builder-check` subagents, and full test matrices; `Budget mode` remains opt-in via chat), eliminate SHA-chase commits, enforce the `2`-fix-round (`3`-review) push cap, and add `Revert-to-Red` verification for bug fixes.
2. **Delivery split (`two_independent_prs`):**
   - **`M1` (`dev-loop` plugin):** Update `SKILL.md` / `references/testing.md` / host guides / templates to stop SHA-chase commits, and add `pre-push-check.mjs` (`Revert-to-Red` + pre-push budget/round/SHA-chase checks).
   - **`M2` (`tools/work-ledger`):** Enforce a hard runtime `git push` block in `tools/work-ledger` when an open pull request already has `>= 3` Copilot review rounds.

## Goals, Non-Goals, and Anti-Goals

### Goals
- Keep `AGENTS.md`, `com.github.copilot/rules/core.mdc`, and `dev-loop-context.md` at `+0` startup bytes (`Standard mode` stays default).
- Remove the Step-6 instruction pattern that causes post-verification SHA-chase commits to `docs/superpowers/plans/`, while preserving `100%` compatibility with `scripts/collect-metrics.mjs` (`verifyPrEvidence`) and `scripts/testing-contract.test.mjs`.
- Provide a fast, zero-dependency `skills/dev-loop/scripts/pre-push-check.mjs` script (re-exported at `scripts/pre-push-check.mjs` and wired to `dev-loop pre-push`) that checks clean working tree state, trailing SHA-chase commits, route-aware diff budgets, open-PR Copilot review round count, and isolated `Revert-to-Red` bug-fix fault detection before pushing.
- Close the automatic-review `git push` loophole in `tools/work-ledger` (`M2`) so pushing to a branch with an open pull request at `>= config.reviewCap` (`3`) Copilot review rounds is denied unless an unconsumed `"review again #<N>"` grant or confirmed `review-limit` pause is active.

### Non-Goals
- Parsing `events.jsonl` timestamps to police chronological red-before-green edit order.
- Installing `tools/work-ledger` by default in third-party OSS repositories or porting `work-ledger` to Claude Code / Gemini CLI hooks in these two pull requests.
- Turning `scan-slop-escapes.mjs --strict` on globally across all repositories.
- Requiring `Revert-to-Red` on `Refactor` pull requests (where characterization tests must pass on the base branch) or `Trivial` pull requests.

### Anti-Goals (Failures Even If Tests Pass)
- Mutating, stashing, or dirtying the live working tree during `Revert-to-Red` (any `SIGKILL` or test failure must leave the user's checkout `100%` untouched).
- Treating a mistyped test runner command (`exit 127` / `ENOENT`) or timeout as a valid `Revert-to-Red` red test.
- Blocking the first `git push` that opens a new pull request, blocking pushes when `copilotReviews < 3`, or blocking `git push --dry-run`.
- Consuming an owner `"review again #<N>"` grant when `git push` fails with a non-zero exit code, or allowing one `"review again #<N>"` grant to authorize unlimited subsequent pushes.
- Modifying `tools/work-ledger/BASELINE.sha256` (which must remain pinned forever per `tools/work-ledger/README.md`).

## Milestone Independence and Delivery Order

```mermaid
flowchart LR
  subgraph M1["PR 1 (M1): dev-loop Plugin"]
    A2["SKILL.md + testing.md + host guides + templates\nStop SHA-chase commits + wire pre-push"]
    A3["skills/dev-loop/scripts/pre-push-check.mjs\n+ scripts/pre-push-check.mjs + dev-loop pre-push\n(Clean tree, SHA-chase, diff budget, round cap, Revert-to-Red)"]
  end

  subgraph M2["PR 2 (M2): tools/work-ledger"]
    B1["lib/classify.mjs\nClassify non-dry-run branch pushes"]
    B2["lib/gh.mjs\nRead open-PR Copilot review rounds"]
    B3["lib/policy.mjs + extension.mjs\nBlock push >= reviewCap unless 'review again #N'"]
    B4["PREVIOUS.sha256 + SOURCE.sha256 + PACKAGE.sha256\nUpdate integrity digests"]
  end
```

| Milestone | Concern | Base branch | Production / tracked files touched | Est. prod lines | Real dependencies |
| --- | --- | --- | --- | --- | --- |
| `M1` | Stop SHA-chase commits and add `pre-push-check.mjs` (`Revert-to-Red` + pre-push guard) | `main` | `skills/dev-loop/SKILL.md`, `skills/dev-loop/references/testing.md`, `skills/dev-loop/references/hosts/{README,claude,gemini}.md`, `skills/dev-loop/assets/test-matrix.md`, `skills/dev-loop/assets/acceptance-record.md`, `skills/dev-loop/scripts/pre-push-check.mjs`, `scripts/pre-push-check.mjs`, `scripts/dev-loop-cli.mjs`, `.github/workflows/check.yml`, version manifests (`6` files), `CHANGELOG.md`, `docs/reference/application-checks.md`, `README.md` | `~245` (`<= 400`) | None |
| `M2` | Hard `work-ledger` runtime `git push` block on open PRs after `3` Copilot review rounds | `main` | `tools/work-ledger/lib/classify.mjs`, `tools/work-ledger/lib/gh.mjs`, `tools/work-ledger/lib/policy.mjs`, `tools/work-ledger/extension.mjs`, `tools/work-ledger/README.md`, `tools/work-ledger/PREVIOUS.sha256`, `tools/work-ledger/SOURCE.sha256`, `tools/work-ledger/PACKAGE.sha256`, `CHANGELOG.md` | `~125` (`<= 400`) | None |

**Merge independence (`Core Rule 11` and `Core Rule 21`):**
- `M1` and `M2` touch completely disjoint code paths (`skills/dev-loop/` + `scripts/` vs `tools/work-ledger/`). Neither milestone imports code from the other.
- Only `M1` changes plugin skills/scripts, so only `M1` bumps the `6` plugin version manifests (`0.5.36` -> `0.5.37`). `M2` changes only `tools/work-ledger/` (which is not part of the published plugin manifests checked by `checkVersionSync`, while `CHANGELOG.md` records `M2` under `## 0.5.36` / `## Unreleased` so `node scripts/check.mjs` passes on both branches independently).
- Note on `Risky areas` (`AGENTS.md`): Both `M1` and `M2` modify finish/stop push rules (*"The approval points and the finish rules: they decide when an agent stops or merges"*). Both milestones therefore pause for `Core Rule 6` owner plan review before implementation and run per-task + Step-5 independent review under `Core Rule 7`.

---

## Detailed Technical Design: Milestone `M1` (`dev-loop` Plugin)

### 1. Keep `Standard mode` Default (`AGENTS.md` Untouched)
- `divydvd/dev-loop/AGENTS.md` stays untouched (`0` diff lines, `+0` startup bytes), preserving `4`-specialist Step-5 panels, `skeptic-judge` synthesis, fresh `builder-check` subagents, and full test matrices by default. `Budget mode` remains opt-in per session when the owner types `"budget mode"` in chat.

### 2. Stop Self-Referential SHA-Chase Commits (`SKILL.md`, `references/testing.md`, `references/hosts/*.md`, `assets/test-matrix.md`, `assets/acceptance-record.md`)
- **Problem:** `SKILL.md` Step 6 and the non-Copilot host guides (`references/hosts/{README,claude,gemini}.md`) currently tell agents to record Step-6 tested commit SHAs inside the committed plan or execution ledger. When an agent writes `HEAD`'s SHA (`sha1`) into `docs/superpowers/plans/<plan>.md` *after* running tests and commits that edit (`sha2`), `HEAD` moves to `sha2`, either leaving a stale `sha1` in the plan or triggering a second push and review cycle.
- **Updated contract (`[Builder call]`: aligned across Copilot, Claude Code, and Gemini CLI guides):**
  1. **Before Step 6 `Verify`:** Commit the planned test matrix and task ledger (`docs/superpowers/plans/<plan>.md` with planned cases, levels, and commands) together with or before the implementation commits so the working tree is clean at `HEAD` (`sha1`).
  2. **During Step 6 `Verify` and Step 7 `Ship`:** Run all required tiers (and `Revert-to-Red` on `Bug` changes) against clean `HEAD` (`sha1`). Record final `HEAD` (`sha1`) case statuses (`passed`, `failed`, `blocked`, `not run`, `not applicable`), actual results, and tested identities in the **PR body** (`## Evidence` and `## Test coverage`) and in `work_ledger_record` (when available)—**never** make a standalone post-verification commit solely to write `HEAD`'s own SHA or pass counts into `docs/superpowers/plans/`.
  3. **Across later review rounds:** If a review round requires a real code or test fix commit, prior-round statuses may be updated in `docs/superpowers/plans/<plan>.md` *inside that same fix commit* before Step 6 `Verify` runs on the new commit, never as a trailing docs-only commit after verification.
  4. **Compatibility check:** `scripts/collect-metrics.mjs` (`verifyPrEvidence`) validates `headRefOid` against `work-ledger` SHAs and docs-only first-parent ancestors; stopping trailing plan commits turns `verified_ancestry_docs_only` merges directly into `verified_head` merges (`100%` compatible). All required status keywords and honesty rules in `scripts/testing-contract.test.mjs` and `scripts/portability-contract.test.mjs` remain intact.

### 3. Pre-Push & `Revert-to-Red` Script (`skills/dev-loop/scripts/pre-push-check.mjs`)
Create zero-dependency ESM module `skills/dev-loop/scripts/pre-push-check.mjs`, re-export it from `scripts/pre-push-check.mjs`, and expose `dev-loop pre-push` in `scripts/dev-loop-cli.mjs`.

#### CLI & Programmatic Contract (`[Builder call]`)
```sh
node <dev-loop-skill-dir>/scripts/pre-push-check.mjs \
  --repo-root <path> \
  [--base <ref>] \
  [--head <ref>] \
  --route <feature|bug|refactor|trivial> \
  [--test-cmd "<targeted-test-command>"] \
  [--skip-revert-to-red "<reason>"] \
  [--repo <owner/repo>] \
  [--pr <number>] \
  [--offline] \
  [--owner-extra-round] \
  [--timeout-ms <ms>] \
  [--json]
```
- Exit codes:
  - `0`: all applicable pre-push checks passed (`ok: true`).
  - `1`: one or more pre-push gates failed (`ok: false`, structured `failures[]` with remediation).
  - `2`: invalid CLI usage or unreadable `--repo-root` / `--base` / `--head`.
- Child-process hygiene: strip inherited `NODE_TEST_CONTEXT`, `NODE_OPTIONS`, and `GIT_*` environment variables on all child `git`, `gh`, and test-runner invocations, and always set `shell: false` on `git` and `gh` calls.

#### Deterministic Gate Sequence
1. **`clean_worktree` (when `--head` is `HEAD`, default):**
   - Run `git status --porcelain --untracked-files=all --ignore-submodules=none`. Fail (`dirty_worktree`) if non-empty so uncommitted edits can never diverge from the tested commit pushed in Step 7.
2. **`no_sha_chase_commit` (`[Builder call]`: signature-based so valid spec/plan review edits still work without rebase/amend):**
   - List commits in `<mergeBaseSha>..<headSha>` (`git rev-list --first-parent <mergeBaseSha>..<headSha>`).
   - When `>= 2` branch commits exist, inspect changed paths in `<headSha>~1..<headSha>` vs `<mergeBaseSha>..<headSha>~1`.
   - If `<headSha>~1..<headSha>` modifies **only** `docs/superpowers/plans/**` or `docs/superpowers/specs/**` while `<mergeBaseSha>..<headSha>~1` already modified any file outside `docs/superpowers/{plans,specs}/**`, inspect added lines in `git diff -U0 <headSha>~1 <headSha>`:
     - Fail with `sha_chase_commit` when added lines reference any branch ancestor commit SHA prefix (`7..40` hex chars from `<mergeBaseSha>..<headSha>~1`) or update `Tested identity` / test-matrix execution status cells (`passed at`, `tested at`).
     - Genuine reviewer-requested prose corrections to `docs/superpowers/{plans,specs}/**` that do not chase prior branch SHAs pass without requiring forbidden `git commit --amend` or `git rebase`. Initial spec/plan commits before any code/test commits also pass cleanly.
3. **`size_budget`:**
   - Call `computeDiffMoveStats({ repoRoot, mergeBaseSha, head: headSha })` from `./diff-move-budget.mjs`.
   - Enforce route rules:
     - `feature` or `bug`: require `sizeBudget.withinStandardBudget === true` (`prodLinesChanged <= 400`).
     - `refactor`: require `sizeBudget.withinBudget === true` (`prodLinesChanged <= 400` OR `movedProdLines <= 900 && nonMovedProdLines <= 200`).
     - `trivial`: require `prodLinesChanged === 0`.
4. **`review_round_cap`:**
   - Skipped when `--offline` is set. Otherwise query `gh pr view [<pr>|<branch>] [-R <repo>] --json number,state,headRefOid,reviews` (`shell: false`).
   - If `gh` exits non-zero because no pull request exists yet for the branch (or `state !== "OPEN"`), record `status: "no_open_pr"` and pass. If `gh` is missing or fails due to network/auth when `--pr` was explicitly passed, fail closed; when probing implicitly by branch without `--pr` and `gh` is unavailable offline, record a clear warning (`[Builder call]`: check stderr for `"no pull requests found"` vs auth/network error; fail closed on explicit `--pr`, and fail closed on implicit branch lookup unless `--offline` is passed so agents on GitHub-connected machines cannot silently ignore an open PR).
   - Count completed Copilot review rounds: filter `reviews` where `/^copilot-pull-request-reviewer(?:\[bot\])?$/i.test(r?.author?.login ?? "")`, deduplicating non-empty `r?.commit?.oid` values (and counting entries without `commit.oid` individually).
   - If `copilotRounds >= 3` and `--owner-extra-round` is false, fail with `review_round_cap_reached` (`Core Rule 20`: stop pushing and report open findings to the owner).
5. **`revert_to_red` (isolated base-branch fault proof):**
   - **When it runs (`[Builder call]`: fail closed on `--route bug` when zero test files changed without `--skip-revert-to-red`):**
     - On `--route bug`: inspect changed files in `<mergeBaseSha>..<headSha>`. Partition files using the repo's existing test/doc/prod path classification (`isTestOverlayPath`: test files and test fixtures under `test/`, `tests/`, `__tests__/`, `*.test.*`, `*.spec.*`, `*Test.*`, excluding production code and docs).
     - If `--skip-revert-to-red "<reason>"` is passed (for example, an instruction-only Markdown fix with no executable base code, or a signature change where the test calls a newly introduced API), record `status: "skipped_with_reason"` and the sanitized reason so the PR body states it explicitly.
     - Otherwise on `--route bug`:
       - If `<mergeBaseSha>..<headSha>` has `0` changed or added test files, fail with `missing_bug_regression_test` (a bug fix without an updated test cannot pass silently unless `--skip-revert-to-red "<reason>"` is recorded).
       - If `--test-cmd` is omitted, fail with `missing_revert_to_red_cmd`.
     - Whenever `--test-cmd` is provided (on `bug` without `--skip-revert-to-red`, or optionally on `feature` when testing an existing module), execute the isolated check:
       1. Create a temporary directory outside `repoRoot` (`mkdtempSync(join(tmpdir(), "dev-loop-rtr-"))`) and materialize `<mergeBaseSha>` via `git worktree add --detach <tmpDir> <mergeBaseSha>`.
       2. Verify every test overlay path stays strictly inside `repoRoot` and `<tmpDir>` (reject any symlink in `<headSha>` test files or parent directories escaping `<tmpDir>`). Copy added/modified test files from `<headSha>` (`git show <headSha>:<relPath>`) into `<tmpDir>` and remove deleted test files. Production files in `<tmpDir>` remain untouched at `<mergeBaseSha>`.
       3. For local runner compatibility (`[Builder call]`), if top-level `node_modules`, `.venv`, or `vendor` exists as a directory in `repoRoot` and does not exist in `<tmpDir>`, create a directory symlink in `<tmpDir>` pointing to `repoRoot`'s dependency directory; never write through it or touch `repoRoot`.
       4. Execute `--test-cmd` inside `<tmpDir>` (`/bin/sh -c <cmd>` on POSIX, `cmd.exe /d /s /c <cmd>` on Windows) with cleaned environment (`GIT_*` and `NODE_TEST_CONTEXT` stripped) and timeout `--timeout-ms` (default `60_000` ms, `killSignal: "SIGKILL"`).
       5. Evaluate result:
          - Timed out, spawn error, or shell exit `126`/`127` (command not executable / not found): **FAIL** (`revert_to_red_runner_error`).
          - Exit `0`: **FAIL** (`revert_to_red_passed_on_base` — the test passed on `<mergeBaseSha>` without the production fix, so it does not catch the bug!).
          - Exit `1..125`: **PASS** (`proven_red_on_base`), recording exit code and bounded sanitized output snippet (`<= 240` chars).
       6. In `finally`, always run `git -C <repoRoot> worktree remove --force <tmpDir>` and `rmSync(<tmpDir>, { recursive: true, force: true })`.

#### Integration into `skills/dev-loop/SKILL.md`
- **Step 6 (`Verify`):** State explicitly: commit the planned test matrix and code changes *before* final verification, run `pre-push-check.mjs` (including `--route bug --test-cmd "<targeted-test>"` on bug fixes so `Revert-to-Red` proves the test fails on `<base>` and Step 6 proves it passes on `HEAD`), and record final `HEAD` SHAs in the PR body (`## Evidence` / `## Test coverage`) and `work_ledger_record` rather than making a post-verification plan commit.
- **Step 7 (`Ship`):** Before each `git push` (initial PR push and each review-round push), run `node <dev-loop-skill-dir>/scripts/pre-push-check.mjs --repo-root <repo-root> --base <base> --route <feature|bug|refactor|trivial> --json` (adding `--owner-extra-round` only when the owner directly asked for another review round in chat).

---

## Detailed Technical Design: Milestone `M2` (`tools/work-ledger`)

### 1. Classify Feature-Branch `git push` (`tools/work-ledger/lib/classify.mjs` & `policy.mjs`)
- Update `pushFindings(args, base, out)` in `tools/work-ledger/lib/classify.mjs`:
  - Keep `if (dry) return;` and all existing `push-main`, `force-push`, and `push-implicit` findings unchanged so every existing `guard-policy.test.mjs` test passes verbatim.
  - Extract pushed branch destinations from `refs`:
    - Ignore tag-only pushes (`tags && refs.length === 0 && !all`) and pure delete pushes (`del` or refspec `:dst` with empty source), because neither triggers Copilot PR code review on an open branch.
    - For each non-tag refspec `spec` (after stripping leading `+`):
      - `dst = spec.includes(":") ? spec.slice(spec.lastIndexOf(":") + 1) : spec`
      - Skip `refs/tags/*`. Strip optional `refs/heads/` prefix.
      - If `dst === "HEAD" || dst === "@"` (or `refs.length === 0`), mark `needsCurrentBranch = true`; otherwise record explicit branch name `dst`.
    - Emit `{ rule: "push-branch", ...base, remote: pos[0] || null, branches, needsCurrentBranch }`.
- In `tools/work-ledger/lib/policy.mjs` (`write_bash` / `write_shell` check at line ~372):
  - Keep `push-branch` in the blocked interactive-shell list (do **not** filter it out), so an agent cannot bypass the push cap by sending `"git push origin topic{enter}"` into an already-running shell.

### 2. Inspect Open-PR Copilot Review Rounds (`tools/work-ledger/lib/gh.mjs`)
- Extend `FIELDS` in `makeLookups()` (or add `prForBranch` review extraction) to `"number,headRefOid,state,headRefName,url,reviews"`.
- Normalize `copilotReviews` on the returned PR object:
  - Filter `Array.isArray(d.reviews) ? d.reviews : []` to entries where `/^copilot-pull-request-reviewer(?:\[bot\])?$/i.test(r?.author?.login || "")`.
  - Deduplicate rounds by `r?.commit?.oid` when present (preserving distinct entries when `commit.oid` is missing), producing `copilotRounds: number` and `copilotReviews: [{ sha: r?.commit?.oid || null, state: r?.state || null }]`.
- Distinguish `"no PR for branch"` vs `"GitHub lookup failure"` (`[Builder call]`):
  - Add `prPushState(repo, branch, cwd)` on `lookups` (falling back to `lookups.prForBranch?.(repo, branch, cwd)` when unit tests stub only `prForBranch`, and returning `{ status: "none", pr: null }` when `prForBranch` is not stubbed so existing unit tests without PR stubs stay compatible):
    - Runs `gh(["pr", "view", branch, ...(repo ? ["-R", repo] : []), "--json", FIELDS], cwd)`.
    - Exit `0` with valid JSON: returns `{ status: "ok", pr: parsedPr }`.
    - Non-zero exit whose stderr matches `/no pull requests found|could not resolve to a PullRequest/i`: returns `{ status: "none", pr: null }`.
    - Any other non-zero exit / invalid JSON (`gh` auth failure, timeout, API outage): returns `{ status: "error", pr: null }`.

### 3. Enforce `reviewCap` on `push-branch` (`tools/work-ledger/lib/policy.mjs` & `extension.mjs`)
- Add `async function onPushBranch(f, ctx, res)` in `tools/work-ledger/lib/policy.mjs`:
  1. Resolve `dir = f.cwd || ctx.cwd`.
  2. Resolve target branches: start with `f.branches || []`; if `f.needsCurrentBranch`, append `await deps.lookups.gitBranch?.(dir)`. Filter out empty names and `main`/`master` (already handled by `push-main` / `push-implicit`). If no branch name can be determined, add a note and return `res`.
  3. Resolve target GitHub repository (`[Builder call]`: never misattribute non-GitHub remotes or URLs to `origin`):
     - When `f.remote === null` (bare `git push` with no remote argument), resolve `await deps.lookups.scopeRepo?.(dir, "origin")` (falling back to `await deps.lookups.remoteRepo?.(dir)`).
     - When `f.remote` is a direct GitHub URL (`https://github.com/<owner>/<repo>(.git)?`, `git@github.com:<owner>/<repo>(.git)?`, or `ssh://git@github.com/<owner>/<repo>(.git)?`), parse `<owner>/<repo>` directly from `f.remote`.
     - When `f.remote` is a named remote (`origin`, `upstream`, `backup`), resolve `await deps.lookups.scopeRepo?.(dir, f.remote)` **without** falling back to `remoteRepo(dir)`: if `f.remote` points to a non-GitHub host or local filesystem path (`repo === null` and `!f.unknownRepo`), skip GitHub PR review-cap checks so local backup remotes never query or consume `origin` approvals; if `f.unknownRepo` is true due to `--repo` or ambiguous push URLs, fail closed when `review-limit` is active.
  4. For each pushed branch on a resolved GitHub `repo`:
     - Query `state = deps.lookups.prPushState ? await deps.lookups.prPushState(repo, branch, dir) : { status: "ok", pr: await deps.lookups.prForBranch?.(repo, branch, dir) }`.
     - If `state.status === "error"` (`[Builder call]`: fail closed on GitHub lookup errors unless `review-limit` is paused):
       - Check `paused = await guardPaused("review-limit", f, ctx, res, repo)`.
       - If `!paused`, return `deny(res, \`Cannot read Copilot review rounds for branch "\${branch}" in \${repo} from GitHub, so git push stays blocked (fail closed). Check gh auth/network and try again.\`)`.
       - (`status === "none"` when no pull request exists for `branch` continues cleanly so first-time branch pushes are never blocked.)
     - Let `info = state.pr`. If `!info || info.state !== "OPEN"`, continue (no open PR on this branch — initial push or closed/merged PR).
     - Compute `pr = info.pr`, `r = info.repo || repo`, `cap = deps.config.reviewCap ?? 3`.
     - Compute `ghRounds = Number.isInteger(info.copilotRounds) ? info.copilotRounds : Array.isArray(info.copilotReviews) ? info.copilotReviews.length : 0`.
     - Compute `ledgerRounds = (findUnit(deps.data, r, pr)?.reviews || []).length`.
     - Let `rounds = Math.max(ghRounds, ledgerRounds)`.
     - If `rounds < cap`, continue (pushes `1`, `2`, and `3` have `0`, `1`, and `2` prior Copilot rounds, so all `3` pushes in the normal `0` + `2`-fix-round lifecycle pass with zero friction!).
     - When `rounds >= cap`:
       - Check `grant = approvalsFor(deps.data, deps.now, (a) => a.kind === "review" && a.pr === pr && sameRepo(a.repo, r))[0]`.
       - Check `paused = await guardPaused("review-limit", f, ctx, res, r)` (note: `guardPaused` already rejects `f.unknownRepo`, so a scoped repository/session pause requires an explicit remote such as `git push origin <branch>`, while `"guards off"` global pause applies everywhere—preserving `guard-policy.test.mjs`'s exact security model).
       - If `!paused && !grant`:
         - Return `deny(res, \`#\${pr} already had \${rounds} Copilot review rounds (cap \${cap}). Stop pushing and report open findings to the owner. For one more round, ask the owner to type "review again #\${pr}".\`, { kind: "review", sessionId: ctx.sessionId, repo: r, pr, sha: info.sha })`.
       - If `grant` authorized the push (`[Builder call]`: one `"review again #<N>"` covers the full round, including one optional explicit `gh pr edit <N> --add-reviewer @copilot` at the pushed commit):
         - Record `{ kind: "review-push", repo: r, pr, sha: (await deps.lookups.gitHead?.(dir)) || info.sha, grantId: grant.id }` in `res.post`.
         - Within the same `decide()` call (for example `git push origin topic && gh pr edit <N> --add-reviewer @copilot`), allow one matching `onReview` for `(r, pr)` to share `grant.id` rather than denying it, while blocking a second branch push in the same command.
- In `tools/work-ledger/extension.mjs` and `onReview()`:
  - Update the post-execution handler so `kind: "review-push"` marks `grantId` as used (`usedAt`) **only when `exit === 0`** (so a transient network failure on `git push` never burns the owner's grant) and appends `{ sha, at, via: "push" }` to `unit.reviews`.
  - In `onReview()`, if `unit.reviews` already has an entry at `head` with `via === "push"` and `!requested`, allow **one** explicit `gh pr edit <N> --add-reviewer @copilot` at `head` without requiring a second `"review again #<N>"` grant (upgrading that entry to `requested: true`), so manual-review repositories and auto-review repositories both consume exactly one owner approval per extra review round.
  - Update `RULES` / `RULES_SHORT` and `tools/work-ledger/README.md` (`1` line each) to state clearly that `reviewCap` (`3`) applies to both explicit `@copilot` review requests and `git push` to an open pull request.
- Update integrity files per `tools/work-ledger/README.md`:
  - Leave `tools/work-ledger/BASELINE.sha256` untouched.
  - Copy prior `SOURCE.sha256` to `PREVIOUS.sha256`, and regenerate `SOURCE.sha256` and `PACKAGE.sha256`.

## What Is Left to the Builder

- `[Builder call]` Exact function decomposition inside `skills/dev-loop/scripts/pre-push-check.mjs` (keep file `<= 220` lines, zero external dependencies, re-using `computeDiffMoveStats` and `sanitizeSecretText`).
- `[Builder call]` Exact JSON field names on `pre-push-check.mjs --json` (`{ ok, route, headSha, mergeBaseSha, checks: { cleanWorktree, shaChase, sizeBudget, reviewRounds, revertToRed }, failures }`), covered by unit tests in `scripts/pre-push-check.test.mjs`.
- `[Builder call]` Whether `M2` updates `CHANGELOG.md` under the latest version section (`## 0.5.36` / `## 0.5.37`) without bumping plugin manifests (since `tools/work-ledger` is outside the plugin package), ensuring `node scripts/check.mjs` passes on both `M1` and `M2` independently in any merge order.

## Validation Strategy

- **`M1` (`dev-loop` plugin):**
  - `node --test scripts/pre-push-check.test.mjs scripts/testing-contract.test.mjs scripts/budget-mode.test.mjs`
  - `node scripts/check.mjs` (plus full CI test suite in `.github/workflows/check.yml`)
  - Temporary `COPILOT_HOME` install smoke test (`copilot instruction list` and `copilot skill list`) per `AGENTS.md`
  - Fresh-agent `writing-skills` / `docs/reference/application-checks.md` checks before and after `SKILL.md` and `references/testing.md` edits
- **`M2` (`tools/work-ledger`):**
  - `node --test tools/work-ledger/*.test.mjs` (including new tests for `push-branch` at `0`, `2`, and `3` Copilot reviews, `"review again #N"` single-use grant consumption on `exit === 0` vs preservation on `exit !== 0`, bare `git push` vs `git push origin branch`, `write_bash` bypass block, offline/error fail-closed behavior for tracked open PRs, `review-limit` scoped/global pauses, `baseline.test.mjs`, and `package.test.mjs`)
  - `node scripts/check.mjs`

## Conclusion

The owner approved this design specification (`keep_standard_default`) under `Core Rule 5`. Next, the implementation plan (`docs/superpowers/plans/2026-12-28-speed-and-revert-to-red.md`) records the acceptance record, milestone table, test matrix, and tasks for `Core Rule 6` risky-area plan review before implementation. The main risk is over-blocking legitimate first pushes or failing closed on branches that have no pull request yet; distinguishing `"no pull requests found"` from API errors and gating `Revert-to-Red` strictly to `Bug` pull requests prevents false blocks.
