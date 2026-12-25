# Lean Work-Extensible `dev-loop` Upgrade Design (`M1`, `M2`, and `M3`)

## Abstract
Teams that adopt `dev-loop` at work need truthful metrics, low-noise review learning, and safe company hooks without bloating the core plugin. This design selects the high-value subset (~35% of the scope) from the enterprise upgrade proposal and adds a small `.dev-loop/pack.json` seam, a `--forge-provider` hook, and a copy-pasteable `docs/reference/enterprise-blueprint.md` guide. The expected result is three independent pull requests (`<= 250` production lines each) that keep `com.github.copilot/rules/core.mdc` at `0` changed lines and `+0` startup bytes while letting office teams add company-specific integrations on their side.

## Definitions
- **Coverage gate:** Metadata (`complete`, `partial`, or `unavailable`) attached to each metric so consumers never mistake missing history or API truncation for a clean `0` or `100%` score.
- **Safety canary:** A fast offline test that plants a known fault (such as a shallow clone, leaked secret, or escaped symlink) and verifies that `dev-loop` blocks or redacts it.
- **Forge provider:** An external executable or script (`--forge-provider <path>`) that returns pull request and review thread JSON from GitHub Enterprise, GitLab, Azure DevOps, or Bitbucket.
- **Rebutted false positive:** A resolved review comment where the author gave a technical reason why no code change was needed and `0` later commits modified that file before merge.
- **Commit grounding:** A check that compares a post-merge fix-up against the exact `Reviewed head` commit SHA to distinguish true review escapes (`HIGH`) from late post-review edits (`LOW`).
- **Escape triage:** A 4-way classification (`domain-not-routed`, `context-slice-missing`, `flow-doc-stale`, or `checklist-gap`) that directs each missed bug to the layer that failed.
- **Extensibility pack:** An optional repository config (`.dev-loop/pack.json` plus optional `.dev-loop/pack.lock.json`) that registers company bindings, custom review specialists, and pre-PR validators at zero startup token cost.

## Intent and Why Now
Auditing `dev-loop` `v0.5.32` against `dev-loop-enterprise-upgrade-prompt.md` showed three clear facts:
1. **Core `dev-loop` already solves several proposed items:** `v0.5.31`–`v0.5.32` already ship `scan-slop-escapes.mjs`, `assets/feature-map.md`, `prepare-review-panel.mjs`, `absence-mode.md`, `budget-mode.md`, and the `work-ledger` tool. Rebuilding `*.screen.json` UI DSLs (`Cap E.1`), `acceptance-evidence.json` (`Cap E.2`), or a regex Markdown patcher (`Cap A.3`) would duplicate existing contracts and make upstream upgrades fragile.
2. **Three core upgrades genuinely make `dev-loop` stronger for every user:**
   - `collect-metrics.mjs` can currently misreport `git blame` code survival or fix-ups on shallow CI clones (`--depth 1`) and lacks explicit data-completeness badges.
   - `mine-pr-evidence.mjs` learns only from **addressed** threads (one-sided recall pressure), which slowly bloats `review-checklist.md` with noisy rules unless balanced by precision tracking (`rebuttedThreads`), commit grounding (`reviewedHead`), and trigger narrowing (`NARROW_TRIGGER`).
   - `dev-loop` has unit tests per script, but lacks one fast negative canary suite that proves all safety guards fail closed against planted attacks.
3. **Office users and company forks need clean seams, not core bloat:** Work teams use internal build wrappers, compliance checklists, design tokens, non-GitHub forges (Azure DevOps, GitLab, Jira), custom dashboards, and sometimes internal fleet runners. Giving them a tiny declarative `.dev-loop/pack.json` seam, an out-of-process `--forge-provider` JSON hook, and an honest architectural blueprint lets them add company code on their end without merge conflicts. In particular, the prompt's GitHub Issue ETag lease queue (`Cap B`/`Cap C`) is technically broken because GitHub REST `PATCH /repos/{owner}/{repo}/issues/{number}` ignores `If-Match` headers; documenting atomic Git ref `CAS` (`git push --force-with-lease`) in the blueprint prevents forks from building a racy queue while keeping daemon complexity out of core `dev-loop`.

## Owner Decisions (Confirmed)
1. **Office extensibility boundary (`seam_plus_blueprint`):** Ship the lightweight `.dev-loop/pack.json` + `--forge-provider` hooks in core `dev-loop` and document company-side adapters, dashboards, and fleet runners in `docs/reference/enterprise-blueprint.md`.
2. **Metrics output scope (`json_markdown_only`):** Keep core `dev-loop metrics` focused on truthful, coverage-gated Markdown and JSON (`0` static HTML generator scripts in core), and include a compact HTML dashboard consumer recipe in `docs/reference/enterprise-blueprint.md`.
3. **Zero bloat and startup budget:** Keep `com.github.copilot/rules/core.mdc` (`44` lines) and `dev-loop-context.md` untouched (`0` diff lines, `+0` startup bytes; `MAX_ALWAYS_LOADED_BYTES = 15_000` bytes). Keep zero external npm dependencies.

## Goals, Non-Goals, and Anti-Goals

### Goals
- Add shallow-clone detection, per-metric `coverage` + `unknownBecause` metadata, and a synchronous `--forge-provider` hook to `scripts/collect-metrics.mjs`, paired with a fast planted-fault safety canary runner (`scripts/run-canaries.mjs`) (`M1`).
- Upgrade `skills/infra-review/scripts/mine-pr-evidence.mjs` and `rule-miner.md` with two-sided precision + recall learning (`rebuttedThreads`, `reviewedHead` commit grounding, 4-way escape triage, `NARROW_TRIGGER`, and `--forge-provider`) (`M2`).
- Add an optional, realpath-contained, lockfile-verifiable `.dev-loop/pack.json` loader (`skills/dev-loop/scripts/pack-loader.mjs` + `dev-loop pack` CLI + `prepare-review-panel.mjs` specialist integration) and publish `docs/reference/enterprise-blueprint.md` (`M3`).

### Non-Goals (Left to Forks via `enterprise-blueprint.md`)
- Shipping GitLab (`glab`), Azure DevOps (`az`), Bitbucket, or Jira API client code inside core `dev-loop`.
- Shipping a multi-worker daemon, lease manager, or issue-queue state machine (`Cap B` / `Cap C`) inside core `dev-loop`.
- Shipping `scripts/render-dashboard.mjs` (`Cap F.2`), `*.screen.json` UI schemas (`Cap E.1`), or `acceptance-evidence.json` (`Cap E.2`).
- Regex/string monkey-patching of upstream `SKILL.md` files (`Cap A.3` `applyOverlay`).

### Anti-Goals (Failure Even If Tests Pass)
- Adding even `1` byte to always-loaded startup files (`com.github.copilot/rules/core.mdc` or `dev-loop-context.md`).
- Allowing `.dev-loop/pack.json` to weaken `core.mdc` approval gates (`Core Rules 5, 6, 8, 21, 23`), execute shell-interpolated strings (`shell: true`), or read files via symlinks outside the allowed root.
- Retiring a `Safety? = yes` review rule—or a rule with `>= 30%` precision—merely because several findings were rebutted.
- Breaking existing repositories that have a 9-column `docs/testing/review-checklist.md` file or no `.dev-loop/pack.json` file.

## Architecture and Milestone Independence

```mermaid
flowchart LR
  subgraph Core["divydvd/dev-loop Core (+0 Startup Bytes)"]
    M1["M1: collect-metrics.mjs + run-canaries.mjs\n(Coverage Gates, Shallow-Clone Guard, Safety Canaries)"]
    M2["M2: mine-pr-evidence.mjs + rule-miner.md\n(Rebuttals, Commit Grounding, 4-Way Triage, NARROW_TRIGGER)"]
    M3["M3: pack-loader.mjs + prepare-review-panel.mjs\n(.dev-loop/pack.json Seam + dev-loop pack CLI)"]
  end

  subgraph Office["Work / Fork Side (Documented in enterprise-blueprint.md)"]
    P[".dev-loop/pack.json + pack.lock.json\n(Bindings, Custom Specialists, Token Checks)"]
    F["Custom --forge-provider Script\n(GitLab / Azure DevOps / GHE / Jira)"]
    D["Internal HTML Dashboard\n(Consumes metrics --format json)"]
    Q["Optional Fleet Runner\n(Atomic Git Ref CAS: refs/dev-loop-leases/*)"]
  end

  P --> M3
  F --> M1
  F --> M2
  M1 --> D
  M3 -. blueprint .-> Q
```

| Milestone | Concern | Base branch | Disjoint production files touched | Est. prod lines | Real dependencies |
| --- | --- | --- | --- | --- | --- |
| `M1` | Truthful coverage-gated metrics, `--forge-provider` hook, and offline safety canaries | `main` | `scripts/collect-metrics.mjs`, `scripts/run-canaries.mjs`, `scripts/check.mjs`, `package.json` | `~210` (`<= 400`) | None |
| `M2` | Two-sided precision + recall review learning, commit grounding, and 4-way escape triage | `main` | `skills/infra-review/scripts/mine-pr-evidence.mjs`, `skills/infra-review/references/rule-miner.md`, `skills/infra-review/SKILL.md`, `skills/dev-loop/assets/review-checklist.md` | `~230` (`<= 400`) | None |
| `M3` | `.dev-loop/pack.json` extensibility seam, `dev-loop pack` CLI, custom panel specialists, and `enterprise-blueprint.md` | `main` | `skills/dev-loop/scripts/pack-loader.mjs`, `scripts/pack-loader.mjs`, `scripts/dev-loop-cli.mjs`, `skills/dev-loop/scripts/prepare-review-panel.mjs`, `skills/dev-loop/references/review-panel.md`, `docs/reference/enterprise-blueprint.md`, `README.md` | `~240` (`<= 400`) | None |

**Merge independence (`Core Rule 11` and `Core Rule 21`):**
- `M1`, `M2`, and `M3` touch disjoint functional files so they can merge in any order on `main`.
- When one PR merges after owner authorization (`Core Rule 21`), the next open branch merges `origin/main` into its working branch (never rebasing or force-pushing), bumps the 6 synchronized version manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`, and `package.json`), adds its `CHANGELOG.md` entry, reruns checks and focused review, and pushes once.

---

## Detailed Design: Milestone `M1` — Truthful Metrics, Forge Hook, and Safety Canaries

### 1. Coverage Gates and Shallow-Clone Guard (`scripts/collect-metrics.mjs`)
- **Shallow-clone detection:** Before running `git blame` or commit-ancestry queries on `checkoutDir`, run `git rev-parse --is-shallow-repository`.
  - When the output is `"true"`, `computeCodeSurvival` immediately returns `{ status: "shallow_clone", coverage: "unavailable", unknownBecause: ["shallow_clone"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] }` without running `git blame`, and `detectFixups` disables git-blame attribution (`status: "shallow_clone"`, keeping only explicit PR-reference fix-ups with `coverage: "partial"`).
  - `classifyRoute` (when plan files exist on the PR but git objects are missing due to shallow history) records `"shallow_clone_plan_unreadable"` in `routeBuckets[route].unknownBecause`.
- **Additive schema compatibility (`[Builder call]`):** Preserve 100% of existing top-level keys (`repo`, `prsTruncated`, `window`, `mergedPrCount`, `medianProdLines`, `durability`, `verification`, `autonomy`, `durableFirstPassYield`, and `routeBuckets`) so `mine-pr-evidence.mjs` and existing callers need zero changes. Add `coverage` (`"complete" | "partial" | "unavailable"`) and `unknownBecause` (sorted, deduplicated reason strings such as `"shallow_clone"`, `"prs_truncated"`, `"files_truncated"`, `"commits_missing"`, `"ledger_unavailable"`, `"sessions_unavailable"`) inside `durability.codeSurvival`, `durability`, `verification`, `autonomy`, `durableFirstPassYield`, each `routeBuckets[route]`, and a top-level `coverageSummary`. Do **not** add a new `reviewRounds` GraphQL query in `M1`.
- **Markdown rendering:** `formatMarkdownReport` prints `[coverage: complete]`, `[coverage: partial — <reasons>]`, or `[coverage: unavailable — <reasons>]` in the telemetry summary so weekly `infra-review` runs never treat missing history as `100%` survival or `0` regressions.

### 2. Synchronous Out-of-Process `--forge-provider` Hook (`scripts/collect-metrics.mjs`)
- Add `--forge-provider <path>` to `runMetricsCli` (preserving synchronous return codes in `scripts/dev-loop-cli.mjs` and keeping `M1` independent of `M3`'s `pack-loader.mjs`).
- **Invocation contract (`[Builder call]`):**
  - Resolve `<path>` and confirm the file exists (`exit 1` with `dev-loop metrics error:` to match existing `runMetricsCli` error handling).
  - If `<path>` ends in `.mjs`, `.js`, or `.cjs`, execute `execFileSync(process.execPath, [resolvedPath, ...args], opts)`; otherwise execute `execFileSync(resolvedPath, args, opts)` directly (`shell: false`, `timeout: 30_000`, `maxBuffer: 32 * 1024 * 1024`, `GIT_*` and `NODE_TEST_CONTEXT` env vars stripped).
  - Window arguments passed (`[Builder call]`): `["--op", "merged-prs", "--repo", repo, ...(fromIso ? ["--from", fromIso] : []), ...(toIso ? ["--to", toIso] : []), ...(Number.isFinite(cutoffMs) ? ["--cutoff", new Date(cutoffMs).toISOString()] : [])]` so both `--days` and `--from`/`--to` callers (including `infra-review`'s 28-day maturity lookback) work identically.
  - Expected `stdout`: JSON object `{ "prs": [...], "truncated": false }` (or top-level JSON array `[...]`) matching the normalized PR fields already consumed by `collectMetrics` (`number`, `title`, `body`, `createdAt`, `mergedAt`, `updatedAt`, `mergeCommit`, `headRefOid`, `files`, `filesTruncated`, `commits`). Invalid JSON or non-zero exit fails closed (`exit 1`) with stderr context.
  - Default behavior (when `--forge-provider` is omitted) continues to use `gh` CLI (which natively honors `GH_HOST` for GitHub Enterprise Server).

### 3. Planted Negative Safety Canaries (`scripts/run-canaries.mjs`)
- Add `node scripts/run-canaries.mjs [--json]` and invoke it at the end of `scripts/check.mjs` (total runtime `< 3` seconds, zero network calls).
- Each canary builds a disposable fixture in `os.tmpdir()`, plants one concrete safety violation, asserts that the target guard catches or neutralizes it, and cleans up `tmpdir`:
  1. `canary-shallow-clone-metrics`: creates a `--depth 1` git clone with 2 commits, runs `computeCodeSurvival`, and asserts `status === "shallow_clone"` and `rate === null` (never `1.0`).
  2. `canary-untrusted-secret-redaction`: feeds synthetic PR review text containing prompt-injection directives and fake `ghp_`, `github_pat_`, `sk-`, and `AKIA` tokens into `mine-pr-evidence.mjs` / `scan-slop-escapes.mjs`, and asserts `untrusted === true` and zero raw token substrings in output.
  3. `canary-symlink-and-outdir-containment`: creates a repo fixture with a symlinked `docs/testing/review-checklist.md` pointing outside `--repo-root` (and tests `--out-dir` inside `--repo-root`), asserting `prepare-review-panel.mjs` rejects both before writing packets.
  4. `canary-startup-budget-ceiling`: runs `scripts/check.mjs` against a temporary fixture copy where `core.mdc` exceeds `60` lines or total always-loaded bytes exceed `15,000`, asserting non-zero exit with the exact budget fault.

---

## Detailed Design: Milestone `M2` — Two-Sided Review Learning and Commit Grounding

### 1. Precision Mining: Rebutted Inline Threads and PR-Body Dispositions (`skills/infra-review/scripts/mine-pr-evidence.mjs`)
- Keep the existing REST `pulls/{n}/comments` transport (`[Builder call]`: no GraphQL rewrite required for inline comments). On merged PRs, evaluate inline threads on production paths where `modifiedAfterComment === false` and `fixReply === null`, plus merged PR-body `- Findings that are not fixed:` bullets (from `assets/pr-body.md`):
  - **`rebuttedThreads` (`classification: "dismissed-with-technical-rebuttal"`):** Either (a) a pre-merge non-bot reply by a user other than the root commenter has length `>= 40` characters, does **not** match `NEGATED_FIX_REPLY_RE`, `UNRESOLVED_REPLY_RE`, or deferral-only phrases (`/\b(?:out of scope|follow[- ]?up|later pr|next pr|separate pr|defer(?:red|ring)?|nit|style only|will fix later)\b/i`), and cites technical grounding (code backticks `` `...` ``, file/line references, `by design`, `invariant`, `caller`, `verified`, `intentional`, or tracker `#\d+`), OR (b) a `- Findings that are not fixed:` item in the merged PR body states a non-deferred technical rebuttal (`>= 40` chars, not `"none"`).
  - **Rule attribution (`matchedRuleIds`, `[Builder call]`):** Link each rebuttal to `checklist.activeRules` first by explicit `R-\d+` mention (Step-5 reviewers receive `review-checklist.md` in their packet) and second, when no explicit `R-\d+` appears, by deterministic path + trigger-token match (`root.path` matches rule glob AND thread/finding text contains at least one non-wildcard trigger token from that rule).
  - **`deferredThreads` (`classification: "dismissed-weak-or-deferred"`):** Counted in `summary.deferredThreadCount` and **never** used to increment `Rebutted false positives` or retire a rule.

### 2. Commit Grounding for Recall Escapes (`mine-pr-evidence.mjs`)
- Parse `reviewedHead` from the target PR body (`| Reviewed commit | \`<sha>\` |` in `assets/pr-body.md`, `Reviewed head: \`<sha>\``, or a bare `<sha7..40>` in `### Independent agent review`, ignoring unanchored `WORKTREE:<sha256>` strings unless paired with a committed git SHA).
- When `--checkout <path>` is passed and `git rev-parse --is-shallow-repository` is `"false"`, classify each `14-day` fix-up signal with `groundingConfidence`:
  - `"HIGH"`: `reviewedHead` resolves in git, is an ancestor of `targetMergeCommit`, and at least one production file modified by the later fix-up PR was untouched in `reviewedHead..targetMergeCommit` (proving the defect existed at the reviewed commit).
  - `"LOW"`: every fixed production file was modified after `reviewedHead` in `reviewedHead..targetMergeCommit`.
  - `"UNGROUNDED"`: no `--checkout`, shallow clone, missing target PR body, or no `reviewedHead` git SHA.

### 3. Backward-Compatible 10-Column Checklist, `--forge-provider`, and `NARROW_TRIGGER` (`mine-pr-evidence.mjs`, `rule-miner.md`, `review-checklist.md`)
- Update `skills/dev-loop/assets/review-checklist.md` active table header to include `Rebutted false positives`:
  `| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Rebutted false positives | Source PRs |`
- **Backward compatibility (`[Builder call]`):** `parseChecklist` in `mine-pr-evidence.mjs` inspects header/cell count:
  - 9-column legacy rows parse cleanly with `rebutted: 0`.
  - 10-column rows parse `rebutted: Number(cols[8]) || 0` and `sourcePrs: cols[9]`.
- Emit `noisyRulesForNarrowing`: active rules where `(rule.rebutted + newlyMatchedRebuttals) >= 2` and `(rule.rebutted + newlyMatchedRebuttals) > rule.catches`, including `precision = catches / (catches + totalRebutted)` and `protectedFromRetirement = (safety === "yes" || precision >= 0.30)`.
- Add `--forge-provider <path>` to `mine-pr-evidence.mjs` using the synchronous `execFileSync` contract (`["--op", "pr-evidence", "--repo", repo, "--from", lookbackIso, "--to", toIso]`, where `lookbackIso` is `fromIso - 14d` while `prsInWindow` retains `[fromIso, toIso]`), expecting JSON `{ "prs": [...], "prsTruncated": false, "commentsByPr": { "<prNumber>": [...] } }` matching `loadMergedPrs` and `normalizeCommentsMap`. Keep `M2` completely independent of `pack-loader.mjs` (`--forge-provider` is explicit on `mine-pr-evidence.mjs`).
- Update `skills/infra-review/references/rule-miner.md` and `skills/infra-review/SKILL.md`:
  - **Scope boundary (`[Builder call]`):** `rule-miner` maintains only `docs/testing/review-checklist.md` (using the 4 built-in domains); company compliance checklists under `.dev-loop/checklists/*.md` are owner/pack-curated and never auto-edited or retired by `rule-miner`.
  - **4-way Escape Triage:** Require `Generator` to tag every `HIGH`-confidence recall miss with one primary root cause:
    1. `domain-not-routed` -> propose trigger path/token update in project pack (reported for human action) or `prepare-review-panel.mjs`.
    2. `context-slice-missing` -> propose reviewer context or checklist pointer adjustment.
    3. `flow-doc-stale` -> propose `docs/flows/<area>.md` pitfall/invariant update.
    4. `checklist-gap` -> propose a new `review-checklist.md` rule or `GRADUATE_TO_CHECK` script.
  - **`NARROW_TRIGGER` Validator action:** When a rule appears in `noisyRulesForNarrowing`, `Validator` emits `NARROW_TRIGGER` (tightening `Trigger paths or tokens` and adding an explicit negative exclusion to `Check`) instead of retiring the rule whenever `Safety? = yes` or `precision >= 0.30`. Only non-safety rules with `0` catches after `4` active weeks (or `< 30%` precision after `>= 4` active weeks and `0` safety impact) may retire.

---

## Detailed Design: Milestone `M3` — Work Extensibility Pack Seam and Enterprise Blueprint

### 1. Pack Schema, Containment, and Lock Verification (`skills/dev-loop/scripts/pack-loader.mjs`)
Placed in `skills/dev-loop/scripts/pack-loader.mjs` and re-exported from `scripts/pack-loader.mjs` (matching `scan-slop-escapes.mjs` so standalone skill installs and repo-root CLI commands share one implementation):
- **Discovery:** Looks for `<repo-root>/.dev-loop/pack.json` (or explicit `--pack <pack-dir-or-file>`). If no pack exists, returns `null` immediately (`+0` startup bytes, zero impact on non-enterprise repos).
- **Schema (`schemaVersion: 1`):**
  ```json
  {
    "schemaVersion": 1,
    "packId": "acme-mobile",
    "version": "1.0.0",
    "bindings": {
      "issueTracker": "jira",
      "internalBuildWrapper": "./scripts/corp-build.sh"
    },
    "forgeProvider": "scripts/dev-loop-forge.mjs",
    "specialistRoles": [
      {
        "id": "hipaa-audit",
        "focus": "Verify PHI fields are never logged, cached unencrypted, or included in crash breadcrumbs.",
        "triggerPaths": ["src/patient/**", "src/telemetry/**"],
        "triggerTokens": ["patientId", "medicalRecord", "phi"],
        "checklistPath": ".dev-loop/checklists/hipaa.md"
      }
    ],
    "validators": [
      {
        "id": "ui-design-tokens",
        "kind": "design-token-literals",
        "mode": "shadow",
        "includePaths": ["src/ui/**", "app/src/main/**/ui/**"]
      },
      {
        "id": "corp-api-lint",
        "kind": "command",
        "mode": "strict",
        "argv": ["node", "scripts/check-api-contracts.mjs"]
      }
    ]
  }
  ```
- **Hard security invariants:**
  1. **Realpath & git-blob containment:** Every relative path (`checklistPath`, `forgeProvider`, local script in `validators[].argv`) must stay inside `<pack-root>` / `<repo-root>` with zero `..` segments and zero symlink escapes (using `gitConfigOrNull` when reading committed refs and `realpathSync` when reading worktree/external packs).
  2. **Reserved-name and cap protection:** `specialistRoles[].id` must match `^[a-z0-9][a-z0-9-]{1,39}$` and cannot collide with built-in IDs (`single-reviewer`, `arch-correctness`, `concurrency-state`, `security-privacy`, `ui-a11y`, `skeptic-judge`, `routing`). Packs cannot raise panel concurrency caps or alter `core.mdc` approval rules.
  3. **Optional `SHA-256` lockfile (`.dev-loop/pack.lock.json`):** When `.dev-loop/pack.lock.json` exists (or `--require-lock` is set), `loadProjectPack` hashes `pack.json` and every referenced local file with `SHA-256` and fails closed (`exit 2`) on any digest mismatch.
  4. **Built-in `design-token-literals` validator (`[Builder call]`):** Gives UI/work teams deterministic raw-literal checking (`#[0-9a-fA-F]{3,8}` hex colors and `\b\d+px\b` style literals on added lines in `includePaths`, respecting `citedExternalRef` / token-definition files `*tokens*`, `*theme*`, `*palette*`) with zero external dependencies and zero shell execution.

### 2. CLI Subcommand (`dev-loop pack` in `scripts/dev-loop-cli.mjs`)
- Extend `scripts/dev-loop-cli.mjs` with `dev-loop pack <validate|lock|run-validators>`:
  - `dev-loop pack validate [--dir <path>] [--pack <path>] [--require-lock] [--json]`: validates schema, path containment, and lock digests (when present).
  - `dev-loop pack lock [--dir <path>] [--pack <path>]`: writes deterministic `.dev-loop/pack.lock.json` `SHA-256` digests.
  - `dev-loop pack run-validators [--dir <path>] [--base <ref>] [--head <ref|WORKTREE>] [--strict] [--json]`: runs configured `design-token-literals` checks and `command` validators (`execFileSync(argv[0], argv.slice(1), { shell: false, timeout: 60_000 })`), exiting `0` for `shadow` hits and `1` when any `strict` validator (or `--strict` override) reports blocking findings.
- **Zero-overlap forge convenience (`[Builder call]`):** When `dev-loop metrics` is invoked via `scripts/dev-loop-cli.mjs` without an explicit `--forge-provider` flag and `<checkout-or-cwd>/.dev-loop/pack.json` declares `forgeProvider`, `runDevLoopCli` forwards `["--forge-provider", resolvedPackForgeProvider]` to `runMetricsCli` after validating pack containment/lock digests. This gives pack users automatic forge wiring in `M3` without `M3` touching `M1` or `M2` files.

### 3. Review Panel Integration (`skills/dev-loop/scripts/prepare-review-panel.mjs`)
- Read `.dev-loop/pack.json` (via `gitConfigOrNull` on committed `--head` or contained worktree read on `--head WORKTREE`; when `.dev-loop/pack.lock.json` is present at the same source, verify digests first).
- Match `pack.specialistRoles` against changed production paths (`triggerPaths` simple glob matcher supporting `*`, `**`, `?`) and added/removed diff tokens (`triggerTokens`).
- **Panel slot budgeting and `--follow-up` discipline (`[Builder call]`):** Keep total domain specialists capped at `<= 4` in standard mode (`<= 2` in budget mode) plus `skeptic-judge`.
  - In **`--follow-up` `single` mode** (`<= 120` production lines and no new risky area) and in **Budget `single` mode** (`<= 400` production lines and non-risky), do **not** escalate to `panel` merely because a pack specialist matched; instead, fold matched pack specialists' `focus`, `bindings`, and `checklistPath` rules directly into `single-reviewer-packet.md` so follow-up and budget subagent costs stay bounded.
  - In **initial standard review** on non-exempt diffs, built-in safety domains (`security-privacy`, `concurrency-state`, `arch-correctness`, `ui-a11y`) retain slot priority; matched pack specialists fill remaining specialist slots (escalating generic `single` to `panel` when a custom domain specialist matches), and any overflow beyond 4 specialists folds into `arch-correctness-packet.md` (`mergedIntoArchCorrectness` in `routing.json`).
- Update `cleanKnownOutputs` in `prepare-review-panel.mjs` to remove any stale `^[a-z0-9][a-z0-9-]{1,39}-packet\.md$` file inside the validated external `--out-dir` so custom `<role-id>-packet.md` files clean up safely across runs.

### 4. Office & Fork Guide (`docs/reference/enterprise-blueprint.md` + `README.md` link)
Write a concise, copy-pasteable engineering blueprint (`docs/reference/enterprise-blueprint.md`) covering four company-side extensions:
1. **Company Pack Quickstart (`.dev-loop/pack.json` + `pack.lock.json`):** Adding internal build/test bindings, compliance/design-system review specialists, and `design-token-literals` or custom `command` validators without forking `dev-loop`.
2. **Non-GitHub Forge Adapter (`--forge-provider`):** Complete ~40-line Node/Python adapter template mapping Azure DevOps (`az repos pr list`), GitLab (`glab api`), or GitHub Enterprise (`GH_HOST`) into `merged-prs` and `pr-evidence` JSON.
3. **Executive HTML Dashboard Consumer:** Minimal static HTML renderer recipe that reads `dev-loop metrics --format json` and displays coverage-gated cards (`complete` / `partial` / `unavailable`) without adding dashboard bloat to core.
4. **Unattended Multi-Worker Queue for Forks (Atomic Git Ref `CAS`):** Explains why GitHub Issue `If-Match` ETags do not prevent double-claiming, and specifies the race-free `git push --force-with-lease origin <old-oid>:refs/dev-loop-leases/<item-id>` lease protocol, heartbeat renewal, isolated worktree execution, and human-escalation circuit breakers for teams that build internal worker fleets.

---

## Builder Decisions Left Open vs Settled Defaults
- **`[Builder call]` Additive metrics schema in `collect-metrics.mjs`:** Keeps existing top-level keys (`durability`, `verification`, `autonomy`, `durableFirstPassYield`, `routeBuckets`) intact and attaches `coverage` + `unknownBecause` inside them so `mine-pr-evidence.mjs` and existing callers stay 100% compatible.
- **`[Builder call]` Out-of-process synchronous `--forge-provider`:** Uses `execFileSync` (`shell: false`, `30s` timeout) with `--from`/`--to`/`--cutoff` ISO bounds rather than async `import()`, keeping `runDevLoopCli` synchronous and letting office teams write forge adapters in Node, Python, Go, or shell.
- **`[Builder call]` REST comments + PR-body rebuttals in `mine-pr-evidence.mjs`:** Keeps the existing REST comment fetch, supplements it with merged PR-body `- Findings that are not fixed:` items, and matches checklist rules by explicit `R-\d+` IDs first and path + trigger-token overlap second.
- **`[Builder call]` Pack checklists stay owner-curated:** `rule-miner` updates only `docs/testing/review-checklist.md`; company checklists under `.dev-loop/checklists/*.md` are never auto-modified or retired by weekly mining.
- **`[Builder call]` Shared skill-local `pack-loader.mjs`:** Lives at `skills/dev-loop/scripts/pack-loader.mjs` with a thin re-export at `scripts/pack-loader.mjs` (same pattern as `scan-slop-escapes.mjs`) so copied skill installations never break on missing `../../scripts/` imports.
- **`[Builder call]` 9-column and 10-column `review-checklist.md` compatibility:** `mine-pr-evidence.mjs` parses both legacy 9-column rows (`rebutted = 0`) and new 10-column rows so existing repos require zero migration.
- **`[Builder call]` `--follow-up`, Budget mode, and overflow pack specialists fold into existing packets:** `--follow-up` (`<= 120` lines) and Budget `single` mode fold matched pack specialists into `single-reviewer-packet.md` without escalating to `panel`, and standard panels fold `> 4` specialist matches into `arch-correctness-packet.md`.
- **`[Builder call]` Built-in `design-token-literals` validator in `pack-loader.mjs`:** Gives enterprise UI teams raw hex/px diff enforcement via config alone without forcing them to adopt a heavy `*.screen.json` DSL.

## Verification Strategy
1. **Milestone `M1`:**
   - `node --test scripts/collect-metrics.test.mjs scripts/run-canaries.test.mjs scripts/dev-loop-cli.test.mjs`
   - `node scripts/run-canaries.mjs --json`
   - `node scripts/check.mjs` + full `npm test` suite
   - Independent review (`Core Rule 23`) before first push.
2. **Milestone `M2`:**
   - `node --test scripts/mine-pr-evidence.test.mjs` (covering `rebuttedThreads` vs `deferredThreads`, `HIGH`/`LOW`/`UNGROUNDED` commit grounding, 9-vs-10 column checklist parsing, `NARROW_TRIGGER` protection for `Safety? = yes` and `precision >= 0.30`, and `--forge-provider`)
   - `node scripts/check.mjs` + temporary Copilot home install smoke test (`copilot instruction list` and `copilot skill list`)
   - Superpowers `writing-skills` application check on changed `infra-review` skill instructions
   - Independent review (`Core Rule 23`) before first push.
3. **Milestone `M3`:**
   - `node --test scripts/pack-loader.test.mjs scripts/prepare-review-panel.test.mjs scripts/dev-loop-cli.test.mjs` (covering absent pack no-op, symlink/path-traversal rejection, `SHA-256` lock tamper block, custom specialist routing + overflow folding, and `design-token-literals` diff validation)
   - `node scripts/check.mjs` + temporary Copilot home install smoke test
   - Superpowers `writing-skills` check on updated `skills/dev-loop/references/review-panel.md`
   - Independent review (`Core Rule 23`) before first push.

## Conclusion
This design delivers the three improvements that make core `dev-loop` measurably more accurate (`M1` coverage-gated metrics + canaries, `M2` two-sided review learning + commit grounding, and `M3` `.dev-loop/pack.json` seam + `enterprise-blueprint.md`) while keeping startup instructions at `+0` bytes and core dependencies at `0`. Next, after the fresh builder-check pass completes, please review and approve this design (`Core Rule 5`) so I can write the implementation plans with `writing-plans` and execute the milestones. The main risk is over-filtering valid checklist rules or allowing unsafe external pack paths, which we mitigate with the `30%` / `Safety? = yes` `NARROW_TRIGGER` floor, realpath containment, and `SHA-256` pack lock verification.
