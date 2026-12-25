# Deterministic Anti-Slop Loop Design (`M1`, `M2`, and `M5`)

## Abstract
Prose rules in instructions and review checklists decay when context grows, so coding agents repeat avoidable defects and write excuse comments or suppressions. This design upgrades `divydvd/dev-loop` (`M1`, `M2`) and `divydvd/SmarType` (`M5`) with deterministic diff checks, rule-to-check graduation, user-POV feature maps, and stateful property verification. The expected result is three independent pull requests (`<= 400` production lines each) that catch mechanical slop automatically while keeping `core.mdc` at `0` added lines and `+0` startup bytes.

## Definitions
- **Slop escape:** A code or comment pattern that silences a check or hides a root cause instead of fixing it (for example `@Suppress`, `eslint-disable`, `setTimeout` symptom delays, or workaround comments).
- **Rule graduation:** The conversion of a recurring prose review rule into an executable check whose error message tells the agent which API or pattern to use instead.
- **Shadow mode:** A rollout stage where a new check runs and reports structured findings for one week without failing CI (`exit 0` unless `--strict` is set).
- **User-POV feature map:** A repository document (`docs/testing/feature-map.md`) that lists each user-visible feature's click path, stable accessibility selectors, states, driver command, and required proof.
- **Stateful property test:** An automated test that runs generated operation sequences against a real component and compares its state after every step against a simple reference model.
- **Statechart:** A diagram (written in Mermaid `stateDiagram-v2`) of finite user-visible states, events, guards, and transitions, bounded to `<= 500` states.

## Intent and Why Now
Lauren Tan's `@poteto` setup ("All Code Is Slop (Except Mine)" and `backnotprop/pstack`) shows why prose-heavy AI coding loops still leak regressions:
1. `dev-loop` currently rejects mechanically automatable findings in `infra-review`'s `Validator` (`REJECT: automatable-mechanically`) instead of graduating them into executable checks with agent-remediation messages.
2. Reviewers spend tokens catching mechanical slop escapes (`@Suppress`, `eslint-disable`, magic `setTimeout`/`postDelayed` hacks, and multi-line excuse comments) that a fast diff scanner can flag before review starts.
3. `flow-docs` maps internal code paths (`docs/flows/`), while `testing.md` treats property tests as rare edge tools and lacks a standard user-POV feature map (`docs/testing/feature-map.md`) and verification CLI subcommand contract.
4. `SmarType` still enforces several mechanical invariants only in prose inside `.github/skills/smartype-review-checklist/SKILL.md` (for example `flog*` vs `android.util.Log`/`println`, the `runBlocking` ceiling of `35` under `app/src/main`, `prefs.internal.isPremium` feature-gate bans, `DropdownMenu` bans inside `ime/`, and `FirestoreCollections` string-literal rules).

## Owner Decisions (Confirmed)
1. **Selected wave (`top3_both_repos`):** Deliver Milestones `M1` and `M2` in `divydvd/dev-loop` and Milestone `M5` in `divydvd/SmarType` as independent pull requests.
2. **PR size and independence (`Core Rule 11`):** Keep each PR to one concern and `<= 400` changed production lines on an independent `main` base (`skills/dev-loop/references/milestones.md`).
3. **Startup budget and `core.mdc` safety:** Keep `com.github.copilot/rules/core.mdc` generic and within the `60`-line and `15,000`-byte startup limits (`0` diff lines to `core.mdc` in this wave).

## Goals, Non-Goals, and Anti-Goals

### Goals
- Add a deterministic diff scanner (`scripts/scan-slop-escapes.mjs`) in `dev-loop` and inject its shadow-mode summary into `prepare-review-panel.mjs` reviewer packets (`M1`).
- Turn `infra-review` Gate-5 (`automatable-mechanically`) rejections and repeated prose rules into structured **check-graduation candidates** with remediation-message, historical-proof, shadow-mode, and prose-retirement rules (`M1`).
- Add a user-POV feature map template (`skills/dev-loop/assets/feature-map.md`), standard verification CLI subcommand guidance (`launch`, `doctor`, `drive`, `evidence`, `cleanup`), stateful property testing guidance, and user-POV Mermaid statechart guidance (`M2`).
- Implement concrete zero-dependency invariant/ratchet checks, a `docs/testing/feature-map.md` baseline, and a stateful model-based unit test in `divydvd/SmarType` (`M5`).

### Non-Goals (Deferred to Wave 2)
- `M3`: `skills/dev-loop/scripts/audit-prose-bloat.mjs` (startup prose linter across repos).
- `M4`: Standalone `automate-me` workflow miner across `~/.copilot/session-state` transcripts.
- Changing `divydvd/verdict` binary subcommands in this wave (`M5` documents and wraps `SmarType`'s verification subcommands around existing `verdict` and `adb` primitives without modifying `divydvd/verdict`).

### Anti-Goals (Failure Even If Tests Pass)
- Adding lines to `com.github.copilot/rules/core.mdc` or exceeding `5,500` UTF-8 bytes in `skills/dev-loop/assets/project-profile.md`.
- Blocking a legitimate external platform/OEM workaround when the code cites a verified external issue or platform contract.
- Installing new third-party Gradle/npm packages or editing `app/lint.xml` in `divydvd/SmarType` without separate owner approval.
- Touching `.github/workflows/` in `divydvd/SmarType` (`Risky areas: Release, signing, and deploy`) when local and existing test-tier integration suffices for the 1-week shadow rollout.
- Replacing required `Test tiers`, device tests, or independent agent reviews with static regex checks.

## Milestone Architecture and Independence

| Milestone | Repo | Base branch | Execution surface | Production line budget | Real dependencies |
| --- | --- | --- | --- | --- | --- |
| `M1` | `divydvd/dev-loop` | `main` | Current worktree (`divydvd-lauren-tan-ai-coding-analysis`) | `~210` lines (`<= 400`) | None |
| `M2` | `divydvd/dev-loop` | `main` | Independent child session worktree | `~45` lines (`<= 400`; mostly Markdown/assets + tests) | None (`Core Rule 21` manifest-version merge sync if merged second) |
| `M5` | `divydvd/SmarType` | `main` | Independent child session in `SmarType` (`a5505bf8-572d-4015-a206-fb0f1a718fc3`) | `~260` lines (`<= 400`) | None (`M5` authors `SmarType` files directly without waiting for plugin release) |

**Parallel manifest rule (`M1` and `M2` in `divydvd/dev-loop`):**
- Both `M1` and `M2` branch independently from `origin/main` (`v0.5.30`) and bump all 6 versioned manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, and `package.json`) to `0.5.31` while open.
- Neither PR merges without explicit owner authorization (`Core Rule 21`). After the owner merges one PR, the remaining open `dev-loop` branch merges `origin/main` into its working branch (never rebasing or force-pushing), bumps the 6 manifests to `0.5.32`, reruns `node scripts/check.mjs` and focused independent review, and pushes once.

---

## Detailed Design: Milestone `M1` (`divydvd/dev-loop`)
**Concern:** Deterministic slop-escape diff scanner + `infra-review` prose-to-check graduation pipeline.

### 1. New CLI: `scripts/scan-slop-escapes.mjs`
A zero-dependency Node ESM CLI (`>= 20`) exported both as `scanSlopEscapes(options)` and as a CLI:
```bash
node scripts/scan-slop-escapes.mjs \
  --repo-root <path> \
  --base <git-ref> \
  --head <git-ref-or-WORKTREE> \
  [--strict] \
  [--json]
```
- **Scope filtering:** Scans **added lines only** (`+` lines in unified `0`-context git diff, plus untracked files when `--head WORKTREE`) in production files. Skips test files (`*.test.*`, `*_test.*`, `*Test.kt`, `*Tests.swift`, `test/`, `tests/`, `__tests__/`, `androidTest/`), Markdown/docs (`*.md`, `docs/`), lockfiles, and generated assets (`skills/dev-loop/scripts/prepare-review-panel.mjs` classification rules reused so production vs test/doc classification matches Step 5).
- **Four deterministic rule families:**
  1. `suppression-added`: `@Suppress`, `@SuppressWarnings`, `eslint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `# noqa`, `# type: ignore`, `#[allow(`, `// nolint`.
     - *Remediation field:* `"Fix the underlying type or lint error instead of suppressing it. If an external API forces the cast or warning, isolate it in one typed adapter and cite the upstream contract."`
  2. `symptom-delay-hack`: `setTimeout(`, `postDelayed(`, `Thread.sleep(`, `requestAnimationFrame(`, or `delay(` added in UI/editor/command paths alongside timing literals or retry/race comments. (Plain explicit timeout constants such as `AbortSignal.timeout(...)` or network deadlines named `*TimeoutMs` are excluded.)
     - *Remediation field:* `"Do not mask ordering or lifecycle races with timer delays. Await the deterministic state transition, callback, or bounded readiness signal."`
  3. `excuse-comment`: Added comments matching excuse phrases (`/\b(workaround|hack|temporary fix|fine for now|do not remove|don't remove|too risky to|kludge)\b/i`) that do **not** cite a concrete verifiable tracker/spec ID (`https://`, `b/<digits>`, `FB<digits>`, `rdar://<digits>`, `Issue #<digits>`, `RFC <digits>`; vague words alone such as `"OEM"` or `"Android API"` do not qualify).
     - *Remediation field:* `"Remove the excuse comment and fix the root cause (Core Rule 12), or link the exact external tracker URL or issue/RFC ID that requires this boundary."`
  4. `comment-bloat-block`: `>= 5` consecutive added single-line comment lines (`//` or `#`, excluding file headers, license headers, JSDoc/KDoc `/** ... */`, and Rust `///` doc comments) inside a function body.
     - *Remediation field:* `"Replace multi-line defensive narrative comments inside function bodies with clearer symbol/type names or a small helper."`
- **External-reference handling across modes (`[Builder call]`):**
  - Every finding carries `citedExternalRef: true | false` (true only when the added line or immediately preceding comment line cites a concrete URL or tracker/RFC ID: `https://...`, `b/\d+`, `FB\d+`, `rdar://\d+`, `Issue #\d+`, or `RFC \d+`).
  - In **shadow / Step-5 review-packet mode**, `suppression-added` and `symptom-delay-hack` findings are **always reported** (never hidden by a comment) so reviewers can verify that a cited external contract is genuine rather than an agent alibi.
  - In **`--strict` mode**, findings with `citedExternalRef: true` on `suppression-added`, `symptom-delay-hack`, or `excuse-comment` are emitted as `severity: "advisory"` and do not trigger `exit 1`; uncited findings and vague excuse text trigger `severity: "blocking"` (`exit 1`).
- **Exit behavior:**
  - Default (shadow mode): always exits `0` on valid CLI arguments (`exit 2` only on invalid flags or unreadable repo/ref), returning `{ status: "ok", mode: "shadow", findingsCount, byRule, findings: [...] }`.
  - `--strict`: exits `1` when `findingsCount > 0`.
- **Untrusted content hygiene:** Matched source snippets are truncated to `<= 160` chars, secrets are redacted (`ghp_`, `github_pat_`, `sk-`, `AKIA`, Bearer tokens), and findings carry `untrusted: true`.

### 2. Step-5 Review Packet Integration (`prepare-review-panel.mjs` + `review-panel.md`)
- `skills/dev-loop/scripts/prepare-review-panel.mjs` calls `scanSlopEscapes({ repoRoot, base, head })` when building review packets.
- Packet JSON adds `slopEscapes: { mode: "shadow", findingsCount, byRule, findings }` (capped to top `20` findings in rendered Markdown packets so packet size stays bounded).
- Rendered `<role>-packet.md` includes a compact `## Deterministic Slop-Escape Scan (Shadow Mode)` section listing any flagged `file:line`, rule ID, and remediation hint, instructing the reviewer to confirm in source whether each hit is a real root-cause bypass or a justified external platform boundary.
- `skills/dev-loop/references/review-panel.md` documents this packet field (~6 lines).

### 3. Prose-to-Check Graduation in `infra-review`
- **`skills/infra-review/scripts/mine-pr-evidence.mjs`:**
  - Scans addressed inline review comments and `14-day` fix-up diffs for deterministic mechanical signatures (banned API/import call, missing wrapper/authority helper, raw string collection/selector literal, count ratchet, or lint suppression) and emits `mechanicalCandidates` (`<= 5` entries, untrusted-redacted) alongside `addressedThreads` and `fixupSignals`, plus `activeRulesReadyForGraduation` (active checklist rules in `docs/testing/review-checklist.md` with `Confirmed catches >= 2` whose check text matches a grep/AST/path pattern and does **not** already contain `(shadow: `).
- **`skills/infra-review/references/rule-miner.md` & `skills/infra-review/SKILL.md`:**
  - Update Gate 5 (`automatable-mechanically`): instead of discarding a mechanically automatable pattern, `Validator` emits **`GRADUATE_TO_CHECK: automatable-mechanically`** with a required 5-part graduation spec:
    1. **Target repo and script/lint path** (project CI/check script, existing linter config, or `dev-loop` script). **`[Builder call]` Write-scope boundary:** `infra-review` Section 5 `Project PR` may include a zero-dependency shadow-mode check script and its unit test within Section 4's existing 3-change ceiling, provided it adds **no** new third-party dependency and edits **no** project `Risky areas` (such as `.github/workflows/`); if enforcement requires a new dependency or a `Risky areas` workflow edit, `infra-review` outputs the 5-part graduation spec in the report for an owner-approved task instead of editing risky files directly.
    2. **Agent-teaching error message** (must state *what failed* and *the exact replacement API, wrapper, or pattern* to use instead — never a bare `"forbidden pattern"` string).
    3. **Historical defect proof** (must fail on at least `1` real diff from the cited PR evidence and pass on a clean control fixture).
    4. **1-week shadow rollout** (`exit 0` logging/packet reporting for 1 week before `--strict` blocking, matching `infra-review` Section 4).
    5. **Two-phase shadow-to-retirement lifecycle (`[Builder call]`):**
       - **Week N (shadow rollout):** Clean existing violations or record an explicit monotonically non-increasing ratchet ceiling. Keep any existing `docs/testing/review-checklist.md` row in `## Active rules` and append `(shadow: <path>)` so human/agent review still enforces the rule during the non-blocking shadow week and `mine-pr-evidence.mjs` does not re-propose it.
       - **Week N+1 (`--strict` promotion):** After one observed week with `0` false positives, promote the check to `--strict` blocking and move the checklist row from `## Active rules` to `## Retired or automated rules` with reason `automated in <path>` (deleting duplicate prose).
- **Skill path validation compliance:** Every repo-root script command in `skills/*/SKILL.md` uses `node <dev-loop-checkout>/scripts/...` so `scripts/check.mjs` inline-backtick validation passes.

---

## Detailed Design: Milestone `M2` (`divydvd/dev-loop`)
**Concern:** User-POV feature map template, standard verification CLI subcommand contract, stateful property testing, and user-POV Mermaid statecharts.

### 1. New Asset: `skills/dev-loop/assets/feature-map.md` (`+0` startup bytes)
Template for `<project-repo>/docs/testing/feature-map.md`, loaded only when planning or verifying UI/user-visible flows (never at session startup):
- Columns / sections per feature:
  - **Feature ID & User goal** (plain user outcome, linked to permanent `regression-matrix.md` case IDs and `docs/flows/<flow>.md` when present).
  - **Entry path (user POV)** (exact launch surface and user navigation steps).
  - **Stable selectors** (`testTag`, `accessibilityIdentifier`, `contentDescription`, ARIA `role` + accessible name; explicitly bans brittle CSS class chains, Nth-child indices, and raw screen coordinates unless documented as a temporary `Test tool feedback` gap).
  - **States to exercise** (empty, loading, happy path, error/offline, permission/incognito/locked boundary, undo/cancel).
  - **Verification CLI command** (the repo's deterministic driver command for this feature).
  - **Required proof** (state assertion + happy-flow video/screenshot rule at final Step-6 `HEAD`).
  - **Known gotchas** (for example keyboard focus theft, IME visibility, auth boundary).

### 2. Verification Driver CLI Contract (`skills/dev-loop/references/testing.md` + `assets/project-profile.md`)
- Document a lightweight, tool-agnostic **Verification CLI subcommand pattern** in `skills/dev-loop/references/testing.md` for projects with UI, device, browser, or server flows (without requiring new dependencies):
  - `doctor` (preflight environment, single device/server readiness, unlocked state; exits `2` on `BLOCKED`),
  - `launch` (build/install/open target under safe identity check),
  - `drive <feature-id>` (exercise the feature through stable selectors using synthetic data),
  - `evidence` (capture structured assertions, logs/reason codes, screenshots, and final Step-6 happy-flow video outside the repo),
  - `cleanup` (restore test settings/data and release grants **without** deleting saved evidence and **without** name-based `pkill`/`killall`).
- Add one compact optional pointer line under `### Regression matrix` in `skills/dev-loop/assets/project-profile.md`:
  - `- **Feature map (optional):** <\`docs/testing/feature-map.md\` (from \`assets/feature-map.md\`, loaded at test planning/verify, +0 startup bytes); or "none">`
  - Budget check: `assets/project-profile.md` is currently `~3,950` bytes and stays `< 4,200` bytes (well under the `5,500`-byte ceiling).

### 3. Stateful Property Testing & User-POV Statecharts (`testing.md` + `skills/flow-docs/SKILL.md`)
- Update `skills/dev-loop/references/testing.md` (`## Assess relevant categories` and a short `### Stateful models and statecharts` subsection):
  - When a substantive change modifies a **stateful lifecycle** (editor buffer/selection/undo, sync/queue retries, quota/entitlement transitions, parser/serializer round-trips, or ledger/session state machines), require either:
    1. A **stateful model/property test** (generated action sequences with a deterministic PRNG seed in the repo's existing test runner—or an already-installed property library—checking state invariants against a reference model after every action, without installing new packages by default), or
    2. An explicit exclusion reason in the saved test matrix explaining why example cases suffice.
  - When a spec, flow doc, or bug fix addresses a multi-state user flow (`3+` user-visible states or `2+` interacting async actors), include a **user-POV Mermaid `stateDiagram-v2`** (`<= 500` states; states named after what the user or caller observes, not private helper methods). For a state-transition bug fix, record the **shortest counterexample transition path** in the test matrix or PR body and lock it with a regression test.
- Update `skills/flow-docs/SKILL.md` and `skills/flow-docs/assets/flow-doc.md` so multi-state flow docs include a compact user-POV `stateDiagram-v2` block when states/guards drive pitfalls.
- Preserve every existing requirement in `scripts/testing-contract.test.mjs` and `docs/reference/application-checks.md`.

---

## Detailed Design: Milestone `M5` (`divydvd/SmarType`)
**Concern:** Concrete deterministic anti-slop checks, user-POV feature map, and stateful model test in `divydvd/SmarType`.

### 1. Zero-Dependency Agent Invariant & Ratchet CLI: `scripts/ci/check_agent_invariants.py`
Implemented in standard-library Python 3 (matching `scripts/ci/dictation_reports.py` and `scripts/ci/test_dictation_reports.py`), with **zero** new dependencies, **zero** changes to `app/lint.xml`, and **zero** edits to `.github/workflows/` (avoiding `Risky areas: Release, signing, and deploy` while running in 1-week shadow/local test-tier mode first):
- Supports `--repo-root`, `--base <git-ref>`, `--head <git-ref|WORKTREE>`, `--strict`, and `--json`.
- Enforces 6 concrete rules graduated directly from `.github/skills/smartype-review-checklist/SKILL.md` and `docs/agent-operations.md`, each emitting an **agent-teaching remediation message** naming the exact `SmarType` replacement API:
  1. **`ime-raw-android-log`** (diff + path check under `app/src/main/kotlin/**/ime/**` and input paths): bans `android.util.Log.` and `println(` / `print(`.
     - *Remediation:* `"Do not use android.util.Log or println in IME/app code (typed-text privacy risk). Use flogInfo/flogDebug/flogWarning/flogError from bha.keys.smartype.lib.devtools.Flog with reason codes only, never user text."`
  2. **`runblocking-ratchet`** (repo-wide monotonically non-increasing ratchet on `app/src/main/**`): counts `runBlocking\s*[({]` under `app/src/main` and fails if count exceeds the recorded ceiling (`<= 35`, matching `smartype-review-checklist` at `ea19d4f`, auto-suggesting lowering the ceiling when count drops).
     - *Remediation:* `"runBlocking count under app/src/main increased (<actual> > <ceiling>). Do not block the key/UI path; use a coroutine scope (viewModelScope / service scope) or suspend function."`
  3. **`internal-premium-gate-bypass`** (diff check under `app/src/main/**` outside billing/entitlement sync tests/previews): flags `prefs.internal.isPremium` reads in `ime/` or feature UI gates.
     - *Remediation:* `"Never gate a feature on prefs.internal.isPremium. Read entitlement state from FlorisApplication.paymentClient (see docs/payment-sdk-architecture.md)."`
  4. **`ime-focus-stealing-popup`** (diff check under `app/src/main/kotlin/**/ime/**`): flags `DropdownMenu(`, `AlertDialog(`, `Popup(`, or `Dialog(` inside IME composables.
     - *Remediation:* `"Never use DropdownMenu, Popup, or Dialog inside ime/ UI because popup windows steal focus and hide the keyboard. Render an inline keyboard panel with rememberKeyboardPanelColors() or rememberAiPanelColors()."`
  5. **`preview-colors-in-ime`** (diff check under `app/src/main/kotlin/**/ime/**` excluding `*Preview*`): flags `rememberAppKeyboardPanelColors(`.
     - *Remediation:* `"rememberAppKeyboardPanelColors() is only for settings/theme previews (#441). Inside IME panels, use rememberKeyboardPanelColors() or rememberAiPanelColors()."`
  6. **`slop-suppression-or-baseline-growth`** (diff check on `app/lint-baseline.xml` added `<issue` blocks and added `@Suppress` / `eslint-disable` / `@ts-ignore` without external-contract rationale):
     - *Remediation:* `"Do not grow app/lint-baseline.xml or add lint/type suppressions to silence warnings (AGENTS.md Review checklist). Fix the underlying lint/type issue."`
- Tested by `scripts/ci/test_check_agent_invariants.py` (`python3 -m unittest scripts/ci/test_check_agent_invariants.py`), including positive failure fixtures derived from real historical defect patterns and clean control fixtures.
- Referenced in `.github/skills/smartype-review-checklist/SKILL.md` and `.github/skills/smartype-testing/SKILL.md` as a 1-week shadow check (`python3 scripts/ci/check_agent_invariants.py --base origin/main --head HEAD --json`), ready to flip to `--strict` in CI after 1 shadow week.

### 2. `SmarType` User-POV Feature Map (`docs/testing/feature-map.md`)
- Created from `M2`'s user-POV feature-map structure and linked to `docs/testing/regression-matrix.md` and `docs/flows/INDEX.md` (`+0` startup bytes; `docs/testing-with-verdict.md` is untouched so the 20 repo-root discovery tests in `SmarType` stay intact).
- Maps the 5 core user-visible `SmarType` surfaces with real `testTag`/accessibility selectors, `verdict` + `adb` driver commands (`doctor`/`baseline`/`drive`/`evidence`/`restore`), states, and privacy/device gotchas:
  1. Core typing, candidates row, autocorrect commit, and backspace undo (`ime/editor/`).
  2. Smartbar inline tools & Quick Notes / clipboard insertion boundaries (including incognito/password rules).
  3. AI panel & Translate inline panel (`rememberAiPanelColors()`, verified editor range capture/replace).
  4. Dictation / voice input handoff (`stateDiagram-v2` of idle -> recording -> transcribing -> committed/cancelled).
  5. Settings & theme preview surface (`bha.keys.smartype.debug` activity launch, no personal app interaction).

### 3. Stateful Seeded Model Test in `SmarType`
- Add one deterministic seeded stateful model test (`<= 120` test lines, Kotlin JUnit4 using `kotlin.random.Random(seed)` with zero new Gradle dependencies) in the pure JVM/unit test tier exercising multi-step state sequences (for example composing -> candidate commit -> backspace undo -> cursor move -> incognito toggle -> rapid cancel/re-entry) against a compact reference state model across `200` seeded sequences, reporting the exact seed and shortest action sequence on failure.
- Note on risky areas in `SmarType`: `M5` adds only `scripts/ci/check_agent_invariants.py`, `scripts/ci/test_check_agent_invariants.py`, `docs/testing/feature-map.md`, skill doc references in `.github/skills/smartype-{testing,review-checklist}/SKILL.md`, and a pure unit test file (`app/src/test/...`), without modifying production code in `payments/`, `auth/`, `functions/`, `.github/workflows/`, or `ime/editor/`.

---

## Builder Decisions Left Open vs Settled Defaults
- **`[Builder call]` Scanner language in `dev-loop` vs `SmarType`:** `dev-loop` uses Node ESM (`.mjs`, `node:test`) to match `scripts/check.mjs` and `prepare-review-panel.mjs`; `SmarType` uses standard-library Python 3 (`scripts/ci/check_agent_invariants.py` + `unittest`) to match `scripts/ci/dictation_reports.py` and avoid Gradle/npm overhead on the 8 GB Mac.
- **`[Builder call]` Shadow-mode exit code:** Both `scan-slop-escapes.mjs` and `check_agent_invariants.py` exit `0` by default (shadow mode) and exit `1` only when `--strict` is passed, matching `infra-review` Section 4 (`"A new automatic check runs in shadow mode for a week first: it logs, and it does not block"`).
- **`[Builder call]` External-tracker exemptions do not hide shadow findings:** Concrete tracker/RFC IDs (`https://...`, `b/\d+`, `Issue #\d+`, `RFC \d+`) downgrade `--strict` hits to `advisory` so valid platform adapters pass CI, while Step-5 review packets still show every suppression and timer with `citedExternalRef` so agents cannot hide alibis from review.
- **`[Builder call]` `infra-review` graduation write scope & 2-step retirement:** `infra-review` `Project PR`s may ship zero-dependency shadow check scripts outside `Risky areas` (emitting a spec instead if dependencies or `.github/workflows/` edits are needed), and checklist rows keep an active `(shadow: <path>)` tag during the shadow week before moving to `## Retired or automated rules` upon `--strict` promotion.
- **`[Builder call]` Packet truncation:** `prepare-review-panel.mjs` caps rendered `slopEscapes` findings in `<role>-packet.md` to `20` items (while preserving `findingsCount` and `byRule` totals) so large refactors cannot blow up reviewer context windows.
- **`[Builder call]` Seeded property-test runner:** Neither `dev-loop` nor `SmarType` installs `fast-check` or `kotest-property`; deterministic seeded generators in built-in `node:test` / Kotlin `Random(seed)` provide reproducible shrinking/trace output with zero supply-chain or build-cache churn.

## Verification Strategy
1. **`M1` (`divydvd/dev-loop`):**
   - `node --test scripts/scan-slop-escapes.test.mjs scripts/prepare-review-panel.test.mjs scripts/mine-pr-evidence.test.mjs`
   - `node scripts/check.mjs` + full existing `node --test scripts/*.test.mjs` suite
   - Temporary Copilot home smoke test (`copilot instruction list` and `copilot skill list`)
   - Superpowers `writing-skills` application check on changed `infra-review` / `dev-loop` skill instructions
   - Independent review panel before first push (`Core Rule 23`)
2. **`M2` (`divydvd/dev-loop`):**
   - `node --test scripts/testing-contract.test.mjs scripts/budget-mode.test.mjs` + new assertions for `assets/feature-map.md`, verification CLI subcommands, and stateful model/statechart guidance
   - `node scripts/check.mjs` + temporary Copilot home smoke test
   - Fresh consuming-agent `writing-skills` RED/GREEN application check from `docs/reference/application-checks.md` (`AGENTS.md` testing-instruction requirement)
   - Independent review panel before first push (`Core Rule 23`)
3. **`M5` (`divydvd/SmarType`):**
   - `python3 -m unittest scripts/ci/test_check_agent_invariants.py`
   - `python3 scripts/ci/check_agent_invariants.py --base origin/main --head HEAD --json`
   - `scripts/lowmem/gradlew` targeted JVM unit test for the new seeded stateful model test (strictly one heavy Gradle workload at a time on the 8 GB Mac; no device test needed if `app/src/main` is untouched per `SmarType` `AGENTS.md`)
   - `git diff --check origin/main...HEAD` + independent review panel before first push (`Core Rule 23`)

## Conclusion
This design turns `@poteto`'s strongest deterministic practices into three small, independent PRs across `divydvd/dev-loop` (`M1`, `M2`) and `divydvd/SmarType` (`M5`) without adding a single byte to startup instructions. Next, after a fresh builder-check review and your approval of this design (`Core Rule 5`), I will write the implementation plans (`writing-plans`), execute `M1` here while coordinating `M2` and `M5` in isolated child sessions, and open all three reviewed PRs. The main risk is false positives on legitimate platform workarounds, which we mitigate by starting both scanners in 1-week shadow mode and exempting comments that cite concrete external platform issues.
