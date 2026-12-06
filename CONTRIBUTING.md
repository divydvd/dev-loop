# Contributing to dev-loop

## Abstract
`dev-loop` is a zero-dependency plugin and extension for GitHub Copilot, Claude Code, and Gemini CLI. This guide gives the steps, size limits, and checks for pull requests. Follow these steps so every change passes structural checks and host validation.

## Prerequisites
- Install Node.js 20 or newer.
- Install `git`.
- Optional: install the `copilot`, `claude`, or `gemini` CLI to run local host smoke checks.

## Contribution rules
- Keep each pull request to one concern and 400 changed production lines or fewer. Tests, documentation, and generated files do not count toward this limit.
- Keep `com.github.copilot/rules/core.mdc` generic and below 60 lines. Put project-specific facts in `AGENTS.md`, not in `core.mdc`.
- If you edit `com.github.copilot/rules/core.mdc`, run `node scripts/sync-host-core.mjs` to update `dev-loop-context.md`.
- Keep all six manifests at the same version and `license` value:
  - `plugin.json`
  - `.github/plugin/marketplace.json`
  - `.claude-plugin/plugin.json`
  - `.claude-plugin/marketplace.json`
  - `gemini-extension.json`
  - `package.json`
- Add a `CHANGELOG.md` entry for each version bump with `What`, `Why`, and `Check` bullets.
- Do not add runtime `npm` dependencies to the root scripts.

## How to validate your change
1. Run the structural checker from the repository root:
   ```sh
   node scripts/check.mjs
   ```
2. Run the Node test suites:
   ```sh
   node --test scripts/*.test.mjs
   node --test tools/work-ledger/*.test.mjs
   ```
3. If you changed a rule, hook, or skill, validate the checkout in an isolated temporary home directory:
   - GitHub Copilot: set `COPILOT_HOME` to a temporary folder, install the local marketplace, and check `copilot instruction list` and `copilot skill list`.
   - Claude Code: run `claude plugin validate --strict <checkout>`.
   - Gemini CLI: run `GEMINI_API_KEY=offline-validate gemini extensions validate <checkout>`.

## Pull request checklist
- Open a pull request against `main` and complete `.github/PULL_REQUEST_TEMPLATE.md`.
- If you run a full `dev-loop` coding session, use `skills/dev-loop/assets/pr-body.md` for the pull request body.
- Paste the exact validation commands and results in your pull request description.

## Conclusion
Small, tested pull requests keep `dev-loop` fast and reliable across all supported coding hosts. Open an issue first when you plan a change to `com.github.copilot/rules/core.mdc` or approval gates. All contributions are licensed under the MIT `LICENSE`.
