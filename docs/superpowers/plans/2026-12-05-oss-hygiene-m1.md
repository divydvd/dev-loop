# Open-Source Hygiene and Leak Cleanup (M1, `0.5.26`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `3` tasks `<= 6`, `0` risky areas) to implement this plan task-by-task in the current worktree (`divydvd-open-source-community-launch`). Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
`divydvd/dev-loop` needs open-source license clarity, community health files, Git ignore rules, and removal of internal artifacts before public launch. This plan implements Milestone 1 (`0.5.26`) across three test-driven tasks (`~25` production lines, `0` changes to `com.github.copilot/rules/core.mdc`). Every existing check in `scripts/check.mjs` and `.github/workflows/check.yml` stays green, and strict offline validators pass across Copilot, Claude Code, and Gemini CLI.

**Goal:** Ship MIT licensing, `.gitignore`, community health files, GitHub issue/PR templates, five-manifest `"license": "MIT"` parity, and internal leak cleanup for `divydvd/dev-loop` (`0.5.26`).

**Architecture:** Extend `checkManifest()` in `scripts/check.mjs` to enforce `license` parity across `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.codex-plugin/plugin.json` (when present), and `gemini-extension.json` whenever any manifest declares `license`. Add root open-source community files (`LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/*`, `.github/PULL_REQUEST_TEMPLATE.md`), untrack `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md`, remove the stale private-repo bullet in `README.md`, and pin all invariants in `scripts/portability-contract.test.mjs`.

**Tech Stack:** Node.js ESM (`node:test`, `node:assert/strict`, zero npm dependencies), GitHub YAML Issue Forms, Markdown (ASD-STE100), Git.

**Spec:** `docs/superpowers/specs/2026-12-05-oss-community-launch-m1-design.md`

---

## Acceptance Record (`dev-loop` Step 2)

- **Goal:** Prepare `divydvd/dev-loop` for public open-source contributors in Milestone 1 (`0.5.26`) with MIT legal clarity, community templates, manifest license checks, and zero tracked `.superpowers/` leaks.
- **Done when:**
  - [ ] `LICENSE` (MIT, `Copyright (c) 2026 Divy Dwivedi`), `.gitignore` (`.DS_Store`, `node_modules/`, `.superpowers/`, `.env*`, `*.log`), `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml` (`github: [divydvd]`), `.github/ISSUE_TEMPLATE/{bug_report.yml,feature_request.yml,config.yml}`, and `.github/PULL_REQUEST_TEMPLATE.md` exist and pass `T-OSS-M1-2`.
  - [ ] `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` is untracked (`git ls-files .superpowers` is empty while `docs/superpowers/` remains unignored), and `- This repo is private. The Copilot cloud agent may not be able to read it.` is removed from `README.md` (`T-OSS-M1-3`).
  - [ ] All five host manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`) declare `"license": "MIT"` at version `0.5.26`, `scripts/check.mjs` enforces `license` parity (`T-OSS-M1-1`), and `CHANGELOG.md` documents `0.5.26` with evidence and check steps.
  - [ ] `com.github.copilot/rules/core.mdc` and `dev-loop-context.md` have `0` changed lines, `node scripts/check.mjs` and all `13` `.github/workflows/check.yml` test steps pass at `HEAD`, offline host CLI validation (`copilot`, `claude`, `gemini`) passes, and Step-5 independent review covers the final diff.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at final `HEAD`
  - `env -u NODE_TEST_CONTEXT node --test scripts/device-handoff.test.mjs scripts/branch-maintenance.test.mjs scripts/independent-review.test.mjs scripts/prepare-review-panel.test.mjs scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs scripts/collect-metrics.test.mjs scripts/mine-pr-evidence.test.mjs scripts/run-benchmark.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs && env -u NODE_TEST_CONTEXT node --test tools/work-ledger/*.test.mjs` -> all `13` CI test steps pass at final `HEAD`
  - Isolated temporary-home host validation (`COPILOT_HOME` `copilot instruction list` + `copilot skill list`, `claude plugin validate --strict --json`, and `gemini extensions validate`) -> exit `0` at final `HEAD`
  - No device test: `divydvd/dev-loop` has no app (`AGENTS.md` `### Device test: Not needed`).
- **Test matrix:** Saved below in `### Compact test matrix` before implementation (`skills/dev-loop/references/testing.md`).
- **Regression selection:** Permanent baseline in `.github/workflows/check.yml` (`scripts/check.mjs` + `13` `node --test` steps, including `portability-contract.test.mjs`, `testing-contract.test.mjs`, `budget-mode.test.mjs`, `release.test.mjs`, and `tools/work-ledger/*.test.mjs`). No `docs/testing/regression-matrix.md` file exists in this repository; CI suites serve as the permanent inventory.
- **Size estimate:** `~25` production lines in Milestone 1 (`Task 1: ~25` lines across `scripts/check.mjs` and 5 JSON manifests; `Task 2: 0` production lines — legal/docs/templates; `Task 3: 0` production lines — doc/untrack), well under the `400`-line limit (`Core Rule 11`). Overall 3-milestone estimate: `~260` production lines split across three single-concern PRs.
- **Milestone selection:** Three single-concern PRs under `skills/dev-loop/references/milestones.md` (`M1` and `M2` independent against `main`; `M3` depends on `M1` and `M2` so `README.md` on `main` never advertises missing files or `npx` commands).
- **Out of scope (for M1):** `package.json`, `scripts/init-project.mjs`, and `tools/work-ledger/` updates (`M2`); `README.md` conversion rewrite, `docs/reference/application-checks.md`, `docs/assets/demo.tape`, and `Show HN` kit (`M3`); any edit to `com.github.copilot/rules/core.mdc`.
- **Risky area:** none (`com.github.copilot/rules/core.mdc`, approval points, and finish rules are untouched).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit or at a tested ancestor commit when no later commit changes that flow (uploaded or kept local outside the repo with its unuploaded reason in `## Screenshots`), unless that video check is explicitly waived by a direct typed owner chat message. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, no device for an unwaived device check, or a product decision. Normally, stop and report with the evidence. For an approved multi-milestone assignment, use `references/milestones.md`: defer the blocked milestone and its actual dependents, then continue only eligible independent work. During confirmed active absence mode, also apply the absence reference. Stop when no eligible work remains. Global safety stops and three failed fixes still require a stop.

### Milestone record (`skills/dev-loop/references/milestones.md`)

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M1` | MIT `LICENSE`, `.gitignore`, community health & issue/PR templates, untracked `.superpowers/`, private-repo line removed, `"license": "MIT"` in all 5 manifests (`0.5.26`) | `T1`–`T4`, `node scripts/check.mjs`, all `13` CI suites, isolated host CLI validation | none (`0` runtime or contract prerequisites on `main`) | `divydvd-open-source-community-launch` -> `main` (independent hygiene scope) | `npx` setup/metrics CLI (`M2`) and concise conversion `README.md` + launch kit (`M3`) remain in later PRs | verified | `3342866` | open PR against `main`, then present `M2` design gate |
| `M2` | Zero-dependency `scripts/init-project.mjs` (`--host copilot\|claude\|gemini`), root `package.json` (`npx` `init` + `metrics`), and `tools/work-ledger/` boundary clarity | `init-project.test.mjs`, `npx` smoke check, `tools/work-ledger/package.test.mjs`, `node scripts/check.mjs`, all CI suites | runtime-independent of `M1` on `main`; requires `M2` design approval (`Core Rule 5`) before coding | child worktree session -> `main` (merges `main` if `M1` lands first to avoid `CHANGELOG.md` / manifest version conflict) | Concise `README.md`, extracted `docs/reference/application-checks.md`, `demo.tape`, and `Show HN` kit remain in `M3` | planned | none | not published; present `M2` design gate after `M1` PR opens |
| `M3` | `docs/reference/application-checks.md` extraction, `< 180`-line conversion `README.md` with Mermaid flow + Sponsors, `docs/assets/demo.tape`, and `gh repo edit` + `Show HN` kit | `node scripts/check.mjs`, updated/preserved `testing-contract.test.mjs`, `budget-mode.test.mjs`, `portability-contract.test.mjs`, all CI suites | depends on `M1` (`LICENSE`, `FUNDING.yml`) and `M2` (`npx github:divydvd/dev-loop init` / `metrics` CLI) so `README.md` never advertises missing files or commands | child worktree session -> `main` after `M1`+`M2` merge (or stacked on `M2` before merge) | Live GitHub repo topic edits require owner confirmation | planned | none | not published; starts after `M1` and `M2` |

- Overall assignment: incomplete (`M1` in progress; `M2` and `M3` planned; final integrated check runs `check.mjs` + all CI suites + `npx` quickstart check once `M1`–`M3` integrate).

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Five-manifest `"license": "MIT"` parity (`0.5.26`), `checkRepo` drift/blank/whitespace/non-string/root-marketplace rejection, and backward compatibility with minimal fixtures omitting `license` | yes | `withFixtureRepo` permutations + real repo manifests + `CHANGELOG.md` | Rejects blank/whitespace-padded/non-string `plugin.license`, rejects root-level `marketplace.json` `license`, rejects drifted/missing child manifest `license` when `plugin.license` is set, rejects child-only `license` when `plugin.license` is omitted, keeps minimal fixtures green, and verifies real repo `0.5.26` `"MIT"` parity | automated | `scripts/portability-contract.test.mjs` (`T-OSS-M1-1`), `scripts/release.test.mjs` | passed | `node scripts/check.mjs` (`0` faults) + `portability-contract.test.mjs` & `release.test.mjs` (`22/22` pass) | `c5de1eb` + `3342866` |
| T2 | Community health files (`LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/*`, `.github/PULL_REQUEST_TEMPLATE.md`), `.gitignore` path boundary, and zero local user-path leaks | yes | Real repo root files + `git check-ignore` probes (`nested/.env.production` included) | MIT `LICENSE` names `Divy Dwivedi`; `.gitignore` matches `.DS_Store`, `node_modules/`, `.superpowers/`, `.env*`, `*.log` while leaving `docs/superpowers/` and `.github/` unignored; YAML issue forms & PR template have required fields, valid repo references, and zero local OS-username path leaks | automated | `scripts/portability-contract.test.mjs` (`T-OSS-M1-2`) | passed | `portability-contract.test.mjs` (`T-OSS-M1-2` pass, `15/15` suite pass) | `289c399` + `3342866` |
| T3 | Internal leak removal (`git rm --cached` on `.superpowers/...` and deletion of `README.md` private-repo claim) without breaking `README.md` anchors | yes | `git ls-files .superpowers` + `README.md` content + existing contract suites | `git ls-files .superpowers` returns empty; `README.md` omits `This repo is private` while passing `testing-contract.test.mjs`, `budget-mode.test.mjs`, and `portability-contract.test.mjs` | automated | `scripts/portability-contract.test.mjs` (`T-OSS-M1-3`), `scripts/testing-contract.test.mjs`, `scripts/budget-mode.test.mjs` | passed | `161/161` `scripts/*.test.mjs` + `261/262` (`1` skipped) `tools/work-ledger/*.test.mjs` pass | `d4da554` + `3342866` |
| T4 | Strict host CLI validation + startup byte ceiling (`core.mdc` `0` diff) | yes | Isolated `COPILOT_HOME`, `CLAUDE_CONFIG_DIR`, and `GEMINI_CLI_HOME` against repo root | `copilot instruction list` & `copilot skill list`, `claude plugin validate --strict --json .`, and `gemini extensions validate .` exit `0`; `core.mdc` and `dev-loop-context.md` have `0` diff lines | automated + CLI smoke | `scripts/portability-contract.test.mjs` (`T-M2-2`, `T-M3-2`) + isolated CLI smoke | passed | Isolated `COPILOT_HOME` (`dev-loop v0.5.26`), `claude plugin validate --strict --json .` (`0` errors, `0` warnings), `gemini extensions validate .` (`valid`), `core.mdc` `0` diff | `d4da554` + `3342866` |

- Category assessment: `boundaries and invalid input` (non-string/blank/whitespace/root-marketplace/one-sided `license`, `.gitignore` path anchoring vs `docs/superpowers/`) -> `T1`, `T2`, `T3`; `existing consumers` (`check.mjs` fixture callers, Copilot/Claude/Gemini strict CLI validators, `README.md` test parsers, `release.mjs`) -> `T1`–`T4`; `permissions and state changes` (`git ls-files` index vs `.gitignore` local state, `SECURITY.md` private advisory reporting) -> `T2`, `T3`; `concurrency and retries`, `partial failure and recovery`, `UI, accessibility, and device`, `migration and compatibility`, `performance` -> excluded because Milestone 1 adds static OSS metadata/templates and constant-time JSON property checks with no UI, concurrent I/O, or runtime state migration.
- Owner waivers: none
- Required blockers: none
- Optional limits: none
- Reassessment: reassessed after Tasks 1–3 (`d4da554`), Step-5 `panel` + `skeptic-judge` review fixes (`3342866`), and clean `single` follow-up review (`3342866`); all `4` required cases (`T1`–`T4`) pass.

---

## Global Constraints

- Do **not** edit `com.github.copilot/rules/core.mdc` or `dev-loop-context.md` (`0` diff lines; `+0` startup bytes).
- Keep all `13` test steps in `.github/workflows/check.yml` and `node scripts/check.mjs` passing at `HEAD`.
- Strip `NODE_TEST_CONTEXT` and `GIT_*` environment variables when spawning `git` or child processes inside `node:test` (`sanitizedEnv` in `scripts/portability-contract.test.mjs`).
- Place `"license": "MIT"` on `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json`, `.github/plugin/marketplace.json` `plugins[0]`, and `.claude-plugin/marketplace.json` `plugins[0]` (do **not** place `license` at top-level `marketplace.json` root so `claude plugin validate --strict` stays clean).
- Bump all `5` manifests in lockstep to `0.5.26` and add `## 0.5.26 (2026-12-05)` to `CHANGELOG.md` (`What`, `Why`, `Check`).
- Write at least `80%` of new prose in ASD-STE100 Simplified Technical English (`<= 20` words per instruction, `<= 25` words per description, active voice, simple tenses, max 3-word noun clusters).

## Review Focus

1. **Unanchored `.gitignore` rule ignoring `docs/superpowers/plans/` or `docs/superpowers/specs/`:** Use `/.superpowers/` (anchored to repository root) instead of `*superpowers*`, and assert via `git check-ignore` that `.superpowers/sdd/probe/progress.md` is ignored while `docs/superpowers/plans/probe.md` is not ignored (pinned in Task 2).
2. **Breaking minimal `withFixtureRepo` tests that omit `license` in `plugin.json`:** Validate `license` in `scripts/check.mjs` when `plugin.license !== undefined` or when a child manifest/marketplace entry sets `license`, so minimal fixtures without `license` continue to pass while partial or drifted `license` values fail (pinned in Task 1).
3. **Strict Claude/Gemini CLI manifest schema rejection:** Keep `"license": "MIT"` inside `plugins[0]` for marketplace manifests (never at the marketplace root object) and verify with `claude plugin validate --strict --json` and `gemini extensions validate` (pinned in Task 1).
4. **Malformed GitHub YAML Issue Forms silently falling back to blank issues:** Assert in `T-OSS-M1-2` that `bug_report.yml` and `feature_request.yml` define `name`, `description`, `title`, and non-empty `body` input blocks with unique `id` and `attributes.label` fields, and `config.yml` defines `blank_issues_enabled` (pinned in Task 2).
5. **Tracked `.superpowers/` file lingering in the Git index after `.gitignore` is added:** Adding `.superpowers/` to `.gitignore` alone does not untrack already-indexed files; run `git rm --cached .superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` and assert `git ls-files .superpowers` outputs `""` (pinned in Task 3).

---

## File Structure

- **Create:**
  - `LICENSE` — MIT license (`Copyright (c) 2026 Divy Dwivedi`)
  - `.gitignore` — root ignore rules (`.DS_Store`, `node_modules/`, `/.superpowers/`, `.env*`, `*.log`)
  - `CONTRIBUTING.md` — ASD-STE100 contributor workflow, validation commands, size limits, and `CHANGELOG.md` rules
  - `SECURITY.md` — supported versions, GitHub private vulnerability reporting URL, and instruction-vs-runtime guard boundary
  - `.github/FUNDING.yml` — `github: [divydvd]`
  - `.github/ISSUE_TEMPLATE/bug_report.yml` — structured GitHub YAML bug report form
  - `.github/ISSUE_TEMPLATE/feature_request.yml` — structured GitHub YAML feature request form
  - `.github/ISSUE_TEMPLATE/config.yml` — issue chooser configuration
  - `.github/PULL_REQUEST_TEMPLATE.md` — concise external-contributor PR template referencing `skills/dev-loop/assets/pr-body.md` for `dev-loop` sessions
- **Modify:**
  - `scripts/check.mjs:170-255` — enforce `license` validation and cross-manifest parity in `checkManifest()`
  - `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json` — add `"license": "MIT"` and bump version to `0.5.26`
  - `README.md:635-639` — delete `- This repo is private. The Copilot cloud agent may not be able to read it.`
  - `CHANGELOG.md:1-10` — add `## 0.5.26 (2026-12-05)` entry with `What`, `Why`, and `Check`
  - `scripts/portability-contract.test.mjs:1640-1665` — add `T-OSS-M1-1`, `T-OSS-M1-2`, and `T-OSS-M1-3`
- **Delete from Git index (`git rm --cached`):**
  - `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md`

---

### Task 1: Manifest `license` Parity Check, `0.5.26` Manifests, and `CHANGELOG.md`

**Files:**
- Modify: `scripts/check.mjs:170-255`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`
- Modify: `CHANGELOG.md:1-10`
- Test: `scripts/portability-contract.test.mjs`

**Interfaces:**
- Consumes: `checkRepo(repoRoot)` exported from `scripts/check.mjs`
- Produces: `checkManifest()` `license` parity enforcement across all 5 manifests (plus optional `.codex-plugin/plugin.json`) and version `0.5.26` with `"license": "MIT"`

- [x] **Step 1: Write failing test `T-OSS-M1-1` in `scripts/portability-contract.test.mjs`**

Add `T-OSS-M1-1` asserting:
1. In `withFixtureRepo`, setting `plugin.license = ""` or `plugin.license = 123` produces a `plugin.json` `license` fault in `checkRepo(dir)`.
2. Setting `plugin.license = "MIT"` causes `checkRepo(dir)` to fault when `.github/plugin/marketplace.json` `plugins[0]`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `gemini-extension.json`, or `.claude-plugin/marketplace.json` `plugins[0]` omits `license` or sets `"Apache-2.0"`, and passes (`[]`) when all present manifests set `"license": "MIT"`.
3. Setting `"license": "MIT"` on a child manifest while `plugin.json` omits `license` produces a `license` fault.
4. Real repository `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json`, `.github/plugin/marketplace.json` (`plugins[0]`), and `.claude-plugin/marketplace.json` (`plugins[0]`) all equal `"MIT"` at version `"0.5.26"`, and `CHANGELOG.md` has `## 0.5.26`.

- [x] **Step 2: Run test to verify it fails**

Run: `env -u NODE_TEST_CONTEXT node --test --test-name-pattern="T-OSS-M1-1" scripts/portability-contract.test.mjs`
Expected: FAIL (`checkRepo` returns `[]` on blank/drifted `license` and real repo manifests lack `"license": "MIT"` / `"0.5.26"`).

- [x] **Step 3: Implement `license` parity in `scripts/check.mjs` and update manifests + `CHANGELOG.md` to `0.5.26`**

In `scripts/check.mjs` `checkManifest()`:
- Validate `plugin.license` when `plugin.license !== undefined`: require `typeof plugin.license === "string" && plugin.license.trim().length > 0`.
- Helper `checkChildLicense(targetPath, childObj)`: if `hasPluginLicense`, require `childObj.license === plugin.license`; else if `childObj.license !== undefined`, emit fault (`license "${childObj.license}" is set while plugin.json has no license`). Apply to `entry` in `.github/plugin/marketplace.json`, each present `host` manifest (`.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `gemini-extension.json`), and `claudeEntry` in `.claude-plugin/marketplace.json`.
- Update all 5 manifests to `"version": "0.5.26"` and `"license": "MIT"`, and add `## 0.5.26 (2026-12-05)` to `CHANGELOG.md`.

- [x] **Step 4: Run tests to verify they pass**

Run: `node scripts/check.mjs && env -u NODE_TEST_CONTEXT node --test scripts/portability-contract.test.mjs scripts/release.test.mjs`
Expected: PASS (`check: no faults` and all tests in both suites pass).

- [x] **Step 5: Commit Task 1**

```bash
git add docs/superpowers/specs/2026-12-05-oss-community-launch-m1-design.md docs/superpowers/plans/2026-12-05-oss-hygiene-m1.md scripts/check.mjs scripts/portability-contract.test.mjs plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json CHANGELOG.md
git commit -m "feat(check): enforce manifest MIT license parity and bump to 0.5.26"
```

---

### Task 2: Open-Source Legal, Community Health, and GitHub Template Files

**Files:**
- Create: `LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/bug_report.yml`, `.github/ISSUE_TEMPLATE/feature_request.yml`, `.github/ISSUE_TEMPLATE/config.yml`, `.github/PULL_REQUEST_TEMPLATE.md`
- Test: `scripts/portability-contract.test.mjs`

**Interfaces:**
- Consumes: `sanitizedEnv()` in `scripts/portability-contract.test.mjs`
- Produces: root `LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/*`, and `.github/PULL_REQUEST_TEMPLATE.md`

- [x] **Step 1: Write failing test `T-OSS-M1-2` in `scripts/portability-contract.test.mjs`**

Add `T-OSS-M1-2` asserting:
1. `LICENSE` contains `MIT License` and `Copyright (c) 2026 Divy Dwivedi`.
2. `.gitignore` exists, and `git check-ignore` (via `sanitizedEnv()`) ignores `.DS_Store`, `node_modules/pkg/index.js`, `.superpowers/sdd/plan/progress.md`, `.env`, `.env.local`, and `debug.log`, while **not** ignoring `docs/superpowers/plans/example.md`, `.github/workflows/check.yml`, or `plugin.json`.
3. `CONTRIBUTING.md` mentions `node scripts/check.mjs`, `CHANGELOG.md`, `400`, and `com.github.copilot/rules/core.mdc`; `SECURITY.md` mentions `https://github.com/divydvd/dev-loop/security/advisories/new` and explains that Markdown rules are instructions rather than runtime sandboxes.
4. `.github/FUNDING.yml` contains `github: [divydvd]`.
5. `.github/ISSUE_TEMPLATE/bug_report.yml` and `feature_request.yml` have `name:`, `description:`, `title:`, `body:`, and input `id:`/`label:` entries; `.github/ISSUE_TEMPLATE/config.yml` sets `blank_issues_enabled:`; `.github/PULL_REQUEST_TEMPLATE.md` references `node scripts/check.mjs`, `CHANGELOG.md`, and `skills/dev-loop/assets/pr-body.md`.

- [x] **Step 2: Run test to verify it fails**

Run: `env -u NODE_TEST_CONTEXT node --test --test-name-pattern="T-OSS-M1-2" scripts/portability-contract.test.mjs`
Expected: FAIL (`ENOENT: no such file or directory, open '.../LICENSE'`).

- [x] **Step 3: Create `LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/*`, and `.github/PULL_REQUEST_TEMPLATE.md`**

Create each file in ASD-STE100 prose:
- `LICENSE`: standard MIT license text with `Copyright (c) 2026 Divy Dwivedi`.
- `.gitignore`: `.DS_Store`, `node_modules/`, `/.superpowers/`, `.env*`, `*.log`.
- `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/{bug_report.yml,feature_request.yml,config.yml}`, and `.github/PULL_REQUEST_TEMPLATE.md`.

- [x] **Step 4: Run test to verify it passes**

Run: `env -u NODE_TEST_CONTEXT node --test --test-name-pattern="T-OSS-M1-2" scripts/portability-contract.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit Task 2**

```bash
git add LICENSE .gitignore CONTRIBUTING.md SECURITY.md .github/FUNDING.yml .github/ISSUE_TEMPLATE/bug_report.yml .github/ISSUE_TEMPLATE/feature_request.yml .github/ISSUE_TEMPLATE/config.yml .github/PULL_REQUEST_TEMPLATE.md scripts/portability-contract.test.mjs
git commit -m "docs(oss): add MIT license, gitignore, community guides, and GitHub templates"
```

---

### Task 3: Internal Leak Cleanup (`git rm --cached` `.superpowers/` and `README.md` Private Line)

**Files:**
- Delete from Git index: `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md`
- Modify: `README.md:635-639`
- Modify: `docs/superpowers/plans/2026-12-05-oss-hygiene-m1.md` (update test matrix & execution ledger)
- Test: `scripts/portability-contract.test.mjs`

**Interfaces:**
- Consumes: `.gitignore` from Task 2 (`/.superpowers/`)
- Produces: zero tracked files under `.superpowers/` and `README.md` without the stale private-repo claim

- [x] **Step 1: Write failing test `T-OSS-M1-3` in `scripts/portability-contract.test.mjs`**

Add `T-OSS-M1-3` asserting:
1. `spawnSync("git", ["ls-files", ".superpowers"], { cwd: REPO_ROOT, env: sanitizedEnv(), encoding: "utf8" }).stdout.trim()` equals `""`.
2. `README.md` does not match `/This repo is private/i`.

- [x] **Step 2: Run test to verify it fails**

Run: `env -u NODE_TEST_CONTEXT node --test --test-name-pattern="T-OSS-M1-3" scripts/portability-contract.test.mjs`
Expected: FAIL (`git ls-files .superpowers` lists `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` and `README.md` matches `This repo is private`).

- [x] **Step 3: Untrack `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` and remove line 639 from `README.md`**

Run `git rm --cached .superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` and delete `- This repo is private. The Copilot cloud agent may not be able to read it.` from `README.md`.

- [x] **Step 4: Run full validation suite and isolated host CLI smoke checks**

Run:
1. `node scripts/check.mjs`
2. `env -u NODE_TEST_CONTEXT node --test scripts/device-handoff.test.mjs scripts/branch-maintenance.test.mjs scripts/independent-review.test.mjs scripts/prepare-review-panel.test.mjs scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs scripts/collect-metrics.test.mjs scripts/mine-pr-evidence.test.mjs scripts/run-benchmark.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs && env -u NODE_TEST_CONTEXT node --test tools/work-ledger/*.test.mjs`
3. Isolated `COPILOT_HOME` (`copilot instruction list`, `copilot skill list`), `claude plugin validate --strict --json .`, and `gemini extensions validate .`
Expected: all pass (`0` faults, `0` failed tests, `0` diff lines on `com.github.copilot/rules/core.mdc`).

- [x] **Step 5: Commit Task 3**

```bash
git add README.md scripts/portability-contract.test.mjs docs/superpowers/plans/2026-12-05-oss-hygiene-m1.md
git commit -m "chore(oss): untrack .superpowers ledger and remove stale private-repo note"
```

---

## Execution Ledger
- `2026-12-05`: Owner approved 3-milestone delivery plan and Milestone 1 design (`Approve as proposed (recommended)`). Spec saved to `docs/superpowers/specs/2026-12-05-oss-community-launch-m1-design.md`. Plan and pre-implementation test matrix saved here before code edits. Executing inline via `executing-plans` (`Core Rule 7`: `3 <= 6` tasks, `0` risky areas).
- `2026-12-05`: Task 1 complete (`d8f72d9..c5de1eb`): added `T-OSS-M1-1`, enforced cross-manifest `license` validation and parity in `scripts/check.mjs`, bumped all 5 manifests to `0.5.26` with `"license": "MIT"`, and added `CHANGELOG.md` `0.5.26` entry (`20/20` tests pass in `portability-contract.test.mjs` + `release.test.mjs`).
- `2026-12-05`: Task 2 complete (`c5de1eb..289c399`): added `T-OSS-M1-2` and created `LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/{bug_report.yml,feature_request.yml,config.yml}`, and `.github/PULL_REQUEST_TEMPLATE.md` (`check: no faults`, `T-OSS-M1-2` pass).
- `2026-12-05`: Task 3 complete (`289c399..d4da554`): added `T-OSS-M1-3`, untracked `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` via `git rm --cached`, removed stale private-repo bullet from `README.md`, and verified `node scripts/check.mjs` (`0` faults), `161/161` `scripts/*.test.mjs`, `261/262` (`1` skipped) `tools/work-ledger/*.test.mjs`, and isolated `copilot` / `claude --strict` / `gemini` CLI checks.
- `2026-12-05`: Step-5 `panel` review (`arch-correctness`, `concurrency-state`, `security-privacy` -> `skeptic-judge`) at `d4da554`:
  - `Final: fixed SJ-1` (`d4da554..3342866`): rejected whitespace-padded `plugin.license` (`" MIT "`) and root-level `marketplace.json` `license` keys in `scripts/check.mjs`, and expanded `T-OSS-M1-1` & `T-OSS-M1-2` (`nested/.env.production` + local path leak checks across all 11 Milestone 1 files) via RED->GREEN (`161/161` pass).
  - `Final: fixed SJ-2`: updated `Milestone record`, `Compact test matrix` (`T1`–`T4`), and task checkboxes with verified commit identities and evidence.
  - `Final: minor (deferred): SJ-3` — `CONTRIBUTING.md:20-26` could annotate `.github/plugin/marketplace.json` and `.claude-plugin/marketplace.json` bullets to note `metadata.version` + `plugins[0].license` rather than root-level `license` (now caught immediately by `scripts/check.mjs`).
  - `Final: Ruling`: `README.md:574` two-manifest phrasing (`arch-correctness` `declinedToJudge`) — Milestone 3 owns the `README.md` conversion rewrite and reference extraction, so keeping `README.md` untouched beyond line-639 deletion preserves clean M1/M3 PR boundaries while `check.mjs` enforces all five manifests — cost if wrong: temporary `README.md` lag until M3 merges.
  - `Final: Ruling`: `concurrency-state F-1` cascading child-drift suppression when `plugin.json` `license` is malformed — `check.mjs` already faults `plugin.json` directly on blank, whitespace-padded, or non-string `license`, avoiding duplicate child-drift noise — cost if wrong: a second fault appears if a child manifest also drifted.
  - `Final: Ruling`: `security-privacy F-1` historical local path strings in six older `docs/superpowers/plans/2026-10..11-*.md` files — core rules forbid unrelated edits outside approved Milestone 1 scope, and archived plan logs hold no secrets or tokens — cost if wrong: archived local path strings remain visible unless scrubbed in a dedicated cleanup.
  - `Final: Ruling`: `security-privacy F-2` `checkExistingFileInsideDir` on pre-existing `plugin.json`, `.github/plugin/marketplace.json`, and `CHANGELOG.md` reads — those lines predate Milestone 1 and were untouched — cost if wrong: symlink-escape behavior on those three root reads stays unchanged from `main`.
  - Follow-up `single-reviewer` (`d4da554..3342866`): `verdict: clean`, `0` findings, `0` missing test cases.


