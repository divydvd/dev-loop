# Project review checklist

<!-- Maximum 25 active rules. Each rule checks one observable defect tied to trigger paths or tokens. -->
<!-- Illustrative example (do not copy into Active rules): | R-001 | concurrency-state | `src/sync/**`, `CoroutineScope` | Verify child cancellation does not swallow `CancellationException` before state reset. | no | 2026-11-01 | 2 | 1 | 0 | #142, #149 | -->

## Active rules
| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Rebutted false positives | Source PRs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

## Retired or automated rules
| Rule ID | Retired date | Reason (`automated in <path>`, `0 catches in 4 active weeks`, or `low precision (<30% after >= 3 rebuttals in 4 active weeks)`) |
| --- | --- | --- |
