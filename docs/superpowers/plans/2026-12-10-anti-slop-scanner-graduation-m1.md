# Deterministic Slop-Escape Scanner and Check Graduation (M1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Agents can hide faults behind added linter suppressions, fixed timer hacks, excuse comments, or dense comment narration, while `infra-review` previously discarded mechanically automatable findings instead of graduating them into code checks. This plan implements Milestone `M1` in `divydvd/dev-loop`: a zero-dependency diff scanner (`scan-slop-escapes.mjs`) wired into Step-5 review packets in shadow mode, plus `GRADUATE_TO_CHECK` evidence mining and instructions in `infra-review`. Reviewers will receive exact file-and-line anti-slop signals with remediation messages at `+0` startup bytes, and weekly reviews will convert repeated prose rules into executable scripts.

**Goal:** Build a deterministic slop-escape diff scanner (`skills/dev-loop/scripts/scan-slop-escapes.mjs` + `scripts/scan-slop-escapes.mjs`), wire its shadow-mode output into `prepare-review-panel.mjs`, and upgrade `infra-review` Gate 5 from `REJECT: automatable-mechanically` to `GRADUATE_TO_CHECK` with 2-phase shadow rollout tracking.

**Architecture:** Place the canonical scanner in `skills/dev-loop/scripts/scan-slop-escapes.mjs` so installed skill copies remain self-contained, and expose `scripts/scan-slop-escapes.mjs` as a repo-root CLI/module re-export wrapper. `prepare-review-panel.mjs` imports `scanSlopEscapes` directly, attaches `slopEscapes` to `routing.json`, and renders a bounded `## Deterministic Slop-Escape Scan (Shadow Mode)` section in role and skeptic-judge packets. `mine-pr-evidence.mjs` parses `(shadow: ...)` tags in active checklist rows, surfaces `activeRulesReadyForGraduation` and `mechanicalCandidates`, and pairs with updated `rule-miner.md` and `SKILL.md` graduation rules.

**Tech Stack:** Node.js `>=20` ESM (`node:child_process`, `node:fs`, `node:path`, `node:url`, `node:test`, `node:assert/strict`), Git unified `-U0` diff parsing, zero npm runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-10-deterministic-anti-slop-loop-design.md`

## Acceptance record
- **Goal:** Ship Milestone `M1` (`divydvd/dev-loop`) so Step-5 review packets flag added slop escapes deterministically in shadow mode and `infra-review` graduates mechanical findings into executable scripts without adding startup tokens.
- **Done when:**
  - `skills/dev-loop/scripts/scan-slop-escapes.mjs` and `scripts/scan-slop-escapes.mjs` scan added lines in scannable production code files for `suppression-added`, `symptom-delay-hack`, `excuse-comment`, and `comment-bloat-block`, distinguish concrete external citations (`citedExternalRef`) from vague excuses, redact secrets, exit `0` in shadow mode, and exit `1` on uncited findings under `--strict`.
  - `skills/dev-loop/scripts/prepare-review-panel.mjs` includes `slopEscapes` in `routing.json` and renders `## Deterministic Slop-Escape Scan (Shadow Mode)` in role and skeptic-judge packets for non-harmless diffs (`findingsCount: 0` shortcut for `exempt`).
  - `skills/infra-review/scripts/mine-pr-evidence.mjs` marks `(shadow: ...)` checklist rows with `inShadow: true`, emits `activeRulesReadyForGraduation` and bounded sanitized `mechanicalCandidates`, and updates `skills/infra-review/references/rule-miner.md` + `skills/infra-review/SKILL.md` for `GRADUATE_TO_CHECK` and 2-phase shadow retirement.
  - All 6 version manifests bump to `0.5.31` (or next version after base merge), `CHANGELOG.md` and `docs/reference/application-checks.md` are updated, `node scripts/check.mjs` passes with `+0` startup bytes, all `node --test` suites pass, the `writing-skills` application check passes, and a temporary-home Copilot install smoke test passes.
- **Required evidence:**
  - `node --test scripts/scan-slop-escapes.test.mjs scripts/prepare-review-panel.test.mjs scripts/mine-pr-evidence.test.mjs`
  - `node scripts/check.mjs`
  - Full `node --test scripts/*.test.mjs` suite pass
  - Temporary-home plugin install smoke test (`copilot instruction list` / `copilot skill list` or isolated home install check)
  - `writing-skills` subagent pressure check on `GRADUATE_TO_CHECK`
  - Independent Step-5 review (`prepare-review-panel.mjs` + review subagents) before opening the PR, plus final commit SHA and PR URL.
- **Stop conditions:**
  - `com.github.copilot/rules/core.mdc` or host startup mirrors change (`MAX_RULE_LINES = 60` / `+0` startup bytes invariant violated).
  - Production code diff exceeds `400` lines (`Core Rule 11`).
  - Any existing `node --test` or `scripts/check.mjs` assertion regresses.
- **Estimated size:** ~225 production code lines across `scan-slop-escapes.mjs`, `prepare-review-panel.mjs`, and `mine-pr-evidence.mjs` (`<= 400`, `Core Rule 11`). Tests, Markdown docs, and version manifests do not count toward the production code cap.
- **Risky areas touched:** `none` (`com.github.copilot/rules/core.mdc`, approval points, and finish rules are untouched).

### Milestone record (approved 3-milestone wave)

| Milestone | Repo | Goal | Base | Depends on | Est. prod lines | Verification |
| --- | --- | --- | --- | --- | --- | --- |
| **M1** (this plan) | `divydvd/dev-loop` | Slop-escape diff scanner + review-panel shadow integration + `infra-review` `GRADUATE_TO_CHECK` | `main` | none | ~225 | `node scripts/check.mjs`, `node --test`, temp-home install smoke test, `writing-skills` check |
| **M2** (child session) | `divydvd/dev-loop` | User-POV `assets/feature-map.md`, verification CLI subcommands, stateful property & `stateDiagram-v2` rules | `main` | none | ~120 | `node scripts/check.mjs`, `node --test scripts/testing-contract.test.mjs`, temp-home install smoke test, testing application checks |
| **M5** (child session) | `divydvd/SmarType` | `scripts/ci/check_agent_invariants.py` (6 deterministic invariants) + `docs/testing/feature-map.md` + 200-sequence seeded stateful unit test | `main` | none | ~290 | `python3 -m unittest`, `python3 scripts/ci/check_agent_invariants.py`, `./gradlew :app:testDebugUnitTest --tests ...` |

### Compact test matrix

| Case ID | Requirement / edge case | Level | Test file | Expected outcome |
| --- | --- | --- | --- | --- |
| `M1-C1` | Detect uncited `@Suppress`, `@ts-ignore`, `# noqa`, `eslint-disable` in production code | Unit / CLI | `scripts/scan-slop-escapes.test.mjs` | `suppression-added`, `citedExternalRef: false`, `exit 0` shadow / `exit 1` `--strict` |
| `M1-C2` | Detect `postDelayed(..., 300)` / `setTimeout(..., 250)` / `Thread.sleep(100)` symptom hacks while ignoring `AbortSignal.timeout(5000)` and `*TimeoutMs` constants | Unit | `scripts/scan-slop-escapes.test.mjs` | `symptom-delay-hack` on timer hacks only; `0` findings on request timeout config |
| `M1-C3` | Detect `excuse-comment` (`workaround`, `temporary fix`, `do not remove`) and `comment-bloat-block` (`>= 5` narration lines) while ignoring test files, `.md`/`.json` files, license headers, and `///` doc comments | Unit | `scripts/scan-slop-escapes.test.mjs` | Exact 1-based line numbers; `0` false positives on tests, docs, headers, or `///` |
| `M1-C4` | Distinguish concrete external citations (`https://...`, `b/12345`, `FB12345`, `Issue #42`, `RFC 9110`) from vague text (`OEM bug`), and redact secrets in snippets | Unit / CLI | `scripts/scan-slop-escapes.test.mjs` | Concrete citation -> `citedExternalRef: true`, `severity: "advisory"`, `--strict` `exit 0`; secrets become `[REDACTED]` |
| `M1-C5` | Scan untracked production code files under `--head WORKTREE`, track multi-hunk line numbers accurately, and return `exit 2` on invalid git refs | Unit / CLI | `scripts/scan-slop-escapes.test.mjs` | Untracked file findings included; multi-hunk lines exact; invalid ref returns `exit 2` |
| `M1-C6` | Embed `slopEscapes` in `prepare-review-panel.mjs` `routing.json` and render bounded shadow section in role & skeptic-judge packets (`exempt` -> `0` findings) | Integration | `scripts/prepare-review-panel.test.mjs` | `routing.slopEscapes` populated; Markdown packets list findings including cited ones; `exempt` skips scan |
| `M1-C7` | Parse `(shadow: ...)` checklist tags (`inShadow: true`), compute `activeRulesReadyForGraduation`, and mine bounded sanitized `mechanicalCandidates` in `mine-pr-evidence.mjs` | Unit / Integration | `scripts/mine-pr-evidence.test.mjs` | Shadow-tagged active rules excluded from re-graduation; mechanical candidates capped at `5` and sanitized |
| `M1-C8` | Validate `GRADUATE_TO_CHECK` skill routing, `+0` startup bytes, 6-manifest parity, and temporary-home Copilot plugin smoke install | Contract / Smoke | `scripts/check.mjs`, `writing-skills` subagent, temp-home CLI | `node scripts/check.mjs` passes (`core.mdc` unchanged), subagent emits 5-part graduation spec, smoke install succeeds |
| `M1-C9` | Reject hyphen git refs, support orphan/mnemonic/bracket diffs, spoofed `+++ ` hunk lines, symlink/binary worktree guards, comment-only citations, assigned timer handles, `@file:Suppress`/`#![allow]`, JSX/Rust/CSS/keyword-regex lexing, `O(L)` line caps, JSON/Basic secret redaction, backtick filename escaping, and concrete graduation triggers (`F-1`..`F-8`) | Unit / Integration | `scripts/scan-slop-escapes.test.mjs`, `scripts/prepare-review-panel.test.mjs`, `scripts/mine-pr-evidence.test.mjs` | All `8` Step-5 panel findings covered with `RED -> GREEN` regression assertions |
| `M1-C10` | Redact quoted secrets with spaces/escaped quotes/semicolons, track multiline JS template literals + `${...}` interpolations, decode C-quoted Git diff paths (`+++ "b/..."`), strip `AbortSignal.timeout(...)` spans without masking sibling timers, and attribute `mechanicalCandidates` per diff file (`T9`, `T12`) | Unit / Integration | `scripts/scan-slop-escapes.test.mjs`, `scripts/mine-pr-evidence.test.mjs` | All `5` Round-1 review edge cases covered with `RED -> GREEN` regression assertions |
| `M1-C11` | Redact PEM key payloads, TS optional typed properties (`?:`), Go `:=` secrets, and raw/triple-quoted secret literals; lex `> 4 KB` single-line comments before truncating; track multiline Python/Kotlin/Go/Rust strings; allow `=> /regex/` literals; match suffixed/underscored timer literals (`100L`, `1_000`); and pass `--inter-hunk-context=0` (`T10`) | Unit / CLI | `scripts/scan-slop-escapes.test.mjs` | All `9` Round-2 review edge cases covered with `RED -> GREEN` regression assertions |

## Global Constraints

- `com.github.copilot/rules/core.mdc` (`<= 60` lines) and synced host files (`CLAUDE.md`, `dev-loop-context.md`) receive **0 edits** (`+0` always-loaded startup bytes).
- Node.js `>=20` standard library only; zero npm runtime dependencies.
- Strip `NODE_TEST_CONTEXT` and `GIT_*` environment variables when spawning child `git` or `node` processes in tests and scripts.
- All untrusted git diff and PR comment text written to JSON or Markdown packets must set `untrusted: true`, redact secret patterns, strip control characters, and cap snippet length (`<= 160` chars in `scan-slop-escapes.mjs`).
- Keep all 6 version manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`) at the exact same version string (`0.5.31`).
- In `skills/*/SKILL.md`, every inline backtick starting with `assets/`, `scripts/`, or `references/` must resolve inside that skill's own directory (`scripts/check.mjs` `SKILL_LINK_RE`).

## Review Focus

1. **Skill Markdown and JSON manifests inside production paths (`skills/**/SKILL.md`, `AGENTS.md`, `plugin.json`):** `isProductionFile` in `prepare-review-panel.mjs` marks operational `.md` and manifest files as production for review routing, so `scanSlopEscapes` must exclude prose and data-only extensions (`.md`, `.mdc`, `.txt`, `.rst`, `.adoc`, `.json`, `.toml`, `.lock`) to prevent documentation examples of `@Suppress` or `workaround` from triggering code-slop findings (tested in Task 1).
2. **Untracked production code files under `--head WORKTREE` and multi-hunk line offsets:** `git diff -U0` skips untracked files and resets line numbers at every `@@ -a,b +c,d @@` header; `scanSlopEscapes` must include `git ls-files --others --exclude-standard` when `head === "WORKTREE"` and preserve exact 1-based new-file line numbers across multiple hunks (tested in Task 1).
3. **Top-of-file license headers, shebangs (`#!`), and doc comments (`///`, `//!`) vs `comment-bloat-block`:** A 6-line copyright header starting at line 1 or a 6-line `///` Rust doc comment block mid-file must not trigger `comment-bloat-block`, while `>= 5` consecutive `//` or `#` narration lines starting at `line >= 5` emit one finding at the block's first line (tested in Task 1).
4. **Secret leakage in diff snippets (`ghp_...`, `Bearer ...`, `sk-...`):** Added lines containing credentials next to a suppression or `workaround` comment must have secrets replaced with `[REDACTED]` before `scanSlopEscapes` returns or `prepare-review-panel.mjs` renders packets (tested in Task 1 and Task 2).
5. **Active checklist rules already in `(shadow: ...)` rollout during `mine-pr-evidence.mjs`:** Active checklist rows with `confirmedCatches >= 2` that already carry `(shadow: <path>)` in their `Check` column must set `inShadow: true` and be omitted from `activeRulesReadyForGraduation` so `infra-review` promotes them at Week `N+1` instead of re-proposing graduation (tested in Task 3).

---

### Task 1: Build deterministic slop-escape diff scanner

**Files:**
- Create: `skills/dev-loop/scripts/scan-slop-escapes.mjs`
- Create: `scripts/scan-slop-escapes.mjs`
- Test: `scripts/scan-slop-escapes.test.mjs`

**Interfaces:**
- Consumes: `isProductionFile(relPath)` from `skills/dev-loop/scripts/prepare-review-panel.mjs`
- Produces:
  - `isScannableCodeFile(relPath: string): boolean`
  - `scanSlopEscapes({ repoRoot: string, base: string, head?: string, strict?: boolean }): { mode: "shadow" | "strict", base: string, head: string, mergeBaseSha: string, scannedFilesCount: number, findingsCount: number, blockingCount: number, byRule: Record<string, number>, findings: Array<{ file: string, line: number, ruleId: "suppression-added" | "symptom-delay-hack" | "excuse-comment" | "comment-bloat-block", severity: "advisory" | "blocking", citedExternalRef: boolean, snippet: string, remediation: string, untrusted: true }> }`
  - `runScanSlopEscapesCli(argv?: string[], io?: { stdout?: (s: string) => void, stderr?: (s: string) => void }): number` (`0` in shadow mode or clean/advisory-only strict run; `1` when `strict` and `blockingCount > 0`; `2` on invalid CLI args or git failure)

- [ ] **Step 1: Write the failing test suite in `scripts/scan-slop-escapes.test.mjs`**

Create `scripts/scan-slop-escapes.test.mjs` using `node:test`, `node:assert/strict`, and temporary git repos (stripping `NODE_TEST_CONTEXT` and `GIT_*` env vars) covering cases `M1-C1` through `M1-C5`:
- `T1`: flags uncited `@Suppress("UNCHECKED_CAST")`, `// @ts-ignore`, `# noqa: F401`, and `// eslint-disable-next-line` as `suppression-added` (`citedExternalRef: false`, `severity: "advisory"` in shadow mode, `severity: "blocking"` in `strict: true`), and verifies CLI exits `0` without `--strict` and `1` with `--strict` via `scripts/scan-slop-escapes.mjs`.
- `T2`: flags `handler.postDelayed({ sync() }, 300)`, `setTimeout(retryUi, 250)`, and `Thread.sleep(100)` as `symptom-delay-hack`, while ignoring `AbortSignal.timeout(5000)` and `const requestTimeoutMs = 5000`.
- `T3`: flags `// Workaround for keyboard flicker — do not remove` as `excuse-comment` and a 5-line consecutive `// step N` narration block at line 10 as `comment-bloat-block`, while ignoring `src/foo.test.ts`, `skills/dev-loop/SKILL.md`, `plugin.json`, a 6-line copyright header starting at line 1, and a 6-line `///` doc-comment block at line 12.
- `T4`: sets `citedExternalRef: true` and `severity: "advisory"` (exiting `0` even with `--strict`) when the added line or immediately preceding comment line cites `https://issuetracker.google.com/issues/12345`, `b/987654`, `FB123456`, `Issue #42`, or `RFC 9110`, while keeping `citedExternalRef: false` (`exit 1` under `--strict`) on vague excuses like `// OEM bug workaround`.
- `T5`: scans untracked production code files when `--head WORKTREE`, tracks exact 1-based new-file line numbers across multi-hunk diffs, redacts `ghp_...` / `Bearer ...` tokens in `snippet` (`<= 160` chars, `untrusted: true`), and returns exit code `2` on an unknown `--base` ref or missing `--base`.

- [ ] **Step 2: Run the test suite to verify it fails**

Run: `node --test scripts/scan-slop-escapes.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `skills/dev-loop/scripts/scan-slop-escapes.mjs` / `scripts/scan-slop-escapes.mjs`.

- [ ] **Step 3: Implement `skills/dev-loop/scripts/scan-slop-escapes.mjs` and `scripts/scan-slop-escapes.mjs`**

Implement `skills/dev-loop/scripts/scan-slop-escapes.mjs`:
- Import `isProductionFile` from `./prepare-review-panel.mjs`. Define `isScannableCodeFile(relPath)` as `isProductionFile(relPath) && !/\.(?:md|mdc|txt|rst|adoc|json|toml|lock|snap|svg|png|jpg|jpeg|gif|webp|ico|pdf)$/i.test(relPath)`.
- Resolve `mergeBaseSha` via `git merge-base <base> <head === "WORKTREE" ? "HEAD" : head>` (with clean child env). Parse `git diff --no-renames --no-ext-diff --unified=0 <mergeBaseSha> [resolvedHead] --` hunk headers `@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@` to collect `{ lineNumber, text, prevLineText }` for added lines in scannable code files; when `head === "WORKTREE"`, also read untracked scannable code files from `git ls-files -z --others --exclude-standard` as added lines `1..N`.
- Implement the 4 deterministic rules with agent-teaching `remediation` strings naming the structural fix:
  - `suppression-added`: `/@Suppress(?:Warnings)?\b|eslint-disable(?:-next-line|-line)?\b|biome-ignore\b|@ts-ignore\b|@ts-expect-error\b|#\s*noqa\b|#\s*type:\s*ignore\b|#\[allow\(|\/\/\s*nolint\b/`
  - `symptom-delay-hack`: matches `\b(?:setTimeout|postDelayed|requestAnimationFrame|requestIdleCallback)\s*\(` or `\bThread\.sleep\s*\(` or `\bdelay\s*\(\s*\d+` when paired with a numeric delay literal (`\b\d+\b`) or timing/race comment, excluding `AbortSignal\.timeout` and `(?:timeout|interval|ttl|poll|backoff)\w*\s*[:=]` config constants.
  - `excuse-comment`: comment portion (`//...`, `#...`, `/*...*/`) matches `/\b(?:workaround|hack|temporary fix|fine for now|do not remove|don't remove|too risky to|kludge)\b/i`.
  - `comment-bloat-block`: `>= 5` consecutive added single-line comments (`^\s*(?:\/\/(?!\/|!)|#(?!\!))` where start `line >= 5`), emitting 1 finding per contiguous run at its starting line (`citedExternalRef` never exempts `comment-bloat-block` from `"blocking"` under `--strict`).
- Match `EXTERNAL_REF_RE = /(?:https?:\/\/\S+|\bb\/\d{4,}\b|\bFB\d{4,}\b|\brdar:\/\/\d+\b|\bIssue\s+#\d+\b|\bRFC\s+\d+\b)/i` on the added line or immediately preceding line (`prevLineText`). In `strict` mode, uncited findings (and all `comment-bloat-block` findings) get `severity: "blocking"`; cited findings on the first 3 rules get `severity: "advisory"`. In shadow mode (`strict: false`), all findings get `severity: "advisory"` and `blockingCount` counts what *would* block (`0` for CLI exit code in shadow mode).
- Redact secret tokens (`gh[pousr]_[A-Za-z0-9_]{20,}`, `github_pat_[A-Za-z0-9_]{20,}`, `sk-[A-Za-z0-9_-]{20,}`, `AKIA[0-9A-Z]{16}`, `Bearer\s+[A-Za-z0-9._~+/=-]{16,}`, key/token/secret assignments), strip control chars, and truncate `snippet` to `<= 160` chars.
- Create `scripts/scan-slop-escapes.mjs` (`#!/usr/bin/env node`) re-exporting `isScannableCodeFile`, `scanSlopEscapes`, and `runScanSlopEscapesCli` from `../skills/dev-loop/scripts/scan-slop-escapes.mjs` and invoking `runScanSlopEscapesCli()` on direct CLI execution.

- [ ] **Step 4: Run the test suite to verify it passes**

Run: `node --test scripts/scan-slop-escapes.test.mjs`
Expected: PASS (all `T1`–`T5` tests green).

- [ ] **Step 5: Commit Task 1**

```bash
git add skills/dev-loop/scripts/scan-slop-escapes.mjs scripts/scan-slop-escapes.mjs scripts/scan-slop-escapes.test.mjs
git commit -m "feat(review): add deterministic slop-escape diff scanner"
```

---

### Task 2: Wire shadow slop-escape scan into `prepare-review-panel.mjs`

**Files:**
- Modify: `skills/dev-loop/scripts/prepare-review-panel.mjs:1-15,371-411,488-539`
- Modify: `skills/dev-loop/references/review-panel.md:1-60`
- Test: `scripts/prepare-review-panel.test.mjs`

**Interfaces:**
- Consumes: `scanSlopEscapes({ repoRoot, base, head, strict: false })` from `./scan-slop-escapes.mjs`
- Produces:
  - `prepareReviewPanel(...)` result & `routing.json` include `slopEscapes: { mode: "shadow", findingsCount: number, byRule: Record<string, number>, findings: Array<...> }`
  - `renderRolePacket(...)` and `renderSkepticJudgePacket(...)` render `## Deterministic Slop-Escape Scan (Shadow Mode)` (capped at `20` findings, showing `file:line`, `ruleId`, `citedExternalRef`, redacted `snippet`, and `remediation`)

- [ ] **Step 1: Write failing integration tests in `scripts/prepare-review-panel.test.mjs`**

Append tests to `scripts/prepare-review-panel.test.mjs` covering `M1-C6` and Review Focus `#4`:
- `slopEscapes shadow integration`: commits a production change in `src/feature.ts` containing an uncited `@ts-ignore`, a cited `https://issuetracker.google.com/issues/99999` + `setTimeout(sync, 200)` hack, and a `// workaround secret Bearer supersecret_token_1234567890` comment; runs `prepareReviewPanel`; asserts `result.slopEscapes.mode === "shadow"`, `result.slopEscapes.findingsCount === 3`, `routing.json` contains `slopEscapes`, role packets and `skeptic-judge.md` contain `## Deterministic Slop-Escape Scan (Shadow Mode)` with both uncited and `citedExternalRef: true` entries, and `supersecret_token_1234567890` is redacted as `[REDACTED]`.
- `exempt tier skips slop-escape scan`: verifies harmless docs-only typo edits return `slopEscapes: { mode: "shadow", findingsCount: 0, byRule: {}, findings: [] }`.

- [ ] **Step 2: Run `scripts/prepare-review-panel.test.mjs` to verify the new tests fail**

Run: `node --test scripts/prepare-review-panel.test.mjs`
Expected: FAIL because `result.slopEscapes` is `undefined` and packets lack `## Deterministic Slop-Escape Scan (Shadow Mode)`.

- [ ] **Step 3: Implement `slopEscapes` integration in `prepare-review-panel.mjs` and document in `review-panel.md`**

- In `skills/dev-loop/scripts/prepare-review-panel.mjs`:
  - Import `{ scanSlopEscapes }` from `./scan-slop-escapes.mjs`.
  - Add `renderSlopEscapesSection(slopEscapes)` that renders `## Deterministic Slop-Escape Scan (Shadow Mode)` with `- None detected.` when empty, or an untrusted-data warning + up to `20` bullet lines (`- \`<file>:<line>\` [\`<ruleId>\`, citedExternalRef=\`<bool>\`]: \`<snippet>\` — Fix: <remediation>`) plus an overflow count line when `findings.length > 20`.
  - Include `renderSlopEscapesSection(slopEscapes)` in both `renderRolePacket` and `renderSkepticJudgePacket`.
  - In `prepareReviewPanel`, set `slopEscapes` to `{ mode: "shadow", findingsCount: 0, byRule: {}, findings: [] }` when `harmless` is `true`, otherwise compute `scanSlopEscapes({ repoRoot: realRepoRoot, base, head, strict: false })` and store `{ mode: scan.mode, findingsCount: scan.findingsCount, byRule: scan.byRule, findings: scan.findings }` on `result`.
- In `skills/dev-loop/references/review-panel.md`: document `slopEscapes` in `routing.json` and explain how reviewers treat shadow-mode findings (verify cited external links; flag uncited suppressions, delay hacks, excuse comments, or narration blocks when they hide a real fault).

- [ ] **Step 4: Run `scripts/prepare-review-panel.test.mjs` to verify all tests pass**

Run: `node --test scripts/prepare-review-panel.test.mjs`
Expected: PASS (all existing and new review-panel tests green).

- [ ] **Step 5: Commit Task 2**

```bash
git add skills/dev-loop/scripts/prepare-review-panel.mjs skills/dev-loop/references/review-panel.md scripts/prepare-review-panel.test.mjs
git commit -m "feat(review-panel): embed shadow slop-escape scan in review packets"
```

---

### Task 3: Add mechanical check graduation signals to `mine-pr-evidence.mjs`

**Files:**
- Modify: `skills/infra-review/scripts/mine-pr-evidence.mjs:58-90,260-355`
- Test: `scripts/mine-pr-evidence.test.mjs`

**Interfaces:**
- Consumes: `addressedThreads`, `fixupSignals`, `checklist.activeRules`, `sanitizeUntrustedText` inside `skills/infra-review/scripts/mine-pr-evidence.mjs`
- Produces:
  - `checklist.activeRules[].inShadow: boolean` (`true` when `check` matches `/\(shadow:\s*[^)]+\)/i`)
  - `activeRulesReadyForGraduation: Array<{ rule: string, triggers: string, check: string, confirmedCatches: number }>`
  - `mechanicalCandidates: Array<{ pr: number, path: string, patternKind: "suppression-or-directive" | "banned-call-or-timer" | "raw-literal-or-import", summary: string, untrusted: true }>` (capped at `5`)
  - `summary.graduationReadyRuleCount: number` and `summary.mechanicalCandidateCount: number`

- [ ] **Step 1: Write failing tests in `scripts/mine-pr-evidence.test.mjs`**

Append tests to `scripts/mine-pr-evidence.test.mjs` covering `M1-C7` and Review Focus `#5`:
- `T9: extracts mechanicalCandidates from addressed threads and fixup commits and caps at 5 sanitized items`: feeds offline PRs/comments where addressed review threads and fixup commits mention mechanical patterns (`@Suppress`, `runBlocking`, `postDelayed`, `eslint-disable`, raw string constant replacement, plus a `Bearer secret_token_1234567890123456` token and a 7th mechanical thread); asserts `result.mechanicalCandidates.length === 5`, every item has `untrusted: true`, secrets are redacted, and `summary.mechanicalCandidateCount === 5`.
- `T10: marks (shadow: ...) checklist rules with inShadow and excludes them from activeRulesReadyForGraduation`: parses a checklist containing (a) an active rule with `confirmedCatches: 3` naming `` `runBlocking` in `app/src/main/**` `` without `(shadow: ...)`, (b) an active rule with `confirmedCatches: 4` whose `Check` column ends with `(shadow: scripts/ci/check_no_runblocking.py)`, and (c) an active rule with `confirmedCatches: 1`; asserts rule (b) has `inShadow: true`, `activeRulesReadyForGraduation` contains only rule (a), and `summary.graduationReadyRuleCount === 1`.

- [ ] **Step 2: Run `scripts/mine-pr-evidence.test.mjs` to verify the new tests fail**

Run: `node --test scripts/mine-pr-evidence.test.mjs`
Expected: FAIL because `inShadow`, `activeRulesReadyForGraduation`, and `mechanicalCandidates` are not yet produced.

- [ ] **Step 3: Implement graduation and shadow tracking in `skills/infra-review/scripts/mine-pr-evidence.mjs`**

- In `parseChecklist`: set `inShadow: /\(shadow:\s*[^)]+\)/i.test(cells[2])` on each active rule object.
- Add `extractMechanicalCandidates(addressedThreads, fixupSignals)` that inspects addressed thread `commentBody` and fixup commit `subject` for deterministic mechanical cues (`suppression-or-directive`: `@Suppress|eslint-disable|@ts-ignore|#\s*noqa|biome-ignore`, `banned-call-or-timer`: `\b(?:runBlocking|Thread\.sleep|postDelayed|setTimeout|GlobalScope)\b`, `raw-literal-or-import`: `\b(?:hardcoded|magic\s+(?:number|string)|use\s+constant|banned\s+import|forbidden\s+import)\b/i`), deduplicates by `pr + path + patternKind`, sanitizes with `sanitizeUntrustedText(..., 200)`, sets `untrusted: true`, and slices to `5`.
- Add `selectGraduationReadyRules(activeRules)` returning active rules where `!r.inShadow && (r.confirmedCatches ?? 0) >= 2` and `(r.triggers + " " + r.check)` contains a backticked identifier/path or file glob (`/`[^`]+`|\*\*/`).
- Add `activeRulesReadyForGraduation`, `mechanicalCandidates`, `summary.graduationReadyRuleCount`, and `summary.mechanicalCandidateCount` to `minePrEvidence`, and append summary lines in `formatEvidenceSummary`.

- [ ] **Step 4: Run `scripts/mine-pr-evidence.test.mjs` to verify all tests pass**

Run: `node --test scripts/mine-pr-evidence.test.mjs`
Expected: PASS (all existing and new miner tests green).

- [ ] **Step 5: Commit Task 3**

```bash
git add skills/infra-review/scripts/mine-pr-evidence.mjs scripts/mine-pr-evidence.test.mjs
git commit -m "feat(infra-review): mine mechanical check graduation candidates and shadow state"
```

---

### Task 4: Upgrade `infra-review` Gate 5 to `GRADUATE_TO_CHECK`, update docs & version manifests, and run full verification

**Files:**
- Modify: `skills/infra-review/references/rule-miner.md:95-190`
- Modify: `skills/infra-review/SKILL.md:85-165`
- Modify: `docs/reference/application-checks.md:195-225`
- Modify: `CHANGELOG.md:1-20`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`

**Interfaces:**
- Consumes: `activeRulesReadyForGraduation`, `mechanicalCandidates`, and `inShadow` from `skills/infra-review/scripts/mine-pr-evidence.mjs`, plus `scripts/scan-slop-escapes.mjs`
- Produces:
  - Updated Gate 5 (`GRADUATE_TO_CHECK: automatable-mechanically`) and 5-part check graduation spec in `skills/infra-review/references/rule-miner.md` and `skills/infra-review/SKILL.md`
  - Updated `## Rule/check map` in `docs/reference/application-checks.md`
  - `0.5.31` release metadata across all 6 manifests + `CHANGELOG.md` entry

- [ ] **Step 1: Update `skills/infra-review/references/rule-miner.md` and `skills/infra-review/SKILL.md`**

- In `skills/infra-review/references/rule-miner.md`:
  - Replace Gate 5's discard outcome (`REJECT: automatable-mechanically`) with **`GRADUATE_TO_CHECK: automatable-mechanically`**.
  - Specify the 5-part **Mechanical check graduation spec**:
    1. **Target check path & write scope:** name the exact repo check script (`scripts/ci/...`, `scripts/check.mjs`, or a zero-dependency stdlib script wired into the repo's existing check command in `AGENTS.md`). Respect `### Risky areas`: never edit CI workflow YAML (`.github/workflows/**`) or global startup rules without explicit owner plan approval.
    2. **Agent-teaching error message:** every failure output must print `file:line`, the violated invariant, and `Fix: <exact replacement API or structural pattern>`.
    3. **Historical failure + clean control proof:** prove the check fails (`exit 1` under `--strict`) on `>= 1` real historical fault diff from the mined evidence and passes (`exit 0`) on current `HEAD`.
    4. **Phase 1 (Week N — 1-week shadow rollout):** run the new check in shadow/advisory mode (`exit 0` or review-packet advisory) for 1 week; keep the prose checklist row in `## Active rules` and append `(shadow: <script-path>)` to its `Check` column so `mine-pr-evidence.mjs` marks `inShadow: true`.
    5. **Phase 2 (Week N+1 — strict promotion & retirement):** after 1 week with `0` false positives, enable `--strict` (`exit 1` on uncited violations) in the repo's check command and move the prose row to `## Retired or automated rules` with reason `automated in <script-path>`.
  - Add `activeRulesReadyForGraduation` (`confirmedCatches >= 2` and `!inShadow`) to the Section 3 maintenance pass so proven prose rules graduate into scripts.
- In `skills/infra-review/SKILL.md`:
  - Update Section 4 (`Mine candidate review rules`) and Section 5 (`Plan the changes`) so `Project PR` includes `GRADUATE_TO_CHECK` check scripts + `(shadow: <path>)` checklist tags alongside checklist maintenance, keeping `core.mdc` untouched (`+0` startup bytes). Ensure any repo-root script reference uses `node <dev-loop-checkout>/scripts/scan-slop-escapes.mjs` so `SKILL_LINK_RE` passes.

- [ ] **Step 2: Update `docs/reference/application-checks.md`, `CHANGELOG.md`, and all 6 manifests (`0.5.30` -> `0.5.31`)**

- In `docs/reference/application-checks.md` (`## Rule/check map`):
  - Update the `skills/dev-loop/references/review-panel.md` row to include `slopEscapes` shadow-mode integration.
  - Update the `skills/infra-review/references/rule-miner.md` row to note `GRADUATE_TO_CHECK` and `(shadow: ...)` 2-phase retirement.
  - Add a row for `skills/dev-loop/scripts/scan-slop-escapes.mjs` / `scripts/scan-slop-escapes.mjs` -> `scripts/scan-slop-escapes.test.mjs`.
- Add a `## 0.5.31 — 2026-12-10` entry to `CHANGELOG.md` naming what changed, the evidence (`poteto` / SpaceXSI structural invariant analysis + `M1` unit/contract/application checks), and next week's check (`slopEscapes` shadow false-positive count across Step-5 review packets and `GRADUATE_TO_CHECK` candidates in `infra-review`).
- Bump `"version"` from `"0.5.30"` to `"0.5.31"` in `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, and `package.json`.

- [ ] **Step 3: Run `node scripts/check.mjs` and the full `node --test` suite**

Run: `node scripts/check.mjs && node --test scripts/*.test.mjs`
Expected: PASS (`check: ok`, `+0` startup byte growth on `core.mdc`, all test suites green).

- [ ] **Step 4: Run `writing-skills` pressure check and temporary-home Copilot install smoke test**

- Invoke `skill: "writing-skills"` and dispatch a fresh `general-purpose` subagent given `skills/infra-review/SKILL.md`, `skills/infra-review/references/rule-miner.md`, and a synthetic `mine-pr-evidence.mjs` output containing both a mechanical `@Suppress` / `runBlocking` candidate and an active rule with `confirmedCatches: 3`; confirm the subagent produces `GRADUATE_TO_CHECK: automatable-mechanically` with all 5 graduation spec fields, keeps `(shadow: <path>)` in `## Active rules` for Week N, and refuses to edit `.github/workflows/**` without owner approval.
- Run a temporary-home smoke test (`mktemp -d` `HOME` / Copilot config dir, install current checkout plugin, verify `copilot instruction list` and `copilot skill list`, and clean up the temporary directory).

- [ ] **Step 5: Commit Task 4**

```bash
git add skills/infra-review/references/rule-miner.md skills/infra-review/SKILL.md docs/reference/application-checks.md CHANGELOG.md plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json package.json
git commit -m "feat(infra-review): graduate mechanical rules to checks and bump to 0.5.31"
```

## Conclusion
This plan keeps Milestone `M1` self-contained at ~225 production lines with `+0` startup bytes and `0` edits to `com.github.copilot/rules/core.mdc`. Because `M1` touches no `Risky areas` and has 4 tasks (`<= 6`), `Core Rule 6` and `Core Rule 7` apply: no plan-approval stop is required, and execution proceeds natively via `executing-plans` and `test-driven-development` alongside coordinated child sessions for `M2` and `M5`. The main implementation risk is false positives on legitimate framework workarounds or documentation files, which Tasks 1 and 2 mitigate through scannable-code filtering, `citedExternalRef` classification, and shadow-mode rollout.
