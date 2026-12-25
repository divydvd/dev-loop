# <Flow name>

Last verified: <YYYY-MM-DD>.

## Purpose
<What the user sees, and why the flow exists. 2–3 sentences.>

## Entry points
- <a user action or a system event> → `<file>` `<function>`

## Sequence
1. <step> (`<file>`)
2. <step> (`<file>`)

## State diagram (multi-state flows)
<!-- Include when 3+ user-visible states or 2+ interacting async actors have states or guards that drive pitfalls (<= 500 states; name states after what the user or caller observes, not private helper methods). Omit on linear flows. -->
```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Pending: user submits
  Pending --> Ready: check succeeds
  Pending --> Error/Offline: network or guard fails
  Error/Offline --> Pending: retry/backoff
```

## Key files
| File | Role |
| --- | --- |
| `<path>` | <what it does in this flow> |

## Invariants
- <a fact that must stay true> Why: <reason>.

## Tests
- Unit: `<test class or command>`
- Device: <scenario>

## Pitfalls
- **<symptom>.** Cause: <cause>. Rule: <what to do>. (Found in #<PR>)

## Related flows
- [<flow>](<flow>.md)
