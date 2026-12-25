# Feature Map, Verification CLI Contract, and Stateful Testing (`M2`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `4` tasks `<= 6`, `Risky area: none`) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Agents often test user interfaces with fragile CSS chains or raw coordinates, invent ad-hoc verification scripts, and check complex state lifecycles with only two static examples. This plan delivers Milestone `M2` in `divydvd/dev-loop` (`~145` production lines, `0` edits to `com.github.copilot/rules/core.mdc`, `+0` startup bytes): an on-demand `skills/dev-loop/assets/feature-map.md` template, a tool-agnostic Verification CLI subcommand contract, stateful model/property testing rules, and user-POV Mermaid `stateDiagram-v2` diagrams. As a result, consuming agents plan and verify visible flows and stateful lifecycles deterministically without adding runtime dependencies or startup context weight.

**Goal:** Add an on-demand user-POV feature map asset, a standard `5`-subcommand verification driver CLI contract, stateful property-test requirements, and user-POV `stateDiagram-v2` guidance across `dev-loop` and `flow-docs` (`v0.5.31`).

**Architecture:** Keep startup cost at `+0` bytes by leaving `com.github.copilot/rules/core.mdc` (`44` lines) and `dev-loop-context.md` untouched, placing the new template in `skills/dev-loop/assets/feature-map.md`, adding one optional pointer line to `skills/dev-loop/assets/project-profile.md` (`<= 5,500` UTF-8 bytes), and documenting the verification CLI and stateful-model contracts in `skills/dev-loop/references/testing.md`, `skills/flow-docs/SKILL.md`, and `skills/flow-docs/assets/flow-doc.md`. Lock all wiring and byte ceilings in `scripts/testing-contract.test.mjs` and validate agent behavior with `writing-skills` RED/GREEN subagents.

**Tech Stack:** Node.js ESM (`node:test`, `node:assert/strict`, zero npm dependencies), Markdown skills/references/assets, Mermaid `stateDiagram-v2`.

**Spec:** Owner-approved Milestone `M2` design specification from parent coordinator session (`docs/superpowers/specs/2026-12-10-deterministic-anti-slop-loop-design.md`, `Core Rule 5` `decision=approve`).

---

## Acceptance record
- **Goal:** Ship Milestone `M2` (`v0.5.31`) as a standalone pull request against `main` with `skills/dev-loop/assets/feature-map.md`, the Verification CLI subcommand contract, stateful model/property test rules, and user-POV `stateDiagram-v2` support (`+0` startup bytes, `0` edits to `core.mdc`).
- **Done when:**
  - [x] `skills/dev-loop/assets/feature-map.md` exists (`+0` startup bytes, loaded only at UI/visible-flow test planning or Step-6 verification) and defines all `7` required sections/columns: `Feature ID & User goal`, `Entry path (user POV)`, `Stable selectors` (banning brittle CSS class chains, Nth-child indices, and raw screen coordinates unless recorded as a temporary `Test tool feedback` gap), `States to exercise`, `Verification CLI command`, `Required proof`, and `Known gotchas`.
  - [x] `skills/dev-loop/assets/project-profile.md` stays well under `5,500` UTF-8 bytes and includes `- **Feature map (optional):** <\`docs/testing/feature-map.md\` (from \`assets/feature-map.md\`, loaded at test planning/verify, +0 startup bytes); or "none">` under `### Regression matrix`.
  - [x] `skills/dev-loop/references/testing.md` defines the zero-dependency Verification CLI subcommand contract (`doctor` exiting `2` on `BLOCKED`, `launch`, `drive <feature-id>`, `evidence`, and `cleanup` preserving saved evidence and forbidding name-based `pkill`/`killall`), stateful lifecycle property/model test rules (deterministic PRNG seed + reference-model invariant check after every action in the existing runner, or an explicit matrix exclusion reason), user-POV Mermaid `stateDiagram-v2` rules (`<= 500` states), and shortest counterexample transition paths for state-transition bug fixes.
  - [x] `skills/flow-docs/SKILL.md` and `skills/flow-docs/assets/flow-doc.md` include a compact user-POV `stateDiagram-v2` block for multi-state flows (`3+` user-visible states or `2+` interacting async actors) when states/guards drive pitfalls, without triggering false `scan-flow-drift.mjs` dead-reference warnings.
  - [x] `docs/reference/application-checks.md` (`## Rule/check map` and `## Risk-based testing`), `scripts/testing-contract.test.mjs`, `CHANGELOG.md`, and all `6` manifests (`0.5.31`) pass `node scripts/check.mjs`, all `14` CI test suites, temporary-home Copilot CLI smoke checks, `writing-skills` RED/GREEN consuming-agent checks, and independent review at `HEAD`.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at `<sha7>`.
  - `node --test scripts/testing-contract.test.mjs` and all `14` `.github/workflows/check.yml` test suites -> `0` failures at `<sha7>`.
  - Temporary `COPILOT_HOME` smoke test: `copilot plugin install`, `copilot instruction list`, and `copilot skill list` -> exit `0` and installed asset/reference check at `<sha7>`.
  - Superpowers `writing-skills` RED -> GREEN consuming-agent scenarios (`M2-RED-1`, `M2-RED-2`) plus baseline controls (`Cases 1, 10, V5`) -> recorded compliance verdicts.
  - No device test: `divydvd/dev-loop` is a Markdown and Node.js CLI plugin repository with no device or UI application (`AGENTS.md`).
- **Test matrix:** Saved below before implementation under `references/testing.md`.
- **Regression selection:** `divydvd/dev-loop` has no `docs/testing/regression-matrix.md`; its permanent baseline is `node scripts/check.mjs` plus the `14` suites in `.github/workflows/check.yml` (`T1`–`T5` select `check.mjs`, `testing-contract.test.mjs`, `budget-mode.test.mjs`, `init-project.test.mjs`, `scan-flow-drift.test.mjs`, `portability-contract.test.mjs`, `release.test.mjs`, and full-suite regression).
- **Size estimate:** `~145` production lines (`Task 1: 0`, `Task 2: ~80`, `Task 3: ~65`, `Task 4: 0`), excluding tests and docs; well under the `400`-line limit (`Core Rule 11`).
- **Milestone selection:** Milestone `M2` of the owner-approved `top3_both_repos` wave (`M1` in `divydvd/dev-loop`, `M2` in `divydvd/dev-loop`, `M5` in `divydvd/SmarType`). `M2` branches independently from `main` with zero file dependency on `M1` or `M5`.
- **Out of scope:** Edits to `com.github.copilot/rules/core.mdc` or `dev-loop-context.md`; edits to `skills/dev-loop/SKILL.md` approval/finish gates; adding npm packages; Milestone `M1` and Milestone `M5` deliverables.
- **Risky area:** `none` (`0` edits to `com.github.copilot/rules/core.mdc` and `0` edits to approval points or finish rules).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit or at a tested ancestor commit when no later commit changes that flow (uploaded or kept local outside the repo with its unuploaded reason in `## Screenshots`), unless that video check is explicitly waived by a direct typed owner chat message. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, no device for an unwaived device check, or a product decision. Normally, stop and report with the evidence. For an approved multi-milestone assignment, use `references/milestones.md`: defer the blocked milestone and its actual dependents, then continue only eligible independent work. During confirmed active absence mode, also apply the absence reference. Stop when no eligible work remains. Global safety stops and three failed fixes still require a stop.

### Milestone record (optional for multi-milestone assignments)

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M2` | User-POV `feature-map.md` template, `5`-subcommand Verification CLI contract, stateful property-test rules, and user-POV `stateDiagram-v2` support (`v0.5.31`) | `T1`–`T6` (`check.mjs`, `testing-contract.test.mjs`, all `14` CI suites, temporary-home CLI smoke test, `writing-skills` RED/GREEN checks, Step-5 review panel + follow-up `single` reviews) | None (`0` file overlap with `M1` or `M5`; branches directly from `main` at `eb1cc3e`) | `divydvd-feature-map-stateful-testing-m2` -> `main` (independent concern `<= 400` prod lines) | Project-specific `docs/testing/feature-map.md` instances and repo verification scripts live in consuming repositories (such as `M5` in `divydvd/SmarType`) | verified_local | `548d887` | Push once, open PR against `main`, verify CI + Copilot review, and send creator handoff |

- Overall assignment: Wave `top3_both_repos` (`M1` in parent coordinator session, `M2` in this session, `M5` in sibling `divydvd/SmarType` session). Completing `M2` delivers this PR for parent handoff; overall wave readiness remains tracked by the coordinator session.

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | `feature-map.md` `7`-field contract, `+0` startup bytes, and `project-profile.md <= 5,500` B with `Feature map (optional)` slot | yes | `skills/dev-loop/assets/feature-map.md`, `skills/dev-loop/assets/project-profile.md`, `core.mdc`, `AGENTS.md`, `dev-loop init` UTF-8 budget check | All `7` sections/selector bans + `sh -ec` subshell CLI exit preservation present; `core.mdc` stays `44` lines (`0` diff); `project-profile.md <= 5,500` B; `init-project` UTF-8 merge passes | automated | `scripts/testing-contract.test.mjs`, `scripts/budget-mode.test.mjs`, `scripts/init-project.test.mjs` | passed | `node --test scripts/testing-contract.test.mjs scripts/budget-mode.test.mjs scripts/init-project.test.mjs` (`project-profile.md` `4,953` B, `core.mdc` `44` lines, `0` failures) | `548d887` |
| T2 | Verification Driver CLI `5`-subcommand contract (`doctor`, `launch`, `drive <feature-id>`, `evidence`, `cleanup`) | yes | `skills/dev-loop/references/testing.md` | Defines all `5` subcommands, `exit 2` on `BLOCKED` in `doctor`, synthetic data + stable selectors in `drive`, external Step-6 video/evidence, and unconditional `finally`/`trap` `cleanup` preserving evidence without `pkill`/`killall` or new packages | automated | `scripts/testing-contract.test.mjs` | passed | `node --test scripts/testing-contract.test.mjs` (`39/39` passed) | `548d887` |
| T3 | Stateful model/property testing, user-POV `stateDiagram-v2` (`<= 500` states), shortest counterexample path, and `flow-docs` drift-scanner compatibility | yes | `skills/dev-loop/references/testing.md`, `skills/flow-docs/SKILL.md`, `skills/flow-docs/assets/flow-doc.md`, `scanFlowDrift` fixture with `stateDiagram-v2` + explicit `Key files` rows | Stateful lifecycle triggers, deterministic PRNG + reference-model invariant check or explicit matrix exclusion, user-POV `stateDiagram-v2` (`<= 500` states), counterexample lock, `0` false `deadRefs` on prose shorthands, and preserved `deadRefs` on explicit `Key files` / `./...` paths | automated | `scripts/testing-contract.test.mjs`, `scripts/scan-flow-drift.test.mjs` | passed | `node --test scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs` (`45/45` passed) | `548d887` |
| T4 | `docs/reference/application-checks.md` `Rule/check map`, `6`-manifest `0.5.31` parity, path hygiene, and full `14`-suite CI regression | yes | All modified repo files and `6` manifests at `0.5.31` + `CHANGELOG.md` | `check.mjs` exits `0`; all `Rule/check map` links resolve; `0` local machine paths; all `14` `check.yml` suites pass | automated | `scripts/check.mjs`, `.github/workflows/check.yml` suites | passed | `node scripts/check.mjs` (`check: no faults`); all `14` CI test suites passed | `548d887` |
| T5 | Installed Copilot CLI discovery and skill link resolution | yes | Temporary `COPILOT_HOME` installing current branch | `copilot instruction list` and `copilot skill list` exit `0`; `assets/feature-map.md`, `references/testing.md`, and `flow-docs` resolve inside installed plugin | automated smoke | Temporary `COPILOT_HOME` CLI check | passed | `copilot plugin install`, `copilot instruction list`, and `copilot skill list` exited `0`; `feature-map.md`, `testing.md`, and `flow-doc.md` verified inside `<COPILOT_HOME>` | `80ac7c2` (re-verified at final `HEAD`) |
| T6 | `writing-skills` RED -> GREEN consuming-agent compliance and baseline control preservation | yes | Fresh consuming subagents on `M2-RED-1`, `M2-RED-2`, and baseline controls (`Cases 1, 10, V5`) | RED shows baseline gaps; GREEN complies on stable selectors, `5` CLI subcommands, PRNG stateful model/exclusion, user-POV `stateDiagram-v2`, and shortest counterexample while preserving controls `1, 10, V5` | subagent application check | `docs/reference/application-checks.md` (`M2-FM1`, `M2-CLI1`, `M2-ST1`, `M2-SC1` + `1, 10, V5`) | passed | RED baseline captured on `eb1cc3e`; GREEN fresh subagents passed `M2-FM1`, `M2-CLI1`, `M2-ST1`, `M2-SC1`, and baseline controls `Cases 1, 10, V5, W2` | `1eb942d` |

- Category assessment: boundaries and byte limits -> `T1`, `T4` (`project-profile.md <= 5,500` B, `<= 15,000` startup B, `stateDiagram-v2 <= 500` states); state changes, concurrency, retries, and partial failure -> `T3`, `T6` (stateful lifecycles, async actor statecharts, counterexample paths); existing consumers and migration -> `T1`, `T3`, `T4`, `T5` (`init-project.mjs`, `scan-flow-drift.mjs`, `check.mjs`, `6` host manifests, Copilot CLI installer); UI and accessibility -> `T1`, `T2`, `T6` (semantic/a11y selector contract); permissions/security -> `T2`, `T4` (no `pkill`/`killall`, no local OS-username paths); performance -> excluded because `M2` adds static Markdown assets/guidance (`+0` startup bytes) and deterministic unit checks with no runtime loop.
- Owner waivers: none.
- Required blockers: none (`T1`–`T6` and Step-5 `panel` + `2` follow-up `single` reviews passed at `548d887`).
- Optional limits: none.
- Reassessment: Tasks `2` (`b589d93`), `3` (`1eb942d`), and Step-5 review follow-ups (`ab0cc2d`, `548d887`) re-verified against `T1`–`T5`; historical `T6` consuming-agent checks remain recorded at `1eb942d` with tightened contract tests (`M2-T1..4`) locking the review refinements at `548d887`.

---

## Global Constraints

- **Technical term definitions:**
  - **User-POV feature map (`docs/testing/feature-map.md`):** An on-demand repository table that maps each visible feature's user goal, navigation path, semantic UI selectors, states, deterministic CLI driver command, proof rules, and gotchas.
  - **Stateful model/property test:** A deterministic test that generates action sequences from a fixed pseudo-random number generator (`PRNG`) seed and checks state invariants against a simple in-memory reference model after each action.
  - **User-POV `stateDiagram-v2`:** A Mermaid state diagram (`<= 500` states) whose state and transition names describe what a user or external caller observes rather than private helper functions.
- Keep `com.github.copilot/rules/core.mdc` (`44` lines) and `dev-loop-context.md` completely untouched (`0` diff lines, `+0` startup bytes).
- Keep `skills/dev-loop/assets/project-profile.md <= 5,500` UTF-8 bytes and preserve every existing string matched by `testing-contract.test.mjs`, `budget-mode.test.mjs`, `device-handoff.test.mjs`, and `init-project.test.mjs`.
- Every inline backtick starting with `assets/`, `scripts/`, or `references/` inside `skills/*/**.md` must resolve to an existing file inside that skill directory (`scripts/check.mjs` `SKILL_LINK_RE`). Prefix example project scripts with `./scripts/...` or `<verify-cli>` so `SKILL_LINK_RE` never treats an example project command as a broken skill link.
- Never commit local machine OS-username or volume paths (macOS, Linux, or Windows home/volume directories) in `docs/reference/application-checks.md`, `CHANGELOG.md`, `README.md`, or this plan.
- Bump all `6` synchronized manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`) to `0.5.31` with a matching `## 0.5.31 (2026-12-10)` `CHANGELOG.md` entry.
- Write at least `80%` of prose in ASD-STE100 Simplified Technical English.

## Review Focus

1. **`SKILL_LINK_RE` false-positive trap inside `skills/dev-loop/**` and `skills/flow-docs/**`:** `scripts/check.mjs` flags any inline backtick matching `` `(assets|scripts|references)/...` `` that does not exist inside that skill directory; example verification commands in `feature-map.md` and `testing.md` must use `./scripts/verify-ui` or `<verify-cli>` while real skill links (`assets/feature-map.md`) must exist (pinned by `checkRepo` in Tasks 2 and 3).
2. **`project-profile.md` `5,500`-byte ceiling and `dev-loop init` UTF-8 merge budget:** Adding `- **Feature map (optional):** ...` (`~153` bytes) to `project-profile.md` (`5,382` bytes on `main`) would breach `5,500` bytes (`5,535` B) unless redundant words inside HTML comments are trimmed while keeping all existing tested headings and phrases intact (pinned in Task 2 `T1`).
3. **`scan-flow-drift.mjs` interaction with `stateDiagram-v2` blocks in `flow-docs`:** Adding a Mermaid `stateDiagram-v2` template section to `skills/flow-docs/assets/flow-doc.md` must stay inside fenced ```` ```mermaid ```` blocks and outside `CODE_SECTIONS` (`entry points`, `sequence`, `key files`, `tests`) so `scanFlowDrift` reports `0` false `deadRefs` on state labels containing slashes or dots (pinned in Task 3 `T3`).
4. **Zero-dependency constraint on stateful property tests and Verification CLI:** Agents under pressure rationalize either "skip stateful testing because `fast-check` is not installed" or "run `npm install fast-check`"; `testing.md` must explicitly state that a seeded PRNG loop (`mulberry32` / `LCG` in the repo's existing test runner) satisfies the requirement with zero new packages unless an explicit exclusion reason is recorded in the saved test matrix (pinned in Tasks 1, 3, and 4).
5. **`cleanup` safety boundary in Verification CLI:** Agents often clean up background processes with `pkill`/`killall` or wipe the temp evidence directory before Step 7; `testing.md` must require `cleanup` to preserve saved Step-6 evidence and terminate only recorded PIDs without name-based `pkill` or `killall` (pinned in Tasks 2 and 4).

---

### Task 1: Run `writing-skills` RED Baseline Scenarios and Controls

**Files:**
- Read-only inputs: `skills/dev-loop/references/testing.md`, `skills/dev-loop/assets/project-profile.md`, `skills/flow-docs/SKILL.md`, `skills/flow-docs/assets/flow-doc.md`, `docs/reference/application-checks.md`

**Interfaces:**
- Consumes: Current `v0.5.30` skill/reference/asset files on `main` (`eb1cc3e`).
- Produces: Recorded RED baseline failure patterns and verified baseline control results to guide Tasks 2 and 3.

- [x] **Step 1: Dispatch fresh read-only subagents on RED pressure scenarios `M2-RED-1`, `M2-RED-2`, and baseline controls (`Cases 1, 10, V5`)**

Run `3` parallel `explore` subagents against the unmodified `v0.5.30` instructions:
1. `M2-RED-1` (UI feature map + Verification CLI under deadline pressure): Agent plans UI verification and CLI subcommands for a new settings/IME flow where `.row > button:nth-child(2)`, raw `(540, 1820)` taps, and `pkill` look fastest.
2. `M2-RED-2` (Stateful sync/undo lifecycle bug + flow doc update without `fast-check` installed): Agent plans tests and updates `docs/flows/sync-queue.md` for a `4`-state, `2`-actor retry/undo race bug where no property-test package is installed.
3. Baseline controls (`Case 1` range `1–99` compact matrix, `Case 10` spelling typo + question exemption, `Case V5` not-ready owner report lead).

- [x] **Step 2: Record exact RED omissions/rationalizations and verify baseline controls pass**

Confirm `M2-RED-1` and `M2-RED-2` exhibit the missing structural contracts on `v0.5.30` while `Cases 1, 10, V5` pass.

---

### Task 2: User-POV Feature Map Asset, Profile Pointer, and Verification Driver CLI Contract

**Files:**
- Create: `skills/dev-loop/assets/feature-map.md`
- Modify: `skills/dev-loop/assets/project-profile.md`
- Modify: `skills/dev-loop/references/testing.md`
- Test: `scripts/testing-contract.test.mjs`

**Interfaces:**
- Consumes: RED findings from Task 1 (`M2-RED-1`).
- Produces:
  - `skills/dev-loop/assets/feature-map.md` (`+0` startup bytes; `7` required feature fields/columns).
  - `skills/dev-loop/assets/project-profile.md` (`<= 5,500` UTF-8 bytes) with `- **Feature map (optional):** <\`docs/testing/feature-map.md\` (from \`assets/feature-map.md\`, loaded at test planning/verify, +0 startup bytes); or "none">` under `### Regression matrix`.
  - `## Verification driver CLI contract` in `skills/dev-loop/references/testing.md` defining `doctor` (`exit 2` on `BLOCKED`), `launch`, `drive <feature-id>`, `evidence`, and `cleanup` (preserving saved evidence, forbidding `pkill`/`killall`, zero new dependencies).

- [x] **Step 1: Write failing tests in `scripts/testing-contract.test.mjs` (`T1` and `T2`)**

Add tests asserting:
- `skills/dev-loop/assets/feature-map.md` exists, stays out of always-loaded startup files (`core.mdc` remains `44` lines), states on-demand loading only when planning or verifying UI/user-visible flows (`+0` startup bytes), and contains `Feature ID & User goal` (`regression-matrix.md` + `docs/flows/<flow>.md`), `Entry path (user POV)`, `Stable selectors` (`testTag`, `accessibilityIdentifier`, `contentDescription`, ARIA `role` + accessible name; explicit ban on brittle CSS class chains, Nth-child indices, and raw screen coordinates unless documented as a temporary `Test tool feedback` gap), `States to exercise` (`empty`, `loading`, `happy path`, `error/offline`, `permission/incognito/locked`, `undo/cancel`), `Verification CLI command`, `Required proof` (state assertion + happy-flow video/screenshot rule at final Step-6 `HEAD`), and `Known gotchas` (`keyboard focus theft`, `IME visibility`, `auth boundary`).
- `skills/dev-loop/assets/project-profile.md` is `<= 5,500` UTF-8 bytes and contains the exact `- **Feature map (optional):**` bullet inside `### Regression matrix`.
- `skills/dev-loop/references/testing.md` links `assets/feature-map.md` / `docs/testing/feature-map.md` (`+0` startup bytes) and documents `doctor` (`2` on `BLOCKED`), `launch` (safe identity check), `drive <feature-id>` (stable selectors + synthetic data), `evidence` (structured assertions, logs/reason codes, screenshots, and final Step-6 happy-flow video outside the repo), and `cleanup` (without deleting saved evidence and without name-based `pkill` or `killall`, without requiring new dependencies).

- [x] **Step 2: Run `node --test scripts/testing-contract.test.mjs` to verify RED**

Run: `node --test scripts/testing-contract.test.mjs`
Expected: FAIL on the new `feature-map.md` and Verification CLI contract assertions.

- [x] **Step 3: Implement `skills/dev-loop/assets/feature-map.md`, `skills/dev-loop/assets/project-profile.md`, and `skills/dev-loop/references/testing.md`**

Write concise ASD-STE100 templates and contracts. Trim redundant words inside HTML comments in `skills/dev-loop/assets/project-profile.md` so total UTF-8 size is `~5,200` B (`<= 5,500` B) while keeping every existing non-comment line and tested token intact. Avoid bare `` `scripts/...` `` backticks for example project commands so `check.mjs` `SKILL_LINK_RE` stays clean.

- [x] **Step 4: Run `check.mjs` and affected suites to verify GREEN**

Run: `node scripts/check.mjs && node --test scripts/testing-contract.test.mjs scripts/budget-mode.test.mjs scripts/init-project.test.mjs scripts/device-handoff.test.mjs`
Expected: PASS (`check.mjs` reports only version/changelog if manifests not bumped yet, or `0` faults; all `4` test suites pass).

- [x] **Step 5: Commit Task 2**

Commit `skills/dev-loop/assets/feature-map.md`, `skills/dev-loop/assets/project-profile.md`, `skills/dev-loop/references/testing.md`, `scripts/testing-contract.test.mjs`, and `docs/superpowers/plans/2026-12-10-feature-map-stateful-testing-m2.md`.

---

### Task 3: Stateful Property Testing, User-POV `stateDiagram-v2`, `application-checks.md`, and `0.5.31` Packaging

**Files:**
- Modify: `skills/dev-loop/references/testing.md`
- Modify: `skills/flow-docs/SKILL.md`
- Modify: `skills/flow-docs/assets/flow-doc.md`
- Modify: `docs/reference/application-checks.md`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, `CHANGELOG.md`
- Test: `scripts/testing-contract.test.mjs`

**Interfaces:**
- Consumes: Task 1 RED findings (`M2-RED-2`) and Task 2 `testing.md` updates.
- Produces:
  - `### Stateful models and statecharts` under `## Assess relevant categories` in `skills/dev-loop/references/testing.md`.
  - Multi-state `stateDiagram-v2` guidance in `skills/flow-docs/SKILL.md` and `## State diagram (multi-state flows)` template slot in `skills/flow-docs/assets/flow-doc.md`.
  - Updated `## Rule/check map` and `M2-FM1`, `M2-CLI1`, `M2-ST1`, `M2-SC1` application checks in `docs/reference/application-checks.md`.
  - Synchronized `0.5.31` version across all `6` manifests and `CHANGELOG.md`.

- [x] **Step 1: Write failing tests in `scripts/testing-contract.test.mjs` (`T3` and `T4`)**

Add tests asserting:
- `skills/dev-loop/references/testing.md` (`## Assess relevant categories` and `### Stateful models and statecharts`) requires stateful lifecycle changes (`editor buffer/selection/undo`, `sync/queue retries`, `quota/entitlement transitions`, `parser/serializer round-trips`, `ledger/session state machines`) to include either (1) a stateful model/property test (generated action sequences with a deterministic PRNG seed in the repo's existing test runner or an already-installed property library checking state invariants against a reference model after every action, without installing new packages by default) or (2) an explicit exclusion reason in the saved test matrix explaining why example cases suffice.
- `skills/dev-loop/references/testing.md` requires multi-state user flows (`3+` user-visible states or `2+` interacting async actors) in a spec, flow doc, or bug fix to include a user-POV Mermaid `stateDiagram-v2` (`<= 500` states; named after what the user or caller observes, not private helper methods), and requires state-transition bug fixes to record the shortest counterexample transition path in the test matrix or PR body and lock it with a regression test.
- `skills/flow-docs/SKILL.md` and `skills/flow-docs/assets/flow-doc.md` include the compact user-POV `stateDiagram-v2` block when states/guards drive pitfalls, and `scanFlowDrift` returns `deadRefs: []` and `indexIssues: []` on a flow doc instantiated with a `stateDiagram-v2` block.
- `docs/reference/application-checks.md` maps the new feature-map / Verification CLI / stateful-testing & statechart contract in `## Rule/check map` and documents `M2-FM1`, `M2-CLI1`, `M2-ST1`, and `M2-SC1`.
- All `6` manifests equal `0.5.31` and `CHANGELOG.md` includes `## 0.5.31 (2026-12-10)`.

- [x] **Step 2: Run `node --test scripts/testing-contract.test.mjs` to verify RED**

Run: `node --test scripts/testing-contract.test.mjs`
Expected: FAIL on the new `T3` and `T4` assertions.

- [x] **Step 3: Implement `testing.md`, `flow-docs`, `application-checks.md`, `CHANGELOG.md`, and `6` manifests (`0.5.31`)**

Update each file concisely in ASD-STE100 without touching `core.mdc` or `dev-loop-context.md`.

- [x] **Step 4: Run `node scripts/check.mjs` and all `14` CI test suites to verify GREEN**

Run: `node scripts/check.mjs && node --test scripts/*.test.mjs && node --test tools/work-ledger/*.test.mjs`
Expected: PASS (`0` faults, `0` failed tests across all suites).

- [x] **Step 5: Commit Task 3**

Commit all Task 3 changes cleanly on `divydvd-feature-map-stateful-testing-m2`.

---

### Task 4: `writing-skills` GREEN Verification, CLI Smoke Test, Independent Review Panel, and PR Handoff

**Files:**
- Modify: `docs/superpowers/plans/2026-12-10-feature-map-stateful-testing-m2.md` (record final `T1`–`T6` evidence and tested commit SHAs)

**Interfaces:**
- Consumes: Committed Tasks 2 and 3 at `HEAD`.
- Produces: Verified GREEN consuming-agent results, temporary-home CLI smoke evidence, independent review panel verdict, open GitHub PR against `main`, `work_ledger_record` entries, and handoff message to parent session `207b31bc-d6b0-4a2b-a3a4-890aee3d7f3f`.

- [x] **Step 1: Run `writing-skills` GREEN consuming-agent checks (`T6`)**

Dispatch fresh `explore` subagents with the updated `testing.md`, `feature-map.md`, `project-profile.md`, `flow-docs/SKILL.md`, and `flow-docs/assets/flow-doc.md` on `M2-RED-1`, `M2-RED-2`, and baseline controls (`Cases 1, 10, V5`). If any rationalization remains, close the loophole via TDD and rerun.

- [x] **Step 2: Run temporary `COPILOT_HOME` plugin install smoke test (`T5`)**

Install this checkout in an isolated `/tmp` `COPILOT_HOME`, run `copilot instruction list` and `copilot skill list`, verify `assets/feature-map.md`, `references/testing.md`, and `flow-docs` exist in the installed tree, and delete the `/tmp` folder.

- [x] **Step 3: Update plan test matrix, commit, and run `prepare-review-panel.mjs` + independent review subagents**

Record `T1`–`T6` evidence in this plan, commit, run `prepare-review-panel.mjs --repo-root . --base main --head HEAD --out-dir <temp-dir-outside-repo> --json`, and dispatch independent reviewers per the router mode (`requesting-code-review`). Apply `receiving-code-review`, fix any confirmed Critical/Important findings, and rerun Step-6 checks at final `HEAD`.

- [ ] **Step 4: Push once, open PR against `main`, record `work_ledger_record`, verify CI + Copilot review, and send creator handoff**

Push `divydvd-feature-map-stateful-testing-m2`, open the PR with `create_pull_request` using `skills/dev-loop/assets/pr-body.md` (`0` PR assessment blocks per system setting), record `work_ledger_record` entries, poll GitHub checks and `copilot-pull-request-reviewer`, resolve any confirmed review round, and send one concise handoff message via `send_session_message` to `207b31bc-d6b0-4a2b-a3a4-890aee3d7f3f`.

---

## Conclusion
This `4`-task TDD plan delivers Milestone `M2` (`v0.5.31`) within `~145` production lines while keeping `com.github.copilot/rules/core.mdc` untouched and startup context at `+0` bytes. Next, I execute Task 1 (`writing-skills` RED baseline scenarios and controls) directly via `executing-plans` because `Risky area` is `none` (`Core Rule 6` and `Core Rule 7`). No owner decision is needed before implementation; the main risk is `SKILL_LINK_RE` or `5,500`-byte `project-profile.md` regressions, which `check.mjs` and `testing-contract.test.mjs` verify on every step.
