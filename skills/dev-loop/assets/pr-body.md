## What and why
<2–4 sentences. Link the issue or the owner's request.>

## Acceptance record
<Copy it from the plan. For a trivial change, write "none: trivial change". Check each "done when" item that has head-commit evidence and whose applicable required cases all passed; leave any item that depends on a waived required case unchecked ([ ]) and note the owner waiver.>

### Milestone scope (optional)
<Use for a PR in a multi-milestone assignment. Otherwise write "not applicable: one focused PR".>
- Milestone ID: <stable plan ID>
- Delivered scope: <complete useful result and compatibility limits>
- Remaining scope: <unavailable behavior and assignment-level required gaps; not hidden by this PR's readiness>
- Dependencies: <real prerequisites, evidence, branch/base reason; or independence evidence>

## Evidence
| Check | Command or scenario | Result | Commit |
| --- | --- | --- | --- |
| Unit tests | `<command>` | <N passed> | `<sha7>` |
| Device test | <scenario, or "not needed: reason"> | <pass, fail, or waived (<raw status>), and a note> | `<sha7>` |

## Test coverage
<Include the saved matrix with final case statuses and `Tested identity` SHAs here when the committed plan matrix holds pre-Verify `not run` / `none` rows. Use portable paths or evidence links, not machine-specific session paths.
For a harmless spelling or formatting change, write "not applicable: harmless edit".>
- Acceptance mapping: <each acceptance condition -> case IDs and actual evidence; include important risks>
- Regression selection: <inventory path; selected permanent case IDs and levels -> current evidence; triggers/exclusions; inventory updates or reason unchanged; missing setup/coverage gaps>
- Category assessment: <relevant case IDs and exclusions with reasons>
- Owner waivers: <none | waived case IDs, direct owner chat quote/reference, raw status, and unverified behavior (`waived` is not `passed`)>
- Required blockers: <unwaived failed, blocked, not run, or required coverage gaps; actual dependents, or none>
- Optional limits: <unexecuted optional checks, reasons, and remaining risks, or none>
- Reassessment: <affected cases after changes; retain original tested identities for historical evidence>

## Device handoff
| Item | Final verified state |
| --- | --- |
| Installed test build | <package or app, version, source SHA, artifact identity; or "not needed: reason"> |
| Selected keyboard or app | <selected package or app; distinguish it from the test build, or "not needed"> |
| Post-merge refresh | <not merged; completed with fetched source SHA and launch result; blocked with reason and last verified build; or not needed with reason> |

After merge, post the refresh result as a PR comment and in the owner-facing report. Leave this pre-merge evidence intact.

## Screenshots
<When Step 6 tested a visible flow or UI screen, fill in `### Happy-flow video` and the validated-screen HTML table below. When no visible flow or UI screen was tested, delete `### Happy-flow video` and the table, and write "none: <reason>". Never write personal data, secrets, or machine-specific local OS-username paths (`/Users/...`, `/home/...`, `C:\Users\...`) here.>

### Happy-flow video
<Required for each unwaived visible-flow device test or UI test (features and bug fixes). If only a static single-screen UI check ran and no unwaived visible flow ran, delete `### Happy-flow video` (or write `waived (<raw status>): <reason>` for an owner-waived flow or video check; never leave `<asset-id>` in the body). After multi-frame privacy inspection, upload with `github-pr-media` (`--attach <video>` without `#alt`, or manual asset upload with `video/mp4`) and place the bare `https://github.com/user-attachments/assets/...` URL alone on its own paragraph line below (moving any URL appended by `--attach`) so GitHub renders a video player. Never wrap a video URL in `![...](...)` or `<img>`. When not uploaded (personal data/secret, uninspectable frames, the `github-pr-media` upload skill is unavailable on your coding host, or upload error), write `<filename> (<scenario>) — not uploaded: <exact reason>` without personal data, secrets, or machine-specific local OS-username paths, and give the local file path in the Step-8 chat report.>

**<scenario>:** <what the complete happy flow proves>

https://github.com/user-attachments/assets/<asset-id>

<For validated static screens: 4 cells per row in this HTML table so screenshots do not render at full width. If no screenshot was uploaded (including video-only flow fixes or when `github-pr-media` is unavailable), delete the empty table and list any unuploaded screenshot with its reason.>
<table>
<tr>
<td align="center" valign="top"><img src="<URL from github-pr-media>" width="180" alt="<scenario>: <what the screen shows>"><br><sub><b><scenario></b> <caption></sub></td>
</tr>
</table>

## Flow docs
- `docs/flows/<flow>.md`: <what changed> (or "none: <reason>")

## Review
### Design review (optional)
<Write "none: not selected" when unused. Otherwise, link the design and report.
Record the trigger, design snapshot, reviewer, source evidence, findings disposition, recheck scope, and coverage limits.
Record elapsed review time and host-provided usage, or "unavailable". This does not replace the independent PR review below.>

### Independent agent review
| Item | Evidence |
| --- | --- |
| Reviewer | <`single (<agent>)` or `panel (<roles> -> skeptic-judge)` (append `; dispatch: sequential` on single-subagent hosts); never the implementer or GitHub Copilot reviewer> |
| Budget mode | <`off`, `off (task-switch)`, `on (agents-profile)`, or `on (task-switch)`> |
| Reviewed commit | <SHA or exact `WORKTREE:<sha256>` snapshot and its committed content> |
| Scope | <complete PR diff and interactions (`single` or `panel` roles); or existing coverage plus focused review> |
| Verdict | <findings addressed, unresolved findings, or unavailable; not a test result> |
| Changes after review | <changes and their focused `single` review evidence; harmless edits; or none> |
| Exemption | <none; or `exempt` harmless spelling/formatting edits and why they cannot affect behavior, safety, or validation> |

### GitHub Copilot review
<Head commit, result, and any availability limitation (for example "none configured on repository: no copilot-pull-request-reviewer check-run within 2 minutes"). Check the repository's automatic review on GitHub regardless of your local coding host. This does not replace independent agent review.>

- Fixed findings: <list, or "none">
- Findings that are not fixed: <each with the reason, or "none">
- Not reviewed: <each task or branch whose review subagent failed 2 times, or "none">

If independent review remains unavailable, report "open, not ready". Never treat "none" in the findings list as proof of review.

## Risks, and what the owner must check
- <a risk, or a check that only a person can do>

## Absence handoff (when used)
<Otherwise write "none: not activated". Link this task's saved absence record; do not include secrets or private account data.
Record activation and current mode, approved scope, agent decisions pending owner review, reasons, evidence, affected files, risks, and reversal steps.
List blocked steps, their actual dependents, exact approvals needed, and any required check that remains incomplete.
The owner returning does not approve these decisions or clear blockers. An open PR may still be not ready.>

## Test tool feedback
<For a device test or another test tool run: each gap of the test tool, each step that needed a workaround (for example raw adb instead of the test tool) and why, and each unreliable step. Start each line with one label: `gap`, `workaround`, or `unreliable`. If the run had none of these, write "none: no finding". If no test tool ran, write "none: <reason>".>
- <gap | workaround | unreliable>: <tool>: <what, and why> (<scenario>)

## Dev-loop feedback
- Slowed me: <what, or "none">
- Missing or wrong rule: <which, or "none">
- Change in the setup: <what, or "none">
