# User-POV feature map

<!-- Template for `<project-repo>/docs/testing/feature-map.md`.
     Load this file only when planning or verifying UI or user-visible flows (never at session startup; +0 startup bytes).
     Keep permanent regression selection rules in `docs/testing/regression-matrix.md` and commands in `AGENTS.md`. -->

Map each user-visible feature from the user's point of view so every agent exercises stable semantic selectors, required UI states, and deterministic CLI commands instead of fragile ad-hoc steps.

## Selector and proof rules
- **Use stable semantic selectors:** Prefer `testTag`, `accessibilityIdentifier`, `accessibilityLabel`, `contentDescription`, or ARIA `role` + accessible name. Test-only IDs (`testTag`, `accessibilityIdentifier`) do not replace an accessible label on interactive controls.
- **Forbid brittle locators:** Do not use brittle CSS class chains (such as `.row > div.btn-primary`), `Nth-child` indices, or raw screen coordinates (`x, y` taps). If a platform surface exposes no semantic hook yet, add the hook in the same PR when in scope, or record a temporary `Test tool feedback` gap with its exact blocker and follow-up.
- **Exercise real states with synthetic data:** Cover `empty`, `loading`, `happy path`, `error/offline`, `permission/incognito/locked` boundaries, and `undo/cancel` where applicable. Never read or upload personal data or secrets.
- **Preserve Step-6 proof:** Require observable state assertions plus validated-screen screenshots and at least one complete `happy-flow video` recorded once at final Step-6 `HEAD` outside the repo (`references/testing.md`).

## Feature map table

| Feature ID & User goal | Entry path (user POV) | Stable selectors | States to exercise | Verification CLI command | Required proof | Known gotchas |
| --- | --- | --- | --- | --- | --- | --- |
| `<FM-01>: <plain user outcome; link regression-matrix.md case IDs such as CORE-01 and docs/flows/<flow>.md when present>` | `<exact launch surface and user navigation steps>` | `<testTag / accessibilityIdentifier / accessibilityLabel / contentDescription / ARIA role + accessible name; no CSS class chains, Nth-child, or coordinates>` | `<empty, loading, happy path, error/offline, permission/incognito/locked boundary, undo/cancel>` | `<verify-cli> drive <FM-01>` | `<state assertion + validated screenshots + Step-6 HEAD happy-flow video outside repo>` | `<keyboard focus theft, IME visibility, auth boundary, animations, or "none">` |

## Feature details (add when table cells need exact payloads or assertions)

### `<FM-01>: <User goal>`
- **Feature ID & User goal:** `<plain user outcome>` — Regression IDs: `<CORE-01, AREA-02>` (`docs/testing/regression-matrix.md`); Flow doc: `<docs/flows/<flow>.md or "none">`.
- **Entry path (user POV):** `<1. Open surface -> 2. Activate control -> 3. Complete user action>`.
- **Stable selectors:** `<exact testTag, accessibilityIdentifier, accessibilityLabel, contentDescription, or ARIA role + name; record any temporary Test tool feedback gap>`.
- **States to exercise:** `empty`, `loading`, `happy path`, `error/offline`, `permission/incognito/locked` boundary, `undo/cancel`.
- **Verification CLI command:** `(<verify-cli> doctor || exit $?; rc=0; cleaned=0; finish() { [ "$cleaned" -eq 1 ] && return; cleaned=1; trap '' INT TERM; <verify-cli> evidence || { ec=$?; [ "$rc" -eq 0 ] && rc=$ec; true; }; <verify-cli> cleanup || { ec=$?; [ "$rc" -eq 0 ] && rc=$ec; true; }; }; trap 'finish; exit "$rc"' EXIT; trap 'rc=143; finish; exit "$rc"' TERM; trap 'rc=130; finish; exit "$rc"' INT; { <verify-cli> launch && <verify-cli> drive <FM-01>; } || rc=$?)`
- **Required proof:** `<structured state/log assertion + screenshots + complete Step-6 HEAD happy-flow video saved outside the repo>`.
- **Known gotchas:** `<keyboard focus theft, IME visibility, auth boundary, or platform timing rules>`.
