# Milestone 3: Concise Conversion README, Extracted Reference Docs, and Launch Kit (`0.5.28`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `2` tasks `<= 6`, non-risky) to implement this plan task-by-task in the current worktree (`divydvd-oss-readme-launch-kit-m3`). Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract

`README.md` currently exceeds `630` lines because internal application-check matrices and rule maps share the same file as external onboarding docs. This plan implements Milestone 3 (`0.5.28`) across `2` TDD tasks (`~25` production lines, `0` changes to `com.github.copilot/rules/core.mdc` or `dev-loop-context.md`): extracting all internal verification sections into `docs/reference/application-checks.md` with `../../` relative links, rewriting `README.md` (`< 180` lines) with a `2`-minute `npx` (`npx`, the Node package runner) quickstart and `--days <n>` metrics support, and adding `docs/assets/demo.tape` plus `docs/launch/show-hn.md`. Automated `node:test` suites, isolated `copilot` / `claude` / `gemini` CLI smoke checks, and Superpowers `writing-skills` verification prove every link, anchor, and skill reference works at `HEAD`.

**Goal:** Ship a `< 180`-line external developer `README.md`, extracted `docs/reference/application-checks.md` with zero broken test anchors, `--days <n>` support in `dev-loop metrics`, and a path-clean `vhs` + `Show HN` launch kit at version `0.5.28`.

**Architecture:** Retarget documentation-contract assertions in `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, and `scripts/portability-contract.test.mjs` to `docs/reference/application-checks.md` while adding `T-OSS-M3-1..3` checks for `README.md`, relative Markdown link resolution, and launch-kit hygiene. Add `--days <n>` rolling-window parsing in `scripts/collect-metrics.mjs` (`runMetricsCli`), update `AGENTS.md` and `skills/infra-review/SKILL.md:124`, and sync all `6` manifests plus `CHANGELOG.md` to `0.5.28`.

**Tech Stack:** Node.js `>= 20` built-in modules (`node:fs`, `node:path`, `node:url`, `node:util`, `node:test`, `node:assert/strict`), Markdown / Mermaid, Charmbracelet `vhs` tape syntax.

**Spec:** `docs/superpowers/specs/2026-12-05-oss-readme-launch-kit-m3-design.md`

---

## Acceptance record

- **Goal:** Extract internal verification matrices into `docs/reference/application-checks.md`, rewrite `README.md` (`< 180` lines) for external adopters with working `npx` `init` and `metrics --days <n>` examples, and add `docs/assets/demo.tape` + `docs/launch/show-hn.md` at version `0.5.28`.
- **Done when:**
  - [x] `docs/reference/application-checks.md` holds all extracted internal reference and application-check sections (`## Supported hosts` details, `## Executable harness benchmark`, `## Objective infra-review telemetry`, `## Mergeable milestones`, `## Rule/check map`, `## Risk-based testing`, `## Permanent project regression matrix`, `## Absence mode`, `## Budget mode`, `## Optional design review`, `## Optional Graphify support`, `## Reuse UI components`, `## Change the plugin`, `## Independent PR review`, `## Device build handoff`, `## Known limits`) with every relative Markdown link resolving on disk.
  - [x] `README.md` is `< 180` lines in ASD-STE100, includes badges, Mermaid loop diagram, `| Work-ledger source |` owner-only boundary row, `2`-minute `npx github:divydvd/dev-loop init --host copilot|claude|gemini` quickstart, `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7` usage backed by working `--days <n>` parsing in `scripts/collect-metrics.mjs`, links to `docs/reference/application-checks.md` and community docs, and a GitHub Sponsors section (`https://github.com/sponsors/divydvd`).
  - [x] `AGENTS.md` and `skills/infra-review/SKILL.md:124` point to `docs/reference/application-checks.md` (`AGENTS.md + core.mdc <= 15,000` UTF-8 bytes; `core.mdc` and `dev-loop-context.md` have `0` diff lines), `docs/assets/demo.tape` and `docs/launch/show-hn.md` exist with verified repo facts and zero local machine paths, and all `6` manifests + `CHANGELOG.md` are synced to `0.5.28`.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at final `HEAD`
  - All `14` `.github/workflows/check.yml` test suites (`scripts/*.test.mjs` and `tools/work-ledger/*.test.mjs`) -> exit `0` at final `HEAD`
  - Superpowers `writing-skills` fresh consuming-agent verification for `skills/infra-review/SKILL.md` `#rulecheck-map` link resolution -> pass
  - Isolated temporary-home CLI smoke tests (`copilot` plugin install + `copilot instruction list` + `copilot skill list`, `claude plugin validate --strict`, and `gemini extensions validate`) -> exit `0` at final `HEAD`
  - No device test: `divydvd/dev-loop` has no app (`AGENTS.md` `### Device test: Not needed`).
- **Test matrix:** Saved below in `### Compact test matrix` before implementation (`references/testing.md`).
- **Regression selection:** `scripts/check.mjs`, `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/collect-metrics.test.mjs`, `scripts/init-project.test.mjs`, `scripts/release.test.mjs`, and `tools/work-ledger/package.test.mjs`.
- **Size estimate:** `~25` changed production lines (`~18` in `scripts/collect-metrics.mjs` + `scripts/dev-loop-cli.mjs`, `1` link line in `skills/infra-review/SKILL.md`, `6` version lines across manifests; docs/tests excluded), well under `400` (`Core Rule 11`).
- **Milestone selection:** Milestone 3 (`0.5.28`) of the owner-approved 3-milestone OSS launch (`references/milestones.md`), stacked on `divydvd-milestone-2-cli-and-metrics` (`PR #59`) with `origin/divydvd-open-source-community-launch` (`PR #58`) merged cleanly (`1eb7d4a`).
- **Out of scope:** Editing `com.github.copilot/rules/core.mdc` or `dev-loop-context.md`, modifying `tools/work-ledger/`, or running `gh repo edit` mutations against GitHub before owner review.
- **Risky area:** `none` — `com.github.copilot/rules/core.mdc` and approval/finish rules are untouched (`Core Rule 6`: link plan and continue).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass and no unwaived required coverage gaps remain.
  - Blocked: 3 failed fixes, missing access, or a product decision that the repository does not answer. Stop and report with evidence.

### Milestone record

| Milestone | Useful outcome | Acceptance check | Depends on | Branch -> base | Est. prod lines | Status |
| --- | --- | --- | --- | --- | --- | --- |
| M1 (`PR #58`) | Public MIT license, repo hygiene, community templates, `check.mjs` license parity (`0.5.26`) | Merged into `M3` branch at `1eb7d4a`; `check.mjs` + `T-OSS-M1-1..3` pass | none | `divydvd-open-source-community-launch` -> `main` | `20` | ready for approval (merged into M3 branch) |
| M2 (`PR #59`) | Root `package.json`, `init` & `metrics` `npx` CLI, `tools/work-ledger/` boundary (`0.5.27`) | Base of `M3`; `check.mjs` + `init-project.test.mjs` pass | none | `divydvd-milestone-2-cli-and-metrics` -> `main` | `397` | ready for approval |
| M3 (`0.5.28`) | `< 180`-line conversion `README.md`, extracted `docs/reference/application-checks.md`, `metrics --days`, `demo.tape`, and `show-hn.md` | `check.mjs` + all `14` CI suites + CLI smoke checks + `writing-skills` + independent review pass | `M1` + `M2` | `divydvd-oss-readme-launch-kit-m3` -> `divydvd-milestone-2-cli-and-metrics` | `~25` | verified |

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Extracted `docs/reference/application-checks.md` preserves all rule-map, budget-mode, testing-contract, and portability-contract anchors with valid `../../` links and `#anchor` slugs | yes | `docs/reference/application-checks.md`, `AGENTS.md`, `CONTRIBUTING.md`, `skills/infra-review/SKILL.md` | `budget-mode.test.mjs`, `testing-contract.test.mjs`, and `portability-contract.test.mjs` (`T-M1`, `T-M5`, `T-OSS-M3-2`) pass; every relative Markdown link and `#anchor` slug across `7` docs resolves on disk; single `## Rule/check map` across `README.md` + `docs/reference/application-checks.md` | automated | `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs` | passed | `RED` (`12` failures pre-extraction) -> `GREEN` (`437/438` pass, `0` fail across all `14` suites) | `f7dc886` + `0.5.28` `HEAD` |
| T2 | Conversion `README.md` (`< 180` lines) satisfies external onboarding contract AND `tools/work-ledger/package.test.mjs` `Work-ledger source` row | yes | Root `README.md` | `< 180` lines (`114` lines), badges, Mermaid diagram, `copilot/claude plugin disable` scoping + `npx github:divydvd/dev-loop init` (`copilot\|claude\|gemini`), `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7`, `| Work-ledger source |` owner-only `@github/copilot-sdk/extension` row, `docs/reference/application-checks.md` link, and GitHub Sponsors URL (`T-OSS-M3-1` + `package.test.mjs`) | automated | `scripts/portability-contract.test.mjs`, `tools/work-ledger/package.test.mjs` | passed | `T-OSS-M3-1` + `tools/work-ledger/package.test.mjs` pass (`114 < 180` lines) | `f7dc886` + `0.5.28` `HEAD` |
| T3 | `dev-loop metrics --days <n>` computes rolling `from` window, forwards `nowMs` into `collectMetrics`, and rejects invalid or conflicting `--days` / `--to` inputs | yes | `runMetricsCli` with `--days 7` (`nowMs` fixed), `--days 7 --to`, future `nowMs` 14-day survival, `--days 0`, `--days=-3`, `--days abc`, `--days 7 --from ...`, and `--days 7 --to ""` | `--days 7` filters PRs from `(to \|\| nowMs) - 7d` and forwards `nowMs` for deterministic `14`-day survival; invalid or conflicting flags exit `1` with clear stderr message | automated | `scripts/collect-metrics.test.mjs` | passed | `RED` (`Unknown option '--days'` + `SJ-5` edge cases) -> `GREEN` (`collect-metrics.test.mjs` pass) | `f7dc886` + `0.5.28` `HEAD` |
| T4 | Launch kit (`docs/assets/demo.tape` + `docs/launch/show-hn.md`) and `0.5.28` manifest/changelog parity contain verified facts and zero local paths | yes | `docs/assets/demo.tape`, `docs/launch/show-hn.md`, `6` manifests, `CHANGELOG.md` | `T-OSS-M3-3`, `release.test.mjs`, and `check.mjs` pass at `0.5.28`; zero local machine path substrings; `core.mdc` & `dev-loop-context.md` have `0` diff lines; `AGENTS.md + core.mdc <= 15,000` UTF-8 bytes | automated | `scripts/portability-contract.test.mjs`, `scripts/release.test.mjs`, `scripts/check.mjs` | passed | `RED` (`T-OSS-M3-3` caught missing files + `V-VID3` `/Users/...` literal) -> `GREEN` (`check: no faults`, `437` pass, `0` fail) | `0.5.28` `HEAD` |
| T5 | `skills/infra-review/SKILL.md` link update passes `writing-skills` fresh-consumer check and isolated `copilot` / `claude` / `gemini` CLI smoke validation | yes | Fresh subagent reading `skills/infra-review/SKILL.md` + isolated temp-home CLI installs/validators | Consumer resolves `docs/reference/application-checks.md#rulecheck-map` without error; `copilot instruction list`, `copilot skill list`, `claude plugin validate --strict`, and `gemini extensions validate` all pass | automated + agent | `skills/infra-review/SKILL.md` + temp-home CLI | passed | `writing-skills` `RED` (`MISSING`) -> `GREEN` (`FOUND` + `Budget mode` rows resolved); temp-home `copilot`, `claude`, `gemini` exit `0` | `f7dc886` + `0.5.28` `HEAD` |

- Category assessment: `boundaries and invalid input` -> `T2` (`< 180` lines, `<= 15,000` startup bytes), `T3` (`--days <= 0`, `NaN`, `--days` + `--from` conflict); `permissions and state changes` -> `T4` (`0.5.28` manifest sync, `0` diff on `core.mdc`); `partial failure and recovery` -> `T3` (`runMetricsCli` error return without uncaught throw); `existing consumers` -> `T1` (`budget-mode`, `testing-contract`, `portability-contract`, `skills/infra-review/SKILL.md`), `T2` (`tools/work-ledger/package.test.mjs`); `migration and compatibility` -> `T1`, `T5` (`copilot`, `claude`, `gemini` host discovery); `UI, accessibility, and device`, `concurrency and retries`, `performance` -> not applicable (`AGENTS.md`: CLI/Markdown plugin repo with no UI/device app, single-process CLI flags, and static documentation).
- Owner waivers: none
- Required blockers: none
- Optional limits: `vhs` binary rendering is optional on developer machines without `vhs` installed; `docs/assets/demo.tape` syntax and commands are validated structurally in `T-OSS-M3-3`.

---

## Global Constraints

- Do **not** edit `com.github.copilot/rules/core.mdc` or `dev-loop-context.md` (`0` diff lines).
- Keep total changed production lines `<= 400` (`Core Rule 11`).
- Keep `AGENTS.md + com.github.copilot/rules/core.mdc <= 15,000` UTF-8 bytes.
- Preserve the `| Work-ledger source | \`tools/work-ledger/\` | ... |` row in root `README.md` matching `/optional,\s*advanced\s+owner-only/i`, `/@github\/copilot-sdk\/extension/`, and `/community|external/i` (`tools/work-ledger/package.test.mjs`).
- Rewrite every repo-relative Markdown link inside `docs/reference/application-checks.md` to `../../...` so it resolves from `docs/reference/`.
- Sync version `0.5.28` across `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, and `CHANGELOG.md`.
- Never include local machine paths in committed files or the PR body, and never add `<!-- copilot-assessment:v1 -->` blocks.
- Write at least `80%` of prose in ASD-STE100 Simplified Technical English.

## Review Focus

1. **Hidden root-`README.md` caller in `tools/work-ledger/package.test.mjs`:** `tools/work-ledger/package.test.mjs:30-37` reads root `README.md` directly and expects a table line starting with `| Work-ledger source |`. Pin this row in `README.md` and run `tools/work-ledger/package.test.mjs` in Task 1.
2. **Broken relative links after moving `## Rule/check map` two directories deeper:** Moving `README.md` sections into `docs/reference/application-checks.md` shifts relative targets by `../../`. Add a generic Markdown link resolver test (`T-OSS-M3-2`) in Task 1 that checks every relative link (ignoring fenced code blocks, URLs, and pure `#anchors`) in both `README.md` and `docs/reference/application-checks.md`.
3. **Unimplemented `--days 7` flag in `README.md` metrics quickstart:** Documenting `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7` without CLI support would fail with `Unknown option '--days'`. Add `--days <n>` support and conflict/range validation in `scripts/collect-metrics.mjs` (`Task 1`, `T3`).
4. **Duplicate `## Rule/check map` or missing section-order anchors:** `scripts/budget-mode.test.mjs` checks `## Absence mode` < `## Budget mode` < `## Optional design review`, and `scripts/portability-contract.test.mjs` checks that `## Rule/check map` appears only once across `README.md` and `docs/reference/application-checks.md`. Preserve exact section ordering in Task 1.
5. **Unverified claims or local paths in `docs/launch/show-hn.md` and `docs/assets/demo.tape`:** Pin exact repository-verified figures and scan `README.md`, `docs/reference/application-checks.md`, `docs/assets/demo.tape`, and `docs/launch/show-hn.md` for local machine path prefixes in `T-OSS-M3-3` (`Task 2`).

---

## File Structure

- **Create:**
  - `docs/reference/application-checks.md` — extracted contributor reference, host validation details, `## Rule/check map`, and application-check matrices
  - `docs/assets/demo.tape` — Charmbracelet `vhs` terminal recording script for `init` and `metrics`
  - `docs/launch/show-hn.md` — data-backed `Show HN` post draft and `gh repo edit` topic/description commands
- **Modify:**
  - `README.md` — `< 180`-line conversion README in ASD-STE100
  - `AGENTS.md` — point `### Review checklist` and `### Flow docs` to `docs/reference/application-checks.md`
  - `skills/infra-review/SKILL.md:124` — update `#rulecheck-map` link to `../../docs/reference/application-checks.md#rulecheck-map`
  - `scripts/collect-metrics.mjs` & `scripts/dev-loop-cli.mjs` — add `--days <n>` rolling-window option to `runMetricsCli` and CLI help text
  - `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/collect-metrics.test.mjs` — migrate doc-contract assertions and add `T-OSS-M3-1..3` + `--days` CLI tests
  - `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, `CHANGELOG.md` — bump to `0.5.28` with What / Why / Check evidence

---

### Task 1: Reference Doc Extraction, Conversion `README.md`, and `metrics --days <n>`

**Files:**
- Create: `docs/reference/application-checks.md`
- Modify: `README.md`, `AGENTS.md`, `skills/infra-review/SKILL.md:124`, `scripts/collect-metrics.mjs:670-698`, `scripts/dev-loop-cli.mjs:10-16`
- Test: `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/collect-metrics.test.mjs`, `tools/work-ledger/package.test.mjs`

**Interfaces:**
- Produces:
  - `docs/reference/application-checks.md` containing `## Supported hosts` through `## Known limits` with `../../` relative links
  - `README.md` (`< 180` lines) linking `docs/reference/application-checks.md` and `https://github.com/sponsors/divydvd`
  - `runMetricsCli(argv, { cwd, stdout, stderr, nowMs }) -> 0 | 1` accepting `--days <n>`

- [x] **Step 1: Write failing tests in `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/portability-contract.test.mjs` (`T-OSS-M3-1`, `T-OSS-M3-2`), and `scripts/collect-metrics.test.mjs`**
  - Retarget `budget-mode.test.mjs` (`lines 200-220`), `testing-contract.test.mjs` (`lines 263, 289, 320, 339, 504, 596`), and `portability-contract.test.mjs` (`T-M1` line `602` and `T-M5` lines `1537-1585`) to read `docs/reference/application-checks.md` and resolve `## Rule/check map` links relative to `docs/reference/application-checks.md`.
  - Add `T-OSS-M3-1` (asserting `README.md` `< 180` lines, badges, Mermaid diagram, `npx github:divydvd/dev-loop init` for `copilot`/`claude`/`gemini`, `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7`, `tools/work-ledger/` optional owner-only note, `docs/reference/application-checks.md` link, and `https://github.com/sponsors/divydvd`) and `T-OSS-M3-2` (asserting every relative Markdown link outside fenced code blocks in `README.md` and `docs/reference/application-checks.md` resolves on disk, and `## Rule/check map` appears once across both files).
  - Add `--days` unit assertions in `scripts/collect-metrics.test.mjs` (`--days 7` with deterministic `nowMs`, plus exit `1` on `--days 0`, `--days -2`, `--days abc`, and `--days 7 --from 2026-12-01T00:00:00Z`).

- [x] **Step 2: Run tests to verify RED failure**
  - Run: `env -u NODE_TEST_CONTEXT node --test scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/portability-contract.test.mjs scripts/collect-metrics.test.mjs`
  - Expected: FAIL (`ENOENT` on `docs/reference/application-checks.md`, `README.md >= 180` lines, and `Unknown option '--days'`).

- [x] **Step 3: Implement `docs/reference/application-checks.md`, `README.md`, `AGENTS.md`, `skills/infra-review/SKILL.md`, and `metrics --days <n>`**
  - Create `docs/reference/application-checks.md` from `README.md` lines `28-638` with `../../` relative repo links and updated `6`-manifest note in `## Change the plugin`.
  - Rewrite `README.md` (`< 180` lines, ASD-STE100) preserving the `| Work-ledger source |` row.
  - Update `AGENTS.md` (`### Review checklist` and `### Flow docs`) and `skills/infra-review/SKILL.md:124`.
  - Add `days: { type: "string" }` and `nowMs = Date.now()` to `runMetricsCli` in `scripts/collect-metrics.mjs` plus `--days <n>` in `scripts/dev-loop-cli.mjs` usage text.

- [x] **Step 4: Run tests and `writing-skills` check to verify GREEN**
  - Run: `node scripts/check.mjs && env -u NODE_TEST_CONTEXT node --test scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/portability-contract.test.mjs scripts/collect-metrics.test.mjs tools/work-ledger/package.test.mjs`
  - Dispatch a fresh `explore` consuming subagent (`writing-skills`) to read `skills/infra-review/SKILL.md` and verify `#rulecheck-map` resolution and rule-pruning instructions.
  - Expected: PASS (`check: no faults`, all tests green, fresh consumer confirms `docs/reference/application-checks.md#rulecheck-map`).

- [x] **Step 5: Commit Task 1**
  - Commit `docs/reference/application-checks.md`, `README.md`, `AGENTS.md`, `skills/infra-review/SKILL.md`, `scripts/collect-metrics.mjs`, `scripts/dev-loop-cli.mjs`, and updated test suites.

---

### Task 2: Launch Kit (`demo.tape` + `show-hn.md`) and `0.5.28` Release Bump

**Files:**
- Create: `docs/assets/demo.tape`, `docs/launch/show-hn.md`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, `CHANGELOG.md`
- Test: `scripts/portability-contract.test.mjs` (`T-OSS-M3-3`), `scripts/release.test.mjs`

**Interfaces:**
- Consumes: `README.md` and `docs/reference/application-checks.md` from Task 1
- Produces: `docs/assets/demo.tape`, `docs/launch/show-hn.md`, and synced `0.5.28` manifests + `CHANGELOG.md`

- [x] **Step 1: Write failing test `T-OSS-M3-3` in `scripts/portability-contract.test.mjs`**
  - Assert `docs/assets/demo.tape` exists, sets `Output`, demonstrates `npx github:divydvd/dev-loop init --host copilot` and `npx github:divydvd/dev-loop metrics`, and contains no local machine paths.
  - Assert `docs/launch/show-hn.md` exists, contains `Show HN`, `gh repo edit divydvd/dev-loop`, verified repo metrics (`44`, `15,000` or `15 KB`, `1.0.106-8`, `2.1.299`, `0.32.1`, `14`-day, `90.0%`), and no local machine paths across `README.md`, `docs/reference/application-checks.md`, `docs/assets/demo.tape`, and `docs/launch/show-hn.md`.
  - Assert `plugin.json` and `package.json` version `=== "0.5.28"` and `CHANGELOG.md` includes `## 0.5.28 (2026-12-05)` while preserving `## 0.5.27` and `## 0.5.26`.

- [x] **Step 2: Run test to verify RED failure**
  - Run: `env -u NODE_TEST_CONTEXT node --test scripts/portability-contract.test.mjs`
  - Expected: FAIL (`ENOENT` on `docs/assets/demo.tape` / `docs/launch/show-hn.md` and version `0.5.27 !== 0.5.28`).

- [x] **Step 3: Create `docs/assets/demo.tape` and `docs/launch/show-hn.md`, and bump `6` manifests + `CHANGELOG.md` to `0.5.28`**
  - Write `docs/assets/demo.tape` and `docs/launch/show-hn.md` in ASD-STE100 with verified repository data only.
  - Bump `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, and `package.json` to `0.5.28`, and add `## 0.5.28 (2026-12-05)` (**What / Why / Check**) to `CHANGELOG.md`.

- [x] **Step 4: Run full verification + isolated temporary-home CLI smoke checks**
  - Run `node scripts/check.mjs` and all `14` `.github/workflows/check.yml` test suites.
  - Run isolated temp-home smoke checks (`copilot` install + `instruction list` + `skill list`, `claude plugin validate --strict`, and `gemini extensions validate`).
  - Update the `### Compact test matrix` statuses and tested identities in this plan, then commit Task 2.

---

## Conclusion

This `2`-task plan keeps production code changes tiny (`~25` lines), preserves `0` diff lines on `core.mdc`, and verifies every extracted documentation anchor, relative link, CLI flag, and launch asset automatically. Next, execute Tasks 1 and 2 inline via `executing-plans` and `test-driven-development`, run Step-5 independent review (`prepare-review-panel.mjs`), push `divydvd-oss-readme-launch-kit-m3`, and open the Milestone 3 PR against `divydvd-milestone-2-cli-and-metrics`. No owner decision is required before PR review; the primary risk—stale relative links or mismatched host manifests—is gated by `T-OSS-M3-1..3` and `scripts/check.mjs`.
