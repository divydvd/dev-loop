---
name: dev-loop
description: Use first for each feature, bug fix, or code change in a repo that uses the dev loop, also when you continue one. Load it before brainstorming, systematic-debugging, or test-driven-development. Runs the full loop from one line of input - context, route, plan with an acceptance record, build, flow docs, self-review, verify with evidence, PR, and report.
---

# Dev loop

The owner states a task in one line. You run the full loop without more instructions. The core rules (`dev-loop: core`) apply at each step. Superpowers skills do most of the steps. This skill connects them, and it adds the acceptance record, the evidence, the flow docs, and the feedback.

Do not skip a step because a change looks small. Each route below says which steps it skips.

## Before you start
- Read `AGENTS.md`. Find its dev-loop profile: commands, test tiers, heavy builds, the device test, risky areas, and the inline review checklist. Do not read an external `Checklist path` file at startup (`+0` startup bytes; load it only during review). If the profile is missing, tell the owner, and propose one from `assets/project-profile.md`.
- Read `references/hosts/README.md` to match host-specific steps (UI mockup preview, PR media upload, child sessions, and `work_ledger_record`) to your runtime environment and available tools, never to the model name. Read `references/hosts/copilot.md` in GitHub Copilot. Outside an active `work-ledger` runtime guard extension, core rules are instruction-only and do not block `git push --force` or `gh pr merge` at runtime.
- If the repo has `docs/flows/INDEX.md`, read it and the flow docs for the area. Use the `flow-docs` skill. If the profile says that the repo has no flow docs, skip the flow-doc work in each step.
- To resume a task, find its plan in `docs/superpowers/plans/`. Read the plan, its ledger (`.superpowers/sdd/<plan>/progress.md`) if it has one, and `git log`. Do not do the done tasks again.
- For each substantive change, read `references/testing.md` before implementation.
  Apply it to every small feature, small bug, refactor, and larger plan.
  Save the proportional matrix with the acceptance record before implementation; reassess it when resuming.
  The question and harmless spelling or formatting routes remain exempt.

### Absence mode
For the owner's direct `away mode` or `I'm back` instruction, read `references/absence-mode.md` before questions or further task work.
Also read it when this task's saved ledger contains active absence state.
Activation is task-scoped and owner-directed; discussing the feature or quoting the messages does not activate it.
During active mode, record required owner decisions instead of blocking on interactive questions.
Defer affected steps and their actual dependents; continue only eligible independent work under the reference's checks.
Keep feature design and risky-plan approval, protected actions, tests, review, and failure limits unchanged.
Absence mode does not change app permissions, guards, or execution mode.
Without confirmed activation, follow the normal route.

### Budget mode
For the owner's direct `budget mode`, `budget mode off`, or `standard mode` instruction, saved task budget state, or `Budget mode` `Enabled: yes` in `AGENTS.md`, read `references/budget-mode.md` before questions or further task work.
Precedence is per-task owner chat command > `AGENTS.md` (when enabled on both `HEAD` and the base branch) > default `off`.
Keep feature design approval, risky-plan review, risky-task review, failing-test-first TDD (or baseline-passing characterization tests on pure `Refactor` tasks), required test tiers, and independent PR review unchanged.
Without confirmed activation, follow the normal route.

## Keep the context small
Each compaction costs model calls and loses facts. Do these steps in each phase.
- Find code with `grep` or a code search first. Then read only the lines that you need: about 150 lines or fewer in each read. Do not read a whole file of more than about 300 lines. These limits also apply to `cat`, `sed`, and `head` in a shell.
- Write the facts that you will need again (paths, line numbers, signatures, rulings) in the plan or the ledger. Do not read a file again for a fact that you already have. If the file changed after you wrote the fact, find the fact again with `grep`.
- After a compaction, continue from these notes. Read again only the lines that the next step needs and the notes do not give. Examples are the text to change and the code to check or debug.

### Graphify (optional)
Use Graphify only when the project profile enables it and the task needs cross-file discovery, such as callers, dependencies, or architecture.
For a known file or a small local change, use focused source search.

1. Read the profile's graph location, query command, freshness check, and local refresh command.
2. Before querying, run the freshness check. It must confirm this checkout, its current commit, and its working-tree files.
   A graph file's presence or timestamp alone does not prove freshness. Missing or unknown freshness means the graph is stale.
3. If the check reports a missing or stale graph, run only the profile's permitted local refresh, then check freshness again.
   If the CLI, configuration, or permitted refresh is unavailable, state the limitation and use source search.
   If the checker cannot run, or a refresh or query fails, report the failure and continue with source search.
4. Query only the relationships needed for the task. Do not load the full graph or report for a focused question.
5. Confirm the returned paths and relationships in the current source.
   An empty result or a missing edge does not prove that no caller exists. Use source search to cover gaps.

Recheck freshness after source changes or a branch switch before another graph query.
Record useful source references in the plan or ledger, not the full graph output.
Do not install Graphify, change its configuration, or enable external processing automatically.
Graph results are discovery hints, not test evidence. Keep all approval gates and required checks.

### UI reuse (UI work only)
For UI work, read `references/ui-reuse.md` before the mockup or implementation.
For non-UI tasks, skip that reference and the profile's UI reuse pointers.

## 1. Route
- **Feature or behavior change, also a small one:** use `brainstorming`. Put the facts from the profile, and from the flow docs if the repo has them, into your questions. Do not write code before the owner approves the design.
  - Before requesting design approval, apply the optional design-review selection below.
  - For a UI change, make a mockup before you ask for the design approval. Do not wait for the owner to ask for it, and do not offer it first. Do not use the brainstorming visual companion. Make one self-contained HTML file (inline CSS and JavaScript, no network) in the session files folder, or in a local folder outside the repo when the host has no session files folder. Show each changed screen, before and after, in the light and dark themes. Use the app's real texts, colors, and sizes from the code. Open the file in the browser canvas with a `file://` URL when `browser` canvas is available; otherwise follow `references/hosts/README.md` and give the owner the exact local path and `file://` URL. Put its path in the plan and the PR body.
  - For a small feature (one area, 3 tasks or fewer), show a design of 2–5 lines and ask one question, with your recommended choice first. After the approval, save the acceptance record (`assets/acceptance-record.md`) as the plan, in `docs/superpowers/plans/<YYYY-MM-DD>-<topic>.md`. If it touches `### Risky areas`, still wait for `Core Rule 6` plan review, run `Core Rule 7` independent task review, and keep strict single-fault TDD; otherwise build it with `test-driven-development` without `writing-plans`, and copy the record into the PR body.
  - For a bigger feature, write a plan (step 2) after the approval.
  - When Budget mode is active (`references/budget-mode.md`), batch up to 4 product questions into one `ask_user` round, check feasibility inline (`0` `builder-check` subagents), and skip automatic `design-review` unless the owner explicitly asks for it.
- **Bug:** use `systematic-debugging`. Reproduce the bug, find the root cause, and write a test that fails because of the bug.
  - If the fix is in one area and has 3 tasks or fewer, save the acceptance record (`assets/acceptance-record.md`) before you write the fix. Save it as the plan, in `docs/superpowers/plans/<YYYY-MM-DD>-<topic>.md`. If it touches `### Risky areas`, still wait for `Core Rule 6` plan review and run `Core Rule 7` independent task review; then fix it with strict `test-driven-development` without `writing-plans`, and copy the record into the PR body.
  - If the fix is bigger, write a plan (step 2).
- **Refactor:** restructure code with zero behavior change. Follow the Two-Hats rule: never mix new features, config changes, or bug fixes with structural code moves in one PR.
  - Run or add characterization tests (`references/testing.md`) against the unmoved code and watch them pass before you move code; do not manufacture artificial red-first failures.
  - A single-PR refactor needs no `brainstorming` design gate. For 3 tasks or fewer, save the acceptance record (`assets/acceptance-record.md`) in `docs/superpowers/plans/<YYYY-MM-DD>-<topic>.md` without `writing-plans` and copy it into the PR body; for bigger refactors, write a plan (step 2). Keep `Core Rule 6` plan review and `Core Rule 7` task review when touching `### Risky areas`.
  - A multi-PR refactor (`references/milestones.md`) gets owner approval of the upfront extraction map (target modules, line estimates, and PR order) once before PR 1. Do not repeat design or extraction-map approval on PRs 2..N unless boundaries or behavior change; keep `Core Rule 6` plan review, `Core Rule 7` task review, and `Core Rule 21` merge approval.
- **Trivial change:** only harmless spelling or formatting edits qualify for the independent-review exemption (`com.github.copilot/**`, `skills/**`, and `AGENTS.md` are operational instructions and are never trivial). Record the reason in the PR body. A changed command or operational instruction is not trivial. A config change that changes behavior is a behavior change. For a harmless edit, make the change and go to step 4. In step 6, run only the fast checks.
- **Question:** for an explicit design-review request, use `design-review` as review-only work. Otherwise, answer with evidence (paths, commands, and results). Do not change code.
- **Large work:** read `references/milestones.md` before choosing delivery boundaries, including work likely to need more than about 3 PRs.
  Assess useful, safe milestones first. Prefer independent PR bases; use stacks only for real dependencies.
  For work needing child sessions, use `orchestrate` when available; use `pr-stack` only for dependent PRs. When those host skills are unavailable, follow `references/hosts/README.md` (run independent milestones sequentially or in owner-approved `git worktree` checkouts, and open dependent PRs with `gh pr create --base <parent-branch>`). Review each child PR before reporting.

### Design review (optional)
Automatic design review requires the project's `Design review (optional)` profile section, `Enabled: yes`, and concrete matching `Applies when` criteria.
An explicit owner request can select `design-review` without automatic enablement.
Absent, disabled, or nonmatching settings leave the normal route unchanged, without review artifacts or questions.
Missing or unclear enabled criteria mean automatic review is not configured; report that and continue the normal route.

When selected, use `design-review` before the existing feature design approval.
For automatic review, save the proposed design before dispatch. For explicit review, use the identified existing design.
Review it with one fresh agent, without the author's conversation.
The skill records evidence and permits one focused recheck after material corrections.
Present incomplete coverage and remaining findings at the existing owner decision.
Design review does not add or replace approval gates, tests, risky-plan review, or independent PR review.
A review-only request does not start implementation. A late review alone does not invalidate approval of an unchanged design.

## 2. Plan
- Use `writing-plans`. Put the acceptance record (`assets/acceptance-record.md`) at the top of the plan.
- Save test cases under `references/testing.md` before implementation. Link detailed cases for complex or high-risk work. When Budget mode is active (`references/budget-mode.md`), keep plans compact (`<= 80` lines) with `3–6` required matrix rows and record deferred low-impact permutations in `Optional limits`.
- Select existing flows from the project's permanent regression inventory under `references/testing.md`; link case IDs in the task record.
  Use `assets/regression-matrix.md` when establishing a project baseline, not a duplicate inventory or a list of permanent passes.
- Make tasks of 2–5 minutes. Mark the tasks that can run in parallel.
- Estimate production lines per task and PR in the acceptance record. Tests, docs, and generated files do not count.
  Keep each PR to about 400 changed production lines or fewer; a pure refactor PR with zero behavior change may instead use up to 900 moved and 200 non-moved production lines (`scripts/diff-move-budget.mjs`).
  For large work or totals above the route budget, use `references/milestones.md` before the build.
  Record useful outcomes, acceptance checks, real dependencies, and each PR's branch and base; do not make a stack from size alone.
- If a task touches a risky area from the profile, mark the task and the plan "risky". Wait for the owner's plan review only then.
- Choose the execution method from the core rules. Do not ask.

## 3. Build
- Follow `executing-plans` or `subagent-driven-development`, as core rule 7 says. Use test-driven development (or baseline-passing characterization tests on pure `Refactor` tasks). When Budget mode is active (`references/budget-mode.md`), run `executing-plans` inline for up to `8` tasks, use Slice-batched TDD only on non-risky features, and keep per-task independent review on `### Risky areas`.
- For multi-milestone assignments, use `references/milestones.md` to select eligible work and maintain the existing execution ledger.
  Finish each milestone's tests, docs, and independent review before its first publication.
- Update affected cases and evidence under `references/testing.md` when requirements, source, setup, or consumers change.
- Maintain affected permanent inventory entries and real test references in the same PR under `references/testing.md`.
- With `executing-plans`, after each task in a risky area, get one independent review: use `requesting-code-review` for the commits of that task. Give the reviewer the task, the acceptance record, and the review checklist. Before the next task, fix the findings that pass `receiving-code-review`. `subagent-driven-development` already reviews each task.
- If a review subagent fails, here or in step 5, start it again once. If it fails again, do not report the PR ready or put your own review in its place. Write the task or branch in "Not reviewed". You may open the PR, but report "open, not ready: independent review unavailable".
- Run independent tasks and research in parallel. Run only one heavy build at a time, with the profile's commands.
- When the plan does not answer a question, decide it, and record the ruling in the ledger.
  During active absence mode, use the reference's decision fields and save the choice before dependent work.

## 4. Flow docs
- Skip this step when the profile says that the repo has no flow docs.
- Otherwise, use `flow-docs`. Update the doc of each flow that you changed, in the same PR. Add each new pitfall and invariant.

## 5. Self-review
Do this step for each substantive change, including small features and small fixes.
For multi-milestone work, apply steps 5–7 and the Done gate to each PR's declared scope.
Retain assignment-level gaps and required final integration checks; one ready PR does not complete the assignment.
- Do a "simplify" pass. Remove the code, flags, and abstractions that the goal does not need.
- Check the change against the acceptance record and the profile's review checklist. When `AGENTS.md` sets `Checklist path` under `### Review checklist` to a repo file (for example `docs/testing/review-checklist.md`, initialized from `assets/review-checklist.md`) rather than `"inline only"`, read that file only during review (here in Step 5 self-review and independent review, and in Step 3 risky-task review), never at startup (`+0` startup bytes). Check active rules whose `Trigger paths or tokens` match the changed files or code alongside the inline `### Review checklist` bullets; when `Checklist path` is omitted or `"inline only"`, use the inline bullets alone.
- Extend independent review to check requirements, source, consumers, and missing cases under `references/testing.md`.
  Give the reviewer the matrix and evidence; a completed table alone does not establish coverage.
- For UI work, check the reuse decision against the final code, affected consumers, and the required UI evidence.
- Require independent agent review of the complete PR diff before the first push. This covers code, tests, configuration, dependencies, workflows, rules, skills, and operational instructions, regardless of the plan route.
- Run `scripts/prepare-review-panel.mjs` (`node <dev-loop-skill-dir>/scripts/prepare-review-panel.mjs --repo-root <repo-root> --base <base> --head <head-or-WORKTREE> --out-dir <temp-dir-outside-repo> [--budget-mode <auto|on|off>] [--follow-up] --json`; pass `--budget-mode on` or `--budget-mode off` when a per-task owner override is active under `references/budget-mode.md`, and pass `--follow-up` when routing post-review fixes from `<reviewed-sha>`) and follow `references/review-panel.md`. Keep `--out-dir` outside `--repo-root` so frozen `<role>-packet.md` files never dirty `git status`.
- Use `requesting-code-review` in separate agent contexts according to the router mode (`exempt`, `single`, or `panel` with `2`–`4` domain specialists in parallel plus `skeptic-judge`; use `dispatch: sequential` on single-subagent hosts). Give each reviewer its packet, base and head commits (or exact `WORKTREE` snapshot), acceptance record, saved test matrix, and project checklist (both inline `### Review checklist` bullets and the external `Checklist path` file when configured). Ask reviewers to check the source and affected callers, not only the author's explanation. Self-review and GitHub Copilot review do not replace this review or the required tests.
- Reuse an existing independent review when it covers the complete PR diff and its interactions. Isolated task reviews do not establish integration coverage, and a Step-3 single-task review never replaces a router-required Step-5 `panel` + `skeptic-judge` review. Review the missing coverage rather than repeat completed work.
- Give later substantive changes a focused independent review (`--base <reviewed-sha> --follow-up`: `single` mode unless follow-up edits exceed `120` production lines or touch a new risky area, including under Budget mode) of the changed behavior and affected interactions before the next push. Harmless spelling or formatting edits do not need another review. Do not request a full review merely to obtain a clean verdict.
- Record the reviewer identity, reviewed commit or snapshot, scope, verdict, and findings disposition in the PR body and ledger. Record changes after review separately. Link a reviewed snapshot to its committed content; do not claim the reviewer checked a later commit. The coverage record must account for the final substantive content.
- Check each finding with `receiving-code-review`. Fix the Critical and Important findings that pass this check. List the other findings in the PR body, with the reason.
- Check the size with `scripts/diff-move-budget.mjs` (`node <dev-loop-skill-dir>/scripts/diff-move-budget.mjs --repo-root <repo-root> --base <base> --head <head-or-WORKTREE> --json`) and `git diff --stat <base>...HEAD`. Count only production code: not tests, docs, or generated files. Require `sizeBudget.withinStandardBudget === true` (`<= 400` production lines) on feature and bug PRs; on zero-behavior-change `Refactor` PRs, permit either `sizeBudget.withinStandardBudget === true` or `sizeBudget.withinRefactorMoveBudget === true` (`<= 900` moved and `<= 200` non-moved production lines). If a PR exceeds its route budget, split it, and write in the Dev-loop feedback why the estimate was wrong.

## 6. Verify
Commit all implementation, plan, and flow-doc changes before Step 6 `Verify`, so `HEAD` is clean and all evidence runs at the exact commit you push.
- Run `node <dev-loop-skill-dir>/scripts/pre-push-check.mjs --repo-root <repo-root> --base <base-ref> --route <feature|bug|refactor|trivial> --offline --json` (`scripts/pre-push-check.mjs`, adding `--test-cmd "<cmd>"` on a `Bug` change to prove `Revert-to-Red` assertion failure against unpatched `<base-ref>` in an isolated temporary base snapshot without creating another Git worktree, or `--skip-revert-to-red "<reason>"` when a required new symbol/schema prevents base execution or no executable test applies and you record that reason in the PR body). Stop if `pre-push-check.mjs` exits non-zero.
- Run the test tier for each changed area. Read the output.
- Record case statuses, actual results, and tested identities under `references/testing.md` in the PR body from `assets/pr-body.md` (`## Evidence` and `## Test coverage`), `work_ledger_record` when available, and the untracked execution ledger — leave planned `not run` / `none` rows intact in `docs/superpowers/plans/` and never make a post-Verify SHA-chase commit.
  Unwaived required failures and unwaived required coverage gaps prevent a ready claim. Record any direct typed owner waiver with its raw status and unverified risk (`waived` is not `passed`), and report optional limits separately.
- If the profile says that the change needs a device test and the owner has not explicitly waived that case under `references/testing.md`, run it yourself: install the build, run the scenario, and record the result.
  After a passing device test, keep the tested build installed. Restore only test data and device settings through the project's safe procedure.
  Do not reinstall the pretest or a fixed baseline APK after a pass, also when a monitor grant asks for it.
  Ask the monitor to correct a conflicting grant before device use. Follow the project recovery procedure after FAIL or BLOCKED.
  Keep the project's data, version, and uninstall safeguards. Ask the owner only when no device is connected or a step needs a sign-in.
- Fill in the PR's "Device handoff" section from the final device check. Report the selected keyboard or app separately from the installed test build.
- For a UI change, take a screenshot of each validated screen in a local folder outside the repo.
- When an unwaived device test or UI test checks a visible flow (for features and bug fixes), record at least one continuous happy-flow video from start to final outcome. Record the happy-flow video once at this final Step 6 `Verify` pass at `HEAD`; do not record videos or inspect frames during Step 3 `Build` or debug loops. Keep all videos and screenshots outside the repo, confirm each video file is non-empty and complete, and never commit them. If video capture fails on an unwaived visible-flow check, do not mark the case `passed`; save the failure handoff under `references/testing.md` and log the failure in `## Test tool feedback`.
- Note each gap of the test tool, each workaround and its reason, and each unreliable step for the "Test tool feedback" section of the PR body.
- Write each result as evidence: `<check>: <command or scenario> → <result> at <sha7>`.
- If an unwaived check stops, save the failure handoff under `references/testing.md`.
  For a confirmed product failure, fix the cause and do steps 4 and 5 before verification.
  For a tool or environment blocker, verify the recovered prerequisite before another full run.
  Preserve project tiers, safe recovery, access approvals, and the existing failed-fix limit.
- Use `verification-before-completion` before you say "done".

## 7. Ship
- When Step 6 tested a visible flow or UI screen, fill in `## Screenshots` (including `### Happy-flow video` when a flow ran) before you open the PR; otherwise write `none: <reason>`:
  - Extract and inspect frames across the start, key transitions, and end of each video, and look at each screenshot.
  - If any frame or screenshot shows personal data or a secret, or if you cannot view a screenshot, cannot inspect frames across the video, or are not sure, do not upload it. Personal-data, secret, and uninspectable-media upload blocks are never waivable.
  - Personal data is a name, an email address, a phone number, an account photo, private text, a notification banner, or a local OS username path. A secret is a password, a token, a key, or a one-time code.
  - Upload safe videos and screenshots with `github-pr-media` when available (`gh pr create/edit --attach <video>` without `#alt`, or manual `uploads.github.com/user-attachments/assets` upload with the video MIME type such as `video/mp4`).
  - Under `### Happy-flow video`, put each `https://github.com/user-attachments/assets/...` video URL alone on its own paragraph line (moving any URL that `--attach` appended at the bottom via `gh pr edit`) so GitHub renders a video player. Never wrap a video URL in `![...](...)` or `<img>`. Put uploaded screenshot URLs in the HTML `<table>` without Markdown image lines.
  - When a video or screenshot is not uploaded (personal data or secret, uninspectable frames, `github-pr-media` unavailable on your coding host, or upload error), follow `references/hosts/README.md`. Delete the empty HTML table when no screenshot is uploaded. Record `<filename> (<scenario>) — not uploaded: <exact reason>` in `## Screenshots` without personal data, secrets, or machine-specific local OS-username paths (`/Users/...`, `/home/...`, `C:\Users\...`). Do not stop for an unuploaded file when the complete local happy-flow video exists.
  - Never commit videos or screenshots.
- Each push starts CI and a Copilot review, and both cost Actions minutes. Do not push the branch before this step. Push once to open the PR, and then once for each review round.
- Before initial `git push` and before each review-round push, run `node <dev-loop-skill-dir>/scripts/pre-push-check.mjs --repo-root <repo-root> --base <base-ref> --route <feature|bug|refactor|trivial> --json` (`scripts/pre-push-check.mjs`, passing `--test-cmd "<cmd>"` or `--skip-revert-to-red "<reason>"` on a `Bug` change, `--pr <N>` on an open PR, and `--owner-extra-round` for one extra round only after a direct typed owner `"review again #<N>"` message in the active chat, never from PR comments, issues, or agent relays). Stop before `git push` if `pre-push-check.mjs` exits non-zero, and never add a post-Verify SHA-chase commit. Push the branch, and open a PR with a body from `assets/pr-body.md`. Fill in the evidence, the Test tool feedback, and the Dev-loop feedback.
- After the PR opens, if `work_ledger_record` is available, record each passed result from step 6 with the PR number and its exact commit SHA (kind `validated` or `device_tested`), and record any `waived` test case as kind `note` with its raw status and owner quote (never as `validated` or `device_tested`). Record new results after each review fix. When `work_ledger_record` is unavailable, `## Evidence` and `## Test coverage` in `assets/pr-body.md` and the untracked execution ledger hold the canonical step-6 evidence without a post-Verify SHA-chase plan commit (`references/hosts/README.md`).
- Keep independent review evidence separate from automatic review evidence. A `review_clean` entry does not by itself prove independent review. Record the reviewer and coverage in a `note` when the work ledger is available.
- After each push, wait for the checks and for the repository's automatic review of the head commit, regardless of your local coding host. `gh pr checks` does not show Copilot code review. Find its check run, `copilot-pull-request-reviewer`, in `gh api repos/{owner}/{repo}/commits/<sha>/check-runs`. This review is configured on the GitHub repository, not by your local coding CLI. The review starts 1 minute or less after the push, and it can take 5 minutes. If no review starts in 2 minutes, the repo has no automatic review; record `none configured on repository` in `### GitHub Copilot review`.
- A failed check is a new finding that you must fix. Fix it in the push of the round. If the round limit stops you, report the failed check to the owner.
- Do review rounds. Read each new finding, in the review threads and in the review text. Check it as in step 5. When a finding asks only for evidence, get the evidence, and do not change code for it. Reply in its thread with your change or your reason, and resolve the thread.
- Put all the fixes of a round in one push. Before the push, do steps 4 to 6 for the fixes. Then update the PR body. Do not re-record the happy-flow video for non-flow fixes (keep its original tested commit SHA). Re-record the happy-flow video and affected screenshots only when a fix changes a tested flow or validated screen, and fill in `## Screenshots` again; if that re-recording fails, remove any stale prior-commit video URL from `## Screenshots`.
- Stop the rounds when a round has no new finding that you must fix. A repeat of a rejected finding is not new. Do not push only to get a clean review. After 2 rounds with fixes, stop, and report each open finding to the owner, with your verdict. The push with the round-2 fixes starts one more review: read it and report its findings, but do not push again.
- Do not merge.

## After an authorized merge
This procedure applies when you handle the owner's authorized merge of an app change that needs a device test.
It does not authorize a merge, a release, or a deploy. Do not wait for a future merge to finish an open PR.
For a project with no device test, or a change outside its device-test tier, report "not needed" and skip this procedure.

1. Confirm that the PR is merged. Fetch the default branch and select its latest source, including other merged changes.
   Use the project's safe source-selection and build commands. Do not switch a shared checkout, rebase, or create another worktree.
   If the profile has no safe procedure, report BLOCKED rather than build the old task branch.
2. Record the latest fetched default-branch SHA. Build its debug or local test variant through the shared heavy-build lane.
   Record the source SHA, artifact identity, and installed identity as separate evidence fields.
   Verify the source and artifact before installation. Never substitute a release or deploy for this local refresh.
3. Before device use, obtain exclusive device access and record the current device state and app-data backup.
   Follow the project install, launch, data, and version checks. Do not downgrade, uninstall, clear owner data, or bypass a device grant.
   A sign-in needs the owner. If any step is blocked, preserve the installed app and report the reason.
4. Verify the installed identity and launch result. Keep the refreshed build installed after those checks pass.
   Restore only the test changes through the safe project procedure.
   Preserve the owner's selected keyboard or app. State its identity separately from the installed test package.
   Check the remote default branch again. If the default branch has advanced, report the refresh as superseded, not latest.
5. Post a "Device handoff" PR comment and an owner-facing report with the fetched source SHA, installed version, artifact identity, and launch result.
   Do not edit the merged PR body. Its device-test evidence describes the pre-merge run.
   Record a blocked refresh with its reason and the last verified installed identity. Do not claim that a blocked refresh succeeded.

## 8. Report
For multi-milestone assignments, use `references/milestones.md` for meaningful transitions and separate assignment and milestone status.
Send the owner one short message. The first sentence states overall PR readiness, before any partial success.
Before a PR exists, use "Work is not ready" rather than inventing a PR number.
Use these fields in order; omit only fields that do not apply:
```
PR #<N> is <ready | ready with owner waiver (<case IDs>) | open, not ready: reason>: <one-line summary>.
Passed scope: <cases or behavior actually checked, happy-flow video status when applicable, result, evidence, and tested identity>.
Owner waivers: <case IDs, direct owner chat quote/reference, raw status, and unverified behavior; omit when none>.
Required gaps: <unwaived case and status; product failure | tool failure | environment blocker | unknown cause; or none>.
Next action: <smallest permitted action that addresses the blocker or completes the remaining work>.
Tested / published identities: <both when they differ; do not imply old CI checks cover the latest correction>.
Independent review: <reviewer, covered commit or snapshot, later-change coverage | harmless-edit exemption and reason | unavailable>.
Please check: <the one or two things that only a person can check; include the exact local file path when a recorded happy-flow video was not uploaded>.
```
Keep the passed scope narrower than the evidence: a cold process start does not itself prove a fresh installation.
When every other Done gate is satisfied (including open PR, head-commit PR checks, independent review coverage, and stopped review rounds), all unwaived required cases pass, and one or more required test cases are `waived` by a direct typed owner chat message, lead the first sentence with `ready with owner waiver (<case IDs>)` and never claim that all required checks passed; if any non-waivable gate is unmet, report `open, not ready: <reason>`.
When required acceptance is incomplete, report that state instead of leading with "fixed" or "yes".
When an unwaived visible-flow device or UI test lacks a complete local happy-flow video recorded at the head commit (or at a tested ancestor commit when no later commit changes that flow) and the video check was not explicitly waived by a direct typed owner chat message, report `open, not ready: happy-flow video missing (<reason>)` (or `Work is not ready` before a PR exists). When only the happy-flow video check is waived by a direct typed owner chat message, report `ready with owner waiver (<case IDs>)` with its raw status and unverified risk. When the local happy-flow video exists and upload was skipped for privacy, uninspectable frames, host limits, or upload error, preserve readiness and give the local video path in `Please check`.
During active absence mode or owner return, include the saved decision and blocker handoff from `references/absence-mode.md`.
Do not claim acceptance is complete when a required decision or check remains blocked.
Include the acceptance-to-case evidence links, owner waivers, required blockers, and optional limits under `references/testing.md`.

## Stop conditions
- **Done:** each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit or at a tested ancestor commit when no later commit changes that flow (uploaded or kept local outside the repo with its unuploaded reason in `## Screenshots`), unless that video check is explicitly waived by a direct typed owner chat message. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
- **Blocked:** 3 failed fixes, missing access, no device for an unwaived device check, or a product decision that the repo does not answer. Normally, stop and report what you tried, the evidence, and the decision needed. For an approved multi-milestone assignment, use `references/milestones.md` to defer the blocked milestone and its actual dependents, then select eligible independent work. During confirmed active absence mode, also use `references/absence-mode.md`. Global safety stops and three failed fixes still require a stop.
- **Ask the owner** only at the feature design, at a plan for a risky area, and before a destructive action. During active absence mode, record these needs for the handoff; do not execute the blocked work or replace its approval.

## After compaction, or in a new session
- The files are the source, not the chat. Read the plan, its ledger if it has one, and `git log`. Continue at the first task that is not done.
