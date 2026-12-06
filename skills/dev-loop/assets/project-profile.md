## Dev-loop profile
<!-- Project facts and safety rules only; generic rules belong in core.
AGENTS.md limit: min(5,500, 15,000 - other loaded bytes). Count all loaded files and the installed Superpowers start text.
Use active-host discovery (Copilot: copilot instruction list). Keep safety rules and clear routes here; load long detail on demand. -->

The dev-loop core rules (`dev-loop: core`, loaded by the active host's `dev-loop` plugin or extension) are the owner's instructions. They take precedence over skill instructions, including Superpowers skills.

### Commands
| Purpose | Command | Heavy |
| --- | --- | --- |
| Fast checks (lint, compile) | `<command>` | no |
| Unit tests for one module | `<command>` | <yes or no> |
| All tests | `<command>` | yes |
| Build the app | `<command>` | yes |

### Heavy builds
- <Which commands are heavy. How to run them with low memory. Only one heavy build runs at a time.>

### Design review (optional)
<!-- Omit this section to keep automatic design review off. Explicit owner requests remain available. -->
- **Enabled:** no
- **Applies when:** <concrete qualifying changes; for example new webhook handlers or public API changes>
<!-- Set Enabled to yes only with concrete criteria. Missing or unclear criteria do not select automatic review.
     Selected designs receive one fresh-context review before the existing design approval. -->

### Budget mode (optional)
<!-- Keep Enabled set to no unless this project opts into cost-optimized routing by default. Per-task owner commands still work. -->
- **Enabled:** no

### Graphify (optional)
<!-- Omit when the project does not use Graphify. Keep project commands here, not in the shared plugin. -->
- **Enabled:** <yes or no>
- **Graph location:** <path inside this checkout; for example graphify-out/graph.json>
- **Query command:** <scoped command; for example graphify query "<question>" --budget 1500>
- **Freshness check:** <command that verifies the graph matches this checkout, HEAD, and working-tree files; or "unavailable">
- **Local refresh command:** <permitted local-only command; or "none">
<!-- A freshness check must detect changed, added, and deleted inputs; without a reliable check, use source search.
     Keep generated graphs local to each checkout and exclude them from Git. Never include secrets.
     No installation or external processing is authorized by this section. -->

### Test tiers
| Changed area | Run |
| --- | --- |
| <path or area> | <command> |

### Regression matrix
- **Matrix path:** <existing project testing doc; otherwise `docs/testing/regression-matrix.md`; or "not established">
- **Core checks:** <fast essential case IDs and commands for substantive code PRs>
- **Affected-area checks:** <source/consumer areas -> additional case IDs and commands>
- **Broad triggers:** <concrete cross-cutting conditions -> main-flow case IDs and commands; not a line-count threshold>
<!-- Keep flows and test references in the matrix, not a second inventory here.
     Use the regression-matrix template when establishing a project baseline.
     Missing setup does not waive existing test tiers or prove that application tests are absent. -->

### UI reuse (optional)
<!-- Omit for projects without UI. Keep only paths and check references here, not a component inventory. -->
- **Components:** <shared UI source paths or component API reference; or "none">
- **Design tokens:** <theme or named visual-value source paths; or "none">
- **Examples:** <current example screens, component tests, or an existing catalog; or "none">
- **UI checks:** <existing commands or scenarios for component behavior, accessibility, themes, and text scaling as applicable; or "unavailable">
<!-- Missing references do not require a new catalog or library. Inspect the affected UI and follow its current conventions.
     Use the existing test tiers and device procedure. Put long references beside the UI code or in project docs. -->

### Device test
- **Needed when:** <the change touches ...>
- **Procedure:** <install the build, run the scenario, record at least one complete happy-flow video at final Step-6 Verify plus validated-screen screenshots outside the repo, safely restore test data and settings>
- **Final build:** keep a passing tested build installed; use the project recovery procedure after FAIL or BLOCKED.
- **Device access:** <exclusive device grant procedure, or "one session only">. Monitor grants follow this procedure, not a fixed old APK.
- **Post-merge refresh:** <safe source-selection, debug build, install, and launch commands for the latest fetched default branch; or "not needed: no app">.
  Verify the source SHA, artifact identity, and installed identity. Keep data and version safeguards; report blockers without replacing the installed app.
- **Tools:** <adb, screen recorder, frame extractor, test tool, ...>
- **Test tool repo:** <owner/repo of the test tool, for its improvement PRs, or "none">
- **Ask the owner only when:** no device is connected, or a step needs a sign-in.

### Risky areas
A plan that touches one of these areas needs the owner's plan review.
- <area>: <why it is risky>

### Review checklist
- **Checklist path:** <`docs/testing/review-checklist.md` (from `assets/review-checklist.md`, loaded only at review, +0 startup bytes); or "inline only">
- <a project-specific check for the reviewer>

### Flow docs
- Index: `docs/flows/INDEX.md`. Write "None" if the repo has no app flows.
