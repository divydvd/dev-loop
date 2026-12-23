# Structural Refactor Route and Move-Aware Line Budget Design

## Abstract

`dev-loop` currently applies one flat `400`-line `added + deleted` production diff limit (`Core Rule 11`, `SKILL.md`, and `prepare-review-panel.mjs`) to every task. Because `git diff --no-renames` counts each relocated line twice (`1` delete + `1` add), splitting a `20,000`-line class burns `~345` budget lines per `150` lines moved and forces more than `100` partial pull requests. This design adds a first-class **Refactor** task route alongside **Feature** and **Bug**, paired with deterministic move-aware block accounting (`<= 900` moved lines + `<= 200` non-moved glue lines when `prodLinesChanged > 400`). Teams can extract one complete domain per pull request in clean slices while keeping full Step-5 specialist panel review and blocking hidden rewrites.

## Key Terms

- **Task route:** The workflow path chosen in `Core Rule 3` and `skills/dev-loop/SKILL.md` (`Feature`, `Bug`, `Refactor`, `Trivial`, or `Question`).
- **Characterization test:** An automated test that passes on the current implementation before code moves and proves identical behavior after the move.
- **Contiguous moved block:** A `1-to-1` paired sequence of removed production lines and added production lines that match after trimming leading and trailing whitespace (`line.trim()`), spanning at least `3` non-blank lines and at least `20` alphanumeric characters (or an exact whole-file move).
- **Moved production lines (`movedProdLines`):** The number of production lines relocated in paired contiguous moved blocks, counted once (each moved line accounts for `1` deleted line + `1` added line = `2` raw diff lines).
- **Non-moved production lines (`nonMovedProdLines`):** `prodLinesChanged - (2 * movedProdLines)` — all newly written, deleted-without-replacement, or edited production lines (constructors, imports, delegation wrappers, and any line mutated inside a moved method).

## Intent and Why Now

Splitting large `10,000+`-line legacy classes under `dev-loop` exposed two coupled gaps:
1. **Missing `Refactor` task route:** `Core Rule 3` routes tasks only into `Feature` (`brainstorming` + per-feature design approval + failing-test-first TDD), `Bug` (`systematic-debugging` + failing reproduction test), `Trivial`, or `Question`. Behavior-preserving structural refactors do not fit `Feature` (20 separate brainstorming gates for one class split) or `Bug` (there is no failing bug to reproduce before moving code).
2. **Double-counted moved lines in `Rule 11`:** Moving `150` lines out of a class deletes `150` lines, adds `~180` lines in the new module, and adds `~15` delegation lines (`345` raw diff lines for `135` lines of actual reduction). Splitting a `750`-line cohesive domain into five `150`-line PRs creates leaky `internal` helpers, temporary bridges, and split state ownership.

At the same time, a naive `--mode refactor` flag that raises raw `added + deleted` to `1,800` or `2,000` lines is unsafe: an agent could label net-new feature code as a refactor to bypass the `400`-line review cap, or downgrade Step-5 `panel` review to `single-reviewer`.

## Owner Decisions (Confirmed)

1. **Automatic route, not a manual `--mode` switch:** Add `Refactor` as a task route alongside `Feature` and `Bug` in `Core Rule 3` and `skills/dev-loop/SKILL.md`.
2. **Refactor PR line budget (`900_moved_200_glue`):**
   - Any PR with `prodLinesChanged <= 400` (`added + deleted`) passes the standard size budget (zero regression for existing `Feature`, `Bug`, or small `Refactor` PRs).
   - A behavior-preserving `Refactor` PR above `400` raw lines may include up to **`900` moved production lines** (`movedProdLines <= 900`) and at most **`200` non-moved production lines** (`nonMovedProdLines <= 200`, so `prodLinesChanged <= 2,000`) for **one cohesive concern**.
3. **Preserve full Step-5 specialist review:** `prepare-review-panel.mjs` keeps panel escalation (`> 120` lines in standard mode, `> 400` lines in Budget mode, `> 120` lines on `--follow-up`) keyed to **total `prodLinesChanged`**, never `nonMovedProdLines` alone, so large extractions always receive `panel` + `skeptic-judge` coverage.

## Goals, Non-Goals, and Anti-Goals

### Goals
- Add the **Refactor** route to `com.github.copilot/rules/core.mdc` (synced to `dev-loop-context.md`), `skills/dev-loop/SKILL.md`, `skills/dev-loop/references/milestones.md`, `skills/dev-loop/references/testing.md`, `skills/dev-loop/references/review-panel.md`, and `skills/dev-loop/assets/acceptance-record.md`.
- Build a zero-dependency deterministic move-accounting module (`skills/dev-loop/scripts/diff-move-budget.mjs` + repo-root wrapper `scripts/diff-move-budget.mjs`) that pairs contiguous moved blocks `1-to-1` across commits and `WORKTREE` snapshots while tolerating indentation shifts.
- Integrate move-aware metrics and non-moved hunk pointers into `skills/dev-loop/scripts/prepare-review-panel.mjs` (`routing.json` + role/judge packets).
- Filter pre-existing verbatim moved code (`movedFromBase: true`) from blocking `--strict` runs in `skills/dev-loop/scripts/scan-slop-escapes.mjs` while keeping moved hits visible as `"advisory"` in shadow review packets.
- Report additive `movedProdLines`, `nonMovedProdLines`, and `medianNonMovedProdLines` in `scripts/collect-metrics.mjs` when a local checkout is available.
- Keep `com.github.copilot/rules/core.mdc` `<= 60` lines, total startup text well below `15,000` bytes, and this PR's own production diff `<= 400` lines.

### Non-Goals
- AST-level semantic equivalence proofs for arbitrary programming languages (the tool stays zero-dependency Node ESM across Kotlin, Swift, TypeScript, Python, Go, and Rust).
- Changing `tools/work-ledger` runtime command-blocking guards (`git push --force`, `gh pr merge`).
- Allowing multi-domain `5,000`-line wave mega-PRs (`movedProdLines` stays capped at `900` lines and one cohesive concern per PR).

### Anti-Goals (Failures Even If Tests Pass)
- Routing an `800`-line moved module extraction with `60` glue lines to `single-reviewer` instead of `panel` + `skeptic-judge`.
- Counting `1` deleted `20`-line block copy-pasted `10` times as `200` moved lines (must be `1-to-1` consumption: `20` moved lines + `180` non-moved added lines).
- Failing a `330`-line standard feature PR (`300` new lines + `15` moved lines) that already satisfies `prodLinesChanged <= 400`.
- Requiring artificial red-first failing tests before moving working code in a pure refactor, or allowing code moves without passing characterization tests covering the extracted behavior.

## Detailed Technical Design

### 1. Workflow Contract: The `Refactor` Task Route

#### Routing & Two-Hats Invariant (`core.mdc` Rules 3, 5, 11 & `SKILL.md`)
- **When to select `Refactor`:** The task restructures, extracts, renames, or modularizes existing code with **zero intentional runtime behavior change**.
- **Two-Hats boundary:** Never mix behavioral changes or bug fixes into a refactor PR. If an extraction uncovers a latent bug or requires a contract change visible to callers/users, either fix the bug in a separate `Bug` PR first/after, or switch to the `Feature`/`Bug` route (`<= 400` raw production lines).
- **Approval gate (`Core Rule 5` & `SKILL.md`):**
  - **Single-PR refactor (`prodLinesChanged <= 2,000` within budget, `<= 3` tasks):** Save the acceptance record and test matrix (`assets/acceptance-record.md`) before moving code; no separate feature brainstorming approval is required unless behavior changes. Wait for `Core Rule 6` plan review if any file matches `### Risky areas`.
  - **Multi-PR / wave refactor (`> 1` PR under `references/milestones.md`):** Present a compact **extraction map** (target domain boundaries, wave/Sub-PR order, and characterization coverage) during `brainstorming` and get owner approval **once** for the assignment. Individual Sub-PRs execute under that approved map without repeating feature brainstorming per slice (still pausing for `Core Rule 6` plan review on any slice touching `### Risky areas`).
- **Characterization testing (`references/testing.md` & `SKILL.md`):**
  - Before moving production code, verify that automated **characterization tests** exist and **pass** at the baseline for every public/caller behavior, state transition, cancellation path, and error path of the extracted unit.
  - If baseline coverage is missing, write the missing characterization tests against the **unmoved** code first and watch them **pass** before moving any production code.
  - After the move, those same characterization tests (plus direct unit tests on the extracted class when its constructor exposes new seams) must pass without relaxing assertions.

### 2. Deterministic Move-Aware Diff Engine (`skills/dev-loop/scripts/diff-move-budget.mjs`)

Export `computeDiffMoveStats({ repoRoot, mergeBaseSha, head })` and pure helper `matchMovedBlocks(removedBlocks, addedBlocks)` (re-exported via `scripts/diff-move-budget.mjs` `[Builder call]`):

1. **Input collection:**
   - Run `git -c core.quotePath=false --literal-pathspecs diff --no-color --no-renames --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ --unified=0 --inter-hunk-context=0 <mergeBaseSha> [<headCommit>] --` (plus untracked files via `git ls-files -z --others --exclude-standard` when `head === "WORKTREE"`).
   - Filter to `isProductionFile(relPath)`. Binary production diffs (`Binary files ... differ` or NUL bytes) record their `numstat` non-moved additions/deletions and never participate in text move matching.
2. **Normalization and block qualification:**
   - Normalize each line with `norm = rawLine.replace(/\r$/, "").trim()` (ignores indentation shifts from class/function extraction while preserving every identifier, operator, literal, and internal token boundary so any in-line code edit breaks exact normalization and stays visible as non-moved!).
   - A contiguous slice of `L` removed lines `R[i .. i+L-1]` and `L` added lines `A[j .. j+L-1]` (`1-to-1`, disjoint indices) qualifies as a **contiguous moved block** when:
     - Every offset `0 <= k < L` has `R[i+k].norm === A[j+k].norm`; and
     - Either:
       - **Standard block:** the slice contains `>= 3` non-blank lines (`norm.length > 0`) AND `>= 20` ASCII/Unicode alphanumeric characters (`[\p{L}\p{N}]`), OR
       - **Exact whole-file move:** an entire deleted production file (`>= 1` non-blank line) matches an entire newly added production file line-for-line (`100%` normalized match).
   - Blank lines and closing-brace lines (`}`) *inside* a qualifying contiguous block stay paired as part of that block (`0` phantom leak), while isolated `1`–`2` line snippets or standalone `}` / `return` lines outside qualifying blocks never match as moved.
3. **Linear-bounded `1-to-1` greedy matching (`O(N log N)` / hash-seeded):**
   - Index 3-line normalized rolling windows (`trigrams` of consecutive lines) from removed hunks, find maximal contiguous extensions against unconsumed added hunks, and greedily commit longest matches first (`length` descending, deterministic file+line tie-breaker) so a large moved method is never fragmented by a small repeated 3-line getter earlier in the file.
   - Mark both the removed range and added range consumed (`1-to-1`). Copy-pasting a deleted `30`-line helper `3` times yields `30` `movedProdLines` (`1` pair) and `60` `nonMovedProdLines` (`2` extra copies).
   - Performance guard (`[Builder call]`): cap per-trigram candidate bucket expansion (`<= 64` positions per identical 3-line window) so pathological generated-looking files with thousands of identical lines still finish in `< 50 ms`.
4. **Returned structure:**
   - `prodLinesChanged`: total raw `added + deleted` across production files (matches `git diff --numstat --no-renames`).
   - `movedProdLines`: count of paired lines (counted once).
   - `nonMovedProdLines`: `Math.max(0, prodLinesChanged - 2 * movedProdLines)` (`nonMovedAddedProdLines + nonMovedDeletedProdLines`).
   - `nonMovedAddedProdLines`, `nonMovedDeletedProdLines`.
   - `movedAddedLinesByFile`: `Map<relPath, Set<lineNumber>>` (1-based post-image line numbers in `head` that came from paired moved blocks).
   - `nonMovedAddedRanges`: bounded list (`<= 25` ranges, `{ file, startLine, endLine, kind: "added" | "edited-near-move" }`, plus `totalRanges`) where `"edited-near-move"` marks non-moved added lines immediately adjacent (`within 2 lines`) to a moved block in the same file — pinpointing lines mutated mid-move!
   - `sizeBudget`:
     ```json
     {
       "withinStandardBudget": true,
       "withinRefactorMoveBudget": true,
       "withinBudget": true,
       "maxStandardLines": 400,
       "maxRefactorMovedLines": 900,
       "maxRefactorNonMovedLines": 200
     }
     ```
     where:
     - `withinStandardBudget = prodLinesChanged <= 400`
     - `withinRefactorMoveBudget = movedProdLines > 0 && movedProdLines <= 900 && nonMovedProdLines <= 200`
     - `withinBudget = withinStandardBudget || withinRefactorMoveBudget`
     *(Note: `withinRefactorMoveBudget` is an objective structural ceiling; instruction rules require that any PR relying on `withinRefactorMoveBudget` when `withinStandardBudget === false` MUST be a zero-behavior-change `Refactor` PR.)*

### 3. Step-5 Review Router & Packet Updates (`prepare-review-panel.mjs`)

- **Escalation safety invariant:** `baseShouldEscalate` continues to check `prodLinesChanged` (`> 120` standard, `> 400` Budget, `> 120` `--follow-up`), **never** `nonMovedProdLines`. Moving `750` lines with `50` glue lines (`prodLinesChanged = 1,550`) always triggers `mode: "panel"` + `skeptic-judge` in both standard and Budget modes.
- **Additive `routing.json` fields:** `movedProdLines`, `nonMovedProdLines`, `nonMovedAddedProdLines`, `nonMovedDeletedProdLines`, `sizeBudget`, and `nonMovedAddedRanges`.
- **Packet rendering (`<role>-packet.md` & `skeptic-judge-packet.md`):**
  - Header line includes `Moved prod lines: \`<movedProdLines>\` | Non-moved prod lines: \`<nonMovedProdLines>\`` whenever `movedProdLines > 0`.
  - When `movedProdLines > 0`, render a compact `## Move-Aware Refactor Focus` section listing `sizeBudget` status and up to `25` `nonMovedAddedRanges` (tagging `edited-near-move` ranges first!) with instructions to verify zero silent behavior drift, coroutine/lifecycle ownership, and caller wiring at move boundaries.

### 4. Slop-Escape Scanner Move Filtering (`scan-slop-escapes.mjs`)

- `scanSlopEscapes({ repoRoot, base, head, strict })` computes (or accepts precomputed) `movedAddedLinesByFile` from `diff-move-budget.mjs`.
- Each finding adds `movedFromBase: boolean`:
  - For single-line rules (`suppression-added`, `symptom-delay-hack`, `excuse-comment`), `movedFromBase` is `true` when `movedAddedLinesByFile.get(file)?.has(line)` is `true`.
  - For `comment-bloat-block`, `movedFromBase` is `true` only when **every** line in the `>= 5`-line comment run is in `movedAddedLinesByFile.get(file)`.
- **Severity & `--strict` behavior (`[Builder call]`):**
  - When `movedFromBase === true`, `severity` is always `"advisory"` and does **not** increment `blockingCount` under `--strict` (`exit 0`), preventing pure class extractions from failing CI over legacy `@Suppress` or `delay(...)` lines that already existed in the base commit.
  - Shadow packets still display up to `20` findings (preferring `movedFromBase === false` findings first before `movedFromBase === true` `[movedFromBase=true]`) so newly introduced slop escapes are never crowded out by moved legacy comments.

### 5. Weekly Metrics Telemetry (`scripts/collect-metrics.mjs`)

- When `checkoutDir` is available (non-shallow) and `${mergeSha}^1..${mergeSha}` resolves, compute `movedProdLines` and `nonMovedProdLines` per merged PR alongside `prodLines`:
  - Keep `medianProdLines` and the 17-row `infra-review` table unchanged so historical week-over-week trends stay comparable.
  - Add `movedProdLines` and `nonMovedProdLines` per PR in JSON output and `medianNonMovedProdLines` to each route summary in JSON (and note move-adjusted size in shadow telemetry when `movedProdLines > 0`), so weekly `infra-review` distinguishes healthy `750`-line moved refactor slices from `1,500`-line net-new code dumps.

## Constraints and Verification Plan

1. **Startup budget & sync:** `com.github.copilot/rules/core.mdc` stays `<= 60` lines, synced byte-for-byte into `dev-loop-context.md` via `node scripts/sync-host-core.mjs`, keeping `AGENTS.md + core.mdc` well under `15,000` bytes.
2. **Test suites (`npm test` & `node scripts/check.mjs`):**
   - New unit suite `scripts/diff-move-budget.test.mjs` wired into `.github/workflows/check.yml` (`npm test`): indentation shifts, `1-to-1` anti-copy-paste invariant, mid-move 1-line mutation (`edited-near-move`), monotonic `<= 400` vs `900 / 200` budget boundaries, binary files, whole-file moves, and `WORKTREE` untracked files.
   - Extend `scripts/prepare-review-panel.test.mjs`: `800`-line move + `60` glue lines still escalates to `panel` + `skeptic-judge` in both standard and Budget modes; packet renders `## Move-Aware Refactor Focus` and `edited-near-move` ranges.
   - Extend `scripts/scan-slop-escapes.test.mjs`: relocated legacy `@Suppress` (`movedFromBase: true`) stays `"advisory"` (`exit 0`) under `--strict`, while newly added or mutated `@Suppress` (`movedFromBase: false`) blocks (`exit 1`).
   - Extend `scripts/collect-metrics.test.mjs`, `scripts/testing-contract.test.mjs`, and `scripts/portability-contract.test.mjs` (`6`-manifest bump to `0.5.36`, `CHANGELOG.md`, `docs/reference/application-checks.md` Rule/check map).
3. **Skill & host smoke verification (`AGENTS.md` checklist):**
   - Use Superpowers `writing-skills` RED/GREEN pressure scenario testing on fresh subagents to verify agents apply the `Refactor` route, characterization parity rule, and `Two-Hats` boundary without abusing the `900`-line move budget for features.
   - Install in a temporary `COPILOT_HOME` and verify `copilot instruction list` and `copilot skill list`.
   - Note: Wait for `Core Rule 6` owner plan review before implementation because `com.github.copilot/rules/core.mdc` and `.github/workflows/check.yml` are touched.

## Left to the Builder

- Internal helper factoring inside `skills/dev-loop/scripts/diff-move-budget.mjs` (rolling hash vs normalized 3-line string key map) as long as `1-to-1` determinism, `<= 64` bucket cap, and zero external dependencies hold.
- Exact concise ASD-STE100 phrasing in `core.mdc`, `SKILL.md`, and reference docs within line and byte budgets.
