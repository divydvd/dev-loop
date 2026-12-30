# dev-loop

[![CI](https://github.com/divydvd/dev-loop/actions/workflows/check.yml/badge.svg)](https://github.com/divydvd/dev-loop/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)](package.json)
[![Sponsor](https://img.shields.io/badge/Sponsor-divydvd-ea4aaa.svg)](https://github.com/sponsors/divydvd)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-%245-FFDD00?logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/divydwivedi)

Run a complete, evidence-backed software engineering loop from one line of input in GitHub Copilot, Claude Code, and Gemini CLI—built on top of [Superpowers](https://github.com/obra/superpowers) with zero npm dependencies.

![dev-loop terminal demo](docs/assets/demo.gif)

## Why dev-loop

- **Small startup context (`< 15 KB`):** A single `44`-line core rule (`com.github.copilot/rules/core.mdc`, mirrored to `dev-loop-context.md`) keeps standing instructions + `AGENTS.md` under `15,000` UTF-8 bytes in every session.
- **Acceptance records before code:** Every feature or bug fix writes measurable "done when" criteria and a risk-based test matrix before test-driven development (`TDD`) starts.
- **Proportional independent review:** `prepare-review-panel.mjs` routes each diff deterministically to `exempt`, `single`, or a multi-specialist `panel` plus `skeptic-judge` before opening a pull request.
- **Living flow documentation:** `flow-docs` and `scan-flow-drift.mjs` keep `docs/flows/` synchronized in the same pull request when code touches an application flow.
- **Objective 14-day survival metrics:** `collect-metrics.mjs` measures `14`-day post-merge `git blame` line survival, `Durable first-pass yield` (`90.0%` quality floor), and route-level runtime bottlenecks.

## How the loop runs

```mermaid
flowchart LR
  Context["1. Context"] --> Route["2. Route"]
  Route --> Plan["3. Plan + Acceptance Record"]
  Plan --> Build["4. TDD Build"]
  Build --> Flows["5. Flow Docs"]
  Flows --> Review["6. Independent Review"]
  Review --> Verify["7. Verify"]
  Verify --> PR["8. Open PR"]
```

## 2-minute quickstart

### 1. Install the plugins once on your coding host

**GitHub Copilot CLI (`>= 1.0.106-8`):**
```bash
copilot plugin marketplace add obra/superpowers-marketplace
copilot plugin install superpowers@superpowers-marketplace
copilot plugin disable superpowers@superpowers-marketplace
copilot plugin marketplace add divydvd/dev-loop
copilot plugin install dev-loop@dev-loop
copilot plugin disable dev-loop@dev-loop
```

**Claude Code (`>= 2.1.299`):**
```bash
claude plugin marketplace add obra/superpowers-marketplace
claude plugin install superpowers@superpowers-marketplace
claude plugin disable superpowers@superpowers-marketplace
claude plugin marketplace add divydvd/dev-loop
claude plugin install dev-loop@dev-loop
claude plugin disable dev-loop@dev-loop
```

**Gemini CLI (`>= 0.32.1`):**
```bash
gemini extensions install https://github.com/obra/superpowers
gemini extensions install https://github.com/divydvd/dev-loop
```

The `disable` commands keep both plugins off globally until a project turns them on in Step 2.

### 2. Initialize your repository with `npx`

Run the zero-dependency initializer from your project root (Node.js `>= 20`):

```bash
# GitHub Copilot
npx github:divydvd/dev-loop init --host copilot

# Claude Code
npx github:divydvd/dev-loop init --host claude

# Gemini CLI
npx github:divydvd/dev-loop init --host gemini
```

For Copilot and Claude Code, `init` merges repository plugin settings additively without overwriting existing keys; for Gemini CLI, `init` prints the `gemini extensions install/enable` commands to run. In all three hosts, `init` creates `docs/flows/INDEX.md` and adds a starter `## Dev-loop profile` in `AGENTS.md` (`<= 5.5 KB`). In Copilot, trust the repository folder before starting a session, and run `copilot instruction list` and `copilot skill list` to confirm plugin discovery. Fill in your build/test commands and risky paths in `AGENTS.md`, then give your agent a task in one line.

> **Note on `tools/work-ledger/`:** `tools/work-ledger/` is an optional, advanced owner-only `@github/copilot-sdk/extension` runtime guard. External community users do not need or install it; the `dev-loop` plugin works across Copilot, Claude Code, and Gemini CLI without it.

## Standalone PR metrics

Measure merged-PR durability, verification evidence, and session bottlenecks for any GitHub repository (`gh` CLI authenticated):

```bash
# Rolling 7-day Markdown report
npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7

# Include local 14-day git-blame line survival and JSON output
npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 30 --checkout . --format json
```

## Pre-push check and Revert-to-Red

Verify clean-worktree `HEAD`, route-aware production line budgets, zero post-Verify SHA-chase commits, open-PR Copilot review caps (`3` rounds), and isolated `Revert-to-Red` bug-fix test sensitivity before `git push`:

```bash
# Feature or refactor pre-push check
npx github:divydvd/dev-loop pre-push --repo-root . --base origin/main --route feature --json

# Bug fix pre-push check with isolated Revert-to-Red verification
npx github:divydvd/dev-loop pre-push --repo-root . --base origin/main --route bug --test-cmd "npm test" --json
```

## What is in this repo

| Part | Path | Job |
| --- | --- | --- |
| Core rules & host sync | `com.github.copilot/rules/core.mdc`, `dev-loop-context.md`, `scripts/sync-host-core.mjs` | Single `44`-line standing rule set synced across Copilot, Claude Code (`.claude-plugin/`), and Gemini CLI (`gemini-extension.json`). |
| Skills | `skills/dev-loop/`, `skills/design-review/`, `skills/flow-docs/`, `skills/infra-review/` | Task loop, pre-approval design review, `docs/flows/` maintenance, and weekly evidence-driven process review. |
| Project CLI & metrics | `package.json`, `scripts/dev-loop-cli.mjs`, `scripts/init-project.mjs`, `scripts/collect-metrics.mjs`, `scripts/pre-push-check.mjs` | Zero-dependency `npx` entry points for `dev-loop init`, `dev-loop metrics`, `dev-loop pack`, and `dev-loop pre-push`. |
| Plugin check & benchmark | `scripts/check.mjs`, `scripts/run-benchmark.mjs` | Manifest/rule/startup-budget validator and isolated `B1`–`B6` anti-tampering harness benchmark. |
| Work-ledger source | `tools/work-ledger/` | Optional, advanced owner-only `@github/copilot-sdk/extension` tool; external community plugin users do not install it, the plugin does not load it, and it does not run on Claude Code or Gemini CLI. |

## Reference and community

- [Reference and Application Checks](docs/reference/application-checks.md) — host validation commands, [rule/check map](docs/reference/application-checks.md#rulecheck-map), benchmark tasks, and application-check matrices.
- [Work Extensibility and Enterprise Blueprint](docs/reference/enterprise-blueprint.md) — `.dev-loop/pack.json` quickstart, non-GitHub `--forge-provider` adapter, static HTML dashboard, and atomic Git ref `CAS` fleet queue.
- [Contributing Guide](CONTRIBUTING.md) — branch size limits, ASD-STE100 style, and verification commands (`node scripts/check.mjs`).
- [Security Policy](SECURITY.md) — private vulnerability reporting instructions.
- [Changelog](CHANGELOG.md) — release history with verification evidence for each change.
- [MIT License](LICENSE) — open-source license terms.

## Sponsor

If `dev-loop` saves review rounds or catches regressions in your workflows, you can support the project through GitHub Sponsors or Buy Me a Coffee.

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-divydvd-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/divydvd)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-%245-FFDD00?logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/divydwivedi)

| Tier | Price | Channel | What it supports and includes |
| --- | --- | --- | --- |
| **Buy me a coffee** | `$5` one-time (`1` coffee) | [Buy Me a Coffee](https://buymeacoffee.com/divydwivedi) or [GitHub Sponsors](https://github.com/sponsors/divydvd) | Funds bug fixes, host updates, and documentation improvements. |
| **Community Supporter** | `$5 / month` | [GitHub Sponsors](https://github.com/sponsors/divydvd) | Funds ongoing maintenance, CI checks, and host updates for coding agents. |
| **Featured Backer** | `$15 / month` (or `3` coffees = `$15`) | [GitHub Sponsors](https://github.com/sponsors/divydvd) or [Buy Me a Coffee](https://buymeacoffee.com/divydwivedi) | Lists your name or GitHub handle in `### Supporters` below and gives priority triage on community bug reports. |

### Supporters

This section lists **Featured Backer** supporters (`$15 / month` on [GitHub Sponsors](https://github.com/sponsors/divydvd) or `3` coffees = `$15` on [Buy Me a Coffee](https://buymeacoffee.com/divydwivedi)).
