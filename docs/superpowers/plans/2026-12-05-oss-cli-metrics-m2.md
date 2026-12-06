# Milestone 2: Setup CLI, Root Package Entry Points, and Work-Ledger Boundary (`0.5.27`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `3` tasks `<= 6`, non-risky) to implement this plan task-by-task in the current worktree (`divydvd-milestone-2-cli-and-metrics`). Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract

External developers currently need manual JSON edits and template copies to adopt `dev-loop` or run PR telemetry. This plan implements Milestone 2 (`0.5.27`) across `3` TDD tasks (`~265` production lines, `0` changes to `com.github.copilot/rules/core.mdc`): a zero-dependency project initializer (`scripts/init-project.mjs`), a root `package.json` and subcommand router (`scripts/dev-loop-cli.mjs`) with symlink-safe `npx` (`npx`, the Node package runner) execution for `init` and `metrics`, `package.json` validation in `scripts/check.mjs`, and explicit owner-only boundary documentation for `tools/work-ledger/`. Every behavior is verified by deterministic `node:test` unit suites and end-to-end `npx --yes file:<checkout>` integration tests.

**Goal:** Ship a zero-dependency `dev-loop` root package and `init` / `metrics` CLI (`npx github:divydvd/dev-loop init` and `npx github:divydvd/dev-loop metrics`) plus clear optional owner-only labeling for `tools/work-ledger/`.

**Architecture:** Build `scripts/init-project.mjs` with pure in-memory planning before atomic writes so errors never leave partial files. Expose `"dev-loop"`, `"dev-loop-init"`, and `"dev-loop-metrics"` in a zero-dependency ESM (`"type": "module"`, ECMAScript module) root `package.json`, resolve `.bin/` symlinks with `realpathSync` in every CLI entry guard, enforce `package.json` parity in `scripts/check.mjs`, and update `README.md`, `tools/work-ledger/README.md`, and `tools/work-ledger/PACKAGE.sha256`.

**Tech Stack:** Node.js `>= 20` built-in modules (`node:fs`, `node:path`, `node:url`, `node:test`, `node:assert/strict`, `node:child_process`), zero npm dependencies, GitHub Actions (`.github/workflows/check.yml`).

**Spec:** `docs/superpowers/specs/2026-12-05-oss-cli-metrics-m2-design.md`

---

## Acceptance record

- **Goal:** Add a zero-dependency `init --host copilot|claude|gemini` setup CLI, expose `npx github:divydvd/dev-loop init` and `npx github:divydvd/dev-loop metrics` through a root `package.json`, and clearly document `tools/work-ledger/` as an optional, advanced owner-only Copilot SDK extension.
- **Done when:**
  - [x] `scripts/init-project.mjs` (`chmod +x`, zero dependencies) supports `init --host copilot|claude|gemini [--dir <path>] [--force]` and direct `--host ...`, additively merges `enabledPlugins` and `extraKnownMarketplaces` into `.github/copilot/settings.json` (`copilot`) or `.claude/settings.json` (`claude`) without clobbering existing keys, leaves repo settings untouched and prints exact `gemini extensions install/enable` commands for `gemini`, scaffolds `docs/flows/INDEX.md` from `skills/flow-docs/assets/flow-index.md`, and writes/merges `## Dev-loop profile` in `AGENTS.md` (`<= 5,500` UTF-8 bytes) without overwriting an existing profile unless `--force` is passed.
  - [x] Root `package.json` (`"name": "dev-loop"`, `"version": "0.5.27"`, `"private": false`, `"license": "MIT"`, `"type": "module"`, `"engines": { "node": ">=20" }`, zero dependencies) and `scripts/dev-loop-cli.mjs` + symlink-safe `scripts/collect-metrics.mjs` allow `npx --yes file:<checkout> init ...` and `npx --yes file:<checkout> metrics ...` to execute end-to-end, validated by `scripts/check.mjs` and `.github/workflows/check.yml`.
  - [x] `README.md` (`Work-ledger source` row), `tools/work-ledger/README.md`, and `tools/work-ledger/PACKAGE.sha256` clearly label `tools/work-ledger/` as an optional, advanced owner-only `@github/copilot-sdk/extension` tool that external plugin users do not install (`owner-install.mjs` has no `--fresh-install`), `CHANGELOG.md` and all manifests are synced to `0.5.27`, and `com.github.copilot/rules/core.mdc` has `0` diff lines.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` (`check: no faults`) at final `HEAD`
  - `env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs scripts/collect-metrics.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs` -> all pass at final `HEAD`
  - All `14` `.github/workflows/check.yml` test steps (including `scripts/init-project.test.mjs` and `tools/work-ledger/*.test.mjs`) -> exit `0` at final `HEAD`
  - End-to-end `npx --yes file:<checkout> init --host copilot|claude|gemini` and `npx --yes file:<checkout> metrics` assertions inside `scripts/init-project.test.mjs` -> pass at final `HEAD`
  - No device test: `divydvd/dev-loop` has no app (`AGENTS.md` `### Device test: Not needed`).
- **Test matrix:** Saved below in `### Compact test matrix` before implementation (`references/testing.md`).
- **Regression selection:** `scripts/check.mjs`, `scripts/collect-metrics.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/release.test.mjs`, and `tools/work-ledger/package.test.mjs` from `.github/workflows/check.yml`.
- **Size estimate:** `~265` changed production lines (`Task 1: ~165` in `scripts/init-project.mjs`; `Task 2: ~100` across `package.json`, `scripts/dev-loop-cli.mjs`, `scripts/collect-metrics.mjs`, `scripts/check.mjs`, and `.github/workflows/check.yml`; `Task 3: ~6` manifest version lines; docs/tests excluded), under the `400`-line limit (`Core Rule 11`).
- **Milestone selection:** Milestone 2 of the approved 3-milestone OSS launch (`references/milestones.md`); independent PR against `main`.
- **Out of scope:** Editing `com.github.copilot/rules/core.mdc`, adding `--fresh-install` to `tools/work-ledger/owner-install.mjs`, or editing `README.md` outside the `Work-ledger source` row (owned by `M1` / `M3`).
- **Risky area:** `none` — does not touch `com.github.copilot/rules/core.mdc` or approval/finish rules (`Core Rule 6`: link plan and continue without waiting).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit or at a tested ancestor commit when no later commit changes that flow (uploaded or kept local outside the repo with its unuploaded reason in `## Screenshots`), unless that video check is explicitly waived by a direct typed owner chat message. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, no device for an unwaived device check, or a product decision. Normally, stop and report with the evidence. For an approved multi-milestone assignment, use `references/milestones.md`: defer the blocked milestone and its actual dependents, then continue only eligible independent work. During confirmed active absence mode, also apply the absence reference. Stop when no eligible work remains. Global safety stops and three failed fixes still require a stop.

### Milestone record

| Milestone | Useful outcome | Acceptance check | Depends on | Branch -> base | Est. prod lines | Status |
| --- | --- | --- | --- | --- | --- | --- |
| M2 | External developers can run `npx github:divydvd/dev-loop init` and `npx github:divydvd/dev-loop metrics`, and `tools/work-ledger/` is clearly labeled as an optional owner-only SDK extension | `node scripts/check.mjs` + all `14` `check.yml` suites pass, `core.mdc` `0` diff lines, `397 <= 400` prod lines | none (independent of `M1` PR #58 and `M3`) | `divydvd-milestone-2-cli-and-metrics` -> `main` | `397` | verified |

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | `init --host copilot\|claude` scaffolds settings, `docs/flows/INDEX.md`, and `AGENTS.md <= 5,500` B | yes | Empty temp dir + existing `settings.json` with custom keys | Creates `.github/copilot/settings.json` or `.claude/settings.json` preserving custom keys, copies `flow-index.md`, writes `AGENTS.md` (`5,382 <= 5,500` UTF-8 bytes) | automated | `scripts/init-project.test.mjs` | passed | `node --test scripts/init-project.test.mjs` (`10/10` pass) | `a38d430` |
| T2 | `init --host gemini` prints exact commands without creating Copilot/Claude settings | yes | Empty temp dir with `--host gemini` | Scaffolds `docs/flows/INDEX.md` and `AGENTS.md`, creates no `.github/copilot` or `.claude` settings, prints `gemini extensions install` and `enable` commands | automated | `scripts/init-project.test.mjs` | passed | `node --test scripts/init-project.test.mjs` (`10/10` pass) | `a38d430` |
| T3 | Existing `AGENTS.md` / `INDEX.md` overwrite protection, `--force` section replacement, container/fenced/commented heading ignore, linear scan, and `5,500` UTF-8 byte boundary | yes | Existing `AGENTS.md` (with/without `## Dev-loop profile`, multi-byte UTF-8 near `5,500` B, list/blockquote/fenced/inline-backtick `## Dev-loop profile`, lazy blockquote `2. `, 100 KB space line, oversized preamble) + modified `INDEX.md` | Refuses duplicate `## Dev-loop profile` without `--force` with zero disk writes; `--force` replaces only top-level `## Dev-loop profile` and `INDEX.md`; scans in linear time; strips HTML comments when needed to stay `<= 5,500` UTF-8 B; aborts with zero writes when still `> 5,500` UTF-8 B | automated | `scripts/init-project.test.mjs` | passed | `node --test scripts/init-project.test.mjs` (`10/10` pass) | `a38d430` |
| T4 | Invalid CLI flags, malformed `settings.json`, read-only `AGENTS.md`, symlink escape rejection, and stage-first renameable backup rollback | yes | Unknown `--host`, extra positional, invalid/array `settings.json`, read-only `AGENTS.md`, symlinked `AGENTS.md` / staging path, `0600` permissions, simulated mid-commit rename failure and double-fault restore failure | Returns exit code `1` with clear stderr message; stages via `O_EXCL` and restores existing files via hard-link backup `renameSync` without writing bytes; surfaces rollback errors and preserves `.dev-loop-bak-*` on double fault | automated | `scripts/init-project.test.mjs` | passed | `node --test scripts/init-project.test.mjs` (`10/10` pass) | `a38d430` |
| T5 | Symlinked `.bin/` invocation and real `npx --yes file:<checkout> init` & `metrics` execution | yes | Temp dir + `npx --yes file:<checkout> init --host copilot` + `npx --yes file:<checkout> metrics` + `.bin/` symlinks + relative `cwd` + invalid `--format`/`--maturity-days` | `dev-loop init`, `dev-loop metrics`, `dev-loop-init`, and `dev-loop-metrics` all run end-to-end and reject invalid flags cleanly | automated | `scripts/init-project.test.mjs`, `scripts/collect-metrics.test.mjs` | passed | `node --test scripts/init-project.test.mjs scripts/collect-metrics.test.mjs` (`34/34` pass) | `a38d430` |
| T6 | `scripts/check.mjs` `package.json` validation (`version`, `private: false`, `MIT`, zero deps, no install hooks, relative `+x` LF `bin` paths) and CI workflow wiring | yes | `checkRepo(REPO_ROOT)` + mutated fixture repos in `init-project.test.mjs` + `.github/workflows/check.yml` | Accepts valid `package.json`, skips absent `package.json` in legacy minimal fixtures, and rejects version/license/private mismatch, runtime/dev/bundle dependencies, install lifecycle hooks, and non-executable/absolute/escaping `bin` paths | automated | `scripts/init-project.test.mjs`, `scripts/portability-contract.test.mjs` | passed | `node scripts/check.mjs` (`check: no faults`) + `node --test scripts/init-project.test.mjs scripts/portability-contract.test.mjs` (`22/22` pass) | `a38d430` |
| T7 | `tools/work-ledger/` owner-only boundary docs, `PACKAGE.sha256` integrity pin, and `0.5.27` manifest/changelog sync | yes | `README.md`, `tools/work-ledger/README.md`, `tools/work-ledger/PACKAGE.sha256`, 6 manifests, `CHANGELOG.md` | `tools/work-ledger/package.test.mjs`, `scripts/release.test.mjs`, and `node scripts/check.mjs` pass at `0.5.27`; `core.mdc` has `0` diff lines | automated | `tools/work-ledger/package.test.mjs`, `scripts/release.test.mjs`, `scripts/check.mjs` | passed | `node --test tools/work-ledger/package.test.mjs scripts/release.test.mjs` (`9/9` pass) | `a38d430` |

- Category assessment: `boundaries and invalid input` -> `T3`, `T4`, `T6`; `permissions and state changes` (executable `+x` bits, symlink containment, `--force` overwrite guard) -> `T3`, `T4`, `T6`; `partial failure and recovery` (atomic pre-write validation leaving zero partial artifacts) -> `T3`, `T4`; `existing consumers` (`collect-metrics.mjs` library/CLI callers, `portability-contract.test.mjs` fixtures, `work-ledger` `PACKAGE.sha256` pin) -> `T5`, `T6`, `T7`; `migration and compatibility` (existing `settings.json` and `AGENTS.md` preservation across 3 hosts) -> `T1`–`T3`; `UI, accessibility, and device`, `concurrency and retries`, `performance` -> not applicable (`AGENTS.md`: CLI/Markdown plugin repo with no UI/device app, single-process synchronous local file setup, and no hot loop).
- Owner waivers: none
- Required blockers: none
- Optional limits: none

---

## Global Constraints

- Do **not** edit `com.github.copilot/rules/core.mdc` (`0` diff lines).
- Keep total changed production lines `<= 400` (`Core Rule 11`).
- Zero `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies` in `package.json`; use only Node `>= 20` built-in modules.
- Keep `README.md` changes restricted to line 21 (`| Work-ledger source | ... |`) so sibling PR `#58` (`M1`) and `M3` merge cleanly.
- Use version `0.5.27` across `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`, and `CHANGELOG.md`.
- Strip `NODE_TEST_CONTEXT`, `NODE_OPTIONS`, and `GIT_*` environment variables when spawning child `node`, `npx`, or `git` processes in `node:test` suites, and pass a temporary `npm_config_cache` directory to `npx`.
- Never commit or include machine-specific local home or volume filesystem paths in repository files or the PR body.
- Write at least `80%` of prose in ASD-STE100 Simplified Technical English.

## Review Focus

1. **`npx` `.bin/` symlink invocation mismatch:** `npx` invokes package binaries through `.bin/<name>` symlinks, so `resolve(process.argv[1])` differs from `fileURLToPath(import.meta.url)` unless both paths pass through `realpathSync`. Pin both `.bin/` symlink tests and real `npx --yes file:<checkout>` tests in Task 2.
2. **Existing `settings.json` key loss or malformed JSON overwrite:** Running `init` in a repo with existing `.github/copilot/settings.json` or `.claude/settings.json` custom keys must preserve unrelated keys, and malformed or non-object JSON must fail before any file write. Pin in Task 1.
3. **Multi-byte UTF-8 `AGENTS.md` `5,500`-byte cap and fenced/commented `## Dev-loop profile` headings:** Measure UTF-8 bytes with `Buffer.byteLength(content, "utf8")` (not `.length`), ignore headings inside fenced code blocks or HTML comments, fall back to comment-stripped `project-profile.md` when appending to an existing `AGENTS.md` near the cap, and fail cleanly when `> 5,500` UTF-8 bytes. Pin in Task 1.
4. **Partial disk writes on failure or symlink escape inside `--dir`:** Validate all inputs, symlink containment, `settings.json` JSON, and final `AGENTS.md` byte length before creating directories or writing files so failed runs leave `--dir` untouched. Pin in Task 1.
5. **POSIX `bin` `+x` mode, LF line endings, and `PACKAGE.sha256` drift:** `npx file:<checkout>` fails with `EACCES` on POSIX if `bin` scripts lack `+x` (`0755`), and `tools/work-ledger/package.test.mjs` fails if `tools/work-ledger/README.md` changes without updating `tools/work-ledger/PACKAGE.sha256`. Pin `bin` mode/LF/parity checks in Task 2 and `PACKAGE.sha256` verification in Task 3.

---

## File Structure

- **Create:**
  - `scripts/init-project.mjs` — zero-dependency CLI and `initProject()` / `runInitCli()` implementation (`chmod 0755`)
  - `scripts/dev-loop-cli.mjs` — zero-dependency `dev-loop <init|metrics>` CLI router (`chmod 0755`)
  - `package.json` — root ESM package manifest (`"private": false`, `"license": "MIT"`, `"engines": { "node": ">=20" }`, `"bin"`)
  - `scripts/init-project.test.mjs` — unit, boundary/security, `checkRepo` `package.json` parity, and `npx` integration tests
- **Modify:**
  - `scripts/collect-metrics.mjs` — export `runMetricsCli(argv, io)`, add `--help`, resolve `realpathSync` in CLI entry guard, `chmod 0755`
  - `scripts/check.mjs` — add `checkPackageJson(root, plugin)` inside `checkRepo()`
  - `.github/workflows/check.yml` — add `- run: node --test scripts/init-project.test.mjs`
  - `README.md` — clarify `Work-ledger source` row as optional, advanced owner-only `@github/copilot-sdk/extension` tool
  - `tools/work-ledger/README.md`, `tools/work-ledger/PACKAGE.sha256`, `tools/work-ledger/package.test.mjs` — clarify owner-only boundary (`no --fresh-install`), refresh `README.md` SHA-256 pin, and assert boundary wording
  - `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `CHANGELOG.md` — sync `0.5.27` release metadata and evidence entry

---

### Task 1: Zero-Dependency Project Initializer (`scripts/init-project.mjs`)

**Files:**
- Create: `scripts/init-project.mjs`
- Create: `scripts/init-project.test.mjs`

**Interfaces:**
- Consumes: `skills/dev-loop/assets/project-profile.md` (`5,382` UTF-8 bytes) and `skills/flow-docs/assets/flow-index.md` relative to `import.meta.url`
- Produces:
  - `initProject({ host, dir = process.cwd(), force = false }): { host: "copilot" | "claude" | "gemini", dir: string, settingsPath: string | null, flowIndexPath: string, agentsPath: string, agentsBytes: number, actions: Record<string, string>, instructions: string[] }`
  - `runInitCli(argv: string[], io?: { stdout?: (line: string) => void, stderr?: (line: string) => void, cwd?: string }): number`

- [x] **Step 1: Write failing unit and boundary tests in `scripts/init-project.test.mjs` (`T1`–`T4`)**

Cover:
- `copilot` and `claude` in an empty temp directory create `.github/copilot/settings.json` or `.claude/settings.json` with `enabledPlugins` (`"superpowers@superpowers-marketplace": true`, `"dev-loop@dev-loop": true`) and `extraKnownMarketplaces` (`obra/superpowers-marketplace`, `divydvd/dev-loop`), scaffold `docs/flows/INDEX.md` matching `flow-index.md`, and write `AGENTS.md` with `Buffer.byteLength <= 5_500`.
- Existing `settings.json` custom keys, extra plugins, and extra marketplaces are preserved; malformed JSON or JSON array aborts with exit `1` and zero disk writes.
- `gemini` creates `docs/flows/INDEX.md` and `AGENTS.md`, creates neither `.github/copilot/settings.json` nor `.claude/settings.json`, and prints `gemini extensions install https://github.com/obra/superpowers`, `gemini extensions install https://github.com/divydvd/dev-loop`, `gemini extensions enable superpowers`, and `gemini extensions enable dev-loop`.
- Existing `AGENTS.md` with `## Dev-loop profile` fails without `--force` (leaving modified `docs/flows/INDEX.md` and missing `settings.json` untouched); `--force` replaces only `## Dev-loop profile` while keeping preamble and trailing `## Other section`, and ignores `## Dev-loop profile` inside fenced code blocks or HTML comments.
- Existing `AGENTS.md` with multi-byte UTF-8 preamble (`~1,200` bytes) strips HTML template comments from `project-profile.md` so combined `Buffer.byteLength(agents, "utf8") <= 5_500`, and oversized `AGENTS.md` (`> 5,500` bytes even after comment stripping) aborts with zero disk writes.
- CLI accepts both `["init", "--host", "copilot", ...]` and `["--host", "copilot", ...]`, supports `--help`, and rejects missing/invalid `--host`, extra positionals, or symlinked paths inside `--dir` escaping the target root.

- [x] **Step 2: Run `scripts/init-project.test.mjs` to verify RED**

Run: `env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `./init-project.mjs`)

- [x] **Step 3: Implement `scripts/init-project.mjs` (`chmod 0755`)**

Implement pure planning (`planInit`) before writes, `lstatSync` symlink rejection along every target path segment inside `realpathSync(dir)`, top-level Markdown heading range parser skipping ` ``` `/`~~~` fences and `<!-- ... -->` comments, UTF-8 byte budget enforcement (`MAX_AGENTS_BYTES = 5_500`), and `realpathSync`-guarded CLI entry point.

- [x] **Step 4: Run `scripts/init-project.test.mjs` and `node scripts/check.mjs` to verify GREEN**

Run: `env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs && node scripts/check.mjs`
Expected: PASS (`check: no faults`)

- [x] **Step 5: Commit Task 1**

```bash
git add scripts/init-project.mjs scripts/init-project.test.mjs
git commit -m "feat(cli): add zero-dependency project initializer"
```

---

### Task 2: Root `package.json`, CLI Router, Symlink-Safe `metrics` Entry, and `check.mjs` Validation

**Files:**
- Create: `package.json`
- Create: `scripts/dev-loop-cli.mjs`
- Modify: `scripts/collect-metrics.mjs:660-676`
- Modify: `scripts/check.mjs:542-558`
- Modify: `.github/workflows/check.yml:11-26`
- Modify: `scripts/init-project.test.mjs`
- Modify: `scripts/collect-metrics.test.mjs`

**Interfaces:**
- Consumes: `runInitCli(argv, io)` from `./init-project.mjs`
- Produces:
  - `runMetricsCli(argv: string[], io?: { stdout?: (text: string) => void, stderr?: (text: string) => void }): number` in `scripts/collect-metrics.mjs`
  - `runDevLoopCli(argv: string[], io?): number` in `scripts/dev-loop-cli.mjs`
  - `checkPackageJson(root: string, plugin: { name?: string, version?: string }): void` in `scripts/check.mjs`

- [x] **Step 1: Add failing tests for `dev-loop-cli`, symlinked `.bin/` shims, `npx --yes file:<checkout>`, and `checkPackageJson` (`T5`, `T6`)**

Extend `scripts/init-project.test.mjs` and `scripts/collect-metrics.test.mjs` to test:
- `runDevLoopCli(["init", ...])`, `runDevLoopCli(["metrics", ...])`, `--help`, `--version`, and unknown subcommand (`exit 1`).
- Invoking `collect-metrics.mjs`, `init-project.mjs`, and `dev-loop-cli.mjs` through a symlinked `.bin/` directory produces output and exits `0`.
- Real `npx --yes file:<checkout> init --host copilot --dir <tmp>` and `npx --yes file:<checkout> metrics --repo <tmpGitRepo>` succeed with isolated `npm_config_cache`.
- `checkRepo()` passes on `REPO_ROOT` with `package.json`, still passes on minimal fixtures without `package.json`, and rejects `package.json` version mismatch, `"private": true`, non-`"MIT"` license, non-empty `dependencies` / `devDependencies`, missing/escaping `bin` paths, and non-executable `bin` targets.

- [x] **Step 2: Run tests to verify RED**

Run: `env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs scripts/collect-metrics.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `./dev-loop-cli.mjs` / missing `runMetricsCli` / missing `package.json`)

- [x] **Step 3: Implement `scripts/collect-metrics.mjs`, `scripts/dev-loop-cli.mjs`, `package.json`, `scripts/check.mjs`, and `.github/workflows/check.yml`**

- Export `runMetricsCli(argv, io)` with `--help` / `-h` handling and `realpathSync` symlink check in `scripts/collect-metrics.mjs` (`chmod 0755`).
- Create `scripts/dev-loop-cli.mjs` (`chmod 0755`) routing `init` -> `runInitCli` and `metrics` -> `runMetricsCli` (plus `--help` and `--version`).
- Create root `package.json` (`"version"` matching current `plugin.json` `0.5.25` until Task 3 bumps all manifests together, `"private": false`, `"license": "MIT"`, `"type": "module"`, `"engines": { "node": ">=20" }`, `"bin"` entries).
- Add `checkPackageJson(root, plugin)` to `scripts/check.mjs` and wire `node --test scripts/init-project.test.mjs` into `.github/workflows/check.yml`.

- [x] **Step 4: Run suites and `node scripts/check.mjs` to verify GREEN**

Run: `env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs scripts/collect-metrics.test.mjs scripts/portability-contract.test.mjs && node scripts/check.mjs`
Expected: PASS (`check: no faults`)

- [x] **Step 5: Commit Task 2**

```bash
git add package.json scripts/dev-loop-cli.mjs scripts/collect-metrics.mjs scripts/collect-metrics.test.mjs scripts/check.mjs scripts/init-project.test.mjs .github/workflows/check.yml
git commit -m "feat(cli): expose npx init and metrics package entry points"
```

---

### Task 3: `tools/work-ledger/` Boundary Clarification, `PACKAGE.sha256`, Manifests (`0.5.27`), and `CHANGELOG.md`

**Files:**
- Modify: `README.md:21`
- Modify: `tools/work-ledger/README.md:1-25`
- Modify: `tools/work-ledger/PACKAGE.sha256:19`
- Modify: `tools/work-ledger/package.test.mjs`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, `package.json`
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: `checkRepo()` manifest + `package.json` version parity from Task 2 and `PACKAGE.sha256` verification in `tools/work-ledger/package.test.mjs`
- Produces: Synchronized `0.5.27` release metadata, documented owner-only `tools/work-ledger/` boundary, and verified `PACKAGE.sha256` digest

- [x] **Step 1: Add failing boundary assertions in `tools/work-ledger/package.test.mjs` (`T7`)**

Assert that both `README.md` (`Work-ledger source` row) and `tools/work-ledger/README.md` explicitly describe `tools/work-ledger/` as an optional, advanced owner-only `@github/copilot-sdk/extension` tool that external community plugin users do not install, and state that `owner-install.mjs` upgrades only an existing owner installation without `--fresh-install`.

- [x] **Step 2: Run `tools/work-ledger/package.test.mjs` to verify RED**

Run: `env -u NODE_TEST_CONTEXT node --test tools/work-ledger/package.test.mjs`
Expected: FAIL on the new owner-only boundary wording assertion

- [x] **Step 3: Update `README.md`, `tools/work-ledger/README.md`, `tools/work-ledger/PACKAGE.sha256`, all `6` manifests (`0.5.27`), and `CHANGELOG.md`**

- Edit only line 21 in `README.md` (`| Work-ledger source | \`tools/work-ledger/\` | ... |`).
- Clarify `## Abstract` and `## Boundary` in `tools/work-ledger/README.md` and update the `README.md` SHA-256 entry in `tools/work-ledger/PACKAGE.sha256`.
- Bump `plugin.json`, `.github/plugin/marketplace.json` (`metadata.version` and `plugins[0].version`), `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (`metadata.version` and `plugins[0].version`), `gemini-extension.json`, and `package.json` to `0.5.27`.
- Add `## 0.5.27 (2026-12-05)` to `CHANGELOG.md` with evidence and verification commands.

- [x] **Step 4: Run `node scripts/check.mjs` and all `14` `.github/workflows/check.yml` suites to verify GREEN**

Run: `node scripts/check.mjs && env -u NODE_TEST_CONTEXT node --test scripts/init-project.test.mjs scripts/device-handoff.test.mjs scripts/branch-maintenance.test.mjs scripts/independent-review.test.mjs scripts/prepare-review-panel.test.mjs scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs scripts/collect-metrics.test.mjs scripts/mine-pr-evidence.test.mjs scripts/run-benchmark.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs && env -u NODE_TEST_CONTEXT node --test tools/work-ledger/*.test.mjs`
Expected: PASS (`check: no faults`, all `14` CI test suite commands green, `0` diff lines on `com.github.copilot/rules/core.mdc`)

- [x] **Step 5: Commit Task 3**

```bash
git add README.md tools/work-ledger/README.md tools/work-ledger/PACKAGE.sha256 tools/work-ledger/package.test.mjs plugin.json .github/plugin/marketplace.json .claude-plugin/plugin.json .claude-plugin/marketplace.json gemini-extension.json package.json CHANGELOG.md docs/superpowers/specs/2026-12-05-oss-cli-metrics-m2-design.md docs/superpowers/plans/2026-12-05-oss-cli-metrics-m2.md
git commit -m "docs(release): clarify work-ledger boundary and bump to 0.5.27"
```

---

## Conclusion

This plan delivers Milestone 2 (`0.5.27`) in three small TDD tasks (`~265` production lines) without touching `core.mdc` or conflicting with sibling PR `#58`. Next, execute Tasks 1–3 inline with `executing-plans`, run the Step-5 independent code review panel, verify all `14` CI suites at final `HEAD`, and open the pull request against `main`. No owner plan-review stop is required because no risky area is touched; the main technical risk is `npx` symlink/permission handling across environments, which Task 2 tests end-to-end.
