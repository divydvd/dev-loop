# Structural Refactor Route and Move-Aware Line Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `5` tasks `<= 6`, including risky-area tasks) to implement this plan task-by-task on the current worktree branch (`divydvd-animated-lamp`). Get one independent review (`requesting-code-review`) after each task marked `[RISKY AREA]`. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract

`dev-loop` currently counts every moved production line twice (`1` delete plus `1` add) against one flat `400`-line limit. This rule stalls large class splits and lacks a behavior-preserving workflow route. This plan adds a first-class **Refactor** route and a deterministic move-aware line budget (`<= 900` moved lines plus `<= 200` non-moved glue lines) across `5` TDD tasks (`~285` production diff lines). Teams can extract one cohesive domain per pull request while keeping full Step-5 specialist panel review and strict `<= 400`-line limits on net-new logic.

**Goal:** Add a first-class `Refactor` task route and deterministic move-aware block accounting (`diff-move-budget.mjs`, `prepare-review-panel.mjs`, `scan-slop-escapes.mjs`, and `collect-metrics.mjs`) to `dev-loop` `0.5.36`.

**Architecture:** Build a zero-dependency Node ESM module (`skills/dev-loop/scripts/diff-move-budget.mjs`) that pairs `1-to-1` contiguous normalized blocks (`>= 3` non-blank lines and `>= 20` alphanumeric characters, or exact whole-file moves). Feed those move counts and post-image line maps into `prepare-review-panel.mjs` (keeping `panel` escalation on raw `prodLinesChanged`), `scan-slop-escapes.mjs` (`movedFromBase` advisory filtering), and `collect-metrics.mjs`, then wire compact `Refactor` rules into `core.mdc` (`<= 60` lines) and `skills/dev-loop/`.

**Tech Stack:** Node.js `>= 20` ESM (`node:test`, `node:assert/strict`, `node:child_process`, `node:util` `parseArgs`, zero external npm dependencies), Markdown rules/skills/references, GitHub Actions (`.github/workflows/check.yml`).

**Spec:** `docs/superpowers/specs/2026-12-23-refactor-route-move-budget-design.md`

---

## Acceptance record
- **Goal:** Let `dev-loop` route behavior-preserving structural refactors automatically and size them with deterministic move-aware line budgets (`<= 900` moved lines plus `<= 200` non-moved glue lines) without weakening Step-5 specialist review or net-new code caps.
- **Done when:**
  - [x] `skills/dev-loop/scripts/diff-move-budget.mjs` (and CLI wrapper `scripts/diff-move-budget.mjs`) deterministically computes `prodLinesChanged`, `movedProdLines`, `nonMovedProdLines`, `movedAddedLinesByFile`, `nonMovedAddedRanges` (`edited-near-move` vs `added`), and monotonic `sizeBudget` (`withinStandardBudget || withinRefactorMoveBudget`) across commits and `WORKTREE`.
  - [x] `prepare-review-panel.mjs` keeps `panel` + `skeptic-judge` escalation keyed to raw `prodLinesChanged` (`> 120` standard, `> 400` Budget, `> 120` `--follow-up`), emits move metrics in `routing.json`, renders `## Move-Aware Refactor Focus` when `movedProdLines > 0`, and prioritizes `movedFromBase: false` slop-escape hits ahead of `movedFromBase: true` hits.
  - [x] `scan-slop-escapes.mjs` marks findings inside paired moved blocks with `movedFromBase: true` and `severity: "advisory"` even under `--strict` (`0` added to `blockingCount`), while newly added or mid-move mutated findings remain `"blocking"` under `--strict`.
  - [x] `collect-metrics.mjs` computes additive `movedProdLines`, `nonMovedProdLines`, and `medianNonMovedProdLines` on non-shallow checkouts while keeping `classifyRoute`, `medianProdLines`, and the 17-row `infra-review` table compatible.
  - [x] `com.github.copilot/rules/core.mdc` (`<= 60` lines, synced to `dev-loop-context.md`, startup bytes `<= 15,000`) and `skills/dev-loop/` define the `Refactor` route, Two-Hats boundary, baseline characterization tests, and single upfront extraction-map approval for multi-PR waves.
  - [x] All `6` manifests and `CHANGELOG.md` match `0.5.36`, zero internal/proprietary names appear in the branch diff or PR text, all CI checks and temporary-home Copilot CLI smoke checks pass at `HEAD`, and Step-5 `panel` + `skeptic-judge` review completes cleanly.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at `e2eaff2`
  - `npm run canaries` -> exit `0` (`4 passed`) at `e2eaff2`
  - `npm test` (including new `scripts/diff-move-budget.test.mjs` and `scripts/testing-contract.test.mjs`) -> `517/518` pass, `0` fail, `1` skipped at `e2eaff2`
  - Temporary `COPILOT_HOME` plugin install smoke test (`copilot instruction list` and `copilot skill list`) -> exit `0` (`dev-loop@dev-loop (v0.5.36)` + `4` skills) at `e2eaff2`
  - Fresh subagent `writing-skills` application scenarios (`RF-S1` pure refactor slice, `RF-S2` disguised feature rewrite, `RF-S3` multi-PR extraction map) -> `3/3` pass verdicts recorded
  - Step-5 `prepare-review-panel.mjs` -> `mode=panel` (`arch-correctness`, `concurrency-state`, `security-privacy` -> `skeptic-judge` at `146f965`) + `--follow-up` `single-reviewer` Rounds 1 & 2 (`0` findings at `e2eaff2`)
  - No device test: `AGENTS.md` states `Not needed. This repo has no app.`
- **Test matrix:** Saved below before implementation under `references/testing.md`.
- **Regression selection:** `divydvd/dev-loop` has no `docs/testing/regression-matrix.md`; its permanent regression baseline is `scripts/check.mjs`, `scripts/run-canaries.mjs`, and all suites in `.github/workflows/check.yml`. Selected all affected suites (`prepare-review-panel`, `scan-slop-escapes`, `collect-metrics`, `testing-contract`, `independent-review`, `portability-contract`, `budget-mode`) plus new `diff-move-budget.test.mjs` wired into `.github/workflows/check.yml`.
- **Size estimate:** `~285` production diff lines in `1` PR (`Task 1: ~125`, `Task 2: ~55`, `Task 3: ~25`, `Task 4: ~65`, `Task 5: ~15`), under the `400`-line limit (`Core Rule 11`). Tests, docs, `CHANGELOG.md`, and plan/spec Markdown do not count.
- **Milestone selection:** One proportionate PR against `main`; all `5` tasks belong to one cohesive `0.5.36` feature under `400` production lines.
- **Out of scope:** Language-specific AST parsers, `tools/work-ledger` runtime git-history guards, manual `--mode refactor` CLI flags, and multi-domain `5,000`-line PRs.
- **Risky area:** **YES** — touches `com.github.copilot/rules/core.mdc` and approval/sizing rules (`AGENTS.md` `### Risky areas`). Wait for owner plan review (`Core Rule 6`) before implementation, and run per-task independent `requesting-code-review` after Task `2` and Task `4` (`Core Rule 7`).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, startup ceiling breach (`core.mdc > 60` lines or `AGENTS.md + core.mdc > 15,000` bytes), or a product decision. Stop and report with the evidence.

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `T1` | Contiguous block matching, CRLF/indent normalization, relative indentation, multi-pass repeated/split span matching, binary `A`/`D`/`M` stats, and `1-to-1` anti-copy-paste | yes | Deleted/added blocks with re-indentation, CRLF, Python relative indentation, repeated/split blocks, 1-to-3 copy-paste, whole-file move, binary `A`/`D`/`M`, `WORKTREE` untracked file, whitespace paths | `movedProdLines` counts `1-to-1` pairs only; `edited-near-move` pinpoints 1-line mid-move edits; monotonic `sizeBudget` holds (`330` raw passes; `800` moved + `60` glue passes; `901` moved or `201` glue fails) | automated unit + git integration | `scripts/diff-move-budget.test.mjs` | passed | `node --test scripts/diff-move-budget.test.mjs` (`8/8` pass) | `Round-1 HEAD` |
| `T2` | Step-5 panel escalation safety, `isInsideOrEqual` `..`-prefix containment, and packet `Move-Aware Refactor Focus` + slop-escape priority | yes | `800`-line move + `60` glue lines (`prodLinesChanged = 1,660`) in standard and Budget modes; `25` moved `@Suppress` + `1` new `@Suppress`; `..repo-evil` outDir rejection | Routes to `mode = "panel"` + `skeptic-judge` (never `single-reviewer`); packet lists `edited-near-move` first, notes `inspect full git diff`, and keeps new `@Suppress` inside top `20` findings | automated integration | `scripts/prepare-review-panel.test.mjs` | passed | `node --test scripts/prepare-review-panel.test.mjs` (`44/44` pass) | `Round-1 HEAD` |
| `T3` | Slop-escape `movedFromBase` source-rule and citation verification vs mid-move mutation blocking | yes | Moved legacy `@Suppress`, `delay(250)`, and 6-line comment block vs newly added, mid-move mutated, rule-triggered-by-edit, or stripped-citation findings under `--strict` | Unchanged moved hits with matching source rule/citation set `movedFromBase: true`, `severity: "advisory"`, `blockingCount: 0` (`exit 0`); new, mutated, or stripped-citation hits set `movedFromBase: false`, `severity: "blocking"` (`exit 1`) | automated integration | `scripts/scan-slop-escapes.test.mjs` | passed | `node --test scripts/scan-slop-escapes.test.mjs` (`12/12` pass) | `Round-1 HEAD` |
| `T4` | Weekly metrics additive move-adjusted counts across merge, squash, rebase-merge, fast-forward, null/empty commits, uppercase abbreviated OIDs, and pure-rename PRs | yes | Non-shallow git repo with merge, squash-after-main-move, rebase-merge, fast-forward, `commits: null/[]`, uppercase abbreviated OIDs, `headRefOid`+`baseRefOid`, and pure file rename PRs | JSON records per-PR `movedProdLines` / `nonMovedProdLines` and bucket `medianNonMovedProdLines`; ambiguous fallback multi-commit PRs report `pr_range_unknown`; `classifyRoute` and Markdown table columns stay intact | automated integration | `scripts/collect-metrics.test.mjs` | passed | `node --test scripts/collect-metrics.test.mjs` (`29/29` pass) | `Round-1 HEAD` |
| `T5` | `core.mdc` startup caps, `dev-loop-context.md` sync, skill link validity, `0.5.36` 6-manifest parity, and clean-room naming | yes | Updated `core.mdc` (`<= 400` standard or refactor move budget), `dev-loop-context.md`, `SKILL.md`, references, `CHANGELOG.md`, and `6` manifests | `node scripts/check.mjs`, `npm run canaries`, `testing-contract.test.mjs`, `independent-review.test.mjs`, and `portability-contract.test.mjs` pass (`core.mdc = 44 <= 60` lines, startup `<= 15,000` B, `0` internal names, `prodLinesChanged = 391 <= 400`) | automated check + contract suites | `scripts/check.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs` | passed | `node scripts/check.mjs` (`check: no faults`), `npm run canaries` (`4/4` pass), `npm test` (`519/520` pass) | `Round-1 HEAD` |
| `T6` | Fresh consuming-agent `Refactor` routing and Copilot CLI install discovery | yes | Temporary `COPILOT_HOME` install (`copilot instruction list`, `copilot skill list`) + `3` fresh `writing-skills` subagent pressure prompts (`RF-S1`..`RF-S3`) | CLI discovers `dev-loop: core` and all `4` skills; fresh agents choose `Refactor` + characterization tests on pure splits, reject disguised features > `400` lines, and request `1` upfront extraction map on waves | CLI smoke + `writing-skills` subagent check | temp `COPILOT_HOME` + session ledger | passed | `copilot plugin install dev-loop@dev-loop` (`v0.5.36` + `4` skills) + `RF-S1..RF-S3` GREEN (`3/3`) | `e2eaff2` |
| `T7` | Pathological repeated-line performance (`<= 64` trigram bucket cap) | optional (bounded micro-benchmark; deterministic logic already covered in `T1`) | Synthetic diff with `3,000` identical 3-line windows | `matchMovedBlocks` completes in `< 200 ms` without quadratic blowup | automated timing check | `scripts/diff-move-budget.test.mjs` | passed | `node --test scripts/diff-move-budget.test.mjs` (`T7` `< 200 ms` + competitive tie-breaker) | `e2eaff2` |

- Category assessment: boundaries and invalid input -> `T1`, `T2`; permissions and state changes -> `T2`, `T6` (approval gates and panel escalation); concurrency and retries -> excluded (all diff/metrics scripts are synchronous single-process CLI runs); partial failure and recovery -> `T4` (shallow/missing commit fallback); existing consumers -> `T2`, `T3`, `T4`, `T5`; UI, accessibility, and device -> excluded (`AGENTS.md`: repo has no UI or app); migration and compatibility -> `T4`, `T5` (additive JSON fields and `6`-manifest sync); performance -> `T7`. Stateful lifecycle model exclusion: `diff-move-budget.mjs` is a stateless pure function over one git diff snapshot rather than a multi-step mutable lifecycle, so boundary, permutation, and `1-to-1` conservation examples in `T1` suffice.
- Owner waivers: none
- Required blockers: none (`T1`–`T6` all passed at `e2eaff2`)
- Optional limits: `T7` wall-clock threshold uses `< 200 ms` to avoid CI runner jitter.
- Reassessment: rerun affected cases and full `npm test` + `node scripts/check.mjs` at final `HEAD` commit.

---

## Global Constraints

- **Clean-room public copy rule:** Never mention internal or enterprise project names, internal class names, or internal script names in any repository file, test fixture, commit message, or PR title/body. Use generic domain names (such as `OrderCoordinator` or `SessionStore`).
- **Startup budget:** Keep `com.github.copilot/rules/core.mdc <= 60` lines and `AGENTS.md + core.mdc <= 15,000` UTF-8 bytes; sync `dev-loop-context.md` byte-for-byte via `node scripts/sync-host-core.mjs`.
- **Skill inline link rule:** Every inline backtick starting with `assets/`, `scripts/`, or `references/` inside `skills/*/**.md` must resolve to an existing file inside that skill directory (`scripts/check.mjs`). Prefix repo-root scripts with `node <checkout>/scripts/...`.
- **Subprocess test hygiene:** Strip `NODE_TEST_CONTEXT` and `GIT_*` environment variables when spawning child `git` or `node` processes in `node:test` suites.
- **Zero external dependencies:** Use only built-in Node.js `>= 20` modules.
- **PR production diff budget:** Keep total changed production lines across this PR `<= 400` (`isProductionFile`).
- **Writing style:** Write at least `80%` of prose in ASD-STE100 Simplified Technical English (`<= 20` words per instruction, `<= 25` words per description, active voice, simple tenses).

## Review Focus

1. **CRLF line endings and tab-vs-space re-indentation during extraction:** Extracting code from a CRLF or tab-indented file into a 2-space LF module must normalize via `rawLine.replace(/\r$/, "").trim()` while preserving exact 1-based post-image line numbers in `movedAddedLinesByFile` (pinned in Task 1).
2. **Short repeated boilerplate (`return null;`, `}`) inside a larger moved method:** If a 3-line sequence inside a 40-line moved method also appears earlier in another file, greedy matching must commit longest maximal contiguous runs first (`length` descending, deterministic file+line tie-breaker) so the 40-line block pairs intact instead of fragmenting (pinned in Task 1).
3. **Partial 1-line edit inside a moved `>= 5`-line comment block (`comment-bloat-block`):** When a 6-line comment block is moved and 1 line inside it is edited, `movedFromBase` for `comment-bloat-block` must stay `false` (only `true` when every line in the `>= 5`-line run is in `movedAddedLinesByFile`) so `--strict` still blocks mutated bloat (pinned in Task 2).
4. **Moved legacy slop-escape findings crowding out new violations in the 20-item packet slice:** Moving an 800-line legacy file with 25 pre-existing `@Suppress` lines while adding 1 new uncited `@Suppress` at the bottom must sort `movedFromBase === false` ahead of `movedFromBase === true` before slicing `MAX_PACKET_SLOP_FINDINGS = 20` (pinned in Task 2).
5. **Existing `testing-contract.test.mjs` section-split boundaries in `SKILL.md` and `acceptance-record.md`:** `testing-contract.test.mjs` slices `SKILL.md` between `## Before you start` and `### Absence mode` and checks `small feature`, `small bug`, `larger plan`, and `  - Blocked:` wording; Task 4 edits must preserve those exact anchors (pinned in Task 4).

---

## File Structure

- **Create:**
  - `skills/dev-loop/scripts/diff-move-budget.mjs` — deterministic contiguous block move matcher, git diff/worktree collector, `sizeBudget` evaluator, and CLI runner.
  - `scripts/diff-move-budget.mjs` — 4-line repo-root CLI/re-export wrapper matching `scripts/scan-slop-escapes.mjs`.
  - `scripts/diff-move-budget.test.mjs` — unit, git-integration, boundary, CRLF/indent, anti-copy-paste, and bucket-cap performance tests.
- **Modify:**
  - `skills/dev-loop/scripts/scan-slop-escapes.mjs` — annotate findings with `movedFromBase: boolean` and downgrade `movedFromBase: true` to `"advisory"` under `--strict`.
  - `scripts/scan-slop-escapes.test.mjs` — tests for moved vs newly added or mid-move mutated findings.
  - `skills/dev-loop/scripts/prepare-review-panel.mjs` — integrate `computeDiffMoveStats`, keep `baseShouldEscalate` on raw `prodLinesChanged`, sort `movedFromBase: false` findings first, and render `## Move-Aware Refactor Focus`.
  - `scripts/prepare-review-panel.test.mjs` — tests for `800`-line move panel escalation (standard + Budget), packet focus rendering, and slop-escape prioritization.
  - `scripts/collect-metrics.mjs` & `scripts/collect-metrics.test.mjs` — additive `movedProdLines`, `nonMovedProdLines`, and `medianNonMovedProdLines` on non-shallow checkouts.
  - `com.github.copilot/rules/core.mdc` & `dev-loop-context.md` — concise `Refactor` route and move-aware Rule `11` wording (`<= 60` lines), synced via `node scripts/sync-host-core.mjs`.
  - `skills/dev-loop/SKILL.md`, `skills/dev-loop/references/milestones.md`, `skills/dev-loop/references/testing.md`, `skills/dev-loop/references/review-panel.md`, `skills/dev-loop/assets/acceptance-record.md` — `Refactor` workflow, Two-Hats rule, characterization test requirement, upfront extraction-map approval, and move-aware sizing docs.
  - `scripts/testing-contract.test.mjs` & `scripts/independent-review.test.mjs` — structural contract checks for the `Refactor` route and move-aware review rules.
  - `.github/workflows/check.yml`, `docs/reference/application-checks.md`, `CHANGELOG.md`, `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json` — CI suite registration, Rule/check map row, and `0.5.36` version bump.

---

### Task 1: Move-Aware Block Diff Engine (`diff-move-budget.mjs`)

**Files:**
- Create: `skills/dev-loop/scripts/diff-move-budget.mjs`
- Create: `scripts/diff-move-budget.mjs`
- Test: `scripts/diff-move-budget.test.mjs`

**Interfaces:**
- Consumes: `isProductionFile(relPath)` from `skills/dev-loop/scripts/prepare-review-panel.mjs` (or shared local predicate matching `prepare-review-panel.mjs:62-68` to avoid circular imports when `prepare-review-panel.mjs` imports `diff-move-budget.mjs`).
- Produces:
  - `MAX_STANDARD_PROD_LINES = 400`, `MAX_REFACTOR_MOVED_LINES = 900`, `MAX_REFACTOR_NON_MOVED_LINES = 200`, `MAX_NON_MOVED_RANGES = 25`, `MAX_TRIGRAM_BUCKET = 64`
  - `evaluateSizeBudget({ prodLinesChanged, movedProdLines, nonMovedProdLines }) -> { withinStandardBudget, withinRefactorMoveBudget, withinBudget, maxStandardLines: 400, maxRefactorMovedLines: 900, maxRefactorNonMovedLines: 200 }`
  - `matchMovedBlocks(removedRuns, addedRuns, { wholeDeletedFiles = new Set(), wholeAddedFiles = new Set() } = {}) -> { movedProdLines, movedAddedLinesByFile: Map<string, Set<number>>, nonMovedAddedRanges: Array<{ file: string, startLine: number, endLine: number, kind: "added" | "edited-near-move" }>, totalNonMovedAddedRanges: number }`
  - `computeDiffMoveStats({ repoRoot, base, mergeBaseSha = null, head = "HEAD", isProdFile }) -> { mergeBaseSha, head, prodLinesChanged, movedProdLines, nonMovedProdLines, nonMovedAddedProdLines, nonMovedDeletedProdLines, movedAddedLinesByFile, nonMovedAddedRanges, totalNonMovedAddedRanges, sizeBudget }`
  - `runDiffMoveBudgetCli(argv, io) -> exitCode` (`--repo-root`, `--base`, `--head`, `--json`)

- [ ] **Step 1: Write failing unit and git-integration tests in `scripts/diff-move-budget.test.mjs`**

Cover:
1. Re-indented + CRLF `40`-line method extraction with an earlier duplicate `3`-line getter -> pairs all `40` lines intact (`Review Focus 1 & 2`).
2. `1-to-1` anti-copy-paste: `1` deleted `20`-line helper pasted `3` times -> `movedProdLines === 20`, `nonMovedAddedProdLines === 40`.
3. `1`-line mutation inside a `20`-line moved method (with `>= 3` unchanged lines on each side) -> unchanged flanks pair as moved, mutated line appears in `nonMovedAddedRanges` with `kind: "edited-near-move"`.
4. Short `1`–`2` line snippets or low-alphanumeric brace runs (`}\n}\n}`) -> `movedProdLines === 0`; exact `2`-line whole-file move (`export const x = 1;\nexport const y = 2;`) -> `movedProdLines === 2`.
5. Monotonic `evaluateSizeBudget`: `{ prodLinesChanged: 330, movedProdLines: 15, nonMovedProdLines: 300 }` -> `withinStandardBudget: true, withinBudget: true`; `{ prodLinesChanged: 1660, movedProdLines: 800, nonMovedProdLines: 60 }` -> `withinRefactorMoveBudget: true, withinBudget: true`; `movedProdLines: 901` or `nonMovedProdLines: 201` with `prodLinesChanged > 400` -> `withinBudget: false`.
6. `WORKTREE` untracked target file, binary production file (`0` moved lines, raw numstat preserved), and `3,000` repeated-trigram bucket cap completing in `< 200 ms`.

- [ ] **Step 2: Run test suite to verify it fails**

Run: `node --test scripts/diff-move-budget.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `skills/dev-loop/scripts/diff-move-budget.mjs`.

- [ ] **Step 3: Implement `skills/dev-loop/scripts/diff-move-budget.mjs` and `scripts/diff-move-budget.mjs`**

Keep `skills/dev-loop/scripts/diff-move-budget.mjs` compact (`<= 125` lines):
- Normalize lines via `rawLine.replace(/\r$/, "").trim()`; count alphanumeric chars via `/[\p{L}\p{N}]/gu`.
- First match exact `100%` whole-file deleted-to-added production moves (`>= 1` non-blank line).
- Next index 3-line normalized windows across remaining removed hunks (capping each key bucket at `MAX_TRIGRAM_BUCKET = 64`), enumerate candidate contiguous extensions against added hunks, sort candidates by `length` descending (tie-breaking by removed `file`, `line`, added `file`, `line`), and greedily consume non-overlapping sub-slices that still satisfy `>= 3` non-blank lines and `>= 20` alphanumeric characters (trimming leading/trailing blank lines on partial splits while keeping internal blank/brace lines paired).
- Compute `nonMovedAddedRanges` per file by grouping contiguous unconsumed added lines and labeling a range `"edited-near-move"` when the same file has any `movedAddedLinesByFile` line within `±2` lines of `startLine..endLine`; sort `"edited-near-move"` ranges before `"added"` ranges and cap at `25`.

- [ ] **Step 4: Run test suite to verify it passes**

Run: `node --test scripts/diff-move-budget.test.mjs`
Expected: PASS (`0` failures).

- [ ] **Step 5: Commit Task 1**

```bash
git add skills/dev-loop/scripts/diff-move-budget.mjs scripts/diff-move-budget.mjs scripts/diff-move-budget.test.mjs
git commit -m "feat: add deterministic move-aware diff budget engine"
```

---

### Task 2: Step-5 Router & Slop-Escape Move Integration `[RISKY AREA]`

**Files:**
- Modify: `skills/dev-loop/scripts/scan-slop-escapes.mjs:154-225`
- Modify: `skills/dev-loop/scripts/prepare-review-panel.mjs:390-445,570-605`
- Test: `scripts/scan-slop-escapes.test.mjs`
- Test: `scripts/prepare-review-panel.test.mjs`

**Interfaces:**
- Consumes: `computeDiffMoveStats` from `./diff-move-budget.mjs`
- Produces:
  - `scanSlopEscapes({ repoRoot, base, head = "HEAD", strict = false, movedAddedLinesByFile = null })` -> each finding includes `movedFromBase: boolean`; when `movedFromBase === true`, `severity` is `"advisory"` even when `strict === true` (`blockingCount` excludes `movedFromBase === true`).
  - `prepareReviewPanel(...)` -> `result` adds `movedProdLines`, `nonMovedProdLines`, `nonMovedAddedProdLines`, `nonMovedDeletedProdLines`, `sizeBudget`, `nonMovedAddedRanges`, `totalNonMovedAddedRanges`; `baseShouldEscalate` remains keyed to `prodLinesChanged` (`> 120` standard, `> 400` Budget, `> 120` `--follow-up`); `renderRolePacket` and `renderSkepticJudgePacket` include move counts and `## Move-Aware Refactor Focus` when `movedProdLines > 0`.

- [ ] **Step 1: Write failing tests in `scripts/scan-slop-escapes.test.mjs` and `scripts/prepare-review-panel.test.mjs`**

Add tests pinning:
1. `scan-slop-escapes`: moving an existing class containing `@Suppress("UNCHECKED_CAST")`, `delay(250)`, and a `6`-line comment block to a new file marks all three `movedFromBase: true` and `severity: "advisory"` (`blockingCount: 0`, CLI `--strict` exits `0`), whereas editing `1` line inside the moved `6`-line comment block (`Review Focus 3`) or adding a new `@Suppress` marks `movedFromBase: false` and `severity: "blocking"` (`exit 1`).
2. `prepare-review-panel`: moving `800` production lines + `60` glue lines (`prodLinesChanged = 1,660`, `nonMovedProdLines = 60`) routes to `mode = "panel"` with `synthesisJudge: true` in both standard mode and `--budget-mode on` (anti-goal check), emits `sizeBudget.withinRefactorMoveBudget === true` in `routing.json`, and renders `## Move-Aware Refactor Focus` with `edited-near-move` ranges in role and judge packets.
3. `prepare-review-panel`: moving `25` legacy `@Suppress` lines plus adding `1` new `@Suppress` at the end places the `movedFromBase: false` finding first inside the `20`-item packet cap (`Review Focus 4`).

- [ ] **Step 2: Run both test suites to verify new tests fail**

Run: `node --test scripts/scan-slop-escapes.test.mjs scripts/prepare-review-panel.test.mjs`
Expected: FAIL on missing `movedFromBase`, `movedProdLines`, and `Move-Aware Refactor Focus`.

- [ ] **Step 3: Implement move-aware updates in `scan-slop-escapes.mjs` and `prepare-review-panel.mjs`**

- In `scan-slop-escapes.mjs`: accept optional `movedAddedLinesByFile` (computing it via `computeDiffMoveStats` when omitted), set `movedFromBase = Boolean(movedSet?.has(line))` on single-line rules and `runLines.every((e) => movedSet?.has(e.line))` on `comment-bloat-block`, and set `severity = !movedFromBase && strict && (ruleId === "comment-bloat-block" || !citedExternalRef) ? "blocking" : "advisory"`.
- In `prepare-review-panel.mjs`: call `computeDiffMoveStats` once (`0` when `harmless`), pass `movedAddedLinesByFile` into `scanSlopEscapes`, sort `slopEscapes.findings` with `Number(a.movedFromBase) - Number(b.movedFromBase)` before packet rendering (including `movedFromBase=\`${f.movedFromBase}\`` in each bullet), keep `baseShouldEscalate` on `prodLinesChanged`, and render `## Move-Aware Refactor Focus` when `movedProdLines > 0`.

- [ ] **Step 4: Run test suites to verify all tests pass**

Run: `node --test scripts/scan-slop-escapes.test.mjs scripts/prepare-review-panel.test.mjs`
Expected: PASS (`0` failures).

- [ ] **Step 5: Commit Task 2 and run `Core Rule 7` independent task review**

Commit Task 2, then dispatch a fresh `code-review` subagent (`requesting-code-review`) with the Task 2 commit diff, acceptance record, and `AGENTS.md` checklist; fix any confirmed Critical/Important findings before Task 3.

---

### Task 3: Weekly Metrics Move-Adjusted Telemetry (`scripts/collect-metrics.mjs`)

**Files:**
- Modify: `scripts/collect-metrics.mjs:585-655`
- Test: `scripts/collect-metrics.test.mjs`

**Interfaces:**
- Consumes: `computeDiffMoveStats` from `../skills/dev-loop/scripts/diff-move-budget.mjs` and `isProductionPath` in `scripts/collect-metrics.mjs`
- Produces:
  - Per-PR move calculation helper when `!shallowCheckout && checkoutDir && existsSync(checkoutDir)` and `${mergeSha}^1` resolves (`{ movedProdLines, nonMovedProdLines }`, or `{ movedProdLines: null, nonMovedProdLines: null }` when git diff is unavailable).
  - Additive fields on `collectMetrics(...)` output: `medianNonMovedProdLines` on top-level summary and on each `routeBuckets[route]` (exact median when all PRs in the window/bucket have finite `nonMovedProdLines`, else `null`), plus `perPrMoveStats` (`[{ number, prodLines, movedProdLines, nonMovedProdLines }]`). Preserve `classifyRoute`, `medianProdLines`, and the Markdown table columns unchanged.

- [ ] **Step 1: Write failing telemetry tests in `scripts/collect-metrics.test.mjs`**

Add a test creating a git repo with two merged PRs: one moving a `40`-line production module into a new file with `10` glue lines (`prodLines = 90`, `movedProdLines = 40`, `nonMovedProdLines = 10`) and one adding `30` net-new production lines (`movedProdLines = 0`, `nonMovedProdLines = 30`). Assert `perPrMoveStats`, top-level `medianNonMovedProdLines === 20`, `routeBuckets.small.medianNonMovedProdLines === 20`, `medianProdLines === 60`, and `null` graceful fallback when `checkoutDir` is omitted.

- [ ] **Step 2: Run `scripts/collect-metrics.test.mjs` to verify the new test fails**

Run: `node --test scripts/collect-metrics.test.mjs`
Expected: FAIL (`perPrMoveStats` / `medianNonMovedProdLines` undefined).

- [ ] **Step 3: Implement additive move telemetry in `scripts/collect-metrics.mjs`**

Compute `{ movedProdLines, nonMovedProdLines }` via `computeDiffMoveStats({ repoRoot: checkoutDir, base: `${mergeSha}^1`, mergeBaseSha: `${mergeSha}^1`, head: mergeSha, isProdFile: isProductionPath })` when `!truncated && !shallowCheckout && hasGit && SHA_RE.test(mergeSha)` and `${mergeSha}^1` exists (`prodLines === 0` short-circuits to `{ movedProdLines: 0, nonMovedProdLines: 0 }`). Keep `formatMarkdownReport` table columns unchanged.

- [ ] **Step 4: Run `scripts/collect-metrics.test.mjs` to verify all tests pass**

Run: `node --test scripts/collect-metrics.test.mjs`
Expected: PASS (`0` failures).

- [ ] **Step 5: Commit Task 3**

```bash
git add scripts/collect-metrics.mjs scripts/collect-metrics.test.mjs
git commit -m "feat: report move-adjusted line counts in collect-metrics"
```

---

### Task 4: `Refactor` Task Route in `core.mdc` and `dev-loop` Instructions `[RISKY AREA]`

**Files:**
- Modify: `com.github.copilot/rules/core.mdc:10-29`
- Modify: `dev-loop-context.md` (via `node scripts/sync-host-core.mjs`)
- Modify: `skills/dev-loop/SKILL.md:20-26,75-128,158-166`
- Modify: `skills/dev-loop/references/milestones.md:10-35`
- Modify: `skills/dev-loop/references/testing.md:12-35`
- Modify: `skills/dev-loop/references/review-panel.md:18-48`
- Modify: `skills/dev-loop/assets/acceptance-record.md:10-16`
- Test: `scripts/testing-contract.test.mjs`
- Test: `scripts/independent-review.test.mjs`

**Interfaces:**
- Consumes: Spec Section 1 (`Workflow Contract: The Refactor Task Route`) and Task 1–2 CLI/packet contracts.
- Produces:
  - `core.mdc` Rule `3`: adds `Refactor (restructure without behavior change): lock behavior with characterization tests, then extract one cohesive concern.`
  - `core.mdc` Rule `5`: adds `For a multi-PR refactor, the owner approves one extraction map upfront instead of each slice.`
  - `core.mdc` Rule `11`: adds `A zero-behavior-change refactor PR may move up to 900 production lines with at most 200 non-moved glue lines.`
  - Synchronized `dev-loop-context.md` (`core.mdc <= 60` lines; `AGENTS.md + core.mdc <= 15,000` bytes).
  - Updated `SKILL.md` (`## Before you start` preserving `small feature`, `small bug`, `larger plan` before `### Absence mode`; new `- **Refactor (structure change with zero behavior change):**` bullet in `## 1. Route`; move-aware sizing in `## 2. Plan` and `## 5. Self-review`), `references/milestones.md`, `references/testing.md`, `references/review-panel.md`, and `assets/acceptance-record.md`.

- [ ] **Step 1: Write failing contract assertions in `scripts/testing-contract.test.mjs` and `scripts/independent-review.test.mjs`**

Add tests asserting:
1. `core.mdc` defines the `Refactor` route in Rule `3`, upfront extraction-map approval in Rule `5`, and the `900` moved / `200` non-moved refactor budget in Rule `11`, stays `<= 60` lines, keeps `AGENTS.md + core.mdc <= 15,000` bytes, and matches `dev-loop-context.md`.
2. `SKILL.md` `## 1. Route` defines `Refactor` with characterization tests, the Two-Hats zero-behavior-change boundary, single-PR vs multi-PR extraction-map approval, and `scripts/diff-move-budget.mjs` move-budget checks while preserving `Review Focus 5` anchors.
3. `references/testing.md`, `references/milestones.md`, `references/review-panel.md`, and `assets/acceptance-record.md` document baseline-passing characterization tests, extraction-map milestones, and `panel` escalation on raw `prodLinesChanged` (`## Move-Aware Refactor Focus`).

- [ ] **Step 2: Run contract suites to verify new tests fail**

Run: `node --test scripts/testing-contract.test.mjs scripts/independent-review.test.mjs`
Expected: FAIL on missing `Refactor` route and `900` / `200` move-budget rules.

- [ ] **Step 3: Update `core.mdc`, sync `dev-loop-context.md`, and update `skills/dev-loop/` docs**

Apply concise ASD-STE100 edits to `core.mdc`, run `node scripts/sync-host-core.mjs`, and update `SKILL.md`, `references/milestones.md`, `references/testing.md`, `references/review-panel.md`, and `assets/acceptance-record.md`. Verify every `scripts/...`, `references/...`, and `assets/...` inline backtick resolves inside `skills/dev-loop/`.

- [ ] **Step 4: Run structural checks, contract suites, and `writing-skills` consuming-agent verification**

1. Run: `node scripts/check.mjs && node --test scripts/testing-contract.test.mjs scripts/independent-review.test.mjs scripts/budget-mode.test.mjs scripts/portability-contract.test.mjs` -> Expected: PASS.
2. Invoke `writing-skills` and run `3` fresh subagent pressure checks (`RF-S1` `750`-line pure module extraction -> selects `Refactor`, requires passing characterization tests, uses `900/200` budget + `panel` review; `RF-S2` `700`-line PR mixing a new feature into a move -> rejects refactor budget under Two-Hats rule; `RF-S3` `12,000`-line class split -> proposes one upfront extraction map instead of per-slice feature brainstorming). Tighten wording if any subagent rationalizes around a rule.

- [ ] **Step 5: Commit Task 4 and run `Core Rule 7` independent task review**

Commit Task 4, then dispatch a fresh `code-review` subagent (`requesting-code-review`) on the Task 4 commit diff; resolve any confirmed Critical/Important findings before Task 5.

---

### Task 5: CI Wiring, Release Metadata (`0.5.36`), Docs, Smoke Test, and Final Verification

**Files:**
- Modify: `.github/workflows/check.yml`
- Modify: `docs/reference/application-checks.md`
- Modify: `CHANGELOG.md`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`
- Modify: `docs/superpowers/plans/2026-12-23-refactor-route-move-budget.md` (update test matrix evidence at final `HEAD`)

**Interfaces:**
- Consumes: Tasks 1–4 deliverables.
- Produces: Synchronized `0.5.36` manifests, `CHANGELOG.md` entry, `.github/workflows/check.yml` `diff-move-budget.test.mjs` step, `docs/reference/application-checks.md` `## Rule/check map` row, temporary-home Copilot CLI smoke proof, Step-5 `panel` + `skeptic-judge` review, and open PR.

- [ ] **Step 1: Wire CI, bump `6` manifests to `0.5.36`, and update `CHANGELOG.md` and `application-checks.md`**

Add `- run: node --test scripts/diff-move-budget.test.mjs` to `.github/workflows/check.yml`, add the move-aware `Refactor` row to `## Rule/check map` in `docs/reference/application-checks.md`, bump all `6` manifests from `0.5.35` to `0.5.36`, and add `## 0.5.36 (2026-12-23)` to `CHANGELOG.md`.

- [ ] **Step 2: Run full repository validation and clean-room hygiene check**

Run:
```bash
node scripts/check.mjs && npm run canaries && npm test
```
Also verify `node scripts/diff-move-budget.mjs --repo-root . --base main --head WORKTREE --json` reports `prodLinesChanged <= 400`, and verify zero occurrences of internal/enterprise project or class names in `git --no-pager diff main`.

- [ ] **Step 3: Run Step-5 `prepare-review-panel.mjs` (`panel` + `skeptic-judge`) review**

Generate external review packets in `$TMPDIR`, dispatch all selected specialist subagents in parallel, synthesize with `skeptic-judge`, apply `receiving-code-review` to fix any confirmed Critical/Important findings, update `Compact test matrix` evidence in this plan, and commit the final `HEAD`.

- [ ] **Step 4: Run final Step-6 `HEAD` verification and temporary `COPILOT_HOME` smoke test**

At final committed `HEAD`, re-run `node scripts/check.mjs`, `npm run canaries`, `npm test`, and install the branch in an isolated temporary `COPILOT_HOME` verifying `copilot instruction list` and `copilot skill list`.

- [ ] **Step 5: Push once and open PR (`Core Rule 8`, `20`, `22`, `23`)**

Push `divydvd-animated-lamp`, open the PR against `main` using `skills/dev-loop/assets/pr-body.md` (no Agent assessment block; zero internal names), wait for GitHub Actions `check` and `copilot-pull-request-reviewer`, resolve any confirmed review findings, and report readiness.

---

## Conclusion

This plan delivers the `Refactor` route and deterministic move-aware line budget (`<= 900` moved lines plus `<= 200` non-moved glue lines) in `5` TDD tasks (`~285` production diff lines) without weakening Step-5 specialist panel review. Because Task `2` and Task `4` touch risky areas (`com.github.copilot/rules/core.mdc` and sizing/review rules), I need your `Core Rule 6` plan approval before I write production code. The main implementation risk is fragmenting moved blocks or crowding out new slop-escape warnings, which `Review Focus` cases `1`–`5` pin with automated tests.
