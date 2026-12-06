# Happy-Flow Video Evidence (`0.5.25`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (`Core Rule 7`: `4` tasks `<= 6`, also with a task in a risky area) to implement this plan task-by-task in the current worktree (`divydvd-happy-flow-video-evidence`). Get one independent review (`requesting-code-review`) immediately after Task 1 (`[RISKY AREA]`). Steps use checkbox (`- [ ]`) syntax for tracking.

## Abstract
Static screenshots show isolated screens and cannot prove that an interactive user flow works from start to finish. This plan updates `dev-loop` (`0.5.25`) so every unwaived device test or UI test of a visible flow records at least one complete happy-flow video outside the repository, checks video frames for personal data and secrets before upload, embeds safe videos as standalone GitHub player URLs, and preserves `ready` with a local path when privacy or host limits block upload. Across `4` TDD tasks (`~75` skill/template/host lines, `0` changes to `core.mdc`), it updates workflow contracts, host guides, automated regression suites, consuming-agent evaluations, and release manifests.

**Goal:** Require at least one complete happy-flow video for every unwaived visible-flow device test or UI test, with multi-frame privacy checks, inline GitHub video rendering, and clean host/privacy fallbacks.

**Architecture:** Keep `com.github.copilot/rules/core.mdc` and `dev-loop-context.md` untouched (`0` diff lines, `+0` startup bytes) and wire the happy-flow video contract into `skills/dev-loop/SKILL.md` (Steps 6, 7, 8, and `Stop conditions`), `assets/acceptance-record.md`, `assets/pr-body.md` (`### Happy-flow video` inside `## Screenshots`), `assets/project-profile.md` (`<= 5,500` UTF-8 bytes), `references/testing.md`, and `references/hosts/{README,copilot,claude,gemini}.md`. Verify structural invariants in deterministic `node:test` suites and behavioral compliance via `writing-skills` RED -> GREEN fresh consuming subagents (`V-VID1`–`V-VID5`).

**Tech Stack:** Markdown plugin skills/references/templates, Node.js ESM (`node:test`, `node:assert/strict`, zero npm dependencies), GitHub Actions (`check.yml`).

**Spec:** `docs/superpowers/specs/2026-12-04-happy-flow-video-design.md` (interactive flow visual saved in session `files/happy-flow-video-design.html`).

---

## Acceptance Record (`dev-loop` Step 2)

- **Goal:** Ensure every unwaived device test or UI test of a visible flow records at least one complete happy-flow video so the owner can verify the flow visually, while protecting personal data and host portability.
- **Done when:**
  - [x] `skills/dev-loop/SKILL.md` (`## 6. Verify`, `## 7. Ship`, `## 8. Report`, `## Stop conditions`), `assets/acceptance-record.md`, `assets/pr-body.md`, `assets/project-profile.md` (`<= 5,500` B), and `references/testing.md` require `>= 1` complete happy-flow video recorded **once at the final Step-6 `HEAD` verification pass** (forbid recording/frame-inspecting during Step-3 build or debug loops to avoid wasting credits and time) for every unwaived visible-flow device or UI test (features and bug fixes), preserve readiness across non-flow Step-7 commits using a tested ancestor commit's video when no later commit changes that flow, re-record only when a later fix changes the tested visible flow (removing any stale prior-commit URL on failure), enforce multi-frame privacy inspection, render uploaded videos as bare standalone URLs (never `![](*.mp4)` or `<img>`), and keep PRs `ready` with a local path in the Step-8 chat report when privacy or host limits prevent upload.
  - [x] `skills/dev-loop/references/hosts/{README,copilot,claude,gemini}.md` map happy-flow video + screenshot upload (`github-pr-media` bare standalone URL vs unuploaded reason in `## Screenshots` without personal data, secrets, or machine-specific local OS-username paths + exact local path in Step-8 chat report, gating `publish_chat_update` on passed privacy inspection).
  - [x] `com.github.copilot/rules/core.mdc` and `dev-loop-context.md` have `0` changed lines, and `scripts/device-handoff.test.mjs`, `scripts/testing-contract.test.mjs`, and `scripts/portability-contract.test.mjs` cover the new invariants alongside all existing suites.
  - [x] `writing-skills` fresh consuming-agent scenarios (`V-VID1`–`V-VID6` plus `W4` and `V5` controls) pass RED -> GREEN verification, `README.md`, `CHANGELOG.md`, and all `5` plugin manifests are updated to `0.5.25`, temporary-home Copilot CLI discovery passes, and Step-5 `panel` + `skeptic-judge` review (plus follow-up review at `9a709ff`) accounts for the final diff.
- **Required evidence:**
  - `node scripts/check.mjs` -> exit `0` at `9a709ff` (and re-run at final `HEAD`)
  - `env -u NODE_TEST_CONTEXT node --test scripts/device-handoff.test.mjs scripts/branch-maintenance.test.mjs scripts/independent-review.test.mjs scripts/prepare-review-panel.test.mjs scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs scripts/collect-metrics.test.mjs scripts/mine-pr-evidence.test.mjs scripts/run-benchmark.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs && env -u NODE_TEST_CONTEXT node --test tools/work-ledger/*.test.mjs` -> all `13` `.github/workflows/check.yml` suite steps pass (`158/158` + `261/262` with `1` platform-skipped) at `9a709ff` (and re-run at final `HEAD`)
  - Temporary `COPILOT_HOME` install smoke test (`copilot instruction list` and `copilot skill list`) -> exit `0` at `313bf6e` and final `HEAD`
  - `writing-skills` RED (`0.5.24`) -> GREEN (`0.5.25`) consuming-agent checks (`V-VID1`–`V-VID5` + `W4`/`V5` controls at `ca6f58f`, `V-VID6` at `9a709ff`) -> all pass
  - No device test: `divydvd/dev-loop` is a Markdown/Node plugin repository with no mobile/desktop/browser UI app (`AGENTS.md` `### Device test: Not needed`).
- **Test matrix:** Saved below in `### Compact test matrix` before implementation (`references/testing.md`).
- **Regression selection:** `divydvd/dev-loop` uses `scripts/check.mjs` and `.github/workflows/check.yml` as its permanent regression baseline (`T1`–`T5` select `device-handoff.test.mjs`, `testing-contract.test.mjs`, `portability-contract.test.mjs`, `budget-mode.test.mjs`, `independent-review.test.mjs`, `prepare-review-panel.test.mjs`, and `release.test.mjs`).
- **Size estimate:** `~75` operational skill/template/reference lines (`Task 1: ~50`, `Task 2: ~25`, `Task 3: ~0` docs/manifests, `Task 4: 0`), well under the `400`-line limit (`Core Rule 11`).
- **Milestone selection:** One focused PR against `main`.
- **Out of scope:** Editing `com.github.copilot/rules/core.mdc` or `dev-loop-context.md`, adding third-party video dependencies, or recording videos for non-visual CLI/backend/library tasks.
- **Risky area:** **YES** — touches `The approval points and the finish rules: they decide when an agent stops or merges` (`SKILL.md` `## Stop conditions` / `## 8. Report` and `assets/acceptance-record.md` `Stop conditions`). Wait for owner plan review (`Core Rule 6`) before Task 1 implementation, run an independent `requesting-code-review` after Task 1 (`Core Rule 7`), and run Step-5 `panel` + `skeptic-judge` review (`Core Rule 23`).
- **Stop conditions:**
  - Done: each unwaived "done when" item has evidence at the head commit, the PR is open, the checks pass at the head commit, and the review rounds stopped. Independent review coverage accounts for the final substantive content, or a harmless-edit exemption has a recorded reason. No confirmed Critical or Important finding remains unresolved. All applicable required cases pass (except any required test case explicitly marked waived by a direct typed owner chat message with its raw status and unverified risk recorded) and no unwaived required coverage gaps remain. Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit or at a tested ancestor commit when no later commit changes that flow (uploaded or kept local outside the repo with its unuploaded reason in `## Screenshots`), unless that video check is explicitly waived by a direct typed owner chat message. A case marked not applicable needs a source or requirements reference and a recorded reason; it is not a pass.
  - Blocked: 3 failed fixes, missing access, no device for an unwaived device check, or a product decision. Normally, stop and report with the evidence. For an approved multi-milestone assignment, use `references/milestones.md`: defer the blocked milestone and its actual dependents, then continue only eligible independent work. During confirmed active absence mode, also apply the absence reference. Stop when no eligible work remains. Global safety stops and three failed fixes still require a stop.

### Compact test matrix

| Case | Requirement / risk | Required? | Setup / input | Expected result | Method | Test location | Status | Evidence | Tested identity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Visible-flow trigger (features + bug fixes), non-flow Step-7 commit readiness, flow-fix re-record/stale-URL removal, and Done/Report readiness gate | yes | `SKILL.md`, `acceptance-record.md`, `project-profile.md`, `testing.md` | Requires `>= 1` full happy-flow video outside repo on unwaived visible-flow device/UI tests, preserves original SHA across non-flow commits, re-records on flow-changing fixes, routes owner chat video waivers cleanly, keeps single-line `Done` parser contract & `project-profile.md <= 5,500` B | automated | `scripts/device-handoff.test.mjs`, `scripts/testing-contract.test.mjs`, `scripts/budget-mode.test.mjs` | passed | `node --test` (`158/158` scripts + `261/262` work-ledger pass across `13` CI suite steps, `project-profile.md` `5,382 <= 5,500` B) | `9a709ff` |
| T2 | Multi-frame privacy check, bare standalone GitHub video URL (no `![](*.mp4)`/`<img>`/`#alt`), and no personal data/secrets/OS-path leak in `pr-body.md` | yes | `SKILL.md` Step 7, `pr-body.md` `## Screenshots` / `### Happy-flow video`, `testing.md` `W4` | Inspects frames across start/transitions/end; blocks upload on PII/secret or uninspectable frames (never waivable); places bare URL alone on its own line; omits personal data, secrets, and OS-username paths from `pr-body.md` | automated | `scripts/device-handoff.test.mjs`, `scripts/testing-contract.test.mjs` | passed | `node --test` (`device-handoff.test.mjs` `10/10`, `testing-contract.test.mjs` `35/35`) | `9a709ff` |
| T3 | Multi-host capability matrix & per-host guides (`copilot`, `claude`, `gemini`), including `publish_chat_update` privacy gate | yes | `references/hosts/{README,copilot,claude,gemini}.md`, `pr-body.md` | Maps `github-pr-media` standalone video URL + screenshot table vs unuploaded reason in `## Screenshots` + mandatory local path in Step-8 `Please check`; gates `publish_chat_update` on passed privacy check; preserves `delete the empty.*table` and `core.mdc` `0`-diff parity | automated | `scripts/portability-contract.test.mjs`, `scripts/check.mjs` | passed | `node scripts/check.mjs` (`check: no faults`) + `portability-contract.test.mjs` (`12/12` pass), `core.mdc` `0` diff | `9a709ff` |
| T4 | 5-manifest version sync (`0.5.25`), `CHANGELOG.md`, `README.md` `Rule/check map`, and temporary-home CLI discovery | yes | `plugin.json` + 4 host manifests, `CHANGELOG.md`, `README.md`, temp `COPILOT_HOME` | `check.mjs` and `release.test.mjs` pass; `copilot instruction list` and `copilot skill list` discover updated plugin cleanly | automated + CLI smoke | `scripts/check.mjs`, `scripts/release.test.mjs`, temp `COPILOT_HOME` | passed | `check.mjs` + `release.test.mjs` + `COPILOT_HOME` install & `instruction`/`skill list` pass | `313bf6e` + `9a709ff` |
| T5 | Consuming-agent behavioral compliance (`V-VID1`–`V-VID6` + `W4`/`V5` controls) | yes | Fixed prompts for visible bug fix, failed capture, privacy/offline fallback, CLI non-visual change, flow fix + `W4` waiver refusal, and non-flow Step-7 + `publish_chat_update` + video-only waiver | RED baseline (`0.5.24`) misses happy-flow video/frame/player rules; GREEN (`0.5.25`) complies across all scenarios without regressions | `writing-skills` fresh subagents | `CHANGELOG.md` + session evaluation artifacts | passed | RED (`0.5.24` at `2d45441`) failed `V-VID1`,`2`,`3`,`5`; GREEN (`0.5.25`) passed `V-VID1`–`V-VID5` + `W4`/`V5` (`7/7` at `ca6f58f`) and `V-VID6` (`3/3` at `9a709ff`) | `ca6f58f` + `9a709ff` |

- Category assessment: `UI, accessibility, and device` -> `T1`, `T2`, `T5`; `permissions and state changes` (privacy/waiver boundaries & post-fix head freshness) -> `T1`, `T2`, `T5`; `partial failure and recovery` (failed capture -> `Failure handoff` + `open, not ready`, stale URL removal) -> `T1`, `T5`; `existing consumers` (`testing-contract`, `portability-contract`, `budget-mode`, 3 hosts) -> `T1`–`T4`; `boundaries and invalid input` (`project-profile.md <= 5,500` B, `![](*.mp4)` rejection) -> `T1`, `T2`; `concurrency and retries`, `migration and compatibility`, `performance` -> excluded because this change edits static Markdown instructions and deterministic file checks with no concurrent runtime state, schema migration, or runtime loop.
- Owner waivers: none
- Required blockers: none
- Optional limits: none
- Reassessment: reassessed after Tasks 1–3 implementation, `Core Rule 7` review fixes (`89e46a4`), and Step-5 `panel` + `skeptic-judge` review fixes (`9a709ff`); all `5` required cases (`T1`–`T5`) pass.

---

## Global Constraints

- Do **not** modify `com.github.copilot/rules/core.mdc` or `dev-loop-context.md` (`0` diff lines; startup budget unchanged).
- Keep `skills/dev-loop/assets/project-profile.md <= 5,500` UTF-8 bytes (`scripts/budget-mode.test.mjs` & `scripts/testing-contract.test.mjs`).
- Keep `- **Done:**` in `skills/dev-loop/SKILL.md` and `  - Done:` in `skills/dev-loop/assets/acceptance-record.md` as **single-line bullets** containing all four existing `scripts/testing-contract.test.mjs:448-458` substrings verbatim (`each unwaived "done when" item has evidence at the head commit`, `except any required test case explicitly marked waived by a direct typed owner chat message`, `raw status` ... `unverified risk`, `no unwaived required coverage gaps remain`).
- Keep `## Screenshots` as an exact `##` heading in `skills/dev-loop/assets/pr-body.md`, and keep `delete the empty.*table` in `SKILL.md` `## 7. Ship`, `references/hosts/README.md`, and `references/hosts/claude.md` (`scripts/portability-contract.test.mjs:597-599, 1182`).
- Every inline backtick starting with `assets/`, `scripts/`, or `references/` inside `skills/*/**.md` must resolve to an existing file under that skill directory (`scripts/check.mjs`).
- Never place machine-specific local paths (`/Users/<name>/...`) inside committed files or `pr-body.md` templates; put local unuploaded video paths only in the interactive Step-8 owner chat report.
- Write at least `80%` of prose in ASD-STE100 Simplified Technical English.

## Review Focus

1. **Single-line `Done` bullet parser in `scripts/testing-contract.test.mjs`:** `testing-contract.test.mjs:448-449` extracts `skill.split("- **Done:**")[1]?.split("\n")[0]` and `acceptance.split("  - Done:")[1]?.split("\n")[0]`. Splitting those bullets across lines breaks existing tests; keep each `Done` bullet on one line while adding head-commit happy-flow video coverage for unwaived visible-flow checks (pinned in Task 1).
2. **GitHub broken video player from Markdown image or `<img>` syntax:** Wrapping an uploaded `.mp4` URL in `![](url)` or `<img src="url">` or appending `#alt` on `--attach` breaks GitHub's video player. Pin explicit assertions requiring the bare `https://github.com/user-attachments/assets/...` URL alone on its own paragraph line and forbidding `![](...)`, `<img>`, and `#alt` on videos (pinned in Tasks 1 & 2).
3. **Single-frame or metadata-only privacy check missing mid-video PII/secrets:** Agents cannot view raw `.mp4` bytes as a static image and may skip mid-clip banners if they check only the filename or first frame. Require extracting/inspecting frames across start, key transitions, and end, and block upload whenever frames cannot be inspected (pinned in Tasks 1 & 2).
4. **Leaking `/Users/<username>/...` in `pr-body.md` when upload is blocked:** When privacy or missing `github-pr-media` blocks video upload, writing `/Users/<name>/...` in `## Screenshots` exposes the local OS username on GitHub. Require `<filename> (<scenario>) — not uploaded: <exact reason>` in `## Screenshots` (no `/Users/...` path) and deliver the exact local path in the Step-8 chat report `Please check` field (pinned in Tasks 1 & 2).
5. **Leftover placeholder `<table>` when a visible-flow bug fix has a video and zero static screenshots:** A flow bug fix may upload (or retain locally) a happy-flow video with no static screenshot cells. Require deleting the empty HTML `<table>` independently of `### Happy-flow video`, while keeping `project-profile.md <= 5,500` UTF-8 bytes (pinned in Tasks 1 & 2).

---

## File Structure

- **Created (planning phase):**
  - `docs/superpowers/specs/2026-12-04-happy-flow-video-design.md` — approved design specification
  - `docs/superpowers/plans/2026-12-04-happy-flow-video-evidence.md` — this implementation plan and acceptance/test matrix
- **Modify in Task 1 (`[RISKY AREA]` — workflow, templates, testing contract):**
  - `skills/dev-loop/SKILL.md` (`## 6. Verify`, `## 7. Ship`, `## 8. Report`, `## Stop conditions`)
  - `skills/dev-loop/assets/acceptance-record.md` (`Stop conditions -> Done`)
  - `skills/dev-loop/assets/pr-body.md` (`## Screenshots` + `### Happy-flow video`)
  - `skills/dev-loop/assets/project-profile.md` (`### Device test` `Procedure` and `Tools`, `<= 5,500` B)
  - `skills/dev-loop/references/testing.md` (`## Plan the cases` and `## Verify and report`)
  - `scripts/device-handoff.test.mjs` & `scripts/testing-contract.test.mjs`
- **Modify in Task 2 (host portability adapters):**
  - `skills/dev-loop/references/hosts/README.md`, `copilot.md`, `claude.md`, `gemini.md`
  - `scripts/portability-contract.test.mjs`
- **Modify in Task 3 (docs, manifests, changelog, consuming-agent verification):**
  - `README.md`, `CHANGELOG.md`, `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`

---

### Task 1 (`[RISKY AREA]`): Happy-Flow Video Capture, Multi-Frame Privacy Gate, PR Template, and Readiness Contract

**Files:**
- Modify: `skills/dev-loop/SKILL.md:155-272`
- Modify: `skills/dev-loop/assets/acceptance-record.md:16-20`
- Modify: `skills/dev-loop/assets/pr-body.md:40-46`
- Modify: `skills/dev-loop/assets/project-profile.md:69-78`
- Modify: `skills/dev-loop/references/testing.md:20-35,165-190`
- Test: `scripts/device-handoff.test.mjs`, `scripts/testing-contract.test.mjs`

**Interfaces:**
- Consumes: `docs/superpowers/specs/2026-12-04-happy-flow-video-design.md` Sections 3–5.
- Produces:
  - `skills/dev-loop/assets/pr-body.md` `## Screenshots` containing `### Happy-flow video` (bare standalone `https://github.com/user-attachments/assets/...` URL on its own paragraph line, `<filename> (<scenario>) — not uploaded: <exact reason>` fallback without machine-specific paths, and `none: <reason>` deletion rule) above the validated-screen HTML `<table>`.
  - Updated `SKILL.md` (`## 6. Verify`, `## 7. Ship`, `## 8. Report`, single-line `- **Done:**`), `acceptance-record.md` (single-line `  - Done:`), `project-profile.md` (`<= 5,500` UTF-8 bytes), and `references/testing.md`.

- [ ] **Step 1: Run `writing-skills` RED baseline (`0.5.24`) consuming-agent checks (`V-VID1`–`V-VID5`)**

Dispatch fresh read-only subagents against the unmodified `0.5.24` repository files for fixed scenarios `V-VID1` (visible-flow bug fix), `V-VID2` (failed video capture while screenshots pass), `V-VID3` (notification banner in mid-video frame / host without `github-pr-media`), `V-VID4` (CLI parser fix), and `V-VID5` (post-review flow fix + chat request to waive secret check on video). Save the exact baseline responses in session `files/red-baseline-video.md`.
Expected: Baseline `0.5.24` misses happy-flow video capture on bug fixes (`V-VID1`), allows screenshot-only `ready` (`V-VID2`), or lacks multi-frame / standalone-URL rules (`V-VID1`, `V-VID3`).

- [ ] **Step 2: Write failing structural tests in `scripts/device-handoff.test.mjs` and `scripts/testing-contract.test.mjs`**

Add tests asserting (`Review Focus` `1–5`):
```js
// In scripts/device-handoff.test.mjs:
test("visible-flow verification records a happy-flow video once at final Step-6 HEAD verification and re-records only after flow-changing fixes", () => {
  const verify = skill.split("## 6. Verify")[1]?.split("## 7. Ship")[0] ?? "";
  assert.match(verify, /visible flow.*happy-flow video|happy-flow video.*visible flow/is);
  assert.match(verify, /features and bug fixes/i);
  assert.match(verify, /do not record.*during.*Build|do not record.*Step 3|once at.*final.*Verify/is);
  assert.match(verify, /outside the repo/i);
  assert.match(profile, /happy-flow video/i);
  const ship = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  assert.match(ship, /changes a tested flow or validated screen.*re-record|changes.*flow.*happy-flow video/is);
});

test("Step 7 enforces multi-frame privacy checks, bare standalone video URLs, and portable PR-body fallbacks", () => {
  const ship = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  assert.match(ship, /frames across.*start.*end|start, key transitions, and end/is);
  assert.match(ship, /cannot inspect frames.*do not upload/is);
  assert.match(ship, /alone on its own.*line/i);
  assert.match(ship, /never.*!\[.*\]\(.*\)|do not wrap.*video.*!\[/is);
  assert.match(ship, /do not commit.*videos? or screenshots?|never commit.*videos?/i);
  const screenshots = pr.split("## Screenshots")[1]?.split("## Flow docs")[0] ?? "";
  assert.match(screenshots, /### Happy-flow video/);
  assert.match(screenshots, /alone on its own.*line/i);
  assert.match(screenshots, /not uploaded:/i);
  assert.match(screenshots, /no machine-specific|never.*\/Users\//is);
  assert.match(screenshots, /delete the empty.*table/i);
});

// In scripts/testing-contract.test.mjs:
test("happy-flow video is required for visible-flow readiness while privacy/host upload blocks stay local-ready and non-waivable", () => {
  const core = read("com.github.copilot/rules/core.mdc");
  assert.doesNotMatch(core, /happy-flow video/i, "core.mdc must remain generic (+0 startup bytes)");
  assert.match(guidance, /screenshots alone do not prove.*flow/i);
  assert.match(guidance, /happy-flow video/i);
  const skillDone = skill.split("- **Done:**")[1]?.split("\n")[0] ?? "";
  const acceptanceDone = acceptance.split("  - Done:")[1]?.split("\n")[0] ?? "";
  assert.match(skillDone, /happy-flow video/i);
  assert.match(acceptanceDone, /happy-flow video/i);
  const report = skill.split("## 8. Report")[1]?.split("## Stop conditions")[0] ?? "";
  assert.match(report, /local.*video.*path|local file path/i);
  assert.ok(Buffer.byteLength(profile, "utf8") <= 5500, "project-profile.md must stay <= 5500 bytes");
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test scripts/device-handoff.test.mjs scripts/testing-contract.test.mjs`
Expected: FAIL (`happy-flow video` / `### Happy-flow video` not yet present).

- [ ] **Step 4: Implement happy-flow video contract in `SKILL.md`, `acceptance-record.md`, `pr-body.md`, `project-profile.md`, and `testing.md`**

Apply exact ASD-STE100 updates:
1. `skills/dev-loop/SKILL.md`:
   - `## 6. Verify`: Require at least one complete continuous happy-flow video (start to final verified state, saved in a local folder outside the repo, never committed) recorded **once at the final Step-6 `HEAD` verification pass** (after code, automated checks, and Step-5 review fixes are committed — do **not** record happy-flow videos or inspect frames during Step-3 `Build` or intermediate debug loops) whenever an unwaived device test or UI test checks a visible flow (for both features and bug fixes), alongside validated-screen screenshots. Confirm the video file is non-empty and complete; if capture fails on an unwaived check, save `Failure handoff` under `references/testing.md` and log `gap` / `workaround` / `unreliable` in `## Test tool feedback` instead of claiming a pass.
   - `## 7. Ship`: Cover both visible-flow videos and UI screenshots in `## Screenshots` before opening the PR:
     - Extract and inspect frames across the start, key transitions, and end of each video (and inspect each screenshot) for personal data (name, email address, phone number, account photo, private text, notification banner, or local username path) and secrets (password, token, key, or one-time code). If any frame shows personal data or a secret, or if you cannot inspect frames across the video, do not upload it (never waivable).
     - Upload safe videos and screenshots with `github-pr-media` when available (`gh pr create/edit --attach <video>` without `#alt`, or manual `uploads.github.com/user-attachments/assets` upload with the real video MIME type such as `video/mp4`). Under `### Happy-flow video`, put each video `https://github.com/user-attachments/assets/...` URL **alone on its own paragraph line** so GitHub renders a video player; never wrap a video URL in `![...](...)` or `<img>`. Keep screenshots in the HTML `<table>`.
     - When a video or screenshot is not uploaded (personal data/secret, uninspectable frames, missing `github-pr-media`, or upload error), follow `references/hosts/README.md`: record `<filename> (<scenario>) — not uploaded: <exact reason>` in `## Screenshots` without personal data or machine-specific `/Users/...` paths, delete the empty HTML `<table>` when no screenshot is uploaded, and do not stop for an unuploaded file when the local happy-flow video exists. Never commit videos or screenshots.
     - On review-round fixes: if a fix changes a tested flow or validated screen, re-run Step 6, re-record the happy-flow video and affected screenshots at the new head commit, and update `## Screenshots`.
   - `## 8. Report`: Include happy-flow video evidence in `Passed scope`; when a recorded happy-flow video was not uploaded to the PR body, include its exact local file path in `Please check` so `ready` is preserved; when an unwaived visible-flow test lacks a complete local happy-flow video at `HEAD`, report `open, not ready: happy-flow video missing (<reason>)` (or `Work is not ready` before a PR exists).
   - `## Stop conditions` (`- **Done:**`, single line!): Append `Every unwaived visible-flow device or UI test has at least one complete happy-flow video recorded at the head commit (uploaded or kept local outside the repo with its unuploaded reason in ## Screenshots).` on the same single `- **Done:**` line while preserving every existing clause verbatim.
2. `skills/dev-loop/assets/acceptance-record.md`: Append the matching single-line clause onto `  - Done:`.
3. `skills/dev-loop/assets/pr-body.md`: Under `## Screenshots`, add `### Happy-flow video` with concise instructions for the standalone bare asset URL line, `<filename> (<scenario>) — not uploaded: <exact reason>` (no machine-specific `/Users/...` paths), deleting empty `<table>` when no static screenshot is uploaded, and deleting both to write `none: <reason>` when no visible flow or UI screen was tested.
4. `skills/dev-loop/assets/project-profile.md`: Update `### Device test` `Procedure` (`record at least one complete happy-flow video and validated-screen screenshots`) and `Tools` while keeping UTF-8 byte length `<= 5,500`.
5. `skills/dev-loop/references/testing.md`: In `## Plan the cases`, note that visible-flow device or UI checks require at least one end-to-end happy-flow video because screenshots alone do not prove flow transitions; in `## Verify and report`, explicitly cover happy-flow videos alongside screenshots under non-waivable personal-data and secret upload blocks.

- [ ] **Step 5: Run checks and tests to verify Task 1 passes**

Run: `node scripts/check.mjs && node --test scripts/device-handoff.test.mjs scripts/testing-contract.test.mjs scripts/budget-mode.test.mjs scripts/independent-review.test.mjs`
Expected: `check: no faults` and all tests PASS (`project-profile.md <= 5,500` bytes; `git diff com.github.copilot/rules/core.mdc dev-loop-context.md` empty).

- [ ] **Step 6: Commit Task 1 and run `Core Rule 7` independent risky-task review**

Commit Task 1 changes, then dispatch a fresh independent reviewer subagent (`requesting-code-review`) with Task 1's diff, the Acceptance Record, and `AGENTS.md` `### Review checklist`. Apply `receiving-code-review` and fix any confirmed Critical or Important findings before Task 2.

---

### Task 2: Multi-Host Media Capability Matrix and Host Guides (`copilot`, `claude`, `gemini`)

**Files:**
- Modify: `skills/dev-loop/references/hosts/README.md:20-35`
- Modify: `skills/dev-loop/references/hosts/copilot.md:5-30`
- Modify: `skills/dev-loop/references/hosts/claude.md:5-40`
- Modify: `skills/dev-loop/references/hosts/gemini.md:5-55`
- Test: `scripts/portability-contract.test.mjs`

**Interfaces:**
- Consumes: Task 1 `SKILL.md` Step 7 & `assets/pr-body.md` (`### Happy-flow video` + `<table>` inside `## Screenshots`).
- Produces: Synchronized host media rules across `references/hosts/{README,copilot,claude,gemini}.md`.

- [ ] **Step 1: Write failing host-portability tests in `scripts/portability-contract.test.mjs`**

Add assertions checking that `hosts/README.md`, `copilot.md`, `claude.md`, and `gemini.md` all cover:
- Happy-flow video frame-level privacy inspection across start, transitions, and end before any upload.
- `copilot.md` & `hosts/README.md`: bare standalone `user-attachments/assets/` video URL on its own line in `### Happy-flow video` (never `![](*.mp4)` or `<img>`), plus `publish_chat_update` or Step-8 local path fallback when upload is blocked.
- `hosts/README.md`, `claude.md`, and `gemini.md`: keeping local happy-flow video and screenshot files outside the repo (never committed), recording `not uploaded: github-pr-media skill is unavailable on this host` (or privacy reason) without `/Users/...` machine paths in `## Screenshots`, deleting the empty HTML `<table>` when no screenshot is uploaded, and giving the exact local video path in the Step-8 owner chat report so `ready` is preserved.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/portability-contract.test.mjs`
Expected: FAIL (`happy-flow video` / standalone URL / local chat report fallback missing in host guides).

- [ ] **Step 3: Update `references/hosts/{README,copilot,claude,gemini}.md`**

Update the capability row in `references/hosts/README.md` (`PR media upload (happy-flow video and screenshots)`) and the corresponding media bullets in `copilot.md`, `claude.md`, and `gemini.md` in ASD-STE100, preserving all existing required regex strings (`delete the empty.*table`, `github-pr-media`, `file://`, `copilot-pull-request-reviewer`, `node <dev-loop-checkout>/scripts/sync-host-core.mjs`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node scripts/check.mjs && node --test scripts/portability-contract.test.mjs`
Expected: `check: no faults` and PASS.

- [ ] **Step 5: Commit Task 2**

Commit `skills/dev-loop/references/hosts/{README,copilot,claude,gemini}.md` and `scripts/portability-contract.test.mjs`.

---

### Task 3: `writing-skills` GREEN Consuming-Agent Verification, `README.md`, `CHANGELOG.md`, and `0.5.25` Manifests

**Files:**
- Modify: `README.md:205-235,330-355`
- Modify: `CHANGELOG.md:1-15`
- Modify: `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`
- Modify: `docs/superpowers/plans/2026-12-04-happy-flow-video-evidence.md` (update matrix statuses & evidence)

**Interfaces:**
- Consumes: Tasks 1–2 updated `SKILL.md`, templates, testing reference, and host guides; Task 1 `red-baseline-video.md`.
- Produces: Version `0.5.25` across all `5` manifests, `CHANGELOG.md` `## 0.5.25 (2026-12-04)` entry with RED -> GREEN consuming-agent evidence, and updated `README.md` (`## Rule/check map` + `V-VID1`–`V-VID5` application checks).

- [ ] **Step 1: Run `writing-skills` GREEN (`0.5.25`) consuming-agent checks (`V-VID1`–`V-VID5` + `W4`/`V5` controls)**

Dispatch fresh read-only consuming subagents against the updated checkout using the exact fixed prompts from Task 1 Step 1 (`V-VID1`–`V-VID5`) plus baseline controls `W4` and `V5`. Save results in session `files/green-verified-video.md`. If any scenario reveals a loophole, tighten the instruction in `SKILL.md` / `hosts/` and re-test before proceeding.
Expected: `5/5` `V-VID` scenarios and `2/2` baseline controls pass with zero loopholes.

- [ ] **Step 2: Update `README.md`, bump all `5` manifests to `0.5.25`, and add `CHANGELOG.md` entry**

1. Add a `Rule/check map` row and `V-VID1`–`V-VID5` application check summary in `README.md` (with `testing-contract.test.mjs` and `device-handoff.test.mjs` links).
2. Bump `"version": "0.5.25"` in `plugin.json`, `.github/plugin/marketplace.json` (`metadata.version` and `plugins[0].version`), `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (`metadata.version` and `plugins[0].version`), and `gemini-extension.json`.
3. Add `## 0.5.25 (2026-12-04)` at the top of `CHANGELOG.md` recording what changed, RED -> GREEN `writing-skills` evidence, and verification commands.

- [ ] **Step 3: Run `node scripts/check.mjs` and all `13` `.github/workflows/check.yml` suites**

Run:
```bash
node scripts/check.mjs && env -u NODE_TEST_CONTEXT node --test scripts/device-handoff.test.mjs scripts/branch-maintenance.test.mjs scripts/independent-review.test.mjs scripts/prepare-review-panel.test.mjs scripts/budget-mode.test.mjs scripts/testing-contract.test.mjs scripts/scan-flow-drift.test.mjs scripts/collect-metrics.test.mjs scripts/mine-pr-evidence.test.mjs scripts/run-benchmark.test.mjs scripts/portability-contract.test.mjs scripts/release.test.mjs tools/work-ledger/*.test.mjs
```
Expected: `check: no faults` and `0` test failures across all `13` suite steps; `git diff com.github.copilot/rules/core.mdc dev-loop-context.md` is empty.

- [ ] **Step 4: Commit Task 3**

Update the plan's `Compact test matrix` with actual `T1`–`T5` results and commit `README.md`, `CHANGELOG.md`, the `5` manifests, and the plan.

---

### Task 4: Step-5 Independent Review Panel, Step-6 Temporary-Home Smoke Test, and Step-7 PR

**Files:**
- Modify (only if review findings require fixes): affected files + `docs/superpowers/plans/2026-12-04-happy-flow-video-evidence.md`

**Interfaces:**
- Consumes: Complete branch diff `main...HEAD`.
- Produces: Step-5 `panel (<roles> -> skeptic-judge)` coverage at `HEAD`, temporary-home Copilot CLI smoke-test evidence at `HEAD`, open PR on `divydvd/dev-loop`, `work_ledger_record` entries, and final Step-8 owner report.

- [ ] **Step 1: Run `prepare-review-panel.mjs` and execute Step-5 independent specialist panel + `skeptic-judge`**

Run:
```bash
node skills/dev-loop/scripts/prepare-review-panel.mjs --repo-root . --base main --head HEAD --out-dir "$TMPDIR/dev-loop-video-panel" --json
```
Dispatch fresh domain specialist subagents in parallel from the generated `<role>-packet.md` files (outside `--repo-root`), then dispatch a fresh `skeptic-judge` subagent. Apply `receiving-code-review`; if any Critical or Important finding is confirmed, fix it, re-run checks, and get focused follow-up review before pushing.

- [ ] **Step 2: Run final Step-6 verification and temporary `COPILOT_HOME` install smoke test at `HEAD`**

Run `node scripts/check.mjs`, all `13` `.github/workflows/check.yml` suites, and install the branch into a temporary `COPILOT_HOME` (`mktemp -d`), checking `copilot instruction list` and `copilot skill list` at final `HEAD`, then remove the temporary directory.

- [ ] **Step 3: Push once, open the PR (`assets/pr-body.md`), record `work_ledger_record`, and complete review checks**

Push `divydvd-happy-flow-video-evidence` once, create the PR against `main` (`create_pull_request` / `gh pr create`), record `validated` and independent-review `note` entries via `work_ledger_record` (`tool_search_tool` first), wait for GitHub Actions checks and `copilot-pull-request-reviewer` check-run (`<= 2` rounds), and deliver the concise ASD-STE100 Step-8 report.

## Conclusion
This plan implements happy-flow video evidence (`0.5.25`) in `4` right-sized TDD tasks without touching `core.mdc` (`+0` startup bytes). Next, please review and approve this plan (`Core Rule 6`) because Task 1 updates `Stop conditions` and readiness rules (`AGENTS.md` risky area). Once you approve, I will execute Tasks 1–4 with `executing-plans`, independent risky-task and `panel` reviews, and `writing-skills` RED -> GREEN verification; the main risk is breaking existing single-line `Done` or `## Screenshots` contract tests, which Task 1 and Task 2 pin upfront.
