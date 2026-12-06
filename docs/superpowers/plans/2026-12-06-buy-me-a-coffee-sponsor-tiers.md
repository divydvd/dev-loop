# Add Buy Me a Coffee and Sponsor Tiers (`0.5.30`)

## Abstract

`divydvd/dev-loop` currently lists only GitHub Sponsors in `.github/FUNDING.yml` and `README.md`, without the Buy Me a Coffee account (`divydwivedi`) or the pricing tiers. Visitors cannot see one-time coffee support or the monthly sponsorship options on the repository page. This plan adds `buy_me_a_coffee: divydwivedi` to `.github/FUNDING.yml`, adds a clickable Buy Me a Coffee badge and a three-tier sponsorship table to `README.md`, updates the contract tests, and bumps all six synchronized manifests and `CHANGELOG.md` to `0.5.30`. As a result, GitHub's native Sponsor dialog and `README.md` show both funding channels and clear tier benefits while keeping `README.md` below `180` lines.

## Acceptance record

- **Goal:** Add Buy Me a Coffee (`https://buymeacoffee.com/divydwivedi`) and the three verified sponsorship tiers (`$5` one-time, `$5 / month`, and `$15 / month` or `3` coffees) to `.github/FUNDING.yml` and `README.md`, with contract tests and synchronized `0.5.30` release metadata.
- **Done when:**
  - [x] `.github/FUNDING.yml` declares both `github: [divydvd]` and `buy_me_a_coffee: divydwivedi` with valid YAML syntax and zero local paths.
  - [x] `README.md` stays below `180` lines (`130` lines) in ASD-STE100, keeps `![dev-loop terminal demo](docs/assets/demo.gif)` below the top badges and intro before `## Why dev-loop`, adds the clickable Buy Me a Coffee badge (`[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-%245-FFDD00?logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/divydwivedi)`) right after the top Sponsor badge, and expands `## Sponsor` with clickable GitHub Sponsors and Buy Me a Coffee badges, the three pricing tiers (`$5` one-time / `1` coffee, `$5 / month`, and `$15 / month` or `3` coffees), and `Featured Backer` recognition details (`Supporters` section and priority triage on community bug reports).
  - [x] `scripts/portability-contract.test.mjs` (`T-OSS-M1-2` and `T-OSS-M3-1`) enforces the new funding and tier invariants, all six manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, and `package.json`) and `CHANGELOG.md` are synchronized at `0.5.30`, and `com.github.copilot/rules/core.mdc` and `dev-loop-context.md` have `0` changed lines.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at final `HEAD`
  - All `14` `.github/workflows/check.yml` test suites (`scripts/*.test.mjs` and `tools/work-ledger/*.test.mjs`) -> exit `0` at final `HEAD`
  - No device test: `divydvd/dev-loop` has no app (`AGENTS.md` `### Device test: Not needed`).
- **Test matrix:** Saved below in `### Compact test matrix` before implementation (`references/testing.md`).
- **Regression selection:** No permanent `docs/testing/regression-matrix.md` file exists in this repository (`AGENTS.md` uses `.github/workflows/check.yml` suites as the contract baseline). Selected suites: `scripts/check.mjs`, `scripts/portability-contract.test.mjs` (`T-OSS-M1-2`, `T-OSS-M3-1..3`, `T-OSS-DEMO-1`), `scripts/release.test.mjs`, and `tools/work-ledger/package.test.mjs`, plus full `.github/workflows/check.yml` run at `HEAD`.
- **Size estimate:** `9` changed production lines (`1` line in `.github/FUNDING.yml` plus `8` version lines across the `6` JSON manifests; `README.md`, `CHANGELOG.md`, plan, and tests are docs and tests), well below `400` (`Core Rule 11`).
- **Milestone selection:** One small proportionate PR targeting `main`.
- **Out of scope:** Changing `com.github.copilot/rules/core.mdc`, `dev-loop-context.md`, skills, or CLI runtime code.
- **Risky area:** `none` — `com.github.copilot/rules/core.mdc` and approval/finish rules are untouched (`Core Rule 6`: link plan and continue).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass and no unwaived required coverage gaps remain.
  - Blocked: 3 failed fixes, missing access, or a product decision that the repository does not answer. Stop and report with evidence.

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | `.github/FUNDING.yml` lists both `github: [divydvd]` and `buy_me_a_coffee: divydwivedi` with zero local machine paths | yes | `.github/FUNDING.yml` and plan file | `T-OSS-M1-2` matches both `github: [divydvd]` and `buy_me_a_coffee: divydwivedi` and rejects local machine paths | automated | `scripts/portability-contract.test.mjs` (`T-OSS-M1-2`) | passed | `env -u NODE_TEST_CONTEXT node --test scripts/portability-contract.test.mjs` -> `19/19` passed | branch `HEAD` (`divydvd-buy-me-a-coffee-sponsor-tiers`; exact SHA recorded in PR body and `work_ledger_record`) |
| T2 | `README.md` (`< 180` lines) places the Buy Me a Coffee badge after the top Sponsor badge before `demo.gif` and documents all three sponsor tiers and `Featured Backer` details under `## Sponsor` | yes | Root `README.md` | `T-OSS-M3-1`, `T-OSS-M3-2`, `T-OSS-DEMO-1`, and `tools/work-ledger/package.test.mjs` pass with `< 180` lines (`130` lines) and valid links | automated | `scripts/portability-contract.test.mjs` (`T-OSS-M3-1..2`, `T-OSS-DEMO-1`), `tools/work-ledger/package.test.mjs` | passed | `env -u NODE_TEST_CONTEXT node --test scripts/portability-contract.test.mjs tools/work-ledger/package.test.mjs` -> `21/21` passed | branch `HEAD` (`divydvd-buy-me-a-coffee-sponsor-tiers`; exact SHA recorded in PR body and `work_ledger_record`) |
| T3 | All `6` manifests and `CHANGELOG.md` synchronize at `0.5.30` with `0` diff lines on `core.mdc` / `dev-loop-context.md` and full CI pass | yes | `6` manifests, `CHANGELOG.md`, full repository | `node scripts/check.mjs` (`check: no faults`), `git diff com.github.copilot/rules/core.mdc dev-loop-context.md` empty, and all `14` `.github/workflows/check.yml` suites (`438` passed, `0` failed, `1` skipped) pass | automated | `scripts/check.mjs`, `.github/workflows/check.yml` suites | passed | `node scripts/check.mjs` -> `check: no faults`; `env -u NODE_TEST_CONTEXT node --test scripts/*.test.mjs tools/work-ledger/*.test.mjs` -> `438` passed, `0` failed | branch `HEAD` (`divydvd-buy-me-a-coffee-sponsor-tiers`; exact SHA recorded in PR body and `work_ledger_record`) |

- Category assessment: `boundaries and invalid input` -> `T2` (`README.md < 180` lines, `AGENTS.md + core.mdc <= 15,000` UTF-8 bytes); `existing consumers` -> `T1`, `T2`, `T3` (`T-OSS-M1-2`, `T-OSS-M3-1..3`, `T-OSS-DEMO-1`, `tools/work-ledger/package.test.mjs`, and `scripts/release.mjs` changelog parsing); `UI, accessibility, and device` -> `T2` (descriptive badge alt text in `README.md`; no app device test per `AGENTS.md`); `permissions and state changes`, `concurrency and retries`, `partial failure and recovery`, `migration and compatibility`, `performance` -> not applicable (`AGENTS.md`: static repository funding config, documentation, and manifest version metadata only).
- Owner waivers: none
- Required blockers: none
- Optional limits: none
- Reassessment: none yet

## Conclusion

This plan maps the confirmed Buy Me a Coffee and GitHub Sponsors requirements to automated contract tests (`T1`–`T3`) before implementation. Next, run the `RED -> GREEN` TDD cycle, complete independent Step-5 diff review, verify all `14` CI suites at `HEAD`, and open the pull request against `main`. No owner decision is needed before pull request review; the main risk—exceeding the `180`-line `README.md` ceiling or breaking anchor/badge order—is mitigated directly by `T-OSS-M3-1`, `T-OSS-M3-2`, and `T-OSS-DEMO-1`.
