import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { runDevLoopCli } from "./dev-loop-cli.mjs";

function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_"))
  );
}

function makePackRepo(t) {
  const rawRoot = mkdtempSync(join(tmpdir(), "dev-loop-cli-pack-"));
  t.after(() => rmSync(rawRoot, { recursive: true, force: true }));
  const root = realpathSync(rawRoot);
  execFileSync("git", ["init", "-b", "main"], { cwd: root, env: cleanEnv(), stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root, env: cleanEnv() });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root, env: cleanEnv() });
  writeFileSync(join(root, "README.md"), "# Demo\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: root, env: cleanEnv() });
  execFileSync("git", ["commit", "-m", "init"], { cwd: root, env: cleanEnv() });
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, env: cleanEnv(), encoding: "utf8" }).trim();
  return { root, baseSha };
}

function writeFile(root, relPath, content, executable = false) {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  if (executable) chmodSync(full, 0o755);
  return full;
}

test("M3-T5: dev-loop pack subcommands work end-to-end and dev-loop metrics auto-wires pack.forgeProvider", (t) => {
  const { root, baseSha } = makePackRepo(t);

  // Unknown subcommand lists init, metrics, and pack
  const errLines = [];
  assert.equal(runDevLoopCli(["bogus"], { stderr: (s) => errLines.push(s) }), 1);
  assert.match(errLines.join("\n"), /pack/);

  // 1. dev-loop pack init + validate --dir
  const initOut = [];
  assert.equal(runDevLoopCli(["pack", "init", "--dir", root, "--json"], { stdout: (s) => initOut.push(s) }), 0);
  const initJson = JSON.parse(initOut.join("\n"));
  assert.equal(initJson.status, "initialized");

  // Configure forgeProvider + design-token-literals validator and re-lock via dev-loop pack lock
  const forgeAbs = writeFile(
    root,
    ".dev-loop/forge.mjs",
    `#!/usr/bin/env node
const payload = {
  truncated: false,
  prs: [
    {
      number: 42,
      title: "feat: internal portal route",
      url: "https://gitlab.corp.example/corp/service/-/merge_requests/42",
      body: "Summary",
      createdAt: "2026-12-10T10:00:00Z",
      mergedAt: "2026-12-10T12:00:00Z",
      updatedAt: "2026-12-10T12:00:00Z",
      headRefOid: "${baseSha}",
      mergeCommit: { oid: "${baseSha}" },
      filesTruncated: false,
      files: [{ path: "src/app.ts", additions: 12, deletions: 2 }],
      commits: [{ committedDate: "2026-12-10T09:50:00Z" }]
    }
  ]
};
process.stdout.write(JSON.stringify(payload));
`,
    true
  );

  writeFile(
    root,
    ".dev-loop/pack.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "corp-pack",
        version: "1.0.0",
        forgeProvider: ".dev-loop/forge.mjs",
        validators: [
          {
            id: "ui-tokens",
            kind: "design-token-literals",
            mode: "shadow",
            includePaths: ["src/ui/**"],
          },
        ],
      },
      null,
      2
    )
  );

  assert.equal(runDevLoopCli(["pack", "lock", "--dir", root], { stdout: () => {} }), 0);

  const valOut = [];
  assert.equal(runDevLoopCli(["pack", "validate", "--dir", root, "--require-lock", "--json"], { stdout: (s) => valOut.push(s) }), 0);
  assert.deepEqual(JSON.parse(valOut.join("\n")), {
    present: true,
    packId: "corp-pack",
    version: "1.0.0",
    lockVerified: true,
  });

  // 2. dev-loop pack run-validators
  writeFile(root, "src/ui/Card.tsx", "export const Card = () => <div style={{ color: '#ff0055' }} />;\n");
  const rvShadow = [];
  assert.equal(
    runDevLoopCli(["pack", "run-validators", "--dir", root, "--base", baseSha, "--json"], { stdout: (s) => rvShadow.push(s) }),
    0
  );
  assert.equal(JSON.parse(rvShadow.join("\n")).findingsCount, 1);

  assert.equal(
    runDevLoopCli(["pack", "run-validators", "--dir", root, "--base", baseSha, "--strict", "--json"], { stdout: () => {} }),
    1
  );

  // 3. dev-loop metrics forwards --forge-provider to injected metricsRunner unless --forge-provider or --prs-file is explicit
  const capturedArgs = [];
  assert.equal(
    runDevLoopCli(["metrics", "--checkout", root, "--repo", "corp/service"], {
      metricsRunner: (args) => {
        capturedArgs.push(args);
        return 0;
      },
    }),
    0
  );
  assert.deepEqual(capturedArgs[0], [
    "--checkout",
    root,
    "--repo",
    "corp/service",
    "--forge-provider",
    forgeAbs,
  ]);

  // Explicit --prs-file or --forge-provider is never overridden
  capturedArgs.length = 0;
  runDevLoopCli(["metrics", "--checkout", root, "--prs-file", "custom.json"], {
    metricsRunner: (args) => (capturedArgs.push(args), 0),
  });
  assert.equal(capturedArgs[0].includes("--forge-provider"), false);

  capturedArgs.length = 0;
  runDevLoopCli(["metrics", "--checkout", root, "--forge-provider", "/custom/fp.mjs"], {
    metricsRunner: (args) => (capturedArgs.push(args), 0),
  });
  assert.deepEqual(capturedArgs[0], ["--checkout", root, "--forge-provider", "/custom/fp.mjs"]);

  // 4. End-to-end standalone run against real runMetricsCli consumes .dev-loop/forge.mjs without gh
  const metricsOut = [];
  const metricsErr = [];
  const emptyDir = join(root, ".empty-copilot");
  mkdirSync(emptyDir, { recursive: true });
  const exit = runDevLoopCli(
    [
      "metrics",
      "--checkout",
      root,
      "--repo",
      "corp/service",
      "--ledger-dir",
      emptyDir,
      "--sessions-dir",
      emptyDir,
      "--format",
      "json",
    ],
    { stdout: (s) => metricsOut.push(s), stderr: (s) => metricsErr.push(s) }
  );
  assert.equal(exit, 0, metricsErr.join("\n"));
  const report = JSON.parse(metricsOut.join("\n"));
  assert.equal(report.mergedPrCount, 1);
  assert.equal(report.repo, "corp/service");
});

test("M3-SJ: standalone forgeProvider window args/truncation/error guards and enterprise-blueprint.md executable contracts", (t) => {
  const { root } = makePackRepo(t);
  const emptyDir = join(root, ".empty-copilot");
  mkdirSync(emptyDir, { recursive: true });

  // SJ-05, SJ-06, SJ-08: capture standalone provider args (--from, --to, --cutoff) and fail closed on truncated/invalid/exit-nonzero
  writeFile(
    root,
    ".dev-loop/pack.json",
    JSON.stringify({ schemaVersion: 1, packId: "sj-cli", version: "1.0.0", forgeProvider: ".dev-loop/forge.mjs" }, null, 2)
  );
  const argsCapturePath = join(root, "captured-forge-args.json");
  writeFile(
    root,
    ".dev-loop/forge.mjs",
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(argsCapturePath)}, JSON.stringify(process.argv.slice(2)));
const mode = process.env.SJ_FORGE_MODE || "ok";
if (mode === "truncated") process.stdout.write(JSON.stringify({ prs: [], truncated: true }));
else if (mode === "bad-shape") process.stdout.write(JSON.stringify({ ok: true }));
else if (mode === "bad-json") process.stdout.write("{not-json");
else if (mode === "exit-fail") { process.stderr.write("forge boom\\n"); process.exit(2); }
else process.stdout.write(JSON.stringify({ prs: [], truncated: false }));
`,
    true
  );

  // Window args forwarded cleanly in standalone fallback
  const okOut = [], okErr = [];
  assert.equal(
    runDevLoopCli(
      ["metrics", "--checkout", root, "--repo", "corp/svc", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
      { stdout: (s) => okOut.push(s), stderr: (s) => okErr.push(s) }
    ),
    0,
    okErr.join("\n")
  );
  const seenForgeArgs = JSON.parse(readFileSync(argsCapturePath, "utf8"));
  assert.ok(seenForgeArgs.includes("--from"), `expected --from in ${JSON.stringify(seenForgeArgs)}`);
  assert.ok(seenForgeArgs.includes("--to"), `expected --to in ${JSON.stringify(seenForgeArgs)}`);
  assert.ok(seenForgeArgs.includes("--cutoff"), `expected --cutoff in ${JSON.stringify(seenForgeArgs)}`);

  // Truncated propagates M1 coverageSummary=unavailable (exit 0); invalid shape / bad JSON / non-zero exit return controlled exit 1 with redacted stderr
  const origMode = process.env.SJ_FORGE_MODE;
  t.after(() => {
    if (origMode === undefined) delete process.env.SJ_FORGE_MODE;
    else process.env.SJ_FORGE_MODE = origMode;
  });
  process.env.SJ_FORGE_MODE = "truncated";
  const truncOut = [], truncErr = [];
  assert.equal(
    runDevLoopCli(
      ["metrics", "--checkout", root, "--repo", "corp/svc", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
      { stdout: (s) => truncOut.push(s), stderr: (s) => truncErr.push(s) }
    ),
    0,
    truncErr.join("\n")
  );
  const truncReport = JSON.parse(truncOut.join("\n"));
  assert.equal(truncReport.prsTruncated, true);
  assert.equal(truncReport.coverageSummary?.coverage, "unavailable");

  for (const mode of ["bad-shape", "bad-json", "exit-fail"]) {
    process.env.SJ_FORGE_MODE = mode;
    const errs = [];
    const code = runDevLoopCli(
      ["metrics", "--checkout", root, "--repo", "corp/svc", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
      { stdout: () => {}, stderr: (s) => errs.push(s) }
    );
    assert.equal(code, 1, `expected exit 1 for mode=${mode}`);
    assert.match(errs.join("\n"), /dev-loop metrics error:/);
  }
  delete process.env.SJ_FORGE_MODE;

  // Poisoned NODE_OPTIONS must be stripped before spawning repo-local pack.forgeProvider
  const origNodeOpts = process.env.NODE_OPTIONS;
  t.after(() => {
    if (origNodeOpts === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = origNodeOpts;
  });
  process.env.NODE_OPTIONS = "--require /nonexistent/evil-preload.cjs";
  assert.equal(
    runDevLoopCli(
      ["metrics", "--checkout", root, "--repo", "corp/svc", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
      { stdout: () => {}, stderr: () => {} }
    ),
    0,
    "expected NODE_OPTIONS preload to be stripped when spawning pack.forgeProvider"
  );
  if (origNodeOpts === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = origNodeOpts;

  // SJ-06 & SJ-14: extract the actual .dev-loop/forge.mjs code fence from docs/reference/enterprise-blueprint.md and run it with --from/--to/--cutoff + multi-page glab mock
  const bpPath = resolve(dirname(new URL(import.meta.url).pathname), "../docs/reference/enterprise-blueprint.md");
  const bpText = readFileSync(bpPath, "utf8");
  const jsFence = bpText.match(/```js\n(#!\/usr\/bin\/env node[\s\S]*?)```/)?.[1];
  assert.ok(jsFence, "expected .dev-loop/forge.mjs js fence in enterprise-blueprint.md");
  const bpForge = writeFile(root, "bp-forge.mjs", jsFence, true);
  const mockBinDir = join(root, "mock-bin");
  mkdirSync(mockBinDir, { recursive: true });
  writeFile(
    mockBinDir,
    "glab",
    `#!/usr/bin/env node
const endpoint = process.argv[3] || "";
const pageMatch = endpoint.match(/[?&]page=(\\d+)/);
const page = pageMatch ? Number(pageMatch[1]) : 1;
const perPage = Number(endpoint.match(/[?&]per_page=(\\d+)/)?.[1] || 100);
const mode = process.env.MOCK_GLAB_MODE || "two-pages";
if (mode === "capped") {
  const items = Array.from({ length: perPage }, (_, i) => ({
    iid: (page - 1) * perPage + i + 1, title: "MR", web_url: "https://gitlab.example/mr/1",
    created_at: "2026-12-10T00:00:00Z", merged_at: "2026-12-10T01:00:00Z", updated_at: "2026-12-10T01:00:00Z",
    merge_commit_sha: "abc", sha: "def", description: "", changes_count: "1"
  }));
  process.stdout.write(JSON.stringify(items));
} else if (page === 1) {
  const items = Array.from({ length: perPage }, (_, i) => ({
    iid: i + 1, title: "MR", web_url: "https://gitlab.example/mr/1",
    created_at: "2026-12-10T00:00:00Z", merged_at: "2026-12-10T01:00:00Z", updated_at: "2026-12-10T01:00:00Z",
    merge_commit_sha: "abc", sha: "def", description: "", changes_count: "1"
  }));
  process.stdout.write(JSON.stringify(items));
} else {
  process.stdout.write(JSON.stringify([{
    iid: 101, title: "MR 101", web_url: "https://gitlab.example/mr/101",
    created_at: "2026-10-01T00:00:00Z", merged_at: "2026-10-01T01:00:00Z", updated_at: "2026-10-01T01:00:00Z",
    merge_commit_sha: "abc", sha: "def", description: "", changes_count: "1"
  }]));
}
`,
    true
  );
  const envWithGlab = { ...cleanEnv(), PATH: `${mockBinDir}:${process.env.PATH}` };
  const twoPageJson = JSON.parse(
    execFileSync(
      process.execPath,
      [bpForge, "--op", "merged-prs", "--repo", "group/svc", "--from", "2026-12-01T00:00:00Z", "--to", "2026-12-15T00:00:00Z", "--cutoff", "2026-11-01T00:00:00Z"],
      { env: envWithGlab, encoding: "utf8" }
    )
  );
  assert.equal(twoPageJson.prs.length, 101);
  assert.equal(twoPageJson.truncated, false);

  const cappedJson = JSON.parse(
    execFileSync(
      process.execPath,
      [bpForge, "--op", "merged-prs", "--repo", "group/svc", "--limit", "5", "--cutoff", "2026-11-01T00:00:00Z"],
      { env: { ...envWithGlab, MOCK_GLAB_MODE: "capped" }, encoding: "utf8" }
    )
  );
  assert.equal(cappedJson.truncated, true);

  // SJ-07, SJ-09, SJ-10: verify dashboard script uses DOM textContent (no innerHTML XSS) + real collect-metrics.mjs fields, and Git CAS documents completed + fencing
  const htmlFence = bpText.match(/```html\n(<!doctype html>[\s\S]*?)```/i)?.[1];
  assert.ok(htmlFence, "expected static HTML dashboard fence in enterprise-blueprint.md");
  assert.equal(htmlFence.includes("innerHTML"), false, "dashboard must not render dynamic metrics via innerHTML");
  assert.match(htmlFence, /textContent/);
  assert.match(htmlFence, /durableFirstPassYield/);
  assert.match(htmlFence, /codeSurvival/);
  assert.match(bpText, /"state"\s*:\s*"completed"/);
  assert.match(bpText, /fencing|idempotent|before side[- ]effect/i);

  // Follow-up F-1 (arch): GitLab blueprint PR output fed to collect-metrics.mjs must NOT falsely score 100% verified or 100% firstPushGreen without file/commit data
  const bpPrsPath = join(root, "bp-prs.json");
  writeFileSync(bpPrsPath, JSON.stringify(twoPageJson.prs.slice(0, 2)), "utf8");
  let collectorOut = "";
  const colCode = runDevLoopCli(
    ["metrics", "--checkout", root, "--prs-file", bpPrsPath, "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--from", "2026-12-01T00:00:00Z", "--to", "2026-12-15T00:00:00Z", "--format", "json"],
    { stdout: (line) => { collectorOut += line; }, stderr: () => {} }
  );
  assert.equal(colCode, 0);
  const colJson = JSON.parse(collectorOut);
  assert.equal(colJson.verification?.verifiedCount ?? 0, 0, "unfetched GitLab MR file lists must not masquerade as exempt_no_prod_code verified PRs");
  assert.equal(colJson.autonomy?.firstPushGreenRate ?? null, null, "unfetched GitLab MR commit lists must not masquerade as 100% first-push green");

  // Follow-up F-2 (arch): --days=7 (--flag=value form) forwards --from, --to, and --cutoff in standalone bridge
  writeFile(root, "captured-forge-args.json", "[]");
  const eqCode = runDevLoopCli(
    ["metrics", `--checkout=${root}`, "--repo=corp/svc", "--days=7", `--ledger-dir=${emptyDir}`, `--sessions-dir=${emptyDir}`, "--format=json"],
    {
      nowMs: Date.parse("2026-12-15T00:00:00.000Z"),
      stdout: () => {},
      stderr: () => {},
    }
  );
  assert.equal(eqCode, 0);
  const eqArgs = JSON.parse(readFileSync(argsCapturePath, "utf8"));
  assert.ok(eqArgs.includes("--from") && eqArgs.includes("--to") && eqArgs.includes("--cutoff"), `expected --days=7 to forward window args, got ${JSON.stringify(eqArgs)}`);

  // Follow-up F-1 (concurrency): forgeProvider ignoring SIGTERM is killed promptly via SIGKILL at forgeTimeoutMs
  writeFile(
    root,
    ".dev-loop/forge.mjs",
    `#!/usr/bin/env node
process.on("SIGTERM", () => {});
setTimeout(() => process.exit(0), 2500);
`,
    true
  );
  const t0 = Date.now();
  const hangCode = runDevLoopCli(
    ["metrics", "--checkout", root, "--repo", "corp/svc", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir],
    {
      forgeTimeoutMs: 150,
      stdout: () => {},
      stderr: () => {},
    }
  );
  assert.equal(hangCode, 1);
  assert.ok(Date.now() - t0 < 1200, "expected SIGKILL to enforce forgeProvider timeout even when child ignores SIGTERM");

  // Follow-up F-2 (concurrency): CAS worktree recipe uses attempt-unique branches rather than shared task/${ITEM_ID}
  assert.match(bpText, /task\/\$\{ITEM_ID\}-attempt-/);
  assert.doesNotMatch(bpText, /-b task\/\$\{ITEM_ID\}\s/);
});

test("M3-CCR3: repeated metrics flags (--checkout, --repo, --days, --from, --to, --maturity-days) use last-value-wins", (t) => {
  const wrong = makePackRepo(t);
  const right = makePackRepo(t);
  const emptyDir = join(right.root, ".empty-copilot");
  mkdirSync(emptyDir, { recursive: true });

  writeFile(
    wrong.root,
    ".dev-loop/pack.json",
    JSON.stringify({ schemaVersion: 1, packId: "wrong-pack", version: "1.0.0", forgeProvider: ".dev-loop/forge.mjs" }, null, 2)
  );
  writeFile(wrong.root, ".dev-loop/forge.mjs", "#!/usr/bin/env node\nprocess.stderr.write('wrong checkout used\\n');\nprocess.exit(99);\n", true);

  const argsCapturePath = join(right.root, "captured-args.json");
  const rightForgeAbs = writeFile(
    right.root,
    ".dev-loop/forge.mjs",
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(argsCapturePath)}, JSON.stringify(process.argv.slice(2)));
process.stdout.write(JSON.stringify({ prs: [], truncated: false }));
`,
    true
  );
  writeFile(
    right.root,
    ".dev-loop/pack.json",
    JSON.stringify({ schemaVersion: 1, packId: "right-pack", version: "1.0.0", forgeProvider: ".dev-loop/forge.mjs" }, null, 2)
  );

  // 1. Native metricsRunner forwarding resolves pack from LAST --checkout
  const forwarded = [];
  assert.equal(
    runDevLoopCli(
      ["metrics", `--checkout=${wrong.root}`, "--checkout", right.root, "--repo=corp/first", "--repo", "corp/second"],
      { metricsRunner: (a) => (forwarded.push(a), 0) }
    ),
    0
  );
  assert.equal(forwarded[0].at(-1), rightForgeAbs);

  // 2. Standalone fallback resolves pack, --repo, --days, and --maturity-days using last-value-wins
  const out = [], err = [];
  const exit = runDevLoopCli(
    [
      "metrics",
      "--checkout", wrong.root,
      "--checkout", right.root,
      "--repo", "corp/first",
      "--repo=corp/second",
      "--days", "30",
      "--days", "7",
      "--maturity-days", "30",
      "--maturity-days=5",
      "--ledger-dir", emptyDir,
      "--sessions-dir", emptyDir,
      "--format", "json",
    ],
    {
      nowMs: Date.parse("2026-12-15T00:00:00.000Z"),
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    }
  );
  assert.equal(exit, 0, err.join("\n"));
  const seen = JSON.parse(readFileSync(argsCapturePath, "utf8"));
  assert.equal(seen[seen.indexOf("--repo") + 1], "corp/second");
  assert.equal(seen[seen.indexOf("--from") + 1], "2026-12-08T00:00:00.000Z");
  assert.equal(seen[seen.indexOf("--cutoff") + 1], "2026-11-28T00:00:00.000Z");
  assert.equal(JSON.parse(out.join("\n")).repo, "corp/second");

  // 3. Explicit repeated --from / --to also use last-value-wins
  const outRange = [], errRange = [];
  assert.equal(
    runDevLoopCli(
      [
        "metrics",
        "--checkout", right.root,
        "--repo", "corp/second",
        "--from", "2026-11-01T00:00:00.000Z",
        "--from=2026-12-10T00:00:00.000Z",
        "--to=2026-12-11T00:00:00.000Z",
        "--to", "2026-12-14T00:00:00.000Z",
        "--ledger-dir", emptyDir,
        "--sessions-dir", emptyDir,
        "--format", "json",
      ],
      { stdout: (s) => outRange.push(s), stderr: (s) => errRange.push(s) }
    ),
    0,
    errRange.join("\n")
  );
  const seenRange = JSON.parse(readFileSync(argsCapturePath, "utf8"));
  assert.equal(seenRange[seenRange.indexOf("--from") + 1], "2026-12-10T00:00:00.000Z");
  assert.equal(seenRange[seenRange.indexOf("--to") + 1], "2026-12-14T00:00:00.000Z");
});

test("M3-MERGE-R2: pack forgeProvider redacts boundary URLs and glpat tokens and handles extreme --days without throwing", (t) => {
  const { root } = makePackRepo(t);
  mkdirSync(join(root, ".dev-loop"), { recursive: true });
  writeFileSync(
    join(root, ".dev-loop", "forge.mjs"),
    `process.stderr.write("x".repeat(366) + " https://svc:BoundaryLeakSecret99@gitlab.corp.internal/api glpat-AbCdEfGhIjKlMnOpQrSt1234\\n"); process.exit(1);\n`,
    "utf8",
  );
  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "corp-pack", version: "1.0.0", forgeProvider: ".dev-loop/forge.mjs" }, null, 2),
    "utf8",
  );
  assert.equal(runDevLoopCli(["pack", "lock", "--repo-root", root], { stdout: () => {}, stderr: () => {} }), 0);

  const err1 = [];
  assert.equal(
    runDevLoopCli(["metrics", "--checkout", root, "--repo", "corp/app", "--days", "7"], {
      stdout: () => {},
      stderr: (s) => err1.push(s),
    }),
    1,
  );
  assert.ok(!err1.join("\n").includes("Bounda"), `leaked boundary URL secret: ${err1.join("\n")}`);
  assert.ok(!err1.join("\n").includes("glpat-AbCdEfGhIjKlMnOpQrSt1234"), `leaked glpat token: ${err1.join("\n")}`);

  const err2 = [];
  assert.equal(
    runDevLoopCli(["metrics", "--checkout", root, "--repo", "corp/app", "--days", "1000000000"], {
      stdout: () => {},
      stderr: (s) => err2.push(s),
    }),
    1,
  );
  assert.match(err2.join("\n"), /dev-loop metrics error:/);
});

test("M3-CCR5-CLI: pack forgeProvider preserves NODE_EXTRA_CA_CERTS while stripping preload NODE_ variables", (t) => {
  const { root } = makePackRepo(t);
  const envOutPath = join(root, "seen-env.json");
  const emptyDir = mkdtempSync(join(tmpdir(), "empty-m3-ca-"));
  t.after(() => rmSync(emptyDir, { recursive: true, force: true }));
  mkdirSync(join(root, ".dev-loop"), { recursive: true });
  writeFileSync(
    join(root, ".dev-loop", "forge.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(envOutPath)}, JSON.stringify({ ca: process.env.NODE_EXTRA_CA_CERTS ?? null, opts: process.env.NODE_OPTIONS ?? null }));
process.stdout.write(JSON.stringify({ prs: [], truncated: false }));
`,
    "utf8",
  );
  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "ca-pack", version: "1.0.0", forgeProvider: ".dev-loop/forge.mjs" }, null, 2),
    "utf8",
  );
  assert.equal(runDevLoopCli(["pack", "lock", "--repo-root", root], { stdout: () => {}, stderr: () => {} }), 0);

  const prevCa = process.env.NODE_EXTRA_CA_CERTS;
  const prevOpts = process.env.NODE_OPTIONS;
  process.env.NODE_EXTRA_CA_CERTS = "/etc/ssl/certs/corp-root-ca.pem";
  process.env.NODE_OPTIONS = "--title=should-be-stripped";
  t.after(() => {
    if (prevCa === undefined) delete process.env.NODE_EXTRA_CA_CERTS;
    else process.env.NODE_EXTRA_CA_CERTS = prevCa;
    if (prevOpts === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = prevOpts;
  });

  const err = [];
  const exit = runDevLoopCli(
    ["metrics", "--checkout", root, "--repo", "corp/app", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
    { stdout: () => {}, stderr: (s) => err.push(s) },
  );
  assert.equal(exit, 0, err.join("\n"));
  const seenEnv = JSON.parse(readFileSync(envOutPath, "utf8"));
  assert.equal(seenEnv.ca, "/etc/ssl/certs/corp-root-ca.pem");
  assert.equal(seenEnv.opts, null);

  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    '{"schemaVersion":1,"bindings":{"password":                    AbCd1234}}',
    "utf8",
  );
  const badManifestErr = [];
  const badExit = runDevLoopCli(
    ["metrics", "--checkout", root, "--repo", "corp/app", "--days", "7", "--ledger-dir", emptyDir, "--sessions-dir", emptyDir, "--format", "json"],
    { stdout: () => {}, stderr: (s) => badManifestErr.push(s) },
  );
  assert.equal(badExit, 2);
  assert.ok(!badManifestErr.join("").includes("AbCd1234"), `leaked JSON excerpt secret in metrics stderr: ${badManifestErr.join("")}`);
});

test("M1-T1-CLI: dev-loop pre-push subcommand dispatches help, passing checks, and unknown command lists pre-push", (t) => {
  const { root } = makePackRepo(t);

  const helpOut = [];
  assert.equal(runDevLoopCli(["pre-push", "--help"], { stdout: (s) => helpOut.push(s), stderr: () => {} }), 0);
  assert.match(helpOut.join("\n"), /--route/);

  const jsonOut = [];
  assert.equal(
    runDevLoopCli(["pre-push", "--repo-root", root, "--base", "main", "--route", "feature", "--offline", "--json"], {
      stdout: (s) => jsonOut.push(s),
      stderr: () => {},
    }),
    0
  );
  assert.equal(JSON.parse(jsonOut.join("\n")).ok, true);

  const unknownErr = [];
  assert.equal(runDevLoopCli(["bogus"], { stdout: () => {}, stderr: (s) => unknownErr.push(s) }), 1);
  assert.match(unknownErr.join("\n"), /pre-push/);
});




