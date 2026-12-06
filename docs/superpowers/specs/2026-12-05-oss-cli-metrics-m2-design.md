# Milestone 2: Setup CLI, Root Package Entry Points, and Work-Ledger Boundary Design

## Abstract

External developers who adopt `dev-loop` must manually edit host settings, copy the project profile template, scaffold flow documentation, and invoke internal scripts by path. This design adds a zero-dependency root `package.json` and a project initializer CLI (`init --host copilot|claude|gemini`) so external repositories can configure `dev-loop` and collect PR metrics through `npx` (`npx`, the Node package runner). It also labels `tools/work-ledger/` clearly as an optional, advanced owner-only runtime guard extension (`@github/copilot-sdk/extension`, a local Copilot SDK runtime plugin) so community plugin users know they do not install it.

## Scope and Milestone Boundary

This specification covers Milestone 2 (`M2`) of the `divydvd/dev-loop` open-source launch:
- Branch: `divydvd-milestone-2-cli-and-metrics` targeting `main` independently of Milestone 1 (`PR #58`) and Milestone 3.
- Size budget: fewer than `400` changed production lines (`~260` estimated) and `0` changed lines in `com.github.copilot/rules/core.mdc`.
- Release version: `0.5.27` across all plugin manifests, `package.json`, and `CHANGELOG.md` (avoiding tag collision with `main` at `0.5.25` and `M1` at `0.5.26`).

## Design Decisions (Owner-Approved)

### 1. Root `package.json` and CLI Entry Points

Add a root `package.json` with:
- `"name": "dev-loop"`
- `"version": "0.5.27"` (synced with `plugin.json` and enforced by `scripts/check.mjs`)
- `"private": false`
- `"license": "MIT"`
- `"type": "module"` (ECMAScript modules, standard `import`/`export` syntax)
- `"engines": { "node": ">=20" }`
- Zero `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies`
- `"bin"` entries:
  - `"dev-loop": "./scripts/dev-loop-cli.mjs"`
  - `"dev-loop-init": "./scripts/init-project.mjs"`
  - `"dev-loop-metrics": "./scripts/collect-metrics.mjs"`

`scripts/dev-loop-cli.mjs` routes `dev-loop init ...` to `runInitCli` and `dev-loop metrics ...` to `runMetricsCli`. Therefore both `npx github:divydvd/dev-loop init ...` and `npx github:divydvd/dev-loop metrics ...` execute directly without global installation.

All three `bin` entry scripts (`scripts/dev-loop-cli.mjs`, `scripts/init-project.mjs`, and `scripts/collect-metrics.mjs`) resolve symbolic links (`realpathSync`, canonical filesystem path resolution) before comparing `process.argv[1]` with `import.meta.url`, because `npx` invokes `.bin/` symbolic links.

`scripts/check.mjs` validates `package.json` whenever present: exact `name` and `version` parity with `plugin.json`, `"private": false`, `"license": "MIT"`, `"type": "module"`, non-empty `engines.node`, zero dependency blocks, and executable (`+x`) LF-only `bin` script targets inside the repository root.

### 2. Zero-Dependency Project Initializer (`scripts/init-project.mjs`)

`scripts/init-project.mjs` accepts `init --host copilot|claude|gemini [--dir <path>] [--force]` as well as direct `node scripts/init-project.mjs --host ...`:
- **Atomic validation before writes:** Validate CLI flags, target directory containment (reject symbolic-link escapes on intermediate directories and target files), existing `settings.json` JSON structure, and `AGENTS.md` byte budget in memory before writing any file. Any error leaves the target directory unchanged.
- **Host configuration:**
  - `copilot`: Merge `enabledPlugins` (`"superpowers@superpowers-marketplace": true`, `"dev-loop@dev-loop": true`) and `extraKnownMarketplaces` (`"superpowers-marketplace"` -> `obra/superpowers-marketplace`, `"dev-loop"` -> `divydvd/dev-loop`) additively into `.github/copilot/settings.json` while preserving all existing unrelated keys.
  - `claude`: Merge the same `enabledPlugins` and `extraKnownMarketplaces` entries additively into `.claude/settings.json` while preserving all existing unrelated keys.
  - `gemini`: Leave repository settings files untouched and print the exact `gemini extensions install` and `gemini extensions enable` commands for `obra/superpowers` and `divydvd/dev-loop`.
- **Flow index scaffold:** Copy `skills/flow-docs/assets/flow-index.md` to `docs/flows/INDEX.md` when absent. Preserve an existing `docs/flows/INDEX.md` unless `--force` is passed.
- **Starter `AGENTS.md` profile (`< 5.5 KB` / `<= 5,500` UTF-8 bytes):**
  - Read `skills/dev-loop/assets/project-profile.md` (`5,382` UTF-8 bytes).
  - Detect top-level `# ` and `## ` Markdown headings outside fenced code blocks and HTML comments.
  - When `AGENTS.md` is absent or empty, write `project-profile.md` verbatim.
  - When `AGENTS.md` already contains a top-level `## Dev-loop profile` section and `--force` is not set, fail with a clear error and modify nothing.
  - When `--force` is set on an existing `## Dev-loop profile` section, replace only that section up to the next top-level `# ` or `## ` heading while preserving surrounding sections.
  - When appending or replacing alongside existing `AGENTS.md` content, keep the full `project-profile.md` if `Buffer.byteLength(output, "utf8") <= 5_500`; otherwise strip template HTML comments (`<!-- ... -->`) from the inserted profile block if the result fits within `<= 5,500` UTF-8 bytes; otherwise abort with a byte-limit error and modify nothing.

### 3. `tools/work-ledger/` Optional Owner-Only Boundary

Update `README.md` (only the `Work-ledger source` row to avoid merge conflicts with sibling launch PRs) and `tools/work-ledger/README.md` (plus its SHA-256 entry in `tools/work-ledger/PACKAGE.sha256`) to label `tools/work-ledger/` clearly as an optional, advanced owner-only `@github/copilot-sdk/extension` runtime guard tool. State explicitly that external community plugin users do not install it, that the `dev-loop` plugin works on all three hosts without it, and that `owner-install.mjs` upgrades only an existing reviewed owner installation without a `--fresh-install` mode.

## Conclusion

This Milestone 2 design gives external adopters a single zero-dependency setup and metrics CLI while keeping `core.mdc` untouched and isolating `tools/work-ledger/` as an owner-only runtime guard. The next step is to execute the 3-task TDD implementation plan in `docs/superpowers/plans/2026-12-05-oss-cli-metrics-m2.md` using `executing-plans`. No further owner decision is needed before PR review, and the main risk—`npx` symlink handling or partial file writes on `AGENTS.md` size limits—is covered by deterministic unit and end-to-end `npx` tests.
