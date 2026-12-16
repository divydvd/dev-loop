# Work Extensibility Pack Seam and Enterprise Blueprint (M3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Office teams and company forks need to plug internal tool bindings, compliance review specialists, design-token checks, non-GitHub forge scripts, and custom dashboards or worker queues into `dev-loop` without editing `core.mdc` or causing merge conflicts. This plan implements Milestone `M3` in `divydvd/dev-loop`: a realpath-contained, lockfile-verifiable `.dev-loop/pack.json` loader (`pack-loader.mjs`), `dev-loop pack` CLI subcommands (`validate`, `lock`, `run-validators`), custom specialist routing in `prepare-review-panel.mjs`, and `docs/reference/enterprise-blueprint.md`. The expected result is one focused pull request (`~240` production lines plus blueprint documentation) with `+0` startup bytes and zero behavior change for repositories without a pack.

**Goal:** Build `skills/dev-loop/scripts/pack-loader.mjs` (+ `scripts/pack-loader.mjs`), add `dev-loop pack` (`validate`, `lock`, `run-validators`) and automatic pack `forgeProvider` forwarding in `scripts/dev-loop-cli.mjs`, integrate custom `specialistRoles` and `bindings` into `skills/dev-loop/scripts/prepare-review-panel.mjs`, and publish `docs/reference/enterprise-blueprint.md`.

**Architecture:** Place the pack loader in `skills/dev-loop/scripts/pack-loader.mjs` (re-exported by `scripts/pack-loader.mjs`) so standalone installed skills and repo-root CLI commands share one implementation. Enforce strict containment (no `..` traversal, no symlinks escaping `<repo-root>` or explicit `--pack` root), optional `SHA-256` `.dev-loop/pack.lock.json` verification, secret redaction on `bindings`, and non-overridable panel caps (`<= 4` specialists in standard mode, folding into `single-reviewer-packet.md` under `--follow-up` `<= 120` lines and Budget `single` mode). Document copy-pasteable company recipes—including atomic Git ref `CAS` (`git push --force-with-lease`) for fleet queues—in `docs/reference/enterprise-blueprint.md`.

**Tech Stack:** Node.js `>=20` ESM (`node:child_process`, `node:crypto`, `node:fs`, `node:path`, `node:test`, `node:assert/strict`), Git CLI, Markdown reference documentation, zero external npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-15-lean-enterprise-extensibility-design.md`

## Acceptance record
- **Goal:** Let work repositories extend `dev-loop` cleanly via `.dev-loop/pack.json` and `docs/reference/enterprise-blueprint.md` without forking core rules or adding startup tokens.
- **Done when:**
  - [x] `skills/dev-loop/scripts/pack-loader.mjs` (and `scripts/pack-loader.mjs`) returns `null` when `.dev-loop/pack.json` is absent, validates `schemaVersion: 1` (`packId`, `version`, `bindings`, `forgeProvider`, `specialistRoles`, `validators`), blocks `..` traversal, symlink escapes, and reserved role IDs, verifies `SHA-256` `.dev-loop/pack.lock.json` digests when present (or under `--require-lock`), and runs built-in `design-token-literals` diff checks and `shell: false` `command` validators.
  - [x] `scripts/dev-loop-cli.mjs` exposes `dev-loop pack validate`, `dev-loop pack lock`, and `dev-loop pack run-validators`, and forwards `pack.forgeProvider` as `--forge-provider` on `dev-loop metrics` when no explicit `--forge-provider` or `--prs-file` flag was passed.
  - [x] `skills/dev-loop/scripts/prepare-review-panel.mjs` treats `.dev-loop/**` as operational config (never `exempt` harmless), loads `.dev-loop/pack.json` from committed git trees or `WORKTREE` safely, routes matched custom `specialistRoles` within existing panel caps (folding into `single-reviewer-packet.md` in `--follow-up` `single` and Budget `single` modes, and folding `> 4` overflow into `arch-correctness-packet.md`), cleans stale `<slug>-packet.md` files in `--out-dir`, and updates `skills/dev-loop/references/review-panel.md`.
  - [x] `docs/reference/enterprise-blueprint.md` (linked from `README.md`) provides complete, ASD-STE100 recipes for `.dev-loop/pack.json`, `--forge-provider` (Azure DevOps, GitLab, GitHub Enterprise, Jira), static HTML metrics dashboards, and race-free multi-worker leasing via atomic Git ref `CAS` (`git push --force-with-lease origin <old-oid>:refs/dev-loop-leases/<id>`).
  - [x] All 6 version manifests sync, `CHANGELOG.md` and `docs/reference/application-checks.md` are updated, `node scripts/check.mjs`, temporary-home Copilot smoke test, and `writing-skills` check pass with `+0` startup bytes.
- **Required evidence:**
  - `node --test scripts/pack-loader.test.mjs scripts/prepare-review-panel.test.mjs scripts/dev-loop-cli.test.mjs`
  - `node scripts/check.mjs` and `npm test`
  - Temporary-home Copilot install smoke test (`copilot instruction list` and `copilot skill list`)
  - Superpowers `writing-skills` check on `skills/dev-loop/references/review-panel.md`
  - Independent Step-5 review (`prepare-review-panel.mjs` + reviewer subagent(s)) at final `HEAD`.
- **Test matrix:** Saved below before implementation under `skills/dev-loop/references/testing.md`.
- **Regression selection:** Repo check tier (`AGENTS.md` rule/skill tier): `node scripts/check.mjs`, `scripts/prepare-review-panel.test.mjs`, `scripts/dev-loop-cli.test.mjs`, `scripts/pack-loader.test.mjs`, and temporary Copilot home smoke test.
- **Size estimate:** Task 1 `~145` lines + Task 2 `~95` lines + Task 3 `~0` prod code lines (docs) + Task 4 `~0` prod code lines = `~240` production lines (`<= 400`, `Core Rule 11`).
- **Milestone selection:** Milestone `M3` of 3 independent `main`-based milestones (`M1`, `M2`, `M3`); touches disjoint functional files from `M1` and `M2`.
- **Out of scope:** Shipping third-party GitLab/Jira API clients or background fleet worker daemons inside core `dev-loop`.
- **Risky area:** `none` (`com.github.copilot/rules/core.mdc`, approval points, and finish rules are untouched).
- **Stop conditions:**
  - Done: all "done when" items have head-commit evidence, PR is open, CI and independent review pass, and review rounds stop.
  - Blocked: 3 failed fixes, `core.mdc` byte/line regression, or production diff exceeding `400` lines.

### Milestone record

| Milestone ID | Observable result | Acceptance checks / evidence | Dependencies / evidence | Branch / base / reason | Remaining behavior / compatibility limits | Status | Tested / reviewed identity | PR / next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M3` | `.dev-loop/pack.json` loader, `dev-loop pack` CLI, custom specialist panel routing, and `enterprise-blueprint.md` | `M3-T1`..`M3-T7` + `M3-SJ` passed (`18` CI suites pass + `npm run canaries`), `node scripts/check.mjs` (`check: no faults`), temp-home Copilot smoke test, `writing-skills` RED/GREEN/REFACTOR (`M3-WS1..3`), Step-5 `panel` + `--follow-up` review | None (merged `main` at `05c723d` after `M1` `0.5.33` and `M2` `0.5.34`) | Independent branch `divydvd-work-extensibility-pack-m3` merged with `origin/main` (`05c723d`) | Executes `pack.forgeProvider` with `SIGKILL` timeout, preload-stripped env, and `M1` `prsTruncated` coverage propagation | verified | `divydvd-work-extensibility-pack-m3` (`0.5.35`) | Run `--follow-up` review, push, and report |

- Overall assignment: Milestone `M3` of 3 planned milestones (`M1`, `M2`, `M3`).

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `M3-T1` | Absent `.dev-loop/pack.json` is a zero-overhead no-op; valid pack parses bindings (with secret key, URL userinfo, `glpat-`, and quoted/unquoted credential redaction), specialists, and validators | yes | Repo without `.dev-loop/pack.json` vs repo with valid `pack.json` containing string, boundary URL, `glpat-`, multi-word/escaped-quote, and numeric/boolean secret bindings | Absent returns `null`; valid pack returns normalized object with secret keys and quoted/unquoted tokens replaced by `[REDACTED]` | automated | `scripts/pack-loader.test.mjs` | passed | `node --test scripts/pack-loader.test.mjs` (`17/17` pass, incl. `M3-CCR1`..`M3-CCR7` & `M3-MERGE-R1..R2`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T2` | Reject path traversal (`..`), symlink/ancestor escapes (including absolute directory operands and bare non-interpreter command flags/operands/`-C`/`npm --prefix`/`@file`/`<file`/`--data-urlencode`/`-T` globs/`gh -F` nested fields), reserved specialist IDs (`skeptic-judge`, `arch-correctness`), inline eval / preload / `@argfile` / extensionless / post-entry `--flag=file` escapes, integer-named root lock sorting, hard-linked `pack.lock.json` (`nlink > 1`), atomic temp-file lock replacement, and tampered raw-byte `pack.lock.json` digests | yes | Packs with `../outside.md`, symlinked checklist or `--policy-dir=/repo/link/policy` or bare `["git", "--git-dir=/outside/repo.git", ...]` / `-C` / `npm --prefix` / `tar @file` / `curl @file` / `sublink` or extensionless `["node", "check"]` or `--policy=escape.mjs` outside root, hard-linked or read-only-dir `pack.lock.json`, root file `"123"`, `id: "skeptic-judge"`, `-e`/`--import`/`--require` flags, and modified checklist or binary bytes after `dev-loop pack lock` | Every unsafe or tampered pack throws with `exitCode = 2` before loading, writing, or executing; lock writes replace atomically via temp file + rename; integer-named root files and contained bare-command file operands lock/verify cleanly | automated | `scripts/pack-loader.test.mjs`, `scripts/dev-loop-cli.test.mjs` | passed | `node --test scripts/pack-loader.test.mjs scripts/dev-loop-cli.test.mjs` (`22/22` pass, incl. `M3-SJ`, `M3-CCR1`..`M3-CCR7` & `M3-MERGE-R1..R2`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T3` | `design-token-literals` and `command` validators obey `shadow` vs `strict` exit codes, CSS `url(https://...)` and JS/TS regex literal (`/[/*]/`, including after `=>` and `...`) rules, `BASH_ENV` / preload sanitization, signal-killed validator diagnostic redaction, hostile git diff + `textconv` configs, `++` hunk lines, `NODE_EXTRA_CA_CERTS` preservation, last-value-wins and extreme-range metrics flags, and comment-only external citation waivers | yes | Diff adding `#ff5500` and `14px` in `src/ui/Card.tsx` and `Card.css` (`url(https://...)`), `value => /[/*]/.test(value)` regex literals before `#abcdef`, `BASH_ENV` injection attempt + `SIGTERM` validator stderr with credentials, `++counter;` hunk lines under `color.ui=always` + `diff.mnemonicPrefix=true` + `diff.uitokens.textconv`, `NODE_EXTRA_CA_CERTS` + repeated and extreme `--days` `dev-loop metrics` flags, `src/ui/tokens.ts` (exempt token file), and comment-cited waivers, plus `command` validator | `shadow` exits `0` with structured findings; `strict` (or `--strict`) exits `1` on uncited UI literals and `0` on token-definition / comment-cited lines; `BASH_ENV` and preload vars are stripped while `NODE_EXTRA_CA_CERTS` is preserved; signal-killed validator diagnostics and short unquoted labeled credentials redact cleanly; repeated metrics flags use last-value-wins and extreme `--days` exits `1` cleanly | automated | `scripts/pack-loader.test.mjs`, `scripts/dev-loop-cli.test.mjs` | passed | `node --test scripts/pack-loader.test.mjs scripts/dev-loop-cli.test.mjs` (`22/22` pass, incl. `M3-SJ`, `M3-CCR1`..`M3-CCR7` & `M3-MERGE-R1..R2`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T4` | `prepare-review-panel.mjs` routes custom specialists (including `/` and `*` `triggerTokens`) in standard mode, folds in `--follow-up` / Budget `single` mode, enforces `<= 4` standard / `<= 2` Budget total specialist caps, and cleans stale `<slug>-packet.md` files | yes | Repo with `hipaa-audit` + `pci-audit` pack roles (including `"api/v1/patients"`, `"@company/hipaa-sdk"`, `"SELECT * FROM"`) tested across standard initial diff, `--follow-up` small diff, Budget `single` / risky `panel` diffs, and 5-role overflow diff | Standard escalates to `panel` with `hipaa-audit-packet.md`; `--follow-up` & Budget `single` fold into `single-reviewer-packet.md`; overflow roles fold into `arch-correctness-packet.md`; stale custom packet deleted on next run | automated | `scripts/prepare-review-panel.test.mjs` | passed | `node --test scripts/prepare-review-panel.test.mjs` (`40/40` pass, cases `34. M3-T4`, `36. M3-SJ` & `M3-CCR2`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T5` | Edits to `.dev-loop/**` (including `.dev-loop/tests/**` and `.dev-loop/generated/**`) and symlink targets of pack references are never classified as `exempt` harmless | yes | Commits and `WORKTREE` edits changing `.dev-loop/checklists/hipaa.md`, `.dev-loop/tests/checks.md`, symlinked `.dev-loop -> config/company-pack`, and a symlinked `docs/company-policy.md` target | `prepareReviewPanel` marks every operational edit non-harmless (`mode !== "exempt"`) | automated | `scripts/prepare-review-panel.test.mjs` | passed | `node --test scripts/prepare-review-panel.test.mjs` (`40/40` pass, cases `35. M3-T6`, `M3-CCR1` & `M3-CCR2`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T6` | Committed `--head <sha>` reads `.dev-loop/pack.json` and `pack.lock.json` raw bytes from that git tree (including symlinked ancestor directories and contained symlinked directory validator operands, rejecting escaping symlinks and directory lockfiles, and ignoring dirty worktree) | yes | Commit `A` has valid pack (including non-UTF8 bytes, `.dev-loop -> config/company-pack`, or `link/ -> real-policy` vs escaping `.dev-loop -> ../outside-pack` or directory `.dev-loop/pack.lock.json/`); dirty worktree modifies `.dev-loop/pack.json`; run `prepareReviewPanel --head <shaA>` | Uses commit `A`'s raw git-tree pack and lockfile via `gitConfigOrNull` and fails closed on escaping symlinks or directory lockfiles | automated | `scripts/prepare-review-panel.test.mjs` | passed | `node --test scripts/prepare-review-panel.test.mjs` (`40/40` pass, cases `35. M3-T6`, `36. M3-SJ`, `M3-CCR2` & `M3-CCR3-F1`) | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |
| `M3-T7` | `enterprise-blueprint.md` accuracy, `scripts/check.mjs`, temporary Copilot home smoke test, and `writing-skills` check | yes | Run `node scripts/check.mjs`, temp-home Copilot install, and `writing-skills` review of `review-panel.md` | `0` faults, `+0` startup bytes, skill list valid, and blueprint examples match implemented CLI flags and collector JSON fields | automated / smoke | `scripts/check.mjs`, temp-home CLI, `writing-skills` subagent | passed | `node scripts/check.mjs` (`check: no faults`), temp-home `copilot instruction/skill list`, `writing-skills` `M3-WS1..3` RED->GREEN->REFACTOR | `divydvd-work-extensibility-pack-m3` (`0.5.35`) |

- Category assessment: boundaries/invalid input -> `M3-T1`, `M3-T2`; permissions/security containment -> `M3-T2`, `M3-T5`, `M3-T6`; existing consumers (`prepare-review-panel.mjs`, `dev-loop-cli.mjs`) -> `M3-T4`, `M3-T6`; migration/no-pack compatibility -> `M3-T1`; UI/device -> excluded (CLI/docs only).
- Owner waivers: none.
- Required blockers: none.
- Optional limits: none.
- Reassessment: initial plan before implementation.

## Global Constraints

- `com.github.copilot/rules/core.mdc` (`44` lines) and `dev-loop-context.md` receive **0 edits** (`+0` startup bytes).
- Zero external npm dependencies; Node.js `>=20` built-in modules only.
- `skills/dev-loop/scripts/pack-loader.mjs` must not import from outside `skills/dev-loop/scripts/` so standalone installed skill copies work on every host.
- Never invoke pack `command` validators with `shell: true`; validate `argv[0]` is a non-empty string without path traversal when referencing a repo-relative script, and strip `NODE_TEST_CONTEXT` and `GIT_*` env vars.
- Packs can never weaken `core.mdc` approvals, raise specialist panel caps (`<= 4` standard, `<= 2` budget), or mark `.dev-loop/**` edits `exempt`.

## Review Focus

1. **Operational config bypass on `.dev-loop/**` (`M3-T5`):** `isProductionFile` in `prepare-review-panel.mjs:67` currently excludes `.md` files unless they are under `skills/`, `com.github.copilot/`, `hooks/`, `.claude-plugin/`, or `.github/`. Update `isProductionFile` (and `opPaths`) to include `^\.dev-loop\/` so edits to `.dev-loop/pack.json`, `.dev-loop/pack.lock.json`, or `.dev-loop/checklists/*.md` always require independent review and can never slip through `exempt` mode (tested in Task 2 `M3-T5`).
2. **Time-of-check / source mismatch on `--head <commit-sha>` (`M3-T6`):** When `prepareReviewPanel` reviews a specific commit SHA (`head !== "WORKTREE"`), reading `.dev-loop/pack.json` from the live filesystem would mix unreviewed worktree pack edits into a historical commit review; `loadProjectPackFromGit` must read `.dev-loop/pack.json`, `.dev-loop/pack.lock.json`, and `checklistPath` blobs from `resolvedHead` via `gitConfigOrNull` (tested in Task 1 and Task 2 `M3-T6`).
3. **Stale custom `<slug>-packet.md` cleanup in `--out-dir` (`M3-T4`):** `KNOWN_OUT_FILES` in `prepare-review-panel.mjs:13` only lists the 6 built-in packet filenames; `prepareSafeOutDir` must also scan `readdirSync(resolvedOutDir)` and clean any existing `^[a-z0-9][a-z0-9-]{1,39}-packet\.md$` file (after symlink/hard-link checks) so a prior run's `hipaa-audit-packet.md` never lingers when the next diff does not trigger `hipaa-audit` (tested in Task 2 `M3-T4`).
4. **Budget mode `<= 2` specialist ceiling when `touchesRiskyArea` triggers `panel`:** When Budget mode escalates to `panel` (for example on a risky area), `review-panel.md` caps domain specialists at `<= 2` (`<= 4` when Budget mode is off); custom pack specialist slot allocation must obey `maxSpecialists = effectiveBudget ? 2 : 4` and fold any remaining matched pack roles into `arch-correctness-packet.md` (tested in Task 2 `M3-T4`).
5. **Binary digest integrity for local validator scripts in `pack.lock.json` (`M3-T2`):** If `.dev-loop/pack.json` declares a repo-local script in `validators[].argv` (such as `["node", "scripts/company-check.mjs"]`) or `forgeProvider`, `computePackLock` and lock verification must include the `SHA-256` digest of those repo-local script files—not just `pack.json` and `checklistPath`—so modifying an executable script invalidates `pack.lock.json` (tested in Task 1 `M3-T2`).

---

### Task 1: Build `skills/dev-loop/scripts/pack-loader.mjs` and `scripts/pack-loader.mjs`

**Files:**
- Create: `skills/dev-loop/scripts/pack-loader.mjs`
- Create: `scripts/pack-loader.mjs`
- Test: `scripts/pack-loader.test.mjs`

**Interfaces:**
- Consumes: Node built-ins (`node:child_process`, `node:crypto`, `node:fs`, `node:path`, `node:url`, `node:util`).
- Produces:
  - `RESERVED_ROLE_IDS`: `Set(["single-reviewer", "arch-correctness", "concurrency-state", "security-privacy", "ui-a11y", "skeptic-judge", "routing"])`
  - `loadProjectPack({ repoRoot: string, packPath?: string, requireLock?: boolean, readFileAtRev?: ((relPath: string) => string | null) | null }): NormalizedPack | null`
  - `computePackLock({ repoRoot: string, packPath?: string }): { schemaVersion: 1, packId: string, files: Record<string, string> }`
  - `writePackLock({ repoRoot: string, packPath?: string }): { lockPath: string, lock: object }`
  - `runPackValidators({ repoRoot: string, packPath?: string, base: string, head?: string, strict?: boolean, requireLock?: boolean }): { mode: "shadow" | "strict", findingsCount: number, blockingCount: number, results: Array<object> }`
  - `runPackCli(argv?: string[], io?: { cwd?: string, stdout?: (s: string) => void, stderr?: (s: string) => void }): number`

- [x] **Step 1: Write failing tests in `scripts/pack-loader.test.mjs`**

Create `scripts/pack-loader.test.mjs` covering `M3-T1`, `M3-T2`, and `M3-T3`:
- Returns `null` when `.dev-loop/pack.json` is absent; parses valid `schemaVersion: 1` pack and redacts secret patterns in `bindings` values.
- Throws (`err.exitCode === 2`) on `..` segments, symlinks escaping `repoRoot`, `specialistRoles[].id` in `RESERVED_ROLE_IDS` or failing `^[a-z0-9][a-z0-9-]{1,39}$`, `> 20` bindings, `> 8` specialist roles, or `> 10` validators.
- `writePackLock` writes deterministic `SHA-256` hashes for `.dev-loop/pack.json`, `checklistPath`, `forgeProvider`, and repo-local script arguments in `validators[].argv`; modifying any hashed file causes `loadProjectPack` to throw `Pack lock digest mismatch`.
- `runPackValidators` flags uncited `#ff5500` and `14px` added lines in `src/ui/Card.tsx` under `design-token-literals`, ignores `src/ui/tokens.ts` and external-ref-cited lines (`advisory`), runs `kind: "command"` via `execFileSync` (`shell: false`), exits `0` for `shadow`, and exits `1` for `strict` or `--strict`.

- [x] **Step 2: Run `scripts/pack-loader.test.mjs` to verify it fails**

Run: `node --test scripts/pack-loader.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `skills/dev-loop/scripts/pack-loader.mjs`.

- [x] **Step 3: Implement `skills/dev-loop/scripts/pack-loader.mjs` and `scripts/pack-loader.mjs`**

Implement schema validation, `realpathSync` containment (or `readFileAtRev` git-tree reader when inspecting a committed SHA), secret redaction on `bindings`, `SHA-256` `pack.lock.json` generation and verification across `pack.json` + `checklistPath` + `forgeProvider` + repo-local validator scripts, `design-token-literals` unified `-U0` diff + untracked `WORKTREE` scanner (matching `#[0-9a-fA-F]{3,8}\b` and `\b\d+px\b` outside `*token*`/`*theme*`/`*palette*` files and comments), `command` validator runner (`execFileSync(argv[0], argv.slice(1), { cwd: realRepoRoot, env: sanitizedEnv, shell: false, timeout: 60_000 })`), and `runPackCli` (`validate`, `lock`, `run-validators`). Create `scripts/pack-loader.mjs` re-exporting `../skills/dev-loop/scripts/pack-loader.mjs`.

- [x] **Step 4: Run `scripts/pack-loader.test.mjs` to verify it passes**

Run: `node --test scripts/pack-loader.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit Task 1**

```bash
git add skills/dev-loop/scripts/pack-loader.mjs scripts/pack-loader.mjs scripts/pack-loader.test.mjs
git commit -m "feat(pack): add contained pack-loader, lockfile verifier, and token validator"
```

---

### Task 2: Wire `dev-loop pack` CLI and integrate custom pack specialists into `prepare-review-panel.mjs`

**Files:**
- Modify: `scripts/dev-loop-cli.mjs`
- Modify: `skills/dev-loop/scripts/prepare-review-panel.mjs`
- Modify: `skills/dev-loop/references/review-panel.md`
- Test: `scripts/dev-loop-cli.test.mjs`
- Test: `scripts/prepare-review-panel.test.mjs`

**Interfaces:**
- Consumes: `loadProjectPack`, `runPackCli` from `skills/dev-loop/scripts/pack-loader.mjs`.
- Produces:
  - `dev-loop pack <validate|lock|run-validators>` in `scripts/dev-loop-cli.mjs` + automatic `--forge-provider` injection on `dev-loop metrics` when `.dev-loop/pack.json` defines `forgeProvider` and neither `--forge-provider` nor `--prs-file` was supplied.
  - Updated `prepareReviewPanel` returning `packId: string | null`, `matchedPackRoles: string[]`, `mergedIntoArchCorrectness: string[]`, and rendering `## Pack bindings` + custom specialist `checklistPath` rules in review packets.

- [x] **Step 1: Write failing tests in `scripts/dev-loop-cli.test.mjs` and `scripts/prepare-review-panel.test.mjs`**

Add tests covering `M3-T4`, `M3-T5`, and `M3-T6`:
- `runDevLoopCli(["pack", "validate", "--dir", repoDir, "--json"])`, `pack lock`, and `pack run-validators`, plus verifying `dev-loop metrics` forwards `--forge-provider <resolved>` when `pack.json` sets `forgeProvider`.
- `prepareReviewPanel` with `.dev-loop/pack.json`:
  - Standard initial diff matching `hipaa-audit` escalates `single` -> `panel` (`roles` includes `"hipaa-audit"`, writes `hipaa-audit-packet.md` with custom focus, redacted `bindings`, and `.dev-loop/checklists/hipaa.md` rules).
  - `--follow-up` (`<= 120` prod lines) and Budget `single` (`<= 400` prod lines) keep `mode === "single"` and fold `hipaa-audit` focus + checklist rules into `single-reviewer-packet.md`.
  - Budget risky `panel` caps specialists at `2` (`4` in standard mode) and folds overflow roles into `arch-correctness-packet.md` (`mergedIntoArchCorrectness`).
  - Stale `hipaa-audit-packet.md` in `--out-dir` is removed on a subsequent non-matching run.
  - Commit touching only `.dev-loop/checklists/hipaa.md` is NOT `exempt`, and `--head <commitSha>` loads `pack.json` from `<commitSha>` via `gitConfigOrNull` rather than dirty worktree edits.

- [x] **Step 2: Run the targeted tests to verify they fail**

Run: `node --test scripts/dev-loop-cli.test.mjs scripts/prepare-review-panel.test.mjs`
Expected: FAIL on unknown `pack` subcommand and missing `packId` / custom specialist routing in `prepare-review-panel.mjs`.

- [x] **Step 3: Implement CLI wiring, `prepare-review-panel.mjs` pack integration, and `review-panel.md` documentation**

- Update `scripts/dev-loop-cli.mjs` to route `cmd === "pack"` to `runPackCli(argv.slice(1), io)`, update `USAGE`, and in `cmd === "metrics"` check `loadProjectPack` on `--checkout` (or `io.cwd ?? process.cwd()`) when neither `--forge-provider` nor `--prs-file` is in `argv`: if `runMetricsCli(["--help"])` advertises `--forge-provider` (or `io.metricsRunner` is supplied), forward `["--forge-provider", pack.resolvedForgeProvider]`; otherwise (if `M3` runs on a branch before `M1` merges) invoke `pack.resolvedForgeProvider` (`--op merged-prs`) into a `try/finally` temp JSON file and pass `["--prs-file", tmpJsonPath]` so `M3` works standalone in any merge order.
- In `skills/dev-loop/scripts/prepare-review-panel.mjs`:
  - Treat `^\.dev-loop\/` as operational config in `isProductionFile` and add `.dev-loop/pack.json`, `.dev-loop/pack.lock.json`, and pack `checklistPath` entries to `opPaths`.
  - Load `.dev-loop/pack.json` (via `gitConfigOrNull` when `head !== "WORKTREE"`, or contained filesystem read when `head === "WORKTREE"`).
  - Match `pack.specialistRoles` against changed files (`globToRegExp`) and `diffHunkText` (`triggerTokens`). Obey `maxSpecialists = effectiveBudget ? 2 : 4`: fold into `single-reviewer-packet.md` when `mode === "single"` (`followUp` or `effectiveBudget` or non-matching panel), allocate remaining panel slots after built-in triggered domains in `panel` mode (escalating initial standard `single` to `panel` when `matchedPackRoles.length >= 1`), and fold overflow into `arch-correctness-packet.md` (`mergedIntoArchCorrectness`).
  - Extend `prepareSafeOutDir` to clean any existing `^[a-z0-9][a-z0-9-]{1,39}-packet\.md$` entry inside `resolvedOutDir`.
- Document optional `.dev-loop/pack.json` specialist routing in `skills/dev-loop/references/review-panel.md` (~10 ASD-STE100 lines).

- [x] **Step 4: Run tests to verify they pass**

Run: `node --test scripts/pack-loader.test.mjs scripts/dev-loop-cli.test.mjs scripts/prepare-review-panel.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit Task 2**

```bash
git add scripts/dev-loop-cli.mjs skills/dev-loop/scripts/prepare-review-panel.mjs skills/dev-loop/references/review-panel.md scripts/dev-loop-cli.test.mjs scripts/prepare-review-panel.test.mjs
git commit -m "feat(review): wire dev-loop pack CLI and custom specialist panel routing"
```

---

### Task 3: Author `docs/reference/enterprise-blueprint.md` and link from `README.md`

**Files:**
- Create: `docs/reference/enterprise-blueprint.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: Exact CLI flags and JSON contracts from `M1`, `M2`, and `M3` (`--forge-provider`, `dev-loop pack validate|lock|run-validators`, `dev-loop metrics --format json`).
- Produces: Copy-pasteable ASD-STE100 reference blueprint for office adopters and company forks.

- [x] **Step 1: Write `docs/reference/enterprise-blueprint.md` and add a concise link in `README.md`**

Author `docs/reference/enterprise-blueprint.md` (with `Abstract`, defined terms, short ASD-STE100 instructions, and `Conclusion`) covering four clean-room patterns:
1. **`.dev-loop/pack.json` + `.dev-loop/pack.lock.json` quickstart:** Binding company build/deploy scripts, adding compliance/design-system review specialists (`hipaa-audit`, `design-system`), running `design-token-literals` and `command` checks (`dev-loop pack run-validators`), and locking `SHA-256` digests (`dev-loop pack lock`).
2. **Non-GitHub `--forge-provider` adapter template:** Complete ~40-line executable script implementing `--op merged-prs` and `--op pr-evidence` for GitLab (`glab`), Azure DevOps (`az repos pr`), GitHub Enterprise (`GH_HOST`), and Jira-linked PRs.
3. **Static HTML executive dashboard consumer:** Zero-dependency recipe reading `dev-loop metrics --format json` and rendering `coverage` (`complete` / `partial` / `unavailable`) and `unknownBecause` badges honestly.
4. **Race-free multi-worker queue for forks (Atomic Git Ref `CAS`):** Explains why GitHub REST `PATCH /issues/:number` ignores `If-Match` ETags (last-write-wins race), and gives the exact `git push --force-with-lease origin <expected-oid>:refs/dev-loop-leases/<item-id>` lease acquisition, heartbeat renewal, isolated git worktree execution, and circuit-breaker handoff protocol.
Add a 2-line pointer to `docs/reference/enterprise-blueprint.md` in `README.md`.

- [x] **Step 2: Run `node scripts/check.mjs` to verify Markdown/link integrity**

Run: `node scripts/check.mjs`
Expected: `check: no faults`.

- [x] **Step 3: Commit Task 3**

```bash
git add docs/reference/enterprise-blueprint.md README.md
git commit -m "docs(enterprise): add clean-room work extensibility and fleet blueprint"
```

---

### Task 4: Sync manifests, update `CHANGELOG.md` and `application-checks.md`, and run smoke + skill checks

**Files:**
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`
- Modify: `CHANGELOG.md`
- Modify: `docs/reference/application-checks.md`

**Interfaces:**
- Consumes: Tasks 1–3 deliverables.
- Produces: Synchronized release metadata, `M3` application check documentation, temporary-home Copilot smoke verification, and `writing-skills` verification.

- [x] **Step 1: Bump all 6 version manifests and update `CHANGELOG.md` + `docs/reference/application-checks.md`**

Sync all 6 version manifests to the next patch version (`0.5.33` or `base + 1` after merge), add the `CHANGELOG.md` entry with exact verification commands, and add the `M3` pack containment & specialist routing check to `docs/reference/application-checks.md`.

- [x] **Step 2: Run `scripts/check.mjs`, `npm test`, temporary-home Copilot smoke test, and `writing-skills` check**

Run `node scripts/check.mjs && npm test`, verify `0` diff lines on `com.github.copilot/rules/core.mdc` and `dev-loop-context.md`, install into a temporary Copilot home (`copilot instruction list` and `copilot skill list`), and run a fresh consuming subagent (`writing-skills`) verifying Step-5 panel dispatch with a custom `hipaa-audit` specialist packet.

- [x] **Step 3: Commit Task 4**

```bash
git add plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json package.json CHANGELOG.md docs/reference/application-checks.md
git commit -m "chore(release): document M3 work extensibility pack and blueprint"
```

## Conclusion
This plan delivers Milestone `M3` in four small, well-bounded tasks (`~240` production lines plus `enterprise-blueprint.md`) at `+0` startup bytes and zero impact on repos that do not create `.dev-loop/pack.json`. Next, once you approve starting implementation, I will execute the milestones with `executing-plans`, run independent Step-5 reviews, and open the pull requests. The main risk is untrusted or escaped paths inside a repository's `.dev-loop/pack.json`, which Tasks 1 and 2 block via realpath/git-blob containment, `shell: false` execution, `.dev-loop/**` non-exempt review enforcement, and `SHA-256` `pack.lock.json` verification.
