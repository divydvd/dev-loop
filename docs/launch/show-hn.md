# Public Launch Kit (`divydvd/dev-loop`)

## Abstract

This document provides the repository metadata commands and the `Show HN` launch draft for the open-source release of `divydvd/dev-loop` (`0.5.28`). Every number in the launch draft comes directly from verified files, tests, and changelog records in this repository. Run the `gh repo edit` commands after merging the launch pull requests into `main`.

## 1. Repository Metadata and Topics (`gh repo edit`)

Review and run these commands once the open-source launch pull requests merge to `main`:

```bash
gh repo edit divydvd/dev-loop \
  --description "One-prompt software engineering loop (TDD, flow docs, proportional review panel, and 14-day survival metrics) for GitHub Copilot, Claude Code, and Gemini CLI." \
  --homepage "https://github.com/divydvd/dev-loop#readme" \
  --add-topic ai-agents \
  --add-topic coding-agents \
  --add-topic github-copilot \
  --add-topic claude-code \
  --add-topic gemini-cli \
  --add-topic tdd \
  --add-topic code-review \
  --add-topic developer-tools \
  --enable-issues \
  --enable-discussions=false

# Enable GitHub Private Vulnerability Reporting so SECURITY.md's advisory link resolves
gh api --method PUT repos/divydvd/dev-loop/private-vulnerability-reporting
```

Optional terminal demo recording (requires Charmbracelet `vhs`):

```bash
vhs docs/assets/demo.tape
```

## 2. Data-Backed `Show HN` Draft

**Title:**
`Show HN: Dev-Loop – A <15KB multi-host coding-agent loop with 14-day code survival metrics`

**URL:**
`https://github.com/divydvd/dev-loop`

**Text / first comment draft:**

Hi HN,

I open-sourced `dev-loop`, a zero-dependency workflow plugin and CLI for GitHub Copilot (`1.0.106-8`), Claude Code (`2.1.299`), and Gemini CLI (`0.32.1`), built on top of Jesse Vincent's Superpowers skills.

When I started running coding agents across full features and bug fixes, two failure modes kept repeating:
1. **Instruction bloat:** Long rule files ate context before the agent read a single source file, causing compaction loss mid-task.
2. **Unmeasured "green PR" claims:** Agents reported tasks "done" because unit tests passed, even when diffs skipped edge cases, drifted from architecture docs, or needed fix-up commits days later.

`dev-loop` addresses both constraints with small standing rules and deterministic Node.js (`>= 20`) scripts:

- **Strict startup byte ceiling (`<= 15,000` UTF-8 bytes):** The core rule (`com.github.copilot/rules/core.mdc`, synced byte-for-byte to `dev-loop-context.md`) is `44` lines (`7,798 <= 15,000` startup bytes combined with `AGENTS.md` in `0.5.24`). Project-specific test tiers and review checklists stay out of startup context until needed.
- **Deterministic review routing (`prepare-review-panel.mjs`):** Instead of running a heavy multi-agent review on a two-line fix—or skipping independent review on a risky change—a local router classifies each diff into `exempt`, `single`, or a parallel specialist `panel` (`2`–`4` domain reviewers) gated by a `skeptic-judge`.
- **Same-PR flow drift checks (`scan-flow-drift.mjs`):** Maps changed source paths against `docs/flows/INDEX.md` so important application flows stay accurate in the same pull request.
- **Objective 14-day survival telemetry (`collect-metrics.mjs`):** Measures `14`-day post-merge `git blame` line survival, `Durable first-pass yield` (enforcing a `90.0%` quality floor before optimizing token or runtime cost), and 5-bucket session bottlenecks (`modelSec`, `buildTestSec`, `pollSec`, `subagentSec`, `ioOtherSec`). You can run the metrics collector standalone on any GitHub repository without installing the plugin:
  `npx github:divydvd/dev-loop metrics --repo <owner/repo> --days 7`
- **Anti-tampering harness benchmark (`run-benchmark.mjs`):** Evaluates baseline vs. candidate rule changes across `6` isolated Git sandbox tasks (`B1`–`B6`: bug fix, trivial typo, TDD feature, flow-doc sync, no-rebase safety guard, and 3-strike blocked-stop limit).

Everything runs on Node.js `>= 20` built-in modules (`0` npm dependencies) under the `MIT` license. To try it in a repo:

```bash
npx github:divydvd/dev-loop init --host copilot   # or: claude | gemini
```

I would love feedback on the `14`-day survival metric and how others measure whether agent-authored PRs actually hold up after merge.

## Verified Source Mapping

| Claim in draft | Repository source |
| --- | --- |
| `44`-line `core.mdc`, `<= 15,000` startup byte ceiling (`7,798` bytes in `0.5.24`) | `com.github.copilot/rules/core.mdc`, `scripts/check.mjs`, `CHANGELOG.md` (`## 0.5.24`) |
| Verified hosts: Copilot `1.0.106-8`, Claude Code `2.1.299`, Gemini CLI `0.32.1` | `docs/reference/application-checks.md` (`## Supported hosts`), `scripts/portability-contract.test.mjs` |
| Deterministic `exempt` / `single` / `panel` + `skeptic-judge` router | `skills/dev-loop/scripts/prepare-review-panel.mjs`, `skills/dev-loop/references/review-panel.md` |
| `14`-day post-merge survival & `90.0%` `Durable first-pass yield` floor | `scripts/collect-metrics.mjs`, `skills/infra-review/SKILL.md` (`## 4. Choose the changes`) |
| `6` anti-tampering benchmark tasks (`B1`–`B6`) | `scripts/run-benchmark.mjs`, `docs/reference/application-checks.md` (`## Executable harness benchmark`) |
| Zero npm dependencies, Node `>= 20`, `MIT` license | `package.json`, `LICENSE`, `scripts/check.mjs` |

## Conclusion

All launch claims map to executable checks or committed history in `divydvd/dev-loop`. After `M1` (`#58`), `M2` (`#59`), and `M3` merge to `main`, run the `gh repo edit` command above, optionally render `docs/assets/demo.gif` with `vhs docs/assets/demo.tape`, and post the `Show HN` submission. No owner decision is needed before reviewing this Milestone 3 pull request; the main post-launch risk is unauthenticated `gh` rate limits when external users run `metrics`, which `README.md` documents upfront (`gh` CLI authenticated).
