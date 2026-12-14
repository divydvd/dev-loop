# Work Extensibility and Enterprise Blueprint

## Abstract

Teams that use `dev-loop` at work need custom compliance checks, internal issue trackers, and private git hosts. Adding company-specific integrations to core `dev-loop` bloats the startup context for every user. This blueprint shows how to attach a repo-local pack manifest, a custom forge adapter, an honest static dashboard, and an atomic multi-worker queue. Teams get enterprise controls with zero external npm dependencies and zero extra bytes in the core rule.

## Key terms

- **Work extensibility pack (`.dev-loop/pack.json`):** An optional JSON manifest in a project repository that declares bindings, custom review roles, a forge adapter, and deterministic validators.
- **Pack lockfile (`.dev-loop/pack.lock.json`):** A JSON file that pins `SHA-256` digests for `.dev-loop/pack.json` and each referenced repo-local checklist or script.
- **Forge provider:** A local executable or Node.js script that returns pull request and evidence JSON from GitHub Enterprise, GitLab, Azure DevOps, or an internal API.
- **Compare-and-swap (`CAS`):** An atomic update that succeeds only when the remote state still matches the expected object ID (`OID`).

---

## 1. Quickstart: `.dev-loop/pack.json` and `.dev-loop/pack.lock.json`

Use a work extensibility pack to add company checklists, design-token checks, and internal scripts without editing `dev-loop` skills.

### Step-by-step setup

**Caution:** Put only repo-relative paths inside `.dev-loop/pack.json`. The loader rejects `..` segments, absolute paths, and symbolic links that leave the repository root.

1. Run `npx github:divydvd/dev-loop pack init` from your repository root to create `.dev-loop/pack.json` and `.dev-loop/pack.lock.json`.
2. Add your specialist checklists under `.dev-loop/checklists/` (for example, `.dev-loop/checklists/hipaa.md` and `.dev-loop/checklists/design-system.md`).
3. Edit `.dev-loop/pack.json` to declare your bindings, custom `specialistRoles`, and `validators`:

```json
{
  "schemaVersion": 1,
  "packId": "acme-work-pack",
  "version": "1.0.0",
  "description": "Company compliance, design-token, and forge rules",
  "bindings": {
    "issueTracker": "jira:ACME",
    "designTokens": "packages/ui/tokens.json",
    "deployRunbook": "docs/ops/deploy.md"
  },
  "forgeProvider": ".dev-loop/forge.mjs",
  "specialistRoles": [
    {
      "id": "hipaa-audit",
      "focus": "Check PHI minimization, consent checks, and audit log redaction.",
      "triggerPaths": ["src/patient/**", "src/clinical/**"],
      "triggerTokens": ["phiRecord", "patientId"],
      "checklistPath": ".dev-loop/checklists/hipaa.md"
    },
    {
      "id": "design-system",
      "focus": "Verify semantic token usage, spacing scale, and contrast tokens.",
      "triggerPaths": ["src/ui/**", "packages/ui/**"],
      "checklistPath": ".dev-loop/checklists/design-system.md"
    }
  ],
  "validators": [
    {
      "id": "ui-tokens",
      "kind": "design-token-literals",
      "mode": "strict",
      "includePaths": ["src/ui/**"],
      "excludePaths": ["src/ui/legacy/**"]
    },
    {
      "id": "api-schema-check",
      "kind": "command",
      "mode": "strict",
      "argv": ["node", ".dev-loop/check-openapi.mjs"]
    }
  ]
}
```

4. Run `npx github:divydvd/dev-loop pack lock` after every intentional edit to `.dev-loop/pack.json` or its referenced files.
5. Run `npx github:divydvd/dev-loop pack validate --require-lock` in CI to verify the schema and all `SHA-256` digests.
6. Run `npx github:divydvd/dev-loop pack run-validators --base origin/main --require-lock` in CI to block unapproved raw hex colors (`#RRGGBB`), raw `px` literals, or failing custom checks.

### How custom review routing works

- On an initial standard-mode diff, any matched custom role escalates `prepare-review-panel.mjs` to `panel` with `skeptic-judge`.
- Built-in roles fill slots first (`4` specialists maximum in standard mode, `2` in Budget mode). Remaining slots create `<role-id>-packet.md`, and overflow custom roles fold into `arch-correctness-packet.md`.
- During `--follow-up` (`<= 120` production lines) or Budget `single` (`<= 400` non-risky production lines), matched custom checklists fold into `single-reviewer-packet.md`.
- Any `bindings` key that matches a secret name (`*Token`, `*Secret`, `*Password`, `*ApiKey`) or secret value pattern is replaced with `[REDACTED]` before packet rendering.
- In `design-token-literals` validators, an added line with an external tracker reference (`https://...`, `b/12345`, `FB12345`, `rdar://12345`, `Issue #123`, or `RFC 123`) downgrades from `blocking` to `advisory` so documented workarounds remain auditable.

---

## 2. Non-GitHub `--forge-provider` adapter template

`dev-loop metrics` calls `gh` by default. For GitLab, Azure DevOps, GitHub Enterprise, or Jira-enriched pull requests, point `"forgeProvider"` in `.dev-loop/pack.json` (or `--forge-provider <path>`) to an executable script.

**Warning:** Always execute CLI tools with `execFileSync` and `shell: false`. Never interpolate branch names or repository strings into a shell command.

Save the template below as `.dev-loop/forge.mjs` and lock it with `dev-loop pack lock`:

```js
#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { op: { type: "string" }, repo: { type: "string" }, pr: { type: "string" }, limit: { type: "string" } },
});
const run = (bin, args, env = process.env) =>
  JSON.parse(execFileSync(bin, args, { env, shell: false, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));

if (values.op === "merged-prs") {
  // Option A — GitLab CLI (`glab`):
  const mrs = run("glab", ["api", `projects/${encodeURIComponent(values.repo)}/merge_requests?state=merged&per_page=${values.limit ?? "100"}`]);
  const prs = mrs.map((mr) => ({
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    createdAt: mr.created_at,
    mergedAt: mr.merged_at,
    mergeCommit: { oid: mr.merge_commit_sha },
    headRefOid: mr.sha,
    body: mr.description ?? "", // Include Jira keys (e.g. ACME-142) if needed downstream.
    additions: 0,
    deletions: 0,
    changedFiles: Number(mr.changes_count) || 0,
    commits: { totalCount: 1 },
    reviews: [],
  }));
  // Option B — Azure DevOps (`az repos pr list --status completed --output json`)
  // Option C — GitHub Enterprise (`run("gh", [...], { ...process.env, GH_HOST: "ghe.corp.example" })`)
  process.stdout.write(`${JSON.stringify({ prs })}\n`);
} else if (values.op === "pr-evidence") {
  // Return commit parents and normalized check-runs for PR `values.pr`.
  process.stdout.write(`${JSON.stringify({ commits: [], checkRuns: [] })}\n`);
} else {
  process.stderr.write(`Unsupported --op: ${values.op}\n`);
  process.exit(2);
}
```

When `.dev-loop/pack.json` sets `"forgeProvider": ".dev-loop/forge.mjs"`, `dev-loop metrics --checkout . --repo group/service` uses `.dev-loop/forge.mjs` automatically.

---

## 3. Static HTML executive dashboard consumer

Generate a JSON metrics snapshot in CI and render it with a static HTML file. Do not convert `null` metrics into `0`; render `coverage` and `unknownBecause` directly so leadership sees honest data boundaries.

1. Run `npx github:divydvd/dev-loop metrics --checkout . --repo <owner/repo> --days 30 --format json > metrics.json` in your scheduled CI job.
2. Serve `metrics.html` beside `metrics.json` on GitHub Pages, GitLab Pages, or an internal static bucket:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>dev-loop Engineering Telemetry</title>
  <style>
    body { font: 15px/1.5 system-ui, sans-serif; max-width: 880px; margin: 2rem auto; padding: 0 1rem; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-weight: 600; font-size: 12px; }
    .complete { background: #dafbe1; color: #116329; }
    .partial { background: #fff8c5; color: #7d4e00; }
    .unavailable { background: #ffebe9; color: #a40e26; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
    th, td { border-bottom: 1px solid #d0d7de; text-align: left; padding: 8px; }
  </style>
</head>
<body>
  <h1>dev-loop Metrics</h1>
  <div id="app">Loading metrics.json...</div>
  <script type="module">
    const res = await fetch("./metrics.json");
    const m = await res.json();
    const cov = m.dataQuality?.coverage ?? (m.survival14d?.eligiblePrs ? "complete" : "partial");
    const reasons = (m.dataQuality?.unknownBecause ?? []).map((r) => `<li>${r}</li>`).join("");
    const fmt = (v, unit = "%") => (typeof v === "number" ? `${v.toFixed(1)}${unit}` : "unknown");
    document.getElementById("app").innerHTML = `
      <p>Coverage: <span class="badge ${cov}">${cov}</span> | Window: ${m.windowDays ?? 30} days | Merged PRs: ${m.mergedPrCount ?? 0}</p>
      ${reasons ? `<p><strong>Data limits:</strong></p><ul>${reasons}</ul>` : ""}
      <table>
        <tr><th>Metric</th><th>Value</th></tr>
        <tr><td>Durable first-pass yield (floor 90.0%)</td><td>${fmt(m.durableFirstPassYieldPct ?? m.firstPassYieldPct)}</td></tr>
        <tr><td>14-day post-merge line survival</td><td>${fmt(m.survival14d?.survivalPct)}</td></tr>
      </table>`;
  </script>
</body>
</html>
```

---

## 4. Race-free multi-worker queue for company forks (Atomic Git Ref `CAS`)

Teams that run unattended worker fleets in a company fork need an atomic claim protocol so two workers never implement the same ticket at the same time.

### Why issue-comment locks fail

Do not use GitHub REST `PATCH /repos/{owner}/{repo}/issues/{number}` or issue comments as a distributed mutex. GitHub REST `PATCH` requests do not enforce `If-Match` `ETag` preconditions on writes; concurrent updates use last-write-wins semantics, so two workers both believe they hold the lock.

### Atomic Git reference `CAS` protocol

Git receive-pack enforces atomic compare-and-swap (`CAS`) on reference updates when you pass `--force-with-lease=<refname>:<expected-oid>`. Exactly one worker wins each transition; every other worker receives a non-zero exit code.

1. **Acquire a fresh lease (`expected-oid = 0000...0000`):**
   Write a JSON lease commit on a detached tree (`workerId`, `itemId`, `acquiredAt`, `expiresAt`, `attempt`) and push it to `refs/dev-loop-leases/<item-id>` expecting the zero OID:

   ```bash
   ZERO_OID=0000000000000000000000000000000000000000
   LEASE_TREE=$(git mktree </dev/null)
   LEASE_COMMIT=$(printf '{"worker":"%s","item":"%s","attempt":1,"ttlSec":900}\n' "$WORKER_ID" "$ITEM_ID" | git commit-tree "$LEASE_TREE")
   git push --force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${ZERO_OID}" origin "${LEASE_COMMIT}:refs/dev-loop-leases/${ITEM_ID}"
   ```

2. **Execute inside an isolated worktree:**
   If `git push` exits `0`, create a dedicated worktree (`git worktree add ../wt-${ITEM_ID} -b task/${ITEM_ID} origin/main`) so workers never share a working tree or index.
3. **Renew the heartbeat with `CAS`:**
   Every `300` seconds, create a child commit `NEW_COMMIT` from `LEASE_COMMIT` and renew with `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${LEASE_COMMIT}"`. Update `LEASE_COMMIT=$NEW_COMMIT` only when the push succeeds; abort local work immediately if renewal fails.
4. **Reclaim expired leases safely:**
   A scavenger worker fetches `refs/dev-loop-leases/*`, reads the commit timestamp and `ttlSec`, and claims an expired ref only by passing `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${STALE_OID}"`. If two scavengers race, Git rejects the loser atomically.
5. **Circuit-breaker handoff after `3` failed attempts:**
   Increment `attempt` in the lease JSON on each retry. When `attempt > 3` (`Core Rule 14`), push a terminal `"state":"blocked"` commit to `refs/dev-loop-leases/${ITEM_ID}`, post the diagnostic evidence on the ticket, and require human triage before deleting the lease ref.

## Conclusion

These four patterns keep core `dev-loop` small while giving company adopters compliance checklists, non-GitHub forge metrics, honest static dashboards, and atomic fleet coordination. Start with `.dev-loop/pack.json` and `dev-loop pack lock` in one repository before rolling out a custom forge script or a worker fleet. The main risk is executing untrusted pack scripts without lock verification; always pass `--require-lock` in CI so tampered manifests or scripts fail closed.
