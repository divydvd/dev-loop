# Work-Ledger Runtime `git push` Review-Cap Enforcement (`M2`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `<= 6` tasks) and superpowers:test-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
`tools/work-ledger` enforces `config.reviewCap` (`3` Copilot review rounds) only when an agent runs `gh pr edit <N> --add-reviewer @copilot`, so automatic ruleset reviews triggered by `git push` allowed `6`–`9` post-open review rounds on recent pull requests (`#79`, `#80`). This plan implements Milestone `M2` in `tools/work-ledger`: classify non-dry-run feature-branch pushes (`push-branch`), count deduplicated `copilot-pull-request-reviewer` rounds on open pull requests, and block `git push` at `>= 3` rounds unless an unconsumed `"review again #<N>"` grant or confirmed `review-limit` pause is active. The expected result is one independent pull request (`~125` production lines, `+0` startup bytes) that enforces `Core Rule 20` at runtime without blocking initial branch pushes.

**Goal:** Enforce `config.reviewCap` (`3`) at runtime on `git push` to any branch with an open GitHub pull request in `tools/work-ledger`, while allowing one full extra review round per `"review again #<N>"` owner approval.

**Architecture:** Extend `pushFindings()` in `tools/work-ledger/lib/classify.mjs` to emit `push-branch` for non-dry-run, non-delete, non-tag-only branch pushes (keeping `push-branch` blocked inside interactive `write_bash` inputs). Add `prPushState(repo, branch, cwd)` in `tools/work-ledger/lib/gh.mjs` to query `reviews` on open PRs, deduplicate `copilot-pull-request-reviewer` rounds by `commit.oid`, and separate `"no pull requests found"` (`status: "none"`) from `gh` auth/network failures (`status: "error"`). Enforce `onPushBranch()` in `tools/work-ledger/lib/policy.mjs` and `postToolUse` in `tools/work-ledger/extension.mjs` so grants are consumed only when `git push` exits `0` and also cover one optional explicit `--add-reviewer @copilot` request for that same pushed commit, then roll `SOURCE.sha256 -> PREVIOUS.sha256` and regenerate `SOURCE.sha256` and `PACKAGE.sha256`.

**Tech Stack:** Node.js `>=20` ESM (`node:test`, `node:assert/strict`, `node:fs`, `node:crypto`, `node:child_process`), `@github/copilot-sdk/extension`, Python 3 (`real-host-acceptance.py`).

**Spec:** `docs/superpowers/specs/2026-12-28-speed-and-revert-to-red-design.md`

## Global Constraints
- Keep `AGENTS.md`, `com.github.copilot/rules/core.mdc`, `dev-loop-context.md`, `tools/work-ledger/BASELINE.sha256`, and all `7` version manifests (`package.json` + `6` plugin manifests) untouched (`0` diff lines against `main`).
- Keep total changed production lines `<= 400` (`~125` estimated production lines across `lib/classify.mjs`, `lib/gh.mjs`, `lib/policy.mjs`, and `extension.mjs`).
- Never read or modify the live `~/.copilot` directory on this machine; run all unit, installer, and `real-host-acceptance.py` checks in disposable temporary directories.
- Copy the pre-edit `tools/work-ledger/SOURCE.sha256` byte-for-byte to `tools/work-ledger/PREVIOUS.sha256` before regenerating `SOURCE.sha256` and `PACKAGE.sha256`; never touch `BASELINE.sha256`.
- Consume an owner `"review again #<N>"` approval (`usedAt`) **only** when `git push` exits `0` (`code === null || code === 0`), never when `git push` fails (`code !== 0`).
- Never use `git rebase`, `git commit --amend`, `git push --force`, or `gh pr merge`; include `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>` on every commit.
- Write at least 80% of prose in ASD-STE100 Simplified Technical English.

## Review Focus
1. **First push on a brand-new branch (`no pull requests found`) vs `gh` auth/network failure (`HTTP 401` / timeout):** `prPushState` must return `{ status: "none", pr: null }` when no PR exists yet so initial branch pushes pass with zero friction, while returning `{ status: "error", pr: null }` on `gh` auth/network errors so `onPushBranch` fails closed unless `review-limit` is paused (`M2-T2`, `M2-T3`).
2. **Non-GitHub backup remote vs bare `git push` vs direct GitHub URL:** `git push backup-nas topic` where `scopeRepo(dir, "backup-nas")` is `null` must **not** fall back to `origin` or burn `origin` approvals; bare `git push` resolves `scopeRepo(dir, "origin")` (fallback `remoteRepo(dir)`); `git push https://github.com/acme/app.git topic` parses `acme/app` directly (`M2-T3`).
3. **Single `"review again #<N>"` grant covers both `git push` and one explicit `--add-reviewer @copilot` at the pushed SHA:** Both separate calls (`git push` -> `exit 0` -> `gh pr edit <N> --add-reviewer @copilot`) and chained `git push origin topic && gh pr edit <N> --add-reviewer @copilot` must succeed on **one** grant, while a **second** `git push` without a new grant is denied (`M2-T4`).
4. **Failed `git push` (`exit 128`) preserves the owner's `"review again #<N>"` grant:** When `postToolUse` sees non-zero exit text (`exited with exit code 128`), `grant.usedAt` remains `null` and `unit.reviews` is not incremented, so retrying `git push` after fixing network connectivity succeeds (`M2-T5`).
5. **Interactive shell (`write_bash`) and internal error (`RISKY` regex) bypass prevention:** Sending `"git push origin topic{enter}"` via `write_bash` must be denied so the guard checks `git push` as a `bash` command, and `RISKY` in `extension.mjs` must match `\bgit\b[^\n]*\bpush\b` so internal `decide()` exceptions fail closed (`M2-T1`, `M2-T5`).

---

## Acceptance record
- **Goal:** Block `git push` at runtime in `tools/work-ledger` when an open pull request already has `>= config.reviewCap` (`3`) Copilot review rounds, unless authorized by an unconsumed `"review again #<N>"` grant or confirmed `review-limit` pause.
- **Done when:**
  - [x] `tools/work-ledger/lib/classify.mjs` emits `push-branch` (`{ rule: "push-branch", ...base, remote, branches, branchSources, pendingCommit, needsCurrentBranch, ambiguousRepo }`) on non-dry-run, non-delete, non-tag-only pushes while preserving all existing `push-main`, `force-push`, and `push-implicit` findings.
  - [x] `tools/work-ledger/lib/gh.mjs` parses `copilot-pull-request-reviewer` / `copilot-pull-request-reviewer[bot]` reviews deduplicated by `commit.oid` (`copilotRounds`, `copilotReviews`) and exposes `prPushState(repo, branch, cwd)` distinguishing `status: "ok" | "none" | "error"`.
  - [x] `tools/work-ledger/lib/policy.mjs` (`onPushBranch`, `onReview`, `write_bash` filter) allows pushes with `0`, `1`, or `2` Copilot rounds or no open PR, fails closed on `status: "error"` or `rounds >= reviewCap` (`3`) unless `review-limit` is paused or a `"review again #<N>"` grant exists, blocks `write_bash` branch pushes, and lets one grant cover `git push` plus one explicit `@copilot` review request at that pushed SHA.
  - [x] `tools/work-ledger/extension.mjs` consumes `review-push` grants in `postToolUse` only on non-no-op remote advancement (`via: "push"`), includes `\bgit\b(?:[^\n]|\\\r?\n)*\bpush\b` in `RISKY` (with raw `call.args` fail-closed inspection), and updates `RULES` / `tools/work-ledger/README.md` (`1` line each).
  - [x] `PREVIOUS.sha256` equals pre-edit `SOURCE.sha256`, `BASELINE.sha256` and all `7` version manifests (`package.json` + `6` plugin manifests) have `0` diff lines, regenerated `SOURCE.sha256` and `PACKAGE.sha256` pass `baseline.test.mjs`, `package.test.mjs`, `owner-install.test.mjs`, and `real-host-acceptance.py`, and `CHANGELOG.md` + `node scripts/check.mjs` pass.
- **Required evidence:**
  - `node --test tools/work-ledger/*.test.mjs`
  - `python3 tools/work-ledger/fixtures/real-host-acceptance.py`
  - `node scripts/check.mjs` and `npm test`
  - `git diff origin/main -- AGENTS.md com.github.copilot/rules/core.mdc dev-loop-context.md tools/work-ledger/BASELINE.sha256 package.json plugin.json` (`0` lines)
  - Per-task `Core Rule 7` independent reviews on risky tasks (`Task 2`, `Task 3`) plus Step-5 `panel` + `skeptic-judge` review at final `HEAD`
  - No device test (`AGENTS.md`: this repo has no app).
- **Test matrix:** Saved below before implementation under `skills/dev-loop/references/testing.md`.
- **Regression selection:** `tools/work-ledger/guard-policy.test.mjs`, `policy.test.mjs`, `classification.test.mjs`, `owner-install.test.mjs`, `package.test.mjs`, `baseline.test.mjs`, `fixtures/real-host-acceptance.py`, and repo-wide `node scripts/check.mjs`.
- **Size estimate:** Initial estimate `~125` prod lines; actual after Task 2, Task 3, and Step-5 `skeptic-judge` Round 1 (`SJ-1`..`SJ-6`), Round 2 (`SJ2-1`..`SJ2-12`), and Round 3 (`SJ3-1`..`SJ3-6`) hardenings (SSH/URL/`pushInsteadOf`/percent-escaped remote parsing, independent push option booleans, Git `parse-options` prefix/`--no-*`/`-o<val>`/`heads/`/`:/`/`GIT_*`/`HOME`/`env -*C`/`git remote|config` push classification, `async`/`detach` push-branch/review-request/merge guard, `11`-min `grantLeases` + `shellPosts` partial `shellId` deferral across `read_bash`/`stop_bash`, `null`-tracking `postQueue`, final-line `exitCodeOf`, `prHead`-first post-push & `review-upgrade` verification, reverse-order `newReviewPrs`, and `40`-hex SHA filtering): `394` production diff lines across `extension.mjs` and `lib/{classify,gh,policy}.mjs` (`<= 400`, `Core Rule 11`).
- **Milestone selection:** Milestone `M2` of 2 independent `main`-based milestones (`M1` in `dev-loop` plugin, `M2` in `tools/work-ledger`); zero shared source files with `M1`, executed in its own isolated git worktree off `main`.
- **Out of scope:** Installing `work-ledger` by default for external community users, Claude/Gemini hook adapters, and plugin `pre-push-check.mjs` / `Revert-to-Red` (delivered in independent Milestone `M1`).
- **Risky area:** Yes — modifies runtime push/review stop rules and `tools/work-ledger` guard manifests (`AGENTS.md`: *"The approval points and the finish rules: they decide when an agent stops or merges"*). Requires `Core Rule 6` owner plan approval before implementation and `Core Rule 7` independent review on risky tasks (`Task 2`, `Task 3`) plus Step-5 `panel` + `skeptic-judge`.
- **Stop conditions:**
  - Done: all "Done when" items have head-commit evidence, `M2` PR is open against `main`, CI and Copilot review rounds stop cleanly, and Step-5 independent `panel` + `skeptic-judge` review covers final `HEAD`.
  - Blocked: 3 failed fixes on the same fault, any diff in `BASELINE.sha256` or `core.mdc`, or production diff exceeding `400` lines.

### Milestone record

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M1` | `dev-loop pre-push` (`pre-push-check.mjs` + `Revert-to-Red`) and no-SHA-chase contract (`docs/superpowers/plans/2026-12-28-pre-push-revert-to-red-m1.md`) | `M1-T1`..`M1-T8`, `node scripts/check.mjs`, `npm test`, temp `COPILOT_HOME` smoke test | None | `divydvd-stunning-sniffle` against `main` (independent) | Runtime `work-ledger` push blocking ships in `M2` | planned | none | Not published; awaiting `Core Rule 6` plan approval |
| `M2` | Hard `tools/work-ledger` runtime `git push` block on open PRs at `>= 3` Copilot review rounds | `M2-T1`..`M2-T7`, `node --test tools/work-ledger/*.test.mjs`, `real-host-acceptance.py`, `node scripts/check.mjs` | None (`tools/work-ledger/` has zero imports from `skills/dev-loop/`) | `divydvd-work-ledger-push-review-cap-m2` against `main` (independent) | Plugin `Revert-to-Red` and Step-6/7 skill instructions ship in `M1` | implemented & verified | branch `HEAD` | Ready for Step-7 PR against `main` |

- Overall assignment: `in_progress` (`M2` implemented & verified in dedicated worktree; `M1` owned by parent session).

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M2-T1` | `pushFindings` branch classification (`push-branch`) & exemptions | yes | `git push`, `git push origin feat`, `git push origin HEAD:refs/heads/feat`, `git push origin HEAD:heads/feat`, `git push origin :/.:refs/heads/feat`, `-o<val>`, `--no-dry`, `--push-opt`, `--recurse-sub`, `--rep=...`, `--no-tags`, `--no-delete`, `$BR`/glob/`--all`/`--mirror` `ambiguousRef`, `HEAD:refs/heads/--jq=.`, `GIT_DIR=`, `env -C`, `--dry-run`, `-n`, `--delete`, `:feat`, `--tags`, `refs/tags/v1.0.0` | Branch pushes emit `push-branch` with exact `remote`, `branches`, `needsCurrentBranch`, and `ambiguousRef`; `--dry-run`, `-n`, `--delete`, `:feat`, and tag-only pushes do **not** emit `push-branch`; existing `push-main`/`force-push`/`push-implicit` findings stay unchanged | automated | `tools/work-ledger/classification.test.mjs` | passed | `node --test tools/work-ledger/classification.test.mjs` (`29 passed, 0 failed`) | branch `HEAD` |
| `M2-T2` | `makeLookups().prPushState` Copilot review deduplication & `ok` / `none` / `error` status | yes | Stub `gh` outputs: (a) `OPEN` PR with `2` comments on SHA `a1` + `1` review on SHA `b2` by `copilot-pull-request-reviewer[bot]` + `1` human review + `"unknown"` fallback SHA, (b) `"no pull requests found for branch"`, (c) `"HTTP 401: Bad credentials"`, (d) leading-`-` branch name (`--jq=.`) | (a) `status === "ok"`, `copilotRounds === 2` (`40`-hex SHA dedup); (b) `status === "none"`, `pr === null`; (c)/(d) `status === "error"`, `pr === null` | automated | `tools/work-ledger/policy.test.mjs` | passed | `node --test tools/work-ledger/policy.test.mjs` (`13 passed, 0 failed`) | branch `HEAD` |
| `M2-T3` | `onPushBranch` lifecycle (`0..2` rounds allowed, `>= 3` denied, `status: "none"` allowed, `status: "error"` fail-closed, remote scoping, `review-limit` pause) | yes | `decide()` on `git push` across `none`, `CLOSED` PR, `OPEN` PR with `0`, `2`, and `3` Copilot rounds, `status: "error"`, non-GitHub named remote `backup`, slashed remote `upstream/github`, `url.*.pushInsteadOf`, percent-encoded HTTPS/SSH URLs (`%67ithub.com`, `%2F`, `#%FF`, `x:%FF@`), `ambiguousRef`, and scoped/global `review-limit` pauses | `none`, `CLOSED`, and `0..2` rounds allowed; `>= 3` rounds denied with `"review again #<N>"` guidance and pending `{ kind: "review" }`; `status: "error"` and `ambiguousRef` denied fail-closed unless `review-limit` paused; non-GitHub `backup` remote allowed without touching `origin` | automated | `tools/work-ledger/policy.test.mjs`, `tools/work-ledger/guard-policy.test.mjs` | passed | `node --test tools/work-ledger/policy.test.mjs tools/work-ledger/guard-policy.test.mjs` (`40 passed, 0 failed`) | branch `HEAD` |
| `M2-T4` | Single `"review again #<N>"` grant covers full round (`git push` + optional explicit `--add-reviewer @copilot`) and blocks a second push | yes | Ledger with `2` or `3` rounds + `1` active `"review again #42"` grant: run `git push origin feat` (`exit 0`), `gh pr edit 42 --add-reviewer @copilot`, reverse-order `gh pr edit && git push`, second `git push`, chained `git push && git push`, concurrent `preToolUse` `grantLeases`, below-cap unused grant conservation, and 60-step seeded transition sequence | First push + one explicit `@copilot` request at pushed SHA both allowed on single grant; reverse-order at `cap-1`, second push, `cap-1` double-push, and concurrent unbatched second push denied; below-cap non-duplicate review preserves unused grant; seeded sequence holds `pushesAboveCap <= grantsIssued` | automated + stateful sequence | `tools/work-ledger/policy.test.mjs` | passed | `node --test tools/work-ledger/policy.test.mjs` (`13 passed, 0 failed`) | branch `HEAD` |
| `M2-T5` | `postToolUse` preserves grant on failed `git push` (`exit !== 0`), defers partial `shellId` until `read_bash`/`stop_bash`, checks `prHead` on `git push || true` / `git checkout`, blocks `async`/`detach` & `write_bash`, and `RISKY` fails closed | yes | Simulated `postToolUse` across `exit 128`, `Everything up-to-date`, `<shellId: 77 is still running>` -> `read_bash`, `(git push && gh pr edit) || true` (masked failed push), `git commit && git push && gh pr edit && git checkout HEAD~1`, `mode: "async"`, `write_bash`, and `DISABLED` sentinel | Failed/no-op/masked-failed push preserves `grant.usedAt`; partial `shellId` holds lease until `read_bash`; remote advancement consumes grant and upgrades single entry cleanly; `mode: "async"`, `detach: true`, and `write_bash` denied; `RISKY` fails closed unless `DISABLED` exists | automated | `tools/work-ledger/policy.test.mjs` | passed | `node --test tools/work-ledger/policy.test.mjs` (`13 passed, 0 failed`) | branch `HEAD` |
| `M2-T6` | Provenance manifests (`BASELINE.sha256` frozen, `PREVIOUS.sha256`, `SOURCE.sha256`, `PACKAGE.sha256`) & read-only upgrade | yes | Copy pre-edit `SOURCE.sha256` -> `PREVIOUS.sha256`, regenerate `SOURCE.sha256` & `PACKAGE.sha256`, run `baseline.test.mjs`, `package.test.mjs`, and `owner-install.test.mjs` | All three suites pass; `BASELINE.sha256` has `0` diff lines; `owner-install.mjs` upgrades cleanly from `PREVIOUS.sha256` to new `SOURCE.sha256` | automated | `tools/work-ledger/baseline.test.mjs`, `package.test.mjs`, `owner-install.test.mjs` | passed | `node --test tools/work-ledger/baseline.test.mjs tools/work-ledger/package.test.mjs tools/work-ledger/owner-install.test.mjs` (`35 passed, 0 failed`) | branch `HEAD` |
| `M2-T7` | Real Copilot host acceptance (`real-host-acceptance.py`), `CHANGELOG.md`, `node scripts/check.mjs`, and full CI suites | yes | Run `python3 tools/work-ledger/fixtures/real-host-acceptance.py --output <private-dir>` (`--layout user` and `--layout project`), `node scripts/check.mjs`, and `npm test` | `passed === true` (`16/16` checks on both layouts), `check: no faults`, all `work-ledger` (`278 passed, 1 skipped`) and root test suites pass, `0` diff lines in `core.mdc`, `AGENTS.md`, `BASELINE.sha256`, and `plugin.json` | e2e + automated | `tools/work-ledger/fixtures/real-host-acceptance.py`, `scripts/check.mjs` | passed | `real-host-acceptance.py` (`user` & `project`: `passed: true`), `node scripts/check.mjs` (`check: no faults`), `npm test` | branch `HEAD` |

- Category assessment:
  - `boundaries and invalid input` -> `M2-T1`, `M2-T2`, `M2-T3` (`2` vs `3` rounds, `--dry-run`, `--delete`, `:branch`, tag refspecs, missing `commit.oid`).
  - `permissions and state changes` -> `M2-T3`, `M2-T4`, `M2-T5` (single-use `"review again #N"` grant lifecycle, `via: "push"` -> `requested: true` upgrade, scoped vs global `review-limit` pauses, `write_bash` block).
  - `partial failure and recovery` -> `M2-T2`, `M2-T3`, `M2-T5` (`gh` auth/network error fail-closed, `git push` `exit 128` grant preservation, `RISKY` internal error fail-closed).
  - `existing consumers` -> `M2-T6`, `M2-T7` (`owner-install.mjs`, `guard-policy.test.mjs`, `real-host-acceptance.py`).
  - `stateful models and statecharts` -> `M2-T4` includes a deterministic seeded action-sequence check over `(push_ok, push_fail, add_reviewer, grant_review_again, pause_on, pause_off)` verifying that `pushesAllowedAboveCap <= grantsIssued` whenever `paused === false`.
  - `UI, accessibility, and device`, `performance` -> excluded (headless SDK guard extension with `<= 1` `gh pr view` call per `git push`, `8s` bounded timeout).
- Owner waivers: none.
- Required blockers: none (`Core Rule 6` plan approval `approval=approve_both` confirmed with owner in parent session).
- Optional limits: none.
- Reassessment: expanded `M2-T1`..`M2-T5` during `Core Rule 7` Task 2/Task 3 reviews and Step-5 `skeptic-judge` Round 1 (`SJ-1`..`SJ-6`) & Round 2 (`SJ2-1`..`SJ2-12`) to cover SSH/custom-port/percent-encoded/`pushInsteadOf`/slashed-remote GitHub resolution, Git `parse-options` prefix/`--no-*`/`-o<val>`/`heads/`/`:/`/`GIT_*` push parsing, reverse-order `gh pr edit && git push`, `cap-1` double-push and concurrent `grantLeases` + `shellPosts` partial `shellId` reservation, below-cap unused grant conservation, `mode: "async"`/`detach: true` guard enforcement, `prHead`-first post-push & `review-upgrade` verification across `git push || true` and `git commit && git push && git checkout`, `40`-hex SHA filtering, and `DISABLED` sentinel handling.

---

### Task 1: Classify `push-branch` in `lib/classify.mjs` and Add `prPushState` Review-Round Lookup in `lib/gh.mjs`

**Files:**
- Modify: `tools/work-ledger/lib/classify.mjs:110-150`
- Modify: `tools/work-ledger/lib/gh.mjs:55-90`
- Test: `tools/work-ledger/classification.test.mjs`, `tools/work-ledger/policy.test.mjs`

**Interfaces:**
- Consumes: Existing `pushFindings(args, base, out)` in `lib/classify.mjs` and `run(bin, args, opts)` / `normRepo` in `lib/gh.mjs`.
- Produces:
  - `pushFindings`: emits `{ rule: "push-branch", ...base, remote: pos[0] || null, branches: string[], needsCurrentBranch: boolean }` on non-dry-run pushes unless pure `--delete`, pure `:dst` delete refspecs, or tag-only (`--tags` with no branch refspecs, or only `refs/tags/*` refspecs).
  - `parseCopilotReviews(reviews)`: returns `{ copilotRounds: number, copilotReviews: Array<{ sha: string | null, state: string | null }> }` matching `/^copilot-pull-request-reviewer(?:\[bot\])?$/i` and deduplicating non-empty `commit.oid` values.
  - `makeLookups().prPushState(repo, branch, cwd)`: queries `gh pr view <branch> [-R <repo>] --json number,headRefOid,state,headRefName,url,reviews` and returns `{ status: "ok", pr }` | `{ status: "none", pr: null }` (when stderr matches `/no pull requests found|could not resolve to a PullRequest/i`) | `{ status: "error", pr: null }`.

- [x] **Step 1: Write failing tests in `tools/work-ledger/classification.test.mjs` and `tools/work-ledger/policy.test.mjs` (`M2-T1`, `M2-T2`)**

Assert exact `push-branch` findings across bare `git push`, `git push origin feat`, `git push origin HEAD:refs/heads/feat`, `--dry-run`, `-n`, `--delete`, `:feat`, and `--tags`, plus `prPushState` `ok` / `none` / `error` and `commit.oid` deduplication using a temporary stub `gh` script.

- [x] **Step 2: Run tests to verify `RED`**

Run: `node --test tools/work-ledger/classification.test.mjs tools/work-ledger/policy.test.mjs`
Expected: FAIL (`push-branch` and `prPushState` missing).

- [x] **Step 3: Implement `push-branch` in `lib/classify.mjs` and `prPushState` + `parseCopilotReviews` in `lib/gh.mjs`**

Keep existing `push-main`, `force-push`, and `push-implicit` findings untouched so all existing `classification.test.mjs` and `guard-policy.test.mjs` cases pass without edits. Note: bare `git push origin v1.0.0` where a ref lacks `refs/tags/` is only skipped when `--tags` is set without branch refs or the ref starts with `refs/tags/`; if a tag name is pushed without `refs/tags/`, `prPushState` safely returns `{ status: "none", pr: null }` so tag pushes never block!

- [x] **Step 4: Run tests to verify `GREEN`**

Run: `node --test tools/work-ledger/classification.test.mjs tools/work-ledger/policy.test.mjs tools/work-ledger/guard-policy.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit Task 1**

```bash
git add tools/work-ledger/lib/classify.mjs tools/work-ledger/lib/gh.mjs tools/work-ledger/classification.test.mjs tools/work-ledger/policy.test.mjs
git commit -m "feat(work-ledger): classify branch pushes and count Copilot review rounds

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2 [RISKY]: Enforce `onPushBranch` Review Cap, Single-Grant Round Sharing, and `write_bash` Block in `lib/policy.mjs`

**Files:**
- Modify: `tools/work-ledger/lib/policy.mjs:279-300,370-435`
- Test: `tools/work-ledger/policy.test.mjs`, `tools/work-ledger/guard-policy.test.mjs`

**Interfaces:**
- Consumes: `push-branch` finding from `lib/classify.mjs` and `deps.lookups.prPushState` (with backward-compatible fallback to `deps.lookups.prForBranch` returning `{ status: "ok", pr }` or `{ status: "none", pr: null }` when unstubbed in older tests).
- Produces:
  - `onPushBranch(f, ctx, res)` in `lib/policy.mjs`:
    - Resolves target branches (`f.branches` + `gitBranch(dir)` when `f.needsCurrentBranch`, skipping `main`/`master`).
    - Resolves target repo strictly: bare push (`!f.remote`) -> `scopeRepo(dir, "origin")` ?? `remoteRepo(dir)`; direct GitHub URL (`https://github.com/...`, `git@github.com:...`, `ssh://git@github.com/...`) -> `normRepo(f.remote)`; named remote -> `scopeRepo(dir, f.remote)` (no `remoteRepo` fallback; if `null` and `!f.unknownRepo`, skip GitHub PR check; if `f.unknownRepo`, fail closed unless global `review-limit` pause is on).
    - On `state.status === "error"`: fail closed unless `guardPaused("review-limit", f, ctx, res, repo)`.
    - On `OPEN` PR with `rounds = Math.max(ghRounds, ledgerRounds) >= cap`: require `guardPaused("review-limit", f, ctx, res, r)` or active `grant` (`kind === "review"`); otherwise deny with pending `{ kind: "review", sessionId, repo: r, pr, sha: info.sha }`.
    - When `grant` authorizes the push, record `{ kind: "review-push", repo: r, pr, sha: (await deps.lookups.gitHead?.(dir)) || info.sha, grantId: grant.id }` in `res.post`; allow at most one matching `onReview` in the same `decide()` call to share `grant.id`, while denying a second `push-branch` for `(r, pr)` in the same command.
  - `onReview(f, ctx, res)` in `lib/policy.mjs`: if `unit.reviews` has an entry matching `head` with `via === "push"` and `!requested`, allow one explicit `--add-reviewer @copilot` request (`post: { kind: "review-upgrade", repo: r, pr, sha: head }`) without requiring a second owner grant.

- [x] **Step 1: Write failing tests in `tools/work-ledger/policy.test.mjs` and `tools/work-ledger/guard-policy.test.mjs` (`M2-T3`, `M2-T4`, `write_bash` in `M2-T5`)**

Include unit tests for `0`, `2`, and `3` rounds, `status: "none"` vs `status: "error"`, `backup` non-GitHub remote vs `origin` vs HTTPS/SSH GitHub URLs, scoped vs global `review-limit` pauses, `write_bash` `"git push origin feat{enter}"` denial, chained `git push && gh pr edit --add-reviewer @copilot`, and a seeded 50-step PRNG state-machine invariant check (`M2-T4`).

- [x] **Step 2: Run tests to verify `RED`**

Run: `node --test tools/work-ledger/policy.test.mjs tools/work-ledger/guard-policy.test.mjs`
Expected: FAIL (`git push` at `3` rounds is currently allowed).

- [x] **Step 3: Implement `onPushBranch`, `onReview` push-round upgrade, and `case "push-branch":` in `lib/policy.mjs`**

Keep `push-branch` unfiltered in the `write_bash` check (`policy.mjs:372`). Ensure existing tests in `policy.test.mjs` and `guard-policy.test.mjs` that do not stub `prPushState` default cleanly via `prForBranch` fallback.

- [x] **Step 4: Run tests to verify `GREEN`**

Run: `node --test tools/work-ledger/policy.test.mjs tools/work-ledger/guard-policy.test.mjs`
Expected: PASS (`0` failures).

- [x] **Step 5: Commit Task 2 and run `Core Rule 7` independent task review**

```bash
git add tools/work-ledger/lib/policy.mjs tools/work-ledger/policy.test.mjs tools/work-ledger/guard-policy.test.mjs
git commit -m "feat(work-ledger): block git push on open PRs at Copilot review cap

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```
Then dispatch one fresh independent reviewer subagent on Task 2's commit (`Core Rule 7`) and resolve any confirmed Critical/Important findings.

---

### Task 3 [RISKY]: Wire `extension.mjs` `postToolUse` & `RISKY`, Roll SHA-256 Provenance Manifests, Update Docs, and Verify (`M2-T5`..`M2-T7`)

**Files:**
- Modify: `tools/work-ledger/extension.mjs:25-38,62,175-205`
- Modify: `tools/work-ledger/README.md`
- Modify: `tools/work-ledger/PREVIOUS.sha256`
- Modify: `tools/work-ledger/SOURCE.sha256`
- Modify: `tools/work-ledger/PACKAGE.sha256`
- Modify: `CHANGELOG.md`
- Commit: `docs/superpowers/plans/2026-12-28-work-ledger-push-cap-m2.md`
- Test: `tools/work-ledger/policy.test.mjs`, `tools/work-ledger/baseline.test.mjs`, `tools/work-ledger/package.test.mjs`, `tools/work-ledger/owner-install.test.mjs`

**Interfaces:**
- Consumes: `res.post` entries `{ kind: "review-push", repo, pr, sha, grantId }` and `{ kind: "review-upgrade", repo, pr, sha }` from `lib/policy.mjs`.
- Produces:
  - `extension.mjs`:
    - Updates `RISKY` to include `|\bgit\b[^\n]*\bpush\b` so internal `decide()` exceptions fail closed on `git push`.
    - Updates `RULES` / `RULES_SHORT` (`1` line) to note that `reviewCap` (`3`) applies to both `@copilot` review requests and `git push` to an open PR.
    - Updates `postToolUse`: when `p.kind === "review-push"` and `(code === null || code === 0)`, pushes `{ sha: p.sha, at, sessionId: p.sessionId, via: "push", requested: false }` to `u.reviews` and sets `g.usedAt = at` (leaving `g.usedAt` untouched when `code !== null && code !== 0`!); when `p.kind === "review-upgrade"` and `(code === null || code === 0)`, sets `requested = true` on the matching `u.reviews` entry.
  - Updated `PREVIOUS.sha256` (exact copy of pre-M2 `SOURCE.sha256`), `SOURCE.sha256`, and `PACKAGE.sha256` (`BASELINE.sha256` untouched!).

- [x] **Step 1: Copy pre-edit `SOURCE.sha256` to `PREVIOUS.sha256` and write failing `postToolUse` / `RISKY` tests (`M2-T5`)**

Before modifying `extension.mjs`, save `git show origin/main:tools/work-ledger/SOURCE.sha256 > tools/work-ledger/PREVIOUS.sha256`. Add tests verifying `review-push` grant preservation on `exit code: 128` vs consumption on `exit code: 0`, `review-upgrade` marking `requested: true`, and `RISKY` matching `git push origin feat`.

- [x] **Step 2: Run tests to verify `RED`**

Run: `node --test tools/work-ledger/policy.test.mjs`
Expected: FAIL on the new `postToolUse` / `RISKY` assertions.

- [x] **Step 3: Update `extension.mjs`, `tools/work-ledger/README.md`, `CHANGELOG.md`, `SOURCE.sha256`, and `PACKAGE.sha256`**

1. Extract a small exported helper `applyReviewPost(data, p, code, at)` (or export from `lib/policy.mjs` / `lib/units.mjs` if cleaner — keep `SOURCE.sha256` limited to the existing 11 runtime files so `owner-install.mjs` needs zero file-list changes!) and call it from `extension.mjs` `postToolUse`.
2. Update `RULES`, `RULES_SHORT`, and `tools/work-ledger/README.md` (`review-limit` description).
3. Add the `M2` entry at the bottom of `## 0.5.36` in `CHANGELOG.md` (`What`, `Why`, `Check`) without bumping `plugin.json` (`tools/work-ledger` is outside the published plugin manifests, and placing the bullet at the bottom of `## 0.5.36` avoids any merge conflict with `M1`'s `## 0.5.37` header).
4. Regenerate `tools/work-ledger/SOURCE.sha256` first, then `tools/work-ledger/PACKAGE.sha256` second.

- [x] **Step 4: Commit all `M2` changes and `M2` plan before final Step-6 verification**

```bash
git add tools/work-ledger/extension.mjs tools/work-ledger/README.md tools/work-ledger/PREVIOUS.sha256 tools/work-ledger/SOURCE.sha256 tools/work-ledger/PACKAGE.sha256 tools/work-ledger/policy.test.mjs CHANGELOG.md docs/superpowers/plans/2026-12-28-work-ledger-push-cap-m2.md
git commit -m "feat(work-ledger): consume extra-round grants on successful push and update manifests

Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"
```
Run `Core Rule 7` independent task review on Task 3's commit and fix any confirmed Critical/Important findings.

- [x] **Step 5: Run Step-5 `prepare-review-panel.mjs` (`panel` + `skeptic-judge`) and Step-6 full verification (`M2-T6`, `M2-T7`)**

Run:
1. `node --test tools/work-ledger/*.test.mjs`
2. `python3 tools/work-ledger/fixtures/real-host-acceptance.py`
3. `node scripts/check.mjs && npm test`
4. `git diff origin/main -- AGENTS.md com.github.copilot/rules/core.mdc dev-loop-context.md tools/work-ledger/BASELINE.sha256 plugin.json` (expect `0` lines)
5. Run `prepare-review-panel.mjs` and dispatch Step-5 `panel` + `skeptic-judge` reviewers in fresh contexts (`Core Rule 23`).

### Step-5 Execution Record (`71bbc3c` + 1 post-review fix commit)
- Restored the clean `b56b864` snapshot at forward commit `71bbc3c05d39900b9f7fd4696e2c087bda18b9d6` per the owner redirect (`reset_clean_and_open_pr`).
- Ran `prepare-review-panel.mjs` (`mode: "panel"`, `arch-correctness` + `concurrency-state` + `security-privacy` + `skeptic-judge`, `slopEscapes.findingsCount: 0`).
- Applied one focused standard-CLI fix commit (`399 <= 400` production diff lines) covering confirmed standard runtime bugs: pending `reviewRequests` counting in `parseCopilotReviews` (`SJ-1`), keeping `grantLeases` locked across `await lookups.prHead` and after consumption while releasing failed attempts (`SJ-2`), `toolResult.resultType === "failure"` with `code === null` and failed `stop_bash` `shellPosts` retention (`SJ-4`), URL credential/query redaction in `onPushBranch` denial messages (`SJ-9`), `--attr-source <tree>` Git option arity (`SJ-10`), `write_bash` `review-request` blocking (`SJ-11`), and `onSessionEnd` state cleanup (`SJ-12`).
- Rejected cross-process file locking, unbatched hook races, eventual-consistency lag polling, custom `.git/config` refspec remapping, and hostile shell/PTY/API evasion findings (`SJ-3`, `SJ-5`, `SJ-6`, `SJ-7`, `SJ-8`, `SJ-13`) per `Core Rule 13` (YAGNI: `work-ledger` guards cooperative agents using standard CLI commands, not hostile attackers).

- [ ] **Step 6: Push `M2` branch and open the `M2` Pull Request (`Core Rule 8`)**

Push once, open the PR against `main` using `skills/dev-loop/assets/pr-body.md` (no Copilot assessment block), record `validated` and review `note` entries via `work_ledger_record` at exact `HEAD` SHA, and monitor CI + `copilot-pull-request-reviewer`.

## Conclusion
This plan delivers Milestone `M2` in three focused tasks (`~125` production lines) inside an isolated worktree off `main`, keeping `BASELINE.sha256`, `AGENTS.md`, `core.mdc`, and the `6` plugin manifests untouched. Because `M2` modifies runtime `git push` and review-cap enforcement (`### Risky areas`), execution waits for your `Core Rule 6` plan approval before `Task 1` starts. The main operational risk is blocking pushes when GitHub has no pull request for a branch yet; `prPushState`'s explicit `status: "none"` handling (`M2-T2`, `M2-T3`) keeps first-time branch pushes friction-free.
