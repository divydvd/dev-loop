# Design: Public Open-Source Community Launch Plan and Milestone 1 Hygiene (`0.5.26`)

- **Date:** 2026-12-05
- **Status:** Approved by owner (`Core Rule 5`)
- **Canonical repo path:** `docs/superpowers/specs/2026-12-05-oss-community-launch-m1-design.md`

## Abstract
`divydvd/dev-loop` lacks public license files, community templates, a one-command setup CLI, and a concise `README.md`. This specification defines a three-milestone launch sequence and the detailed design for Milestone 1 (`0.5.26`). As a result, external developers get MIT legal clarity, clean Git hygiene, community contribution templates, and verified multi-host manifest metadata without changing `com.github.copilot/rules/core.mdc`.

## 1. Intent and Definitions
- **Production lines** are changed lines of executable scripts and host manifests, excluding tests, Markdown documentation, and generated files (`Core Rule 11`).
- A **host manifest** is a JSON file that registers `dev-loop` in GitHub Copilot, Claude Code, or Gemini CLI (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `gemini-extension.json`).
- **Index untracking** (`git rm --cached`) removes a tracked file from the Git index while leaving local workspace tooling untouched.

## 2. Three-Milestone Delivery Boundaries (`skills/dev-loop/references/milestones.md`)

1. **Milestone 1 (`M1` — Open-source hygiene and internal leak cleanup, `0.5.26`):**
   - **Base:** `main` (independent; zero code or contract prerequisites).
   - **Scope:** MIT `LICENSE`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE.md`, index untracking of `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md`, removal of the stale private-repo line in `README.md`, `"license": "MIT"` parity across all five host manifests, `scripts/check.mjs` validation, `CHANGELOG.md`, and regression tests (`~25` production lines).
2. **Milestone 2 (`M2` — One-command setup CLI, `package.json`, and `work-ledger` clarity):**
   - **Base:** `main` (runtime-independent of `M1`; merges `main` before final verification if `M1` merges first so `CHANGELOG.md` and manifest versions stay conflict-free).
   - **Scope:** Zero-dependency `scripts/init-project.mjs` (`init --host copilot|claude|gemini`), root `package.json` (`npx github:divydvd/dev-loop init` and `metrics`), and `tools/work-ledger/` clarification (`<= 250` production lines). Requires its own `Core Rule 5` design gate before `M2` code is written.
3. **Milestone 3 (`M3` — Concise conversion `README.md`, extracted reference docs, and launch kit):**
   - **Base:** `main` after `M1` and `M2` merge (or stacked on `M2` before merge).
   - **Dependency reason:** `M3` documents the `LICENSE` and `.github/FUNDING.yml` from `M1` and the `npx github:divydvd/dev-loop init` and `metrics` commands from `M2`. Waiting on `M1` and `M2` ensures `README.md` on `main` never advertises missing files or commands (`0` production lines).

## 3. Milestone 1 Goals, Non-Goals, and Anti-Goals

### Goals
- Add an MIT `LICENSE` (`Copyright (c) 2026 Divy Dwivedi`).
- Add `.gitignore` covering `.DS_Store`, `node_modules/`, `.superpowers/`, `.env*`, and `*.log` while keeping `docs/superpowers/` unignored.
- Add `CONTRIBUTING.md`, `SECURITY.md`, `.github/FUNDING.yml` (`github: [divydvd]`), `.github/ISSUE_TEMPLATE/{bug_report.yml,feature_request.yml,config.yml}`, and a concise external-contributor `.github/PULL_REQUEST_TEMPLATE.md` that points `dev-loop` agent sessions to `skills/dev-loop/assets/pr-body.md`.
- Untrack `.superpowers/sdd/2026-10-30-local-maven-recovery/progress.md` via `git rm --cached` and delete `- This repo is private. The Copilot cloud agent may not be able to read it.` from `README.md`.
- Add `"license": "MIT"` to all five host manifests (`0.5.26`), enforce `license` parity in `scripts/check.mjs` without breaking minimal test fixtures, and record evidence in `CHANGELOG.md`.

### Non-Goals
- Editing `com.github.copilot/rules/core.mdc` or `dev-loop-context.md` (`0` diff lines; `+0` startup bytes).
- Adding `package.json` or `scripts/init-project.mjs` (deferred to `M2`).
- Rewriting `README.md` or extracting `Application checks` (deferred to `M3`).

### Anti-Goals (Failure Conditions)
- Breaking `claude plugin validate --strict`, `gemini extensions validate`, or `copilot plugin install` with unsupported manifest keys.
- Breaking existing synthetic test fixtures in `scripts/portability-contract.test.mjs` that omit `license` in minimal `plugin.json` objects.
- Ignoring `docs/superpowers/plans/` or `docs/superpowers/specs/` through an unanchored `.gitignore` pattern.
- Breaking any `README.md` section anchor checked by `scripts/testing-contract.test.mjs`, `scripts/budget-mode.test.mjs`, or `scripts/portability-contract.test.mjs`.

## 4. Confirmed Owner Decisions and Builder Calls

1. **PR template scope (confirmed by owner):** `.github/PULL_REQUEST_TEMPLATE.md` stays concise for external human contributors (summary, validation commands, `CHANGELOG.md` and `<= 400`-line checklist) and directs `dev-loop` coding sessions to `skills/dev-loop/assets/pr-body.md`.
2. **Manifest license parity (`[Owner intent + Builder call]`):** Set `"license": "MIT"` on `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json`, `.github/plugin/marketplace.json` (`plugins[0].license`), and `.claude-plugin/marketplace.json` (`plugins[0].license`). In `scripts/check.mjs`, validate `license` parity across all present manifests whenever `plugin.json` or any child manifest defines `license`, keeping minimal fixtures without `license` valid.
3. **Writing style (`[Owner standing instruction]`):** Write at least `80%` of prose across `CONTRIBUTING.md`, `SECURITY.md`, templates, plan, and `CHANGELOG.md` in ASD-STE100 Simplified Technical English.

## Conclusion
This design locks Milestone 1 to clean open-source hygiene and leak removal with zero changes to `core.mdc` or existing `README.md` test anchors. Next, `docs/superpowers/plans/2026-12-05-oss-hygiene-m1.md` breaks Milestone 1 into three test-driven tasks for inline execution under `Core Rule 7`. The main risk is strict host-manifest schema rejection, mitigated by offline validation across Copilot, Claude Code, and Gemini CLI.
