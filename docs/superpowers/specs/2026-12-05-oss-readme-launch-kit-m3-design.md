# Milestone 3: Concise Conversion README, Extracted Reference Docs, and Launch Kit Design

## Abstract

`README.md` currently mixes a brief overview with more than `500` lines of internal application-check matrices, rule maps, and maintainer verification notes, which slows onboarding for external open-source adopters. This design extracts those internal verification sections into `docs/reference/application-checks.md`, rewrites `README.md` (`< 180` lines) as a clear external developer guide with a `2`-minute `npx` (`npx`, the Node package runner) quickstart and `--days <n>` rolling-window metrics CLI flag, and adds a Charmbracelet `vhs` (`vhs`, a scriptable terminal recorder) demo script plus a data-backed `Show HN` launch draft. As a result, external developers can adopt `dev-loop` in minutes while every repository documentation contract and regression anchor remains intact.

## Scope and Milestone Boundary

This specification covers Milestone 3 (`M3`) of the `divydvd/dev-loop` open-source launch:
- Branch: `divydvd-oss-readme-launch-kit-m3` targeting `divydvd-milestone-2-cli-and-metrics` (`PR #59`, `0.5.27`), with `origin/divydvd-open-source-community-launch` (`PR #58`, `0.5.26`) merged cleanly at Step 0 (`1eb7d4a`).
- Size budget: fewer than `400` changed production lines (`~25` estimated across `scripts/collect-metrics.mjs`, `scripts/dev-loop-cli.mjs`, `skills/infra-review/SKILL.md`, and the `6` version manifests) and `0` changed lines in `com.github.copilot/rules/core.mdc` and `dev-loop-context.md`.
- Startup byte budget: `AGENTS.md + com.github.copilot/rules/core.mdc <= 15,000` UTF-8 bytes (`~7,950` bytes after updating `AGENTS.md`).
- Release version: `0.5.28` across `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, and `CHANGELOG.md`.

## Design Decisions (Owner-Approved)

### 1. Extract Internal Reference Matrices to `docs/reference/application-checks.md`

Move the internal contributor and verification sections out of `README.md` into `docs/reference/application-checks.md`:
- `## Supported hosts` validation matrix and isolated CLI validation commands
- `## Executable harness benchmark` (`B1-small-bug` through `B6-blocked-stop-limit`)
- `## Objective infra-review telemetry` (`T-IR1` through `T-IR8`, phase timing, and non-Copilot PR accounting)
- `## Mergeable milestones` (`M1` through `M10`)
- `## Rule/check map` (`#rulecheck-map`, linking rules to checks, regression tests, and known limitations)
- `## Risk-based testing`, `## Permanent project regression matrix`, `## Absence mode`, `## Budget mode` (`T-BM1` through `T-BM6`), `## Optional design review`, `## Optional Graphify support`, `## Reuse UI components`, `## Change the plugin` (`### GitHub releases`), `## Independent PR review`, `## Device build handoff`, and `## Known limits`

All repository-relative Markdown links inside `docs/reference/application-checks.md` use `../../` prefixes (for example `../../scripts/check.mjs` and `../../skills/dev-loop/SKILL.md`) so every link resolves cleanly from `docs/reference/`.

Update internal callers and documentation-contract suites without losing coverage:
- `AGENTS.md`: point `### Review checklist` and `### Flow docs` to `docs/reference/application-checks.md` alongside `README.md`.
- `skills/infra-review/SKILL.md:124`: update `[rule/check map](../../README.md#rulecheck-map)` to `[rule/check map](../../docs/reference/application-checks.md#rulecheck-map)`.
- `scripts/budget-mode.test.mjs`, `scripts/testing-contract.test.mjs`, and `scripts/portability-contract.test.mjs`: retarget `## Rule/check map` and application-check section assertions to `docs/reference/application-checks.md` while keeping `README.md` contract checks (`T-OSS-M1-*` and new `T-OSS-M3-*`) active.

### 2. Concise External Conversion `README.md` (`< 180` Lines) and `--days <n>` Metrics Flag

Rewrite root `README.md` under `180` lines in ASD-STE100 Simplified Technical English:
- **Header and badges:** `1`-line value hook plus badges for GitHub Actions `check.yml`, `MIT` license (`LICENSE`), `Node >= 20`, and GitHub Sponsors (`https://github.com/sponsors/divydvd`).
- **Why `dev-loop`:** Highlight the `44`-line core rule inside a `< 15 KB` startup context budget, acceptance records with risk-based TDD, deterministic `exempt` / `single` / `panel` independent review routing (`prepare-review-panel.mjs` + `skeptic-judge`), flow-documentation drift detection, and `14`-day post-merge line-survival telemetry.
- **Mermaid loop diagram:** `Context -> Route -> Plan + Acceptance Record -> TDD Build -> Flow Docs -> Independent Review -> Verify -> PR`.
- **Parts table:** Compact component table that preserves the exact `| Work-ledger source | \`tools/work-ledger/\` | ... |` row required by `tools/work-ledger/package.test.mjs`, clearly stating that `tools/work-ledger/` is an optional, advanced owner-only `@github/copilot-sdk/extension` runtime guard that external community plugin users do not install.
- **`2`-minute Quickstart:** One-time host plugin installation commands for GitHub Copilot, Claude Code, and Gemini CLI, followed by `npx github:divydvd/dev-loop init --host copilot|claude|gemini`.
- **Standalone Metrics CLI:** Document `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7` (and `--checkout . --format markdown|json`). Support `--days <n>` directly in `scripts/collect-metrics.mjs` (`runMetricsCli`) and `scripts/dev-loop-cli.mjs` help text so copying the quickstart command sets `from` to `now - days * 86,400,000 ms` (rejecting non-positive values and conflicting `--days` + `--from` flags).
- **Reference, community, and sponsorship links:** Link `docs/reference/application-checks.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `LICENSE`, and GitHub Sponsors (`https://github.com/sponsors/divydvd`).

### 3. Public Launch Kit (`docs/assets/demo.tape` and `docs/launch/show-hn.md`)

Add two reproducible, path-clean launch assets:
- `docs/assets/demo.tape`: Charmbracelet `vhs` tape recording a clean temporary repository setup (`npx github:divydvd/dev-loop init --host copilot`) and standalone telemetry help (`npx github:divydvd/dev-loop metrics --help`).
- `docs/launch/show-hn.md`: Data-backed `Show HN` post draft and ready-to-run `gh repo edit divydvd/dev-loop` metadata/topic commands citing only verified repository facts:
  - `44`-line `com.github.copilot/rules/core.mdc` (`40`-line portable `dev-loop-context.md`) within a `15,000`-byte startup ceiling (`7,798` bytes verified in `CHANGELOG.md` `0.5.24`)
  - `3` verified hosts: GitHub Copilot (`1.0.106-8`), Claude Code (`2.1.299`), and Gemini CLI (`0.32.1`)
  - `6` anti-tampering harness benchmark tasks (`B1`–`B6` in `scripts/run-benchmark.mjs`)
  - `14`-day post-merge blame-churn survival and `90.0%` `Durable first-pass yield` quality floor (`scripts/collect-metrics.mjs`)
  - Deterministic `prepare-review-panel.mjs` risk router (`exempt` / `single` / `panel` + `skeptic-judge`)
  - Zero npm dependencies on Node.js `>= 20`, `MIT` license

## Conclusion

This Milestone 3 design turns `README.md` into a concise open-source landing page, preserves every internal verification anchor in `docs/reference/application-checks.md`, makes `metrics --days <n>` work out of the box, and ships ready-to-use launch materials. The next step is to execute the `2`-task TDD plan in `docs/superpowers/plans/2026-12-05-oss-readme-launch-kit-m3.md` via `executing-plans`, run `writing-skills` verification and isolated CLI smoke checks, and complete Step-5 independent review before opening the PR against `divydvd-milestone-2-cli-and-metrics`. No owner decision is needed before PR review, and the main risk—breaking relative Markdown links or doc-contract regexes during extraction—is pinned by automated link-resolution and contract tests.
