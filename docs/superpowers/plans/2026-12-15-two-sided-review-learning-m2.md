# Two-Sided Precision + Recall Review Learning and Commit Grounding (M2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Weekly review mining in `infra-review` currently learns only from addressed findings and post-merge fix-ups, which creates one-sided recall pressure without tracking technical false positives or checking whether a post-merge bug already existed at the reviewed commit. This plan implements Milestone `M2` in `divydvd/dev-loop`: rebuttal vs deferral mining, `reviewedHead` commit grounding (`HIGH`/`LOW`/`UNGROUNDED`), backward-compatible 10-column checklist parsing, `--forge-provider` input, 4-way escape triage, and `NARROW_TRIGGER` rule tightening. The expected result is one focused pull request (`~230` production lines) that keeps `review-checklist.md` high-signal while protecting safety rules and adding `+0` startup bytes.

**Goal:** Upgrade `skills/infra-review/scripts/mine-pr-evidence.mjs`, `skills/infra-review/references/rule-miner.md`, `skills/infra-review/SKILL.md`, and `skills/dev-loop/assets/review-checklist.md` with two-sided precision + recall evidence mining, commit grounding, 4-way escape triage, and `NARROW_TRIGGER` rule refinement.

**Architecture:** Keep the existing REST comment loader in `mine-pr-evidence.mjs` and extend thread/body analysis to emit `rebuttedThreads` (both inline non-code-change technical rebuttals and merged PR-body `- Findings that are not fixed:` items) alongside `deferredThreadCount`, linking rebuttals to checklist rules by explicit `R-\d+` IDs first and path + trigger-token overlap second. Ground `14-day` fix-up signals against the target PR's `Reviewed commit` SHA when full git history is available, parse both 9-column and 10-column `review-checklist.md` files, support synchronous `--forge-provider` JSON, and add 4-way escape triage plus `NARROW_TRIGGER` (`Safety? = yes` or `precision >= 0.30` floor) to `rule-miner.md`.

**Tech Stack:** Node.js `>=20` ESM (`node:child_process`, `node:fs`, `node:path`, `node:test`, `node:assert/strict`), Git CLI, Markdown contract validation, zero external npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-15-lean-enterprise-extensibility-design.md`

## Acceptance record
- **Goal:** Give `infra-review` balanced precision + recall learning, `Reviewed commit` escape grounding, and safe `NARROW_TRIGGER` refinement without breaking existing 9-column checklists or touching `core.mdc`.
- **Done when:**
  - [x] `mine-pr-evidence.mjs` classifies non-code-change resolved threads and merged PR-body `- Findings that are not fixed:` entries into `rebuttedThreads` (`dismissed-with-technical-rebuttal`, capped at `25`, sanitized with `untrusted: true`, attributed via `matchedRuleIds` plus uncapped `rebuttalCountsByRule`) vs `deferredThreadCount` (`dismissed-weak-or-deferred`, ignored for rule penalties).
  - [x] `mine-pr-evidence.mjs` extracts `reviewedHead` from target PR bodies (`| Reviewed commit | \`<sha>\` |`, `Reviewed head: \`<sha>\``, or `### Independent agent review`) and labels each `fixupSignals` item with `groundingConfidence: "HIGH" | "LOW" | "UNGROUNDED"` (returning `"UNGROUNDED"` on shallow clones, missing checkouts, files absent at review/merge, or `WORKTREE:`-only snapshots).
  - [x] `parseChecklist` parses both 9-column legacy rows (`rebutted: 0`) and 10-column rows (`Rebutted false positives`), emits `noisyRulesForNarrowing` (`totalRebutted >= 2` and `totalRebutted > confirmedCatches`) with `precision` and `protectedFromRetirement: safety || precision >= 0.30`, and `mine-pr-evidence.mjs` supports `--forge-provider <path>` (`--op pr-evidence`).
  - [x] `skills/dev-loop/assets/review-checklist.md`, `skills/infra-review/references/rule-miner.md`, and `skills/infra-review/SKILL.md` document the 10-column table, 4-way escape triage (`domain-not-routed`, `context-slice-missing`, `flow-doc-stale`, `checklist-gap`), `NARROW_TRIGGER`, and owner-curated boundary for `.dev-loop/checklists/*.md`.
  - [x] All 6 version manifests sync, `CHANGELOG.md` and `docs/reference/application-checks.md` are updated, `node scripts/check.mjs`, temporary-home Copilot install smoke test, and Superpowers `writing-skills` pressure check pass with `+0` startup bytes.
- **Required evidence:**
  - `node --test scripts/mine-pr-evidence.test.mjs`
  - `node scripts/check.mjs` and `node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs` (see `Ruling:` on `package.json` `"test"` script)
  - Temporary-home Copilot install smoke test (`copilot instruction list` and `copilot skill list`)
  - Superpowers `writing-skills` application check on `NARROW_TRIGGER` + 4-way escape triage
  - Independent Step-5 review (`prepare-review-panel.mjs` + reviewer subagent(s)) at final `HEAD`.
- **Test matrix:** Saved below before implementation under `skills/dev-loop/references/testing.md`.
- **Regression selection:** Repo check tier (`AGENTS.md` rule/skill tier): `node scripts/check.mjs`, `scripts/mine-pr-evidence.test.mjs`, `scripts/testing-contract.test.mjs`, temporary Copilot home smoke test, and `writing-skills` check.
- **Size estimate:** Task 1 `~175` lines + Task 2 `~55` skill/template lines + Task 3 `~0` prod code lines = `~230` estimated (`387` actual insertions in `skills/infra-review/scripts/mine-pr-evidence.mjs`, `<= 400`, `Core Rule 11`).
- **Milestone selection:** Milestone `M2` of 3 independent `main`-based milestones (`M1`, `M2`, `M3`); touches disjoint functional files from `M1` and `M3`.
- **Out of scope:** Modifying `prepare-review-panel.mjs` or `.dev-loop/pack.json` (`M3`), and modifying `collect-metrics.mjs` (`M1`).
- **Risky area:** `none` (`com.github.copilot/rules/core.mdc`, approval points, and finish rules are untouched).
- **Stop conditions:**
  - Done: all "done when" items have head-commit evidence, PR is open, CI and independent review pass, and review rounds stop.
  - Blocked: 3 failed fixes, `core.mdc` byte/line regression, or production diff exceeding `400` lines.

### Milestone record

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M2` | Two-sided review learning, commit grounding, 4-way escape triage, and `NARROW_TRIGGER` | `M2-T1`..`M2-T9` (`22/22`), `node scripts/check.mjs` (`no faults`), CI suites (`466` pass), temp-home smoke test, `writing-skills` RED/GREEN check | None (disjoint files in `skills/infra-review/` and `skills/dev-loop/assets/review-checklist.md`) | `divydvd-review-learning-m2` / `main` (independent milestone) | Metrics coverage gates (`M1`) and `.dev-loop/pack.json` (`M3`) ship in separate PRs | verified | branch `HEAD` (panel reviewed at `358115d` + `e25ff3b`; focused `single` reviews through `HEAD`) | PR `#80` open against `main` |

- Overall assignment: Milestone `M2` of 3 planned milestones (`M1`, `M2`, `M3`).

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M2-T1` | Separate technical `rebuttedThreads` from `addressedThreads` and `deferredThreads` across inline replies and PR bodies | yes | Merged PR with (a) inline technical rebuttal (`0` later file edits, cites `` `CancellationException` `` / `by design`), (b) `"out of scope, follow-up PR"` reply, (c) self-reply by root reviewer, and (d) PR-body `- Findings that are not fixed: R-004 ...` | Only (a) and (d) enter `rebuttedThreads`; (b) increments `deferredThreadCount` only; (c) reviewer self-reply does not count as author rebuttal | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`20/20` passed) | `bdabe95` + branch `HEAD` |
| `M2-T2` | Attribute rebuttals to checklist rules by explicit `R-\d+` first, then path + trigger-token overlap | yes | Active checklist rules `R-001` (`src/sync/**`, `` `CoroutineScope` ``) and `R-002`; rebuttal citing `R-002` explicitly vs rebuttal on `src/sync/worker.ts` mentioning `CoroutineScope` | Explicit ID binds `["R-002"]`; unlabelled thread on matching path + token binds `["R-001"]`; path-only without token overlap binds `[]` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`20/20` passed) | `bdabe95` + branch `HEAD` |
| `M2-T3` | Ground 14-day fix-up signals against `Reviewed commit` (`HIGH` vs `LOW` vs `UNGROUNDED`) | yes | Full git repo where PR #10 records `Reviewed commit \| \`<shaA>\`` and merges `<shaB>`: Case A fix-up touches file unchanged in `shaA..shaB`; Case B fix-up touches only file edited in `shaA..shaB`; Case C shallow clone or `WORKTREE:<hash>` only | Case A -> `groundingConfidence: "HIGH"`; Case B -> `"LOW"`; Case C -> `"UNGROUNDED"` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`20/20` passed) | `bdabe95` + branch `HEAD` |
| `M2-T4` | Parse both 9-column and 10-column `review-checklist.md` tables and compute `noisyRulesForNarrowing` safety/precision guards | yes | 9-col legacy table + 10-col table with `R-010` (`Safety: yes`, `catches: 0`, `rebutted: 3`), `R-011` (`Safety: no`, `catches: 2`, `rebutted: 3`, `precision: 0.40`), `R-012` (`Safety: no`, `catches: 0`, `rebutted: 3`, `activeWeeks: 4`, `precision: 0.0`) | Legacy rows parse `rebutted: 0`; `R-010` & `R-011` emit `protectedFromRetirement: true`; `R-012` emits `protectedFromRetirement: false` and enters `staleRules` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`20/20` passed) | `bdabe95` + branch `HEAD` |
| `M2-T5` | `--forge-provider` `--op pr-evidence` loads merged PRs + comments synchronously and fails closed on bad output | yes | Temp `.mjs` provider returning `{ prs, prsTruncated: false, commentsByPr }`, plus failing provider and polluted `NODE_TEST_CONTEXT` / `GIT_*` env | Valid provider mines evidence without `gh` and receives sanitized env; conflicting `--forge-provider` + `--prs-file` or malformed JSON exits non-zero | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`20/20` passed) | `bdabe95` + branch `HEAD` |
| `M2-T6` | Skill link validation, temporary Copilot home smoke test, and `writing-skills` application check | yes | `node scripts/check.mjs`, temporary `HOME` Copilot install, and fresh `Validator` subagent prompt with noisy `Safety? = yes` rule + `HIGH` escape | `check.mjs` passes (`+0` startup bytes), skill list loads cleanly (`4` skills + `dev-loop: core`), and `Validator` emits `NARROW_TRIGGER` (never retires safety rule) + 4-way escape triage | automated / smoke | `scripts/check.mjs`, temp-home CLI, `writing-skills` subagent | passed | `check: no faults`, temp-home `copilot instruction/skill list`, `writing-skills` RED (`9f82bb4`) -> GREEN (`d6e280d`) | `d6e280d` + branch `HEAD` |
| `M2-T7` | Step-5 `panel` review edge cases (`SJ-1`..`SJ-7`): retired `R-ID` fallback suppression, `>25` `rebuttalCountsByRule`, wrapped PR-body bullets, inline/body dedup, polluted `GIT_*` + Unicode `-z` `LOW` grounding, and absent-at-review files | yes | Real CLI run with polluted `GIT_DIR`/`NODE_TEST_CONTEXT`, `26+` rebuttals, retired `R-999`, wrapped `- Findings that are not fixed:` sub-bullets, duplicate inline+body `R-004`, Unicode `src/café.ts` post-review edit, and `src/addedLater.ts` absent at review/merge | `R-999` binds `[]`; `rebuttalCountsByRule` preserves uncapped counts; wrapped bullets parse as rebuttals without fix-up leak; `R-004` counts once; `src/café.ts` -> `"LOW"`; `src/addedLater.ts` -> `"UNGROUNDED"` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`21/21` passed) | `e25ff3b` + branch `HEAD` |
| `M2-T8` | Follow-up `panel` edge cases (`SJ-F1`..`SJ-F6`): `#<N>`-leading continuations, multiline HTML/directive tags, `:start-end` paths, post-review renames (`--no-renames`), reverted deletions, `C-NNN` pack citations, and `1:1` deferral dedup | yes | Git repo + PR bodies covering `#800`-leading wrapped continuation, multiline `<!-- ... -->` and split `<system>` tags, `src/net/socket.ts:10-24` + `application/json`, post-review rename `oldName.ts -> newName.ts`, reverted deletion `deletedInTarget.ts`, `[C-002]` pack citation, and `1` inline + `3` pathless PR-body deferrals | No false `#800` fix-up; rename -> `"LOW"`; reverted deletion -> `"HIGH"`; `C-002` & HTML comment do not increment `R-001`; `:10-24` stripped cleanly; `deferredThreadCount === 3` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`22/22` passed) | branch `HEAD` |
| `M2-T9` | Round-1 PR `#80` review edge cases: spaced backtick triggers, root-level `pr.files` paths, unknown commit diffs, `1:1` distinct rebuttals, follow-up `Reviewed commit` chains, mixed post-review/unknown fix-ups, and `--forge-provider` 14-day lookback | yes | Spaced trigger `` ` CancellationException ` ``, root `app.py` in `pr.files`, missing `original_commit_id..headRefOid` in git, two distinct `R-001` findings vs duplicate inline/body entry, `Changes after review` follow-up SHA, mixed `postReview.ts` + `unknownLater.ts` fix-up, and `--forge-provider` `--from` 14d lookback (`M2-T5`) | Spaced trigger matches; `app.py` extracted; missing commit diff skipped; distinct findings preserved `1:1`; latest reviewed SHA selected; mixed fix-up -> `"UNGROUNDED"`; `--forge-provider` receives `--from <from-14d>` | automated | `scripts/mine-pr-evidence.test.mjs` | passed | `node --test scripts/mine-pr-evidence.test.mjs` (`22/22` passed) | branch `HEAD` |

- Category assessment: boundaries/invalid input -> `M2-T1`, `M2-T4`, `M2-T5`, `M2-T7`, `M2-T8`, `M2-T9`; security/untrusted PR text -> `M2-T1`, `M2-T7`, `M2-T8` (sanitized `untrusted: true` rebuttals + multiline comment/directive precleaning + child env scrubbing); migration/backward compatibility -> `M2-T4` (9-col vs 10-col checklists); partial history -> `M2-T3`, `M2-T7`, `M2-T8`, `M2-T9` (`UNGROUNDED` on shallow/missing git, unknown commit diffs, mixed post-review/unknown files, and files absent at review; `LOW` on all-post-review edits/renames; `HIGH` on reverted deletions); UI/device -> excluded (no UI).
- Owner waivers: none.
- Required blockers: none.
- Optional limits: none.
- Reassessment: Step-5 `panel` reviews (`358115d` and `e25ff3b`) and PR `#80` Round-1 review (`8e50f25`) added `M2-T7`, `M2-T8`, and `M2-T9`; all `22` tests in `scripts/mine-pr-evidence.test.mjs` and all `15` CI test suites re-verified at final `HEAD`.
- Ruling: `package.json` defines no `"test"` script (`npm test` fails with `Missing script: "test"`) and sibling `M1`/`M3` share `package.json` — run `node scripts/check.mjs && node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs` (matching `.github/workflows/check.yml`) instead of adding a new `scripts` key to `package.json` — cost if wrong: none, runs every CI suite without touching shared `package.json` fields.

## Global Constraints

- `com.github.copilot/rules/core.mdc` (`44` lines) and `dev-loop-context.md` receive **0 edits** (`+0` startup bytes).
- Zero external npm dependencies; Node.js `>=20` built-in modules only.
- Every mined string from PR titles, PR bodies, inline comments, replies, and diffs must pass through `sanitizeUntrustedText` and carry `untrusted: true`.
- In `skills/infra-review/SKILL.md`, every repo-root script command must use `node <dev-loop-checkout>/scripts/...` and any backtick starting with `assets/`, `scripts/`, or `references/` must exist inside `skills/infra-review/` (`scripts/check.mjs` `SKILL_LINK_RE`).
- Strip `NODE_TEST_CONTEXT` and `GIT_*` environment variables when spawning child `git` or `--forge-provider` processes.

## Review Focus

1. **`PR_TEMPLATE_META_LINE_RE` vs `- Findings that are not fixed:` parsing:** `mine-pr-evidence.mjs:27` currently strips `- Findings that are not fixed:` lines inside `extractExplicitTargetPrs` so `#<N>` mentions in review summaries are not misread as `14-day` fix-up targets! Keep that strip inside `extractExplicitTargetPrs`, while reading the raw PR body separately in `extractPrBodyRebuttals(pr)` so unfixed-finding rebuttals are mined without causing false `explicit_ref` fix-up links (tested in Task 1 `M2-T1`).
2. **Reviewer self-replies on inline threads:** If the same reviewer posts a follow-up note on their own root comment (`reply.login === root.login`) with `0` code edits, that is NOT an author technical rebuttal; require at least one non-bot reply from an author/responder with `replyLogin !== rootLogin` before classifying an inline thread as `rebuttedThreads` (tested in Task 1 `M2-T1`).
3. **`WORKTREE:<sha256>` strings in `### Independent agent review`:** PR bodies often record `` `WORKTREE:abc...` (committed as `1a2b3c4`) ``; `extractReviewedHeadSha(body)` must extract the committed hexadecimal git SHA (`7..40` hex chars, not the `64`-char hash immediately after `WORKTREE:`) or return `null` -> `"UNGROUNDED"` when only a `WORKTREE:` digest is present (tested in Task 1 `M2-T3`).
4. **Over-broad checklist rule attribution on path-only matches:** If `R-001` has triggers `` `src/**`, `CoroutineScope` ``, a rebuttal on `src/ui/Button.tsx` that never mentions `CoroutineScope` must NOT penalize `R-001`; require explicit `R-\d+` ID match OR (when a rule declares code tokens alongside path globs, both path match AND code-token match; when a rule declares only specific non-wildcard path globs, exact glob match + domain keyword overlap) (tested in Task 1 `M2-T2`).
5. **Eligibility gate when a week has noisy rebuttals (`noisyRulesForNarrowing.length >= 1`) but `0` new fix-ups:** Even when `eligibleForMining` (for *new* rules) is `false`, `noisyRulesForNarrowing` must still populate in the output packet so Step 2 / `Validator` can narrow noisy triggers without inventing new rules (tested in Task 1 `M2-T4`).

---

### Task 1: Upgrade `mine-pr-evidence.mjs` with precision rebuttals, commit grounding, 9/10-column checklist support, and `--forge-provider`

**Files:**
- Modify: `skills/infra-review/scripts/mine-pr-evidence.mjs`
- Test: `scripts/mine-pr-evidence.test.mjs`

**Interfaces:**
- Consumes: existing `sanitizeUntrustedText`, `parseChecklist`, `extractAddressedThreads`, `extractFixupSignals`, `minePrEvidence` in `skills/infra-review/scripts/mine-pr-evidence.mjs`.
- Produces:
  - `extractReviewedHeadSha(prBody: string): string | null`
  - `minePrEvidence(options)` returning additional fields:
    - `rebuttedThreads: Array<{ untrusted: true, prNumber: number, source: "inline_thread" | "pr_body", commentId: number | null, path: string | null, classification: "dismissed-with-technical-rebuttal", matchedRuleIds: string[], body: string, rebuttalBody: string }>` (capped at `25`)
    - `noisyRulesForNarrowing: Array<{ id: string, domain: string, triggers: string, check: string, safety: boolean, confirmedCatches: number, rebutted: number, newlyMatchedRebuttals: number, totalRebutted: number, precision: number, protectedFromRetirement: boolean }>`
    - `summary.rebuttedThreadCount`, `summary.deferredThreadCount`, `summary.noisyRuleCount`
    - `fixupSignals[i].reviewedHead: string | null` and `fixupSignals[i].groundingConfidence: "HIGH" | "LOW" | "UNGROUNDED"`
    - `checklist.activeRules[i].rebutted: number` (parsed from 10-column row or `0` on 9-column row)
  - CLI flag `--forge-provider <path>` (`--op pr-evidence --repo <repo> --from <fromIso - 14d> --to <toIso>`).

- [x] **Step 1: Write failing tests in `scripts/mine-pr-evidence.test.mjs`**

Add tests for `M2-T1` through `M2-T5` covering:
- Inline technical rebuttal (`replyLogin !== rootLogin`, `>= 40` chars, technical citation, `0` post-comment file edits) vs deferred reply (`"out of scope, follow-up PR"`) vs reviewer self-reply vs PR-body `- Findings that are not fixed:` technical bullet (verifying `extractExplicitTargetPrs` still ignores `#<N>` on that PR-body line).
- `matchedRuleIds` binding via explicit `R-\d+` first and path + code-token overlap second.
- `extractReviewedHeadSha` + `groundingConfidence` (`"HIGH"`, `"LOW"`, and `"UNGROUNDED"` on shallow clones and `WORKTREE:`-only text).
- 9-column and 10-column `parseChecklist` compatibility plus `noisyRulesForNarrowing` (`protectedFromRetirement: true` when `safety === true` or `precision >= 0.30`).
- `--forge-provider` `--op pr-evidence` happy path and fail-closed conflict/JSON errors.

- [x] **Step 2: Run the test suite to verify it fails**

Run: `node --test scripts/mine-pr-evidence.test.mjs`
Expected: FAIL on missing `rebuttedThreads`, `groundingConfidence`, `noisyRulesForNarrowing`, 10-column `rebutted` parsing, and `--forge-provider`.

- [x] **Step 3: Implement the `mine-pr-evidence.mjs` upgrades**

- Update `parseChecklist(markdownText)` to detect 9-column vs `>= 10`-column rows (`cells.length >= 10` reads `rebuttedRaw = cells[8]`, `sourcePrs = cells[9]`; `cells.length === 9` sets `rebutted = 0`, `sourcePrs = cells[8]`). Keep `staleRules` retiring non-safety non-shadow rules at `activeWeeks >= 4` when `confirmedCatches === 0` or (`rebutted >= 3` and `confirmedCatches / (confirmedCatches + rebutted) < 0.30`).
- Add `extractThreadOutcomes` + `extractPrBodyRebuttals` (checking `TECHNICAL_REBUTTAL_RE = /`[^`]+`|\b(?:by design|intentional(?:ly)?|invariant|verified|caller|already\s+(?:handled|checked|guarded)|see\s+\S+|#[0-9]+)\b/i` and rejecting `DEFERRED_REBUTTAL_RE = /\b(?:out of scope|follow[- ]?up|later pr|next pr|separate pr|defer(?:red|ring)?|nit\b|style only|will fix later)\b/i`), capping `rebuttedThreads` at `25`, and matching `checklist.activeRules` via explicit `\bR-\d{3,}\b` first or glob + code-token overlap second.
- Add `extractReviewedHeadSha(prBody)` (stripping `WORKTREE:[0-9a-f]{16,64}` tokens first before matching `Reviewed (?:commit|head)` or `### Independent agent review` hex SHAs) and compute `groundingConfidence` in `extractFixupSignals` when `checkoutDir` exists and `git rev-parse --is-shallow-repository` is `"false"` (`git merge-base --is-ancestor <reviewedHead> <targetMergeSha>` + `git diff --name-only <reviewedHead> <targetMergeSha>` vs `diffResult.prodFiles`).
- Compute `noisyRulesForNarrowing` and add synchronous `invokeEvidenceForgeProvider(providerPath, { repo, fromIso, toIso })` (`execFileSync` with `shell: false`, `30_000` ms timeout, clean env; rejects combining `--forge-provider` with `--prs-file` or `--comments-file`). Update `formatEvidenceSummary` and `parseCliArgs`.

- [x] **Step 4: Run `scripts/mine-pr-evidence.test.mjs` to verify it passes**

Run: `node --test scripts/mine-pr-evidence.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit Task 1**

```bash
git add skills/infra-review/scripts/mine-pr-evidence.mjs scripts/mine-pr-evidence.test.mjs
git commit -m "feat(infra-review): add rebuttal mining, commit grounding, and forge-provider"
```

---

### Task 2: Update `review-checklist.md`, `rule-miner.md`, and `skills/infra-review/SKILL.md` for 4-way escape triage and `NARROW_TRIGGER`

**Files:**
- Modify: `skills/dev-loop/assets/review-checklist.md`
- Modify: `skills/infra-review/references/rule-miner.md`
- Modify: `skills/infra-review/SKILL.md`
- Test: `scripts/mine-pr-evidence.test.mjs`

**Interfaces:**
- Consumes: Task 1 `minePrEvidence` packet fields (`rebuttedThreads`, `groundingConfidence`, `noisyRulesForNarrowing`, `--forge-provider`).
- Produces: Updated 10-column `assets/review-checklist.md` template (`parseChecklist` verified against the real asset file) and ASD-STE100 `rule-miner.md` + `SKILL.md` instructions for 4-way escape triage and `NARROW_TRIGGER`.

- [x] **Step 1: Add a contract test in `scripts/mine-pr-evidence.test.mjs` reading `skills/dev-loop/assets/review-checklist.md` and `rule-miner.md`**

Assert that `skills/dev-loop/assets/review-checklist.md` contains the `Rebutted false positives` column and parses cleanly with `0` active rules via `parseChecklist`, and that `skills/infra-review/references/rule-miner.md` documents `domain-not-routed`, `context-slice-missing`, `flow-doc-stale`, `checklist-gap`, `NARROW_TRIGGER`, and the `.dev-loop/checklists/` owner-curated boundary.

- [x] **Step 2: Run the test to verify it fails**

Run: `node --test scripts/mine-pr-evidence.test.mjs`
Expected: FAIL on missing `Rebutted false positives` header in `assets/review-checklist.md` and missing `NARROW_TRIGGER` / escape-triage sections in `rule-miner.md`.

- [x] **Step 3: Update `assets/review-checklist.md`, `references/rule-miner.md`, and `skills/infra-review/SKILL.md`**

- Update `skills/dev-loop/assets/review-checklist.md` header and illustrative HTML comment to the 10-column layout (`| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Rebutted false positives | Source PRs |`).
- Update `skills/infra-review/references/rule-miner.md` (keeping ASD-STE100 short sentences):
  - Document `rebuttedThreads`, `deferredThreadCount`, `groundingConfidence` (`HIGH` / `LOW` / `UNGROUNDED`), `noisyRulesForNarrowing`, `--forge-provider`, and legacy 9-column compatibility.
  - State that `rule-miner` updates only `<project-checkout>/docs/testing/review-checklist.md` and never auto-edits or retires company checklists under `.dev-loop/checklists/*.md`.
  - Add **4-way Escape Triage** in Step 3 (`Generator` classifies each `HIGH`-grounded escape as `domain-not-routed`, `context-slice-missing`, `flow-doc-stale`, or `checklist-gap`; `LOW`-grounded post-review edits are reported as process notes, not checklist rules).
  - Add **`NARROW_TRIGGER`** in Step 2 / Step 4 (`Validator` tightens `Trigger paths or tokens` and adds an exclusion clause to `Check` for `noisyRulesForNarrowing`, and never retires rules where `Safety? = yes` or `precision >= 0.30`).
- Add a concise pointer in `skills/infra-review/SKILL.md` (`references/rule-miner.md` backtick stays skill-local so `scripts/check.mjs` passes).

- [x] **Step 4: Run `mine-pr-evidence.test.mjs` and `scripts/check.mjs` to verify they pass**

Run: `node --test scripts/mine-pr-evidence.test.mjs && node scripts/check.mjs`
Expected: PASS and `check: no faults`.

- [x] **Step 5: Commit Task 2**

```bash
git add skills/dev-loop/assets/review-checklist.md skills/infra-review/references/rule-miner.md skills/infra-review/SKILL.md scripts/mine-pr-evidence.test.mjs
git commit -m "docs(infra-review): add 10-column checklist, escape triage, and NARROW_TRIGGER"
```

---

### Task 3: Sync manifests, update `CHANGELOG.md` and `application-checks.md`, and run skill smoke + application checks

**Files:**
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`
- Modify: `CHANGELOG.md`
- Modify: `docs/reference/application-checks.md`

**Interfaces:**
- Consumes: Task 1 and Task 2 deliverables.
- Produces: Synchronized release manifests, updated application check scenario for `NARROW_TRIGGER` + escape triage, temporary-home Copilot install verification, and `writing-skills` application check evidence.

- [x] **Step 1: Bump all 6 version manifests and update `CHANGELOG.md` + `docs/reference/application-checks.md`**

Bump the 6 version manifests to the next patch version (`0.5.33` or `base + 1` after merge), add the `CHANGELOG.md` entry with exact verification commands, and add the `M2` two-sided review learning application check scenario to `docs/reference/application-checks.md`.

- [x] **Step 2: Run `scripts/check.mjs`, `npm test`, temporary-home Copilot smoke test, and `writing-skills` pressure check**

Run `node scripts/check.mjs && npm test`, install the branch into a temporary Copilot home (`HOME=$(mktemp -d)` + check `copilot instruction list` and `copilot skill list`, removing the temp home afterward), and dispatch one fresh consuming subagent (`writing-skills`) against `skills/infra-review/references/rule-miner.md` with a synthetic packet containing (a) a noisy `Safety? = yes` rule (`0` catches, `3` rebuttals), (b) a `HIGH`-grounded `flow-doc-stale` escape, and (c) a `LOW`-grounded post-review edit, verifying it outputs `NARROW_TRIGGER`, `flow-doc-stale` triage, and `0` rule proposals for the `LOW` edit.

- [x] **Step 3: Commit Task 3**

```bash
git add plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json package.json CHANGELOG.md docs/reference/application-checks.md
git commit -m "chore(release): document M2 two-sided review learning and checks"
```

## Conclusion
This plan delivers Milestone `M2` in three focused tasks (`~230` production lines) with full backward compatibility for existing 9-column checklists and `+0` startup bytes. Next, after your approval to begin execution, I will run Tasks 1–3 with `executing-plans`, execute the temporary-home smoke test and `writing-skills` check, run independent review, and open the `M2` pull request. The main risk is misattributing vague review replies as technical rebuttals, which Task 1 mitigates by requiring non-deferred technical citations from a non-reviewer author and `0` subsequent file edits.
