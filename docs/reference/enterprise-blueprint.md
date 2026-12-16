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
  options: {
    op: { type: "string" },
    repo: { type: "string" },
    pr: { type: "string" },
    limit: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    cutoff: { type: "string" },
  },
  strict: false,
});
const run = (bin, args, env = process.env) =>
  JSON.parse(execFileSync(bin, args, { env, shell: false, timeout: 30_000, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));

if (values.op === "merged-prs") {
  // Option A — GitLab CLI (`glab`) with multi-page lookback and explicit truncation flag:
  const maxPages = Math.max(1, Number(values.limit ?? "5") || 5);
  const perPage = 100;
  const cutoffMs = Date.parse(values.cutoff || values.from || "");
  const prs = [];
  let truncated = false;
  for (let page = 1; page <= maxPages; page += 1) {
    const mrs = run("glab", [
      "api",
      `projects/${encodeURIComponent(values.repo)}/merge_requests?state=merged&order_by=updated_at&sort=desc&per_page=${perPage}&page=${page}`,
    ]);
    for (const mr of mrs) {
      prs.push({
        number: mr.iid,
        title: mr.title,
        url: mr.web_url,
        createdAt: mr.created_at,
        mergedAt: mr.merged_at,
        updatedAt: mr.updated_at ?? mr.merged_at,
        mergeCommit: { oid: mr.merge_commit_sha },
        headRefOid: mr.sha,
        body: mr.description ?? "", // Include Jira keys (e.g. ACME-142) if needed downstream.
        // Fetch `/merge_requests/:iid/changes` and `/commits` for complete arrays; never emit `[]` for unfetched lists.
        filesTruncated: true,
        files: null,
        commits: null,
      });
    }
    const oldestMs = mrs.length ? Date.parse(mrs.at(-1).updated_at || mrs.at(-1).merged_at || "") : NaN;
    if (mrs.length < perPage || (Number.isFinite(cutoffMs) && Number.isFinite(oldestMs) && oldestMs < cutoffMs)) break;
    if (page === maxPages) truncated = true;
  }
  // Option B — Azure DevOps (`az repos pr list --status completed --output json`)
  // Option C — GitHub Enterprise (`run("gh", [...], { ...process.env, GH_HOST: "ghe.corp.example" })`)
  process.stdout.write(`${JSON.stringify({ prs, truncated })}\n`);
} else if (values.op === "pr-evidence") {
  // Return normalized PRs and inline review comments for `mine-pr-evidence.mjs --forge-provider`.
  process.stdout.write(`${JSON.stringify({ prs: [], prsTruncated: false, commentsByPr: {} })}\n`);
} else {
  process.stderr.write(`Unsupported --op: ${values.op}\n`);
  process.exit(2);
}
```

When `.dev-loop/pack.json` sets `"forgeProvider": ".dev-loop/forge.mjs"`, `dev-loop metrics --checkout . --repo group/service` uses `.dev-loop/forge.mjs` automatically.

---

## 3. Static HTML executive dashboard consumer

Generate a JSON metrics snapshot in CI and render it with a static HTML file. Do not convert `null` metrics into `0`; render `coverage` and `unknownBecause` as plain text so leadership sees honest data boundaries without DOM injection risks.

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
    const rawCov = m.coverageSummary?.coverage ?? (m.prsTruncated ? "partial" : m.durability?.codeSurvival?.rate != null ? "complete" : "partial");
    const cov = ["complete", "partial", "unavailable"].includes(rawCov) ? rawCov : "partial";
    const reasons = m.coverageSummary?.unknownBecause ?? [
      m.prsTruncated ? "prs_truncated" : null,
      m.durability?.codeSurvival?.status && m.durability.codeSurvival.status !== "ok" ? m.durability.codeSurvival.status : null,
      m.durableFirstPassYield?.status && m.durableFirstPassYield.status !== "ok" ? m.durableFirstPassYield.status : null,
    ].filter(Boolean);
    const windowDays = m.window?.from && m.window?.to ? Math.round((Date.parse(m.window.to) - Date.parse(m.window.from)) / 86_400_000) : null;
    const fmtRate = (r) => (typeof r === "number" ? `${(r * 100).toFixed(1)}%` : "unknown");
    const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; };

    const app = document.getElementById("app");
    app.replaceChildren();
    const summary = el("p");
    summary.append("Coverage: ", el("span", cov, `badge ${cov}`), ` | Window: ${windowDays != null ? `${windowDays} days` : "full cohort"} | Merged PRs: ${m.mergedPrCount ?? 0}`);
    app.appendChild(summary);
    if (reasons.length > 0) {
      app.appendChild(el("p", "Data limits:"));
      const ul = el("ul");
      for (const reason of reasons) ul.appendChild(el("li", reason));
      app.appendChild(ul);
    }
    const table = el("table");
    for (const [a, b, isHead] of [
      ["Metric", "Value", true],
      ["Durable first-pass yield (floor 90.0%)", fmtRate(m.durableFirstPassYield?.rate), false],
      [`${m.window?.maturityDays ?? 14}-day post-merge line survival`, fmtRate(m.durability?.codeSurvival?.rate), false],
    ]) {
      const tr = el("tr");
      tr.append(el(isHead ? "th" : "td", a), el(isHead ? "th" : "td", b));
      table.appendChild(tr);
    }
    app.appendChild(table);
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

Git receive-pack enforces atomic compare-and-swap (`CAS`) on reference updates when you pass `--force-with-lease=<refname>:<expected-oid>`. Exactly one worker wins each ref transition; every other worker receives a non-zero exit code.

**Caution:** Git `CAS` enforces atomic ownership only on `refs/dev-loop-leases/${ITEM_ID}`, not on external PR or ticket APIs. Pre-write checks of `expiresAt` and `git ls-remote origin "refs/dev-loop-leases/${ITEM_ID}"` cut wasted work, but a worker can still pause after checking and resume after another worker claims the lease. To prevent stale overwrites or duplicate PRs/comments:
- Push each attempt to an attempt-unique branch (`task/${ITEM_ID}-attempt-${ATTEMPT}`) with `--force-with-lease="refs/heads/task/${ITEM_ID}-attempt-${ATTEMPT}:${ZERO_OID}"` so a paused earlier attempt never overwrites a newer attempt's branch.
- Enforce receiver-side atomic deduplication keyed by `dev-loop-item:${ITEM_ID}` (for example, an internal gateway or write service with a unique `item_id` constraint that rejects duplicate PR/comment creation and validates the active lease token). Client-side query-before-create only reduces duplicates because two attempts can query concurrently, and a merge gate only blocks merging a stale attempt's PR rather than preventing duplicate creation.

1. **Acquire a fresh lease (`expected-oid = 0000...0000`):**
   Write a JSON lease commit (`state: "active"`, `worker`, `item`, `attempt`, `expiresAt`) on an empty tree and push it to `refs/dev-loop-leases/<item-id>` expecting the zero OID:

   ```bash
   ZERO_OID=0000000000000000000000000000000000000000
   ATTEMPT=1
   LEASE_TREE=$(git mktree </dev/null)
   EXPIRES_AT=$(( $(date +%s) + 900 ))
   LEASE_COMMIT=$(printf '{"state":"active","worker":"%s","item":"%s","attempt":%d,"expiresAt":%d}\n' "$WORKER_ID" "$ITEM_ID" "$ATTEMPT" "$EXPIRES_AT" | git commit-tree "$LEASE_TREE")
   git push --force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${ZERO_OID}" origin "${LEASE_COMMIT}:refs/dev-loop-leases/${ITEM_ID}"
   ```

2. **Execute inside an isolated worktree on an attempt-unique branch:**
   If `git push` exits `0`, create a dedicated worktree (`git worktree add ../wt-${ITEM_ID}-${ATTEMPT} -b task/${ITEM_ID}-attempt-${ATTEMPT} origin/main`) so workers never share a working tree, index, or remote task branch.
3. **Renew the heartbeat and verify ownership before side effects:**
   Every `300` seconds, create a child commit `NEW_COMMIT` with an updated `expiresAt` and renew with `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${LEASE_COMMIT}"`. Update `LEASE_COMMIT=$NEW_COMMIT` only when the push succeeds; abort local work immediately if renewal fails or `$(date +%s) >= EXPIRES_AT`.
4. **Mark completed work with a terminal `CAS` transition:**
   After opening the PR or finishing the item, push a child commit with `{"state":"completed",...}` using `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${LEASE_COMMIT}"`. Do not delete active refs blindly; if you prune aged `"completed"` refs later, verify the ticket or PR is closed first and delete with `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${COMPLETED_OID}" origin ":refs/dev-loop-leases/${ITEM_ID}"`.
5. **Reclaim only expired `"active"` leases:**
   A scavenger worker fetches `refs/dev-loop-leases/*`, parses the commit JSON, ignores `"state":"completed"` and `"state":"blocked"` terminal refs, and claims an expired `"state":"active"` ref only by passing `--force-with-lease="refs/dev-loop-leases/${ITEM_ID}:${STALE_OID}"`. If two scavengers race, Git rejects the loser atomically.
6. **Circuit-breaker handoff after `3` failed attempts:**
   Increment `attempt` in the lease JSON on each retry. When `attempt > 3` (`Core Rule 14`), push a terminal `{"state":"blocked",...}` commit to `refs/dev-loop-leases/${ITEM_ID}`, post the diagnostic evidence on the ticket, and require human triage before resetting the lease ref.

## Conclusion

These four patterns keep core `dev-loop` small while giving company adopters compliance checklists, non-GitHub forge metrics, honest static dashboards, and atomic fleet coordination. Start with `.dev-loop/pack.json` and `dev-loop pack lock` in one repository before rolling out a custom forge script or a worker fleet. The main risk is executing untrusted pack scripts without lock verification; always pass `--require-lock` in CI so tampered manifests or scripts fail closed.
