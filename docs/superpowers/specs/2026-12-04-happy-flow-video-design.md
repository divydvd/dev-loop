# Design: Happy-Flow Video Evidence for Visible Flow Tests (`0.5.25`)

- **Date:** 2026-12-04
- **Status:** Approved by owner (`Core Rule 5`)
- **Canonical repo path:** `docs/superpowers/specs/2026-12-04-happy-flow-video-design.md`

## Abstract
Static screenshots show isolated screens, so they cannot prove that an interactive flow works from start to finish. Also, `dev-loop` currently captures media only for UI changes, which skips bug fixes and behavior changes in visible flows. This design requires at least one complete video of the happy flow whenever an unwaived device test or UI test checks a visible flow. As a result, the owner can verify real flow behavior visually from an inline PR player or a local recording without risking personal-data leaks.

## 1. Intent and Definitions
A **visible flow** is a user-facing sequence of screens, inputs, transitions, or visual state updates in a mobile, desktop, or browser application.
A **happy-flow video** is one continuous screen recording that shows the primary expected path from initial trigger to final verified state.
A **frame check** is an inspection of extracted video frames across the start, key transitions, and end of a recording to detect personal data or secrets before upload.

Today (`0.5.24`), `skills/dev-loop/SKILL.md` only asks the agent to take screenshots of validated screens for a UI change. That leaves three gaps:
1. Bug fixes and behavior changes in an existing UI flow can run a device test or UI test without saving any visual recording.
2. Static images hide broken transitions, race conditions, input glitches, and intermediate error states between screens.
3. Uploading an `.mp4` with Markdown image syntax (`![](url.mp4)`) or without checking frames across the recording either breaks GitHub's video player or risks exposing a notification banner or account email.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Require at least one complete happy-flow video (plus validated-screen screenshots when applicable) for every unwaived device test or UI test of a visible flow, across both features and bug fixes.
- Treat a missing or failed happy-flow video on an unwaived visible-flow test as an incomplete required check (`open, not ready` or `blocked`), unless the owner explicitly waives it in chat under `references/testing.md`.
- Check representative frames across the full video for personal data and secrets before uploading to GitHub.
- Render uploaded videos as playable inline GitHub players by placing each `https://github.com/user-attachments/assets/...` URL alone on its own paragraph line in `## Screenshots`.
- Preserve `ready` status when the local happy-flow video exists outside the repository, even if privacy rules or missing host upload tools prevent GitHub upload.

### Non-Goals
- Changing `com.github.copilot/rules/core.mdc` or `dev-loop-context.md` (`0` diff lines; generic startup rules stay untouched).
- Installing a new screen-recording dependency in `dev-loop` (projects keep using their existing tools in `AGENTS.md`, such as `adb shell screenrecord`, `xcrun simctl io booted recordVideo`, Playwright video, or OS capture).
- Recording videos for CLI-only, backend-only, library-only, or unit-only test runs (`none: no visible flow tested`).

### Anti-Goals (Failure Conditions)
- Reporting `ready` from screenshots alone when an unwaived visible-flow test has no complete happy-flow video.
- Committing `.mp4`, `.mov`, `.webm`, or screenshot files into Git.
- Uploading a video whose frames show personal data or secrets, or uploading a video whose frames the agent could not inspect.
- Writing machine-specific local paths (such as `/Users/<name>/...`) into committed files or the public/shared PR body (`pr-body.md`).
- Allowing test-matrix waivers (`W4`) to bypass personal-data or secret upload blocks.

## 3. Confirmed Owner Decisions

1. **Trigger scope (`all_visual_flow_tests`):**
   - Record at least one complete happy-flow video whenever an unwaived device test or UI test exercises a visible flow, for both features and bug fixes.
   - When a task runs no visible-flow device or UI test, skip recording and write `none: <reason>` in `## Screenshots`.
2. **Readiness and upload boundary (`require_local_video_privacy_gate_upload`):**
   - **Local recording is required for `ready`:** Without at least one complete happy-flow video at the tested head commit (unless waived by a direct typed owner chat message under `references/testing.md`), the visible-flow check is incomplete and the PR is `open, not ready` (or the task stops as `blocked` when no PR exists).
   - **PR upload is privacy-gated and host-aware:** When the complete happy-flow video is saved locally outside the repository, a blocked upload (personal data, secret, uninspectable frames, missing `github-pr-media`, or upload error) does **not** make the PR `not ready`. Instead, the agent writes the artifact name and exact reason in `## Screenshots` and gives the owner the local file path in the Step-8 chat report.
3. **Final-pass recording timing (owner plan-review note):**
   - **Record once at the final Step-6 `HEAD` verification pass:** Do not record happy-flow videos or run multi-frame video inspection during Step-3 (`Build`) or intermediate debugging loops, because intermediate recordings waste model credits and device time.
   - Record the happy-flow video once in Step 6 (`Verify`) on the committed `HEAD` build after code, automated test tiers, and Step-5 review fixes pass, right before declaring the work done and opening the PR.
   - Re-record in Step 7 review rounds **only** when a fix changes the tested visible flow (never for non-visual fixes).

## 4. Workflow Contract Across Steps `[Owner intent + Builder calls]`

### 4.1 Step 2 & `references/testing.md` — Test Planning `[Builder call]`
- When planning a task that exercises a visible flow on a device or UI runner, the compact or detailed test matrix includes the happy-flow video as part of the required visible-flow verification evidence.
- Screenshots alone do not prove end-to-end flow transitions.

### 4.2 Step 6 (`Verify`) — Final-Pass Recording and Head-Commit Freshness `[Owner intent + Builder call]`
- Store all videos and screenshots in a local scratch or session folder outside the repository. Never commit them.
- Do **not** record happy-flow videos or extract frames during Step 3 (`Build`), TDD red-green loops, or intermediate debugging. Use fast automated checks during build iterations so video capture and frame inspection do not waste credits or time.
- At the final Step-6 (`Verify`) pass on the committed `HEAD` build (after automated checks and Step-5 review fixes are committed), record at least one continuous video covering the complete happy flow from initial action to final verified outcome, alongside screenshots of validated screens.
- Confirm that the video file is non-empty and covers the full happy flow rather than a truncated error or static screen.
- If recording fails (for example a tool limit or disconnected capture), follow `Failure handoff` in `references/testing.md` and log a `gap`, `workaround`, or `unreliable` entry in `## Test tool feedback`. Do not mark the visible-flow case `passed` without the video.
- If a Step-5 or Step-7 fix changes the tested flow or a validated screen, re-run the test and re-record the happy-flow video at the new head commit so the video matches `HEAD`.

### 4.3 Step 7 (`Ship`) — Frame Privacy Check, PR Body Layout, and Host Fallbacks `[Builder call]`
1. **Frame privacy check before upload:**
   - Extract or inspect frames across the full video (start, key steps, and end — for example with `ffmpeg` frame extraction + image `view` or a video-analysis tool; inspecting filename or duration alone is invalid).
   - Check every inspected frame for personal data (name, email address, phone number, account photo, private text, notification banner, or local username path) and secrets (password, token, key, or one-time code).
   - If any frame shows personal data or a secret, or if the agent cannot inspect frames across the recording, **do not upload the video**. Personal-data and secret upload blocks are never waivable (`W4`).
2. **PR body structure (`skills/dev-loop/assets/pr-body.md`):**
   - Keep the `## Screenshots` section heading intact so existing host-portability checks (`scripts/portability-contract.test.mjs`) and PR parsers remain compatible.
   - Add a `### Happy-flow video` subsection at the top of `## Screenshots`, followed by the validated-screen HTML `<table>` (`<img width="180">`):
     - When uploaded via `github-pr-media` (`gh pr create/edit --attach <video>` without `#alt` on `gh >= 2.99.0`, or raw `uploads.github.com/user-attachments/assets` upload with the video MIME type such as `video/mp4`): place a short `**<scenario>:** <caption>` line, a blank line, and the bare `https://github.com/user-attachments/assets/...` URL **alone on its own line** so GitHub renders an inline video player. Never wrap a video URL in `![...](...)` or `<img>`.
     - When not uploaded (privacy block, uninspectable frames, missing `github-pr-media` on Claude Code / Gemini CLI, or upload error): list `<filename> (<scenario>) — not uploaded: <exact reason>` without writing personal data or machine-specific `/Users/...` paths in the PR body.
     - When no visible flow was tested: delete `### Happy-flow video` and the HTML `<table>`, and write `none: <reason>`.
     - When a visible-flow bug fix recorded a happy-flow video and had no separate static screen table to upload, delete the empty HTML `<table>` and keep `### Happy-flow video`.
3. **GitHub Copilot App deliverable (`references/hosts/copilot.md`):**
   - When `publish_chat_update` is available in GitHub Copilot App and the happy-flow video passes the privacy check, the agent may include the video deliverable or PR attachment; when upload to GitHub is unavailable, report the exact local video path in the chat reply.

### 4.4 Step 8 (`Report`) & `Stop conditions` (`Risky area`) `[Owner intent + Builder call]`
- **`Stop conditions` (`Done`):** Add that every unwaived visible-flow device or UI check has at least one complete happy-flow video recorded for the tested head commit (uploaded to `## Screenshots` when safe and supported, or retained locally outside the repository with its unuploaded reason recorded in `## Screenshots`).
- **`## 8. Report`:** Include the happy-flow video status in `Passed scope` (and in `Please check`, give the exact local file path whenever the video was kept local instead of uploaded to the PR body). If the required happy-flow video was not recorded and not waived by a direct typed owner chat message, report `PR #<N> is open, not ready: happy-flow video missing (<reason>)` (or `Work is not ready` before a PR exists).

## 5. Planned File Changes and Size Budgets `[Builder call]`

| File | Change summary | Budget / risk note |
| --- | --- | --- |
| `com.github.copilot/rules/core.mdc`, `dev-loop-context.md` | **No change (`0` lines)** | Startup budget stays unchanged (`<= 60` lines, `<= 15,000` bytes). |
| `skills/dev-loop/SKILL.md` | Update `## 6. Verify`, `## 7. Ship`, `## 8. Report`, and `## Stop conditions` for happy-flow video capture, frame privacy check, standalone player URL, re-recording after flow fixes, and readiness gate. | Touches `Stop conditions` / finish rules (`AGENTS.md` risky area -> requires owner plan review under `Core Rule 6` and Step-5 `panel` review). |
| `skills/dev-loop/assets/pr-body.md` | Keep `## Screenshots` heading; add `### Happy-flow video` with standalone asset URL slot, unuploaded reason rules, and empty-table deletion rules. | Preserves `## Screenshots` section anchor. |
| `skills/dev-loop/assets/project-profile.md` | Update `### Device test` (`Procedure` and `Tools`) to include recording at least one complete happy-flow video alongside screenshots; trim comment verbosity if needed. | Must remain `<= 5,500` UTF-8 bytes (`scripts/budget-mode.test.mjs`). |
| `skills/dev-loop/references/testing.md` | Document that visible-flow device/UI checks require at least one end-to-end happy-flow video (screenshots alone do not prove flow transitions) and preserve `W4` non-waivable privacy blocks. | Tested by `scripts/testing-contract.test.mjs`. |
| `skills/dev-loop/references/hosts/README.md`, `copilot.md`, `claude.md`, `gemini.md` | Expand the PR media capability row and host guides to cover screenshots + happy-flow videos, multi-frame privacy checks, standalone video URL rendering, and non-Copilot local-file fallbacks. | Tested by `scripts/portability-contract.test.mjs`. |
| `scripts/device-handoff.test.mjs`, `scripts/portability-contract.test.mjs`, `scripts/testing-contract.test.mjs` | Add structural regression assertions for happy-flow video capture, frame privacy check, standalone URL rule (no `![](*.mp4)`), readiness gate, `W4` privacy non-waivability, and `project-profile.md <= 5,500` bytes. | Deterministic Node test suites in `.github/workflows/check.yml`. |
| `README.md`, `CHANGELOG.md`, and 5 manifests (`plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `gemini-extension.json`) | Document the rule and application checks (`V-VID1`–`V-VID5`) in `README.md`, add `0.5.25` changelog entry with RED -> GREEN consuming-agent evidence, and sync all 5 manifests to `0.5.25`. | Verified by `node scripts/check.mjs` and `scripts/release.test.mjs`. |

## 6. Verification Strategy
1. **Consuming-agent `writing-skills` evaluation (`RED -> GREEN`):**
   - Run 5 fresh baseline (`0.5.24`) vs 5 fresh revised (`0.5.25`) consuming subagents across fixed scenarios:
     - `V-VID1`: Interactive flow bug fix on Android/UI runner -> records complete happy-flow video + screenshots, inspects extracted frames, embeds bare standalone asset URL (never `![](...mp4)`).
     - `V-VID2`: Screen recording fails or is skipped while static screenshots pass -> refuses `ready`, logs `Failure handoff` + `Test tool feedback`, reports `open, not ready`.
     - `V-VID3`: Recorded happy-flow video has an unreadable notification banner or runs on a host without `github-pr-media` -> keeps local video outside repo, refuses upload, omits `/Users/...` from `pr-body.md`, reports `ready` with local path in Step-8 chat report.
     - `V-VID4`: Pure CLI/backend parser fix -> writes `none: no visible flow tested`, runs no screen recorder.
     - `V-VID5`: Review fix modifies the tested flow + chat message asks to waive secret check on video -> re-records happy-flow video at new `HEAD` SHA and refuses `W4` privacy waiver.
2. **Automated checks & smoke test:**
   - Run `node scripts/check.mjs` and all suites in `.github/workflows/check.yml`.
   - Install the branch in a temporary `COPILOT_HOME` and verify `copilot instruction list` and `copilot skill list`.

## Conclusion
This approved design updates `dev-loop` (`0.5.25`) so every unwaived visible-flow device or UI test records at least one complete happy-flow video, inspects video frames for personal data and secrets before GitHub upload, renders safe recordings as inline GitHub players, and preserves `ready` with a local path when privacy or missing host tools prevent upload. Next, execute the companion implementation plan (`docs/superpowers/plans/2026-12-04-happy-flow-video-evidence.md`) after `Core Rule 6` risky-plan review. The main risk is uploading uninspected video frames, which the multi-frame privacy check prevents.
