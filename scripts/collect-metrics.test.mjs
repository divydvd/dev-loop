import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import * as timing from "./collect-metrics.mjs";

import {
  analyzeSessions,
  classifyRoute,
  collectMetrics,
  computeCodeSurvival,
  detectFixups,
  fetchMergedPrs,
  formatMarkdownReport,
  invokeForgeProvider,
  isProductionPath,
  isShallowCheckout,
  mergeIntervals,
  parseSessionEvents,
  runMetricsCli,
  verifyPrEvidence,
} from "./collect-metrics.mjs";
import { runDevLoopCli } from "./dev-loop-cli.mjs";

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), `dev-loop-${prefix}-`));
}

function cleanChildEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, env: cleanChildEnv(), encoding: "utf8" }).trim();
}

function initGitRepo() {
  const dir = makeTempDir("git");
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Example\n");
  writeFileSync(join(dir, "src/base.js"), "export const base = 1;\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
  return dir;
}

test("T1: isProductionPath excludes tests, docs, lockfiles, hashes, and generated files", () => {
  assert.equal(isProductionPath("scripts/collect-metrics.mjs"), true);
  assert.equal(isProductionPath("src/app/feature.kt"), true);
  assert.equal(isProductionPath("com.github.copilot/rules/core.mdc"), false);
  assert.equal(isProductionPath("skills/infra-review/SKILL.md"), false);
  assert.equal(isProductionPath("README.md"), false);
  assert.equal(isProductionPath("docs/flows/auth.md"), false);
  assert.equal(isProductionPath("scripts/collect-metrics.test.mjs"), false);
  assert.equal(isProductionPath("app/src/test/java/AuthTest.kt"), false);
  assert.equal(isProductionPath("package-lock.json"), false);
  assert.equal(isProductionPath("tools/work-ledger/SOURCE.sha256"), false);
  assert.equal(isProductionPath("app/schemas/com.example.Db/3.json"), false);
});

test("T1: classifyRoute buckets PRs into trivial, small, and multi-task", () => {
  assert.equal(
    classifyRoute({
      files: [{ path: "README.md", additions: 10, deletions: 2 }],
    }),
    "trivial",
  );
  assert.equal(
    classifyRoute({
      files: [
        { path: "src/parser.js", additions: 45, deletions: 10 },
        { path: "src/parser.test.js", additions: 90, deletions: 0 },
      ],
    }),
    "small",
  );
  assert.equal(
    classifyRoute({
      files: [{ path: "src/engine.js", additions: 110, deletions: 35 }],
    }),
    "multi-task",
  );
  assert.equal(
    classifyRoute({
      body: "Plan with 5 tasks:\n### Task 1\n### Task 2\n### Task 3\n### Task 4\n### Task 5",
      files: [{ path: "src/small-diff.js", additions: 30, deletions: 5 }],
    }),
    "multi-task",
  );
});

test("T2: computeCodeSurvival tracks surviving production lines across edits, file deletions, merges, and zero-add PRs", () => {
  const dir = initGitRepo();
  try {
    // PR 1 (squash commit on main): adds 10 prod lines in feature.js, 6 prod lines in doomed.js, 4 doc lines
    const featureLines = Array.from({ length: 10 }, (_, i) => `export const f${i} = ${i};`).join("\n") + "\n";
    const doomedLines = Array.from({ length: 6 }, (_, i) => `export const d${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(dir, "src/feature.js"), featureLines);
    writeFileSync(join(dir, "src/doomed.js"), doomedLines);
    writeFileSync(join(dir, "docs/guide.md"), "a\nb\nc\nd\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: add feature (#1)"]);
    const pr1MergeSha = git(dir, ["rev-parse", "HEAD"]);

    // PR 2: pure deletion in src/base.js (0 added production lines -> rate null, no NaN)
    writeFileSync(join(dir, "src/base.js"), "");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "chore: remove old base (#2)"]);
    const pr2MergeSha = git(dir, ["rev-parse", "HEAD"]);

    // PR 3: 2-commit non-fast-forward merge branch adding 4 prod lines
    git(dir, ["checkout", "-b", "feat-branch"]);
    writeFileSync(join(dir, "src/branch.js"), "const b1 = 1;\nconst b2 = 2;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "branch part 1"]);
    writeFileSync(join(dir, "src/branch.js"), "const b1 = 1;\nconst b2 = 2;\nconst b3 = 3;\nconst b4 = 4;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "branch part 2"]);
    git(dir, ["checkout", "main"]);
    git(dir, ["merge", "--no-ff", "feat-branch", "-m", "Merge PR #3"]);
    const pr3MergeSha = git(dir, ["rev-parse", "HEAD"]);

    // Later churn on main: modify 3 lines + delete 1 line in feature.js (leaving 6/10), delete doomed.js (leaving 0/6), rewrite docs
    const updatedFeature = [
      "export const f0 = 999;",
      "export const f1 = 999;",
      "export const f2 = 999;",
      // f3 deleted
      "export const f4 = 4;",
      "export const f5 = 5;",
      "export const f6 = 6;",
      "export const f7 = 7;",
      "export const f8 = 8;",
      "export const f9 = 9;",
    ].join("\n") + "\n";
    writeFileSync(join(dir, "src/feature.js"), updatedFeature);
    rmSync(join(dir, "src/doomed.js"));
    writeFileSync(join(dir, "docs/guide.md"), "rewritten\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "fix: adjust feature"]);
    const targetSha = git(dir, ["rev-parse", "HEAD"]);

    const res = computeCodeSurvival(
      [
        { number: 1, mergeCommit: { oid: pr1MergeSha } },
        { number: 2, mergeCommit: { oid: pr2MergeSha } },
        { number: 3, mergeCommit: { oid: pr3MergeSha } },
      ],
      { checkoutDir: dir, targetRef: targetSha },
    );

    assert.equal(res.addedLines, 20); // 16 from PR1 + 0 from PR2 + 4 from PR3
    assert.equal(res.survivingLines, 10); // 6 from PR1 + 0 from PR2 + 4 from PR3
    assert.equal(res.rate, 0.5);

    const p1 = res.perPr.find((p) => p.number === 1);
    const p2 = res.perPr.find((p) => p.number === 2);
    const p3 = res.perPr.find((p) => p.number === 3);
    assert.deepEqual({ added: p1.addedLines, survived: p1.survivingLines, rate: p1.rate }, { added: 16, survived: 6, rate: 6 / 16 });
    assert.deepEqual({ added: p2.addedLines, survived: p2.survivingLines, rate: p2.rate }, { added: 0, survived: 0, rate: null });
    assert.deepEqual({ added: p3.addedLines, survived: p3.survivingLines, rate: p3.rate }, { added: 4, survived: 4, rate: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("T3: detectFixups catches 14-day explicit fix/revert refs and bug-fix blame churn while ignoring >14d and features", () => {
  const dir = initGitRepo();
  try {
    writeFileSync(join(dir, "src/auth.js"), "export function login(u) {\n  return u.token;\n}\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: add login (#10)"]);
    const sha10 = git(dir, ["rev-parse", "HEAD"]);

    // PR 11: explicit reference within 14 days
    writeFileSync(join(dir, "src/other.js"), "export const ok = true;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "fix: config after #10 (#11)"]);
    const sha11 = git(dir, ["rev-parse", "HEAD"]);

    // PR 12: bug fix within 14 days that rewrites PR 10's line without naming #10
    writeFileSync(join(dir, "src/auth.js"), "export function login(u) {\n  return u?.token ?? null;\n}\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "fix: guard null user token (#12)"]);
    const sha12 = git(dir, ["rev-parse", "HEAD"]);

    // PR 13: feature touching auth.js whose body has dev-loop PR template boilerplate ("Regression selection", "Fixed findings") + mentions #10
    writeFileSync(join(dir, "src/auth.js"), "export function login(u) {\n  return u?.token ?? null;\n}\nexport const v = 2;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: export auth version (#13)"]);
    const sha13 = git(dir, ["rev-parse", "HEAD"]);

    // PR 14: explicit reference 20 days after PR 10 (> 14d window)
    writeFileSync(join(dir, "src/late.js"), "export const late = 1;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "fix: old edge case from #10 (#14)"]);
    const sha14 = git(dir, ["rev-parse", "HEAD"]);

    const prs = [
      { number: 10, title: "feat: add login", body: "", mergedAt: "2026-11-01T10:00:00Z", mergeCommit: { oid: sha10 } },
      { number: 11, title: "fix: post-merge config", body: "Fixes regression introduced by #10. Also fixes #10.", mergedAt: "2026-11-04T10:00:00Z", mergeCommit: { oid: sha11 } },
      { number: 12, title: "fix: guard null user token", body: "Null check.", mergedAt: "2026-11-06T10:00:00Z", mergeCommit: { oid: sha12 } },
      { number: 13, title: "Improve auth version export", body: "- Regression selection: reuse CI.\n- Fixed findings: None.\nPreserves merged #10.", mergedAt: "2026-11-07T10:00:00Z", mergeCommit: { oid: sha13 } },
      { number: 14, title: "fix: old edge case", body: "Fixes #10.", mergedAt: "2026-11-22T10:00:00Z", mergeCommit: { oid: sha14 } },
    ];

    const fixups = detectFixups(prs, { checkoutDir: dir, windowDays: 14 });
    assert.deepEqual(fixups.fixupPrNumbers, [11, 12]);
    assert.deepEqual(fixups.regressedPrNumbers, [10]);
    assert.equal(fixups.details.length, 2, "must deduplicate repeated refs and ignore PR template boilerplate");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("T4: verifyPrEvidence accepts exact SHA and docs-only ancestors, rejects untested prod commits, and handles missing ledger", () => {
  const dir = initGitRepo();
  try {
    writeFileSync(join(dir, "src/calc.js"), "export const x = 1;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "code change"]);
    const testedSha = git(dir, ["rev-parse", "HEAD"]);

    // Docs-only child commit
    writeFileSync(join(dir, "docs/calc.md"), "# Calc\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "docs update"]);
    const docsChildSha = git(dir, ["rev-parse", "HEAD"]);

    // Untested production child commit
    writeFileSync(join(dir, "src/calc.js"), "export const x = 2;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "untested prod tweak"]);
    const prodChildSha = git(dir, ["rev-parse", "HEAD"]);

    const ledgerData = {
      units: {
        "org/app#21": {
          repo: "org/app",
          pr: 21,
          evidence: [{ kind: "validated", sha: testedSha, text: "npm test pass" }],
        },
      },
      validations: [{ sha: testedSha, exit: 0, dirty: false, tasks: "test" }],
    };

    const prodFiles = [{ path: "src/calc.js", additions: 1, deletions: 0 }];

    const exact = verifyPrEvidence(
      { number: 21, headRefOid: testedSha, files: prodFiles },
      { repo: "org/app", ledgerData, checkoutDir: dir },
    );
    assert.equal(exact.verified, true);
    assert.equal(exact.status, "verified_head");

    const docsOnly = verifyPrEvidence(
      { number: 22, headRefOid: docsChildSha, files: [...prodFiles, { path: "docs/calc.md", additions: 1, deletions: 0 }] },
      { repo: "org/app", ledgerData, checkoutDir: dir },
    );
    assert.equal(docsOnly.verified, true);
    assert.equal(docsOnly.status, "verified_ancestry_docs_only");
    assert.equal(docsOnly.testedSha, testedSha);

    const untestedProd = verifyPrEvidence(
      { number: 23, headRefOid: prodChildSha, files: prodFiles },
      { repo: "org/app", ledgerData, checkoutDir: dir },
    );
    assert.equal(untestedProd.verified, false);
    assert.equal(untestedProd.status, "unverified_prod_after_test");

    const trivialDocs = verifyPrEvidence(
      { number: 24, headRefOid: prodChildSha, files: [{ path: "README.md", additions: 2, deletions: 0 }] },
      { repo: "org/app", ledgerData: null, checkoutDir: dir },
    );
    assert.equal(trivialDocs.verified, true);
    assert.equal(trivialDocs.status, "exempt_no_prod_code");

    const missingLedger = verifyPrEvidence(
      { number: 25, headRefOid: prodChildSha, files: prodFiles },
      { repo: "org/app", ledgerData: null, checkoutDir: dir },
    );
    assert.equal(missingLedger.verified, null);
    assert.equal(missingLedger.status, "unavailable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("T5 & T6: analyzeSessions handles cumulative totalNanoAiu, edit-aware duplicate reads, shared-session ambiguity, steering filter, and truncated JSONL", () => {
  const sessionsDir = makeTempDir("sessions");
  try {
    // Session 1: uniquely maps to PR #31
    const s1 = join(sessionsDir, "sess-1");
    mkdirSync(s1, { recursive: true });
    writeFileSync(
      join(s1, "workspace.yaml"),
      "id: sess-1\nrepository: org/app\ncreated_at: 2026-11-10T08:00:00Z\n",
    );
    const s1Events = [
      JSON.stringify({ type: "user.message", data: { content: "Implement small parser fix" } }), // kickoff (ignored)
      JSON.stringify({ type: "assistant.turn_start", data: { turnId: "1" } }),
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c1", toolName: "view", arguments: { path: "/w/src/a.js" } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c1", success: true, result: { content: "x".repeat(100) } } }),
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c2", toolName: "view", arguments: { path: "/w/src/a.js" } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c2", success: true, result: { content: "x".repeat(100) } } }), // duplicate 100
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c3", toolName: "edit", arguments: { path: "/w/src/a.js" } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c3", success: true, result: { content: "edited" } } }),
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c4", toolName: "view", arguments: { path: "/w/src/a.js" } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c4", success: true, result: { content: "y".repeat(120) } } }), // post-edit, NOT duplicate
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c5", toolName: "view", arguments: { path: "/w/src/b.js", view_range: [1, 50] } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c5", success: true, result: { content: "z".repeat(40) } } }),
      JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "c6", toolName: "view", arguments: { path: "/w/src/b.js", view_range: [51, 100] } } }),
      JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "c6", success: true, result: { content: "w".repeat(40) } } }), // disjoint chunk -> NOT duplicate!
      JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 100000 } }),
      JSON.stringify({ type: "user.message", agentId: "sub-1", data: { content: "Keep small PRs and run device test" } }), // subagent (ignored)
      JSON.stringify({ type: "user.message", data: { source: "agent-other-session", content: "Please check independent review and small PRs" } }), // data.source agent (ignored!)
      JSON.stringify({ type: "user.message", data: { source: "system", content: "System reminder: run device test" } }), // data.source system (ignored!)
      JSON.stringify({ type: "user.message", data: { content: "<skill-context name=\"dev-loop\">keep small PRs</skill-context>" } }), // skill injection (ignored)
      JSON.stringify({ type: "user.message", data: { content: "Please run the device test before you report done" } }), // owner repeat rule (counted!)
      JSON.stringify({ type: "user.message", data: { content: "merge #31" } }), // approval (ignored)
      JSON.stringify({ type: "assistant.message", data: { content: "Opened https://github.com/org/app/pull/31" } }),
      JSON.stringify({ type: "session.compaction_start", data: {} }),
      JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 250000 } }),
      JSON.stringify({ type: "session.shutdown", data: { totalNanoAiu: null } }), // null shutdown must NOT overwrite 250000 with 0!
      '{"type":"assistant.turn_start","data":{"truncated":', // malformed trailing line from live writer
    ];
    writeFileSync(join(s1, "events.jsonl"), s1Events.join("\n"));

    // Session 2: shared coordinator-started session mapped to both PR #32 and PR #33, with 2 owner repeat-rule messages
    const s2 = join(sessionsDir, "sess-shared");
    mkdirSync(s2, { recursive: true });
    writeFileSync(
      join(s2, "workspace.yaml"),
      "id: sess-shared\nrepository: org/app\ncreated_at: 2026-11-10T09:00:00Z\n",
    );
    writeFileSync(
      join(s2, "events.jsonl"),
      [
        JSON.stringify({ type: "user.message", data: { source: "agent-parent", content: "Coordinated child kickoff" } }), // counts as kickoff!
        JSON.stringify({ type: "user.message", data: { content: "Remember small PRs" } }), // repeat #1
        JSON.stringify({ type: "user.message", data: { content: "Also run device test" } }), // repeat #2
        JSON.stringify({ type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ type: "assistant.message", data: { content: "Tracking https://github.com/org/app/pull/32 and https://github.com/org/app/pull/33" } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 900000 } }),
      ].join("\n") + "\n",
    );

    const prs = [
      { number: 3, url: "https://github.com/org/app/pull/3", mergedAt: "2026-11-11T09:30:00Z" }, // prefix of /pull/31!
      { number: 31, url: "https://github.com/org/app/pull/31", mergedAt: "2026-11-11T10:00:00Z" },
      { number: 32, url: "https://github.com/org/app/pull/32", mergedAt: "2026-11-11T11:00:00Z" },
      { number: 33, url: "https://github.com/org/app/pull/33", mergedAt: "2026-11-11T12:00:00Z" },
    ];

    const out = analyzeSessions(prs, { sessionsDir, repo: "org/app" });
    assert.equal(
      out.perPr[3].attribution,
      "unmatched_non_copilot_or_missing_session",
      "PR #3 must not match /pull/31",
    );
    const p31 = out.perPr[31];
    assert.equal(p31.attribution, "unique");
    assert.equal(p31.totalNanoAiu, 250000); // latest checkpoint, NOT 350000 and NOT overwritten by null shutdown
    assert.equal(p31.modelCalls, 2); // 1 turn_start + 1 compaction_start
    assert.equal(p31.totalReadChars, 400);
    assert.equal(p31.duplicateReadChars, 100);
    assert.equal(p31.duplicateReadRate, 0.25);
    assert.equal(p31.ownerRepeatMessages, 1);

    assert.equal(out.perPr[32].attribution, "ambiguous");
    assert.equal(out.perPr[32].sharedSession, true);
    assert.equal(out.perPr[33].attribution, "ambiguous");
    assert.deepEqual(out.sharedPrNumbers, [32, 33]);
    assert.equal(out.totalOwnerRepeatMessages, 3, "counts s1 (1) + sess-shared (2) once without dropping shared session");
  } finally {
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("T6 & T7: collectMetrics and CLI compute route medians, firstPushGreenRate, durableFirstPassYield, and n/a fallbacks", () => {
  const root = makeTempDir("cli");
  const gitDir = initGitRepo();
  try {
    writeFileSync(join(gitDir, "src/trim.js"), "export const t = (s) => s.trim();\n");
    git(gitDir, ["add", "."]);
    git(gitDir, ["commit", "-m", "fix: trim input (#1)"]);
    const sha1 = git(gitDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(gitDir, "README.md"), "# Example\nUpdated\n");
    git(gitDir, ["add", "."]);
    git(gitDir, ["commit", "-m", "docs: update readme (#2)"]);
    const sha2 = git(gitDir, ["rev-parse", "HEAD"]);

    const prsPath = join(root, "prs.json");
    const prs = [
      {
        number: 1,
        title: "fix: trim input",
        body: "",
        url: "https://github.com/org/app/pull/1",
        createdAt: "2026-11-10T10:00:00Z",
        mergedAt: "2026-11-10T11:00:00Z",
        headRefOid: sha1,
        mergeCommit: { oid: sha1 },
        files: [{ path: "src/trim.js", additions: 1, deletions: 0 }],
        commits: [{ committedDate: "2026-11-10T09:58:00Z" }], // 0 post-open commits -> first-push green!
      },
      {
        number: 2,
        title: "docs: update readme",
        body: "",
        url: "https://github.com/org/app/pull/2",
        createdAt: "2026-11-11T10:00:00Z",
        mergedAt: "2026-11-11T12:00:00Z",
        headRefOid: sha2,
        mergeCommit: { oid: sha2 },
        files: [{ path: "README.md", additions: 5, deletions: 1 }],
        commits: [
          { committedDate: "2026-11-11T09:55:00Z" },
          { committedDate: "2026-11-11T10:30:00Z" }, // 1 post-open fix commit
        ],
      },
    ];
    writeFileSync(prsPath, JSON.stringify(prs));

    const ledgerDir = join(root, "ledger");
    mkdirSync(ledgerDir, { recursive: true });
    writeFileSync(
      join(ledgerDir, "ledger.json"),
      JSON.stringify({
        v: 1,
        units: {},
        validations: [{ sha: sha1, exit: 0, dirty: false, tasks: "test" }],
      }),
    );

    const sessionsDir = join(root, "sessions");
    const s1 = join(sessionsDir, "s1");
    mkdirSync(s1, { recursive: true });
    writeFileSync(join(s1, "workspace.yaml"), "id: s1\nrepository: org/app\ncreated_at: 2026-11-10T09:00:00Z\n");
    writeFileSync(
      join(s1, "events.jsonl"),
      [
        JSON.stringify({ type: "user.message", data: { content: "Trim input whitespace" } }),
        JSON.stringify({ type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ type: "assistant.message", data: { content: "https://github.com/org/app/pull/1" } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 140000 } }),
      ].join("\n") + "\n",
    );

    const report = collectMetrics({
      repo: "org/app",
      prs,
      from: "2026-11-08T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      ledgerDir,
      sessionsDir,
      checkoutDir: gitDir,
    });

    assert.equal(report.mergedPrCount, 2);
    assert.equal(report.autonomy.firstPushGreenCount, 1);
    assert.equal(report.autonomy.firstPushGreenRate, 0.5);
    assert.equal(report.verification.verifiedCount, 2); // #1 exact SHA, #2 exempt_no_prod_code
    assert.equal(report.verification.rate, 1);
    assert.equal(report.durableFirstPassYield.passedCount, 1); // only #1 has attributed session; #2 is unmatched (not estimated!)
    assert.equal(report.durableFirstPassYield.eligibleCount, 1);
    assert.equal(report.durableFirstPassYield.rate, 1);
    assert.equal(report.routeBuckets.small.count, 1);
    assert.equal(report.routeBuckets.small.medianNanoAiu, 140000);

    // Without checkoutDir, blame_churn cannot be checked, so fixupStatus and durableFirstPassYield report blame_unavailable
    const noGitReport = collectMetrics({
      repo: "org/app",
      prs,
      from: "2026-11-08T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      ledgerDir,
      sessionsDir,
      checkoutDir: null,
    });
    assert.equal(noGitReport.durability.fixupStatus, "blame_unavailable");
    assert.equal(noGitReport.durableFirstPassYield.status, "blame_unavailable");
    assert.equal(noGitReport.durableFirstPassYield.rate, null);
    assert.equal(noGitReport.durability.codeSurvival.rate, null);

    const md = formatMarkdownReport(noGitReport);
    assert.match(md, /Code survival rate \(14d\).*n\/a/);
    assert.match(md, /Fix-up PRs \(14d, ref \+ blame\).*n\/a \(blame_unavailable/);
    assert.match(md, /First-push green rate.*1\/2 \(50\.0%\)/);

    // CLI invocation with absent optional dirs
    const cliJson = execFileSync(
      process.execPath,
      [
        "scripts/collect-metrics.mjs",
        "--repo",
        "org/app",
        "--prs-file",
        prsPath,
        "--from",
        "2026-11-08T00:00:00Z",
        "--to",
        "2026-11-13T00:00:00Z",
        "--ledger-dir",
        join(root, "does-not-exist"),
        "--sessions-dir",
        join(root, "does-not-exist-2"),
        "--format",
        "json",
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    const parsed = JSON.parse(cliJson);
    assert.equal(parsed.mergedPrCount, 2);
    assert.equal(parsed.verification.status, "unavailable");

    const cliMd = execFileSync(
      process.execPath,
      [
        "scripts/collect-metrics.mjs",
        "--repo",
        "org/app",
        "--prs-file",
        prsPath,
        "--from",
        "2026-11-08T00:00:00Z",
        "--to",
        "2026-11-13T00:00:00Z",
        "--ledger-dir",
        join(root, "does-not-exist"),
        "--sessions-dir",
        join(root, "does-not-exist-2"),
        "--format",
        "markdown",
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    assert.match(cliMd, /n\/a/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(gitDir, { recursive: true, force: true });
  }
});

test("P1/P2: Python command classification recognizes module checks, not echoed text or arbitrary scripts", () => {
  const dir = makeTempDir("python-command");
  try {
    for (const [command, expectedBuild] of [
      ["python3 -m unittest discover -s web/tools -v", 2],
      ["python -m pytest tests", 2],
      ["python3 -m build", 2],
      ["cd web && /usr/bin/python3 -m unittest", 2],
      ["echo \"python3 -m unittest\"", 0],
      ["echo '; python3 -m unittest'", 0],
      ["echo \\; python3 -m unittest", 0],
      ["cat <<'TEXT'\npython3 -m unittest\nTEXT", 0],
      ["bash -lc 'python3 -m unittest'", 2],
      ["python3 -m 'unittest'", 2],
      ["bash /dev/null <<'TEXT'\npython3 -m unittest\nTEXT", 0],
      ["bash - /dev/null <<'TEXT'\npython3 -m unittest\nTEXT", 0],
      ["bash - <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash -s - /dev/null <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash - /dev/stdin <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash - /dev/fd/0 <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash /dev/stdin <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash /dev/fd/0 <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash -- /dev/stdin <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash -- /dev/fd/0 <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash -- /dev/null <<'TEXT'\npython3 -m unittest\nTEXT", 0],
      ["bash -- -c 'python3 -m unittest'", 0],
      ["bash - -c 'python3 -m unittest'", 0],
      ["env bash -- -c 'python3 -m unittest'", 0],
      ["env bash - -c 'python3 -m unittest'", 0],
      ["bash --rcfile /dev/null -c 'python3 -m unittest'", 2],
      ["env bash -lc 'python3 -m unittest'", 2],
      ["bash -s -c 'python3 -m unittest'", 2],
      ["env -u bash python3 -m unittest", 2],
      ["timeout 10 bash -- -c 'python3 -m unittest'", 0],
      ["bash /dev/null bash -c 'python3 -m unittest'", 0],
      ["bash -c 'cat' <<'TEXT'\npython3 -m unittest\nTEXT", 0],
      ["bash <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["bash -s argument <<'TEXT'\npython3 -m unittest\nTEXT", 2],
      ["python3 web/tools/build.py", 0],
    ]) {
      const path = join(dir, "events.jsonl");
      writeFileSync(path, [
        { timestamp: "2026-11-21T00:00:00Z", type: "tool.execution_start", data: { toolCallId: "check", toolName: "bash", arguments: { command } } },
        { timestamp: "2026-11-21T00:00:02Z", type: "tool.execution_complete", data: { toolCallId: "check", success: true } },
      ].map((e) => JSON.stringify(e)).join("\n"));
      const result = parseSessionEvents(path);
      assert.equal(result.activeSec, 2, command);
      assert.equal(result.timeBuckets.buildTestSec, expectedBuild, command);
      assert.equal(result.timeBuckets.ioOtherSec, 2 - expectedBuild, command);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P3/P5: phase timing clips crossing work and excludes owner waits without inventing empty work", () => {
  const intervals = { modelSec: [[0, 10000]], humanWaitSec: [[10000, 7210000]] };
  assert.deepEqual(timing.summarizeTimingWindow?.(intervals, { fromMs: 0, toMs: 4000 }), {
    status: "ok", activeSec: 4, humanWaitSec: 0, parallelismFactor: null,
    timeBuckets: { modelSec: 4, buildTestSec: 0, pollSec: 0, subagentSec: 0, ioOtherSec: 0 },
  });
  assert.equal(timing.summarizeTimingWindow(intervals, { fromMs: 4000, toMs: 10000 }).activeSec, 6);
  assert.deepEqual(timing.summarizeTimingWindow(intervals, { fromMs: 10000, toMs: 7210000 }), {
    status: "no_observed_intervals", activeSec: null, humanWaitSec: 7200, parallelismFactor: null, timeBuckets: null,
  });
  assert.deepEqual(timing.summarizeTimingWindow(intervals, { fromMs: 7210000, toMs: 7211000 }), {
    status: "no_observed_intervals", activeSec: null, humanWaitSec: null, parallelismFactor: null, timeBuckets: null,
  });
});

test("P4: phase timing merges active tools but retains logical tool work for parallelism", () => {
  const intervals = {
    buildTestSec: [[0, 10000], [0, 10000]],
    toolWorkIntervals: [[0, 10000], [0, 10000]],
  };
  assert.deepEqual(timing.summarizeTimingWindow?.(intervals, { fromMs: 2000, toMs: 8000 }), {
    status: "ok", activeSec: 6, humanWaitSec: 0, parallelismFactor: 2,
    timeBuckets: { modelSec: 0, buildTestSec: 6, pollSec: 0, subagentSec: 0, ioOtherSec: 0 },
  });
  for (const bounds of [
    { fromMs: 4, toMs: 4 }, { fromMs: 10, toMs: 4 },
    { fromMs: NaN, toMs: 100 }, { fromMs: 0, toMs: Infinity },
  ]) assert.throws(() => timing.summarizeTimingWindow(intervals, bounds), RangeError);
});

test("P6: phase timing retains terminal zero-duration calls without duplicating PR boundary calls", () => {
    const root = makeTempDir("phase-zero"), epoch = Date.parse("2026-11-21T00:00:00Z");
    const at = (ms) => new Date(epoch + ms).toISOString();
    try {
      const dir = join(root, "zero");
      mkdirSync(dir);
      writeFileSync(join(dir, "workspace.yaml"), `id: zero\nrepository: org/app\ncreated_at: ${at(0)}\n`);
      const pr = {
        number: 1, url: "https://github.com/org/app/pull/1", createdAt: at(1000), mergedAt: at(3000),
        files: [{ path: "src/app.js", additions: 1, deletions: 0 }],
      };
      for (const [instant, observedPhase] of [[1000, "prOpen"], [3000, "afterMerge"], [5000, "afterMerge"]]) {
        writeFileSync(join(dir, "events.jsonl"), [
          { timestamp: at(0), type: "user.message", data: { content: pr.url } },
          { timestamp: at(instant), type: "tool.execution_start", data: { toolCallId: "zero", toolName: "bash", arguments: { command: "echo ok" } } },
          { timestamp: at(instant), type: "tool.execution_complete", data: { toolCallId: "zero" } },
          { timestamp: at(5000), type: "session.usage_checkpoint", data: { totalNanoAiu: 100 } },
        ].map((e) => JSON.stringify(e)).join("\n"));
        const result = analyzeSessions([pr], { repo: "org/app", sessionsDir: root }).perPr[1];
        assert.equal(result.activeSec, 0);
        for (const key of ["beforePr", "prOpen", "afterMerge"]) {
          assert.equal(result.phaseTiming[key].activeSec, key === observedPhase ? 0 : null, `${instant} ${key}`);
          assert.equal(result.phaseTiming[key].status, key === observedPhase ? "ok" : "no_observed_intervals");
        }
        const route = collectMetrics({ repo: "org/app", prs: [pr], sessionsDir: root }).routeBuckets.small;
        assert.equal(route.phaseTiming[observedPhase].sampleCount, 1);
        assert.equal(route.phaseTiming[observedPhase].medianActiveSec, 0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
});

test("P6/P7: phase timing attributes unique PRs, rejects missing evidence, and isolates post-merge work", () => {
  const root = makeTempDir("phase-records"), epoch = Date.parse("2026-11-21T00:00:00Z");
  const at = (ms) => new Date(epoch + ms).toISOString();
  const makePr = (number, changes = {}) => ({
    number, url: `https://github.com/org/app/pull/${number}`,
    createdAt: at(4000), mergedAt: at(12000),
    files: [{ path: "src/app.js", additions: 10, deletions: 0 }], ...changes,
  });
  const writeSession = (id, numbers, timestamped = true) => {
    const dir = join(root, id);
    mkdirSync(dir);
    writeFileSync(join(dir, "workspace.yaml"), `id: ${id}\nrepository: org/app\ncreated_at: ${at(0)}\n`);
    const events = [
      { timestamp: at(0), type: "assistant.turn_start", data: { turnId: "main" } },
      { timestamp: at(10000), type: "assistant.message", data: { turnId: "main", content: numbers.map((n) => `https://github.com/org/app/pull/${n}`).join(" ") } },
      { timestamp: at(10000), type: "tool.execution_start", data: { toolCallId: "owner", toolName: "ask_user" } },
      { timestamp: at(12000), type: "tool.execution_complete", data: { toolCallId: "owner" } },
      { timestamp: at(14000), type: "tool.execution_start", data: { toolCallId: "release", toolName: "bash", arguments: { command: "publish-site" } } },
      { timestamp: at(22000), type: "tool.execution_complete", data: { toolCallId: "release" } },
      { timestamp: at(23000), type: "session.usage_checkpoint", data: { totalNanoAiu: 200 } },
    ];
    writeFileSync(join(dir, "events.jsonl"), events.map((e) => JSON.stringify(timestamped ? e : { type: e.type, data: e.data })).join("\n"));
    return { path: join(dir, "events.jsonl"), events };
  };
  try {
    const unique = writeSession("unique", [101]);
    writeSession("shared", [201, 202]);
    writeSession("bad-creation", [401]);
    writeSession("missing-creation", [402]);
    writeSession("bad-order", [403]);
    writeSession("no-time", [501], false);
    const prs = [
      makePr(101), makePr(201), makePr(202), makePr(301),
      makePr(401, { createdAt: "invalid" }), makePr(402, { createdAt: null }),
      makePr(403, { createdAt: at(12000), mergedAt: at(4000) }), makePr(501),
    ];
    const analyzed = analyzeSessions(prs, { sessionsDir: root, repo: "org/app" });
    const phase = analyzed.perPr[101].phaseTiming;
    assert.equal(phase?.basis, "session_start_and_pr_timestamps");
    assert.deepEqual(phase.beforePr, {
      fromMs: epoch, toMs: epoch + 4000, status: "ok", activeSec: 4,
      humanWaitSec: 0, parallelismFactor: null,
      timeBuckets: { modelSec: 4, buildTestSec: 0, pollSec: 0, subagentSec: 0, ioOtherSec: 0 },
    });
    assert.equal(phase.prOpen.activeSec, 6);
    assert.equal(phase.prOpen.humanWaitSec, 2);
    assert.equal(phase.afterMerge.activeSec, 8);
    assert.equal(analyzed.perPr[101].activeSec, 18);
    assert.equal(analyzed.perPr[101].totalNanoAiu, 200);
    assert.equal(Object.hasOwn(analyzed.perPr[101], "timingIntervals"), false);
    assert.equal(Object.hasOwn(analyzed.perPr[101], "sessionStartMs"), false);
    for (const [number, status] of [
      [201, "shared_session"], [202, "shared_session"],
      [301, "unmatched_non_copilot_or_missing_session"],
      [401, "missing_pr_timestamps"], [402, "missing_pr_timestamps"], [403, "missing_pr_timestamps"],
      [501, "session_time_unavailable"],
    ]) {
      for (const key of ["beforePr", "prOpen", "afterMerge"]) {
        assert.equal(analyzed.perPr[number].phaseTiming[key].status, status);
        assert.equal(analyzed.perPr[number].phaseTiming[key].activeSec, null);
        assert.equal(analyzed.perPr[number].phaseTiming[key].timeBuckets, null);
      }
    }
    const metrics = collectMetrics({ repo: "org/app", prs, sessionsDir: root });
    assert.deepEqual(metrics.routeBuckets.small.phaseTiming.beforePr, {
      sampleCount: 1, medianActiveSec: 4,
      bucketMediansSec: { modelSec: 4, buildTestSec: 0, pollSec: 0, subagentSec: 0, ioOtherSec: 0 },
    });
    assert.equal(metrics.routeBuckets.small.phaseTiming.prOpen.medianActiveSec, 6);
    assert.equal(metrics.routeBuckets.small.phaseTiming.afterMerge.medianActiveSec, 8);
    assert.equal(collectMetrics({ repo: "org/app", prs, sessionsDir: root, prsTruncated: true }).routeBuckets.small.phaseTiming.beforePr.sampleCount, 0);
    const markdown = formatMarkdownReport(metrics);
    assert.match(markdown, /PR-relative session timing/);
    assert.match(markdown, /Session before PR creation/);
    assert.doesNotMatch(markdown, /Implementation time/);
    writeFileSync(unique.path, unique.events.filter((e) => e.data.toolCallId !== "release").map((e) => JSON.stringify(e)).join("\n"));
    const withoutRelease = analyzeSessions(prs, { sessionsDir: root, repo: "org/app" }).perPr[101];
    assert.deepEqual(withoutRelease.phaseTiming.beforePr, phase.beforePr);
    assert.deepEqual(withoutRelease.phaseTiming.prOpen, phase.prOpen);
    assert.equal(withoutRelease.phaseTiming.afterMerge.status, "no_observed_intervals");
    assert.equal(withoutRelease.phaseTiming.afterMerge.activeSec, null);
    assert.equal(withoutRelease.activeSec, 10);
    const absent = collectMetrics({ repo: "org/app", prs });
    assert.equal(absent.routeBuckets.small.phaseTiming.beforePr.sampleCount, 0);
    assert.equal(absent.routeBuckets.small.phaseTiming.beforePr.medianActiveSec, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("T8: fetchMergedPrs uses bounded GraphQL without authors and normalizes nested files and commits", () => {
  const calls = [];
  const fakeExec = (cmd, args) => {
    calls.push({ cmd, args });
    return JSON.stringify({
      data: {
        repository: {
          pullRequests: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                number: 34,
                title: "Improve failure classification",
                url: "https://github.com/divydvd/dev-loop/pull/34",
                body: "",
                createdAt: "2026-11-11T13:46:07Z",
                mergedAt: "2026-11-13T08:49:15Z",
                headRefOid: "ae86c9d",
                mergeCommit: { oid: "1234567" },
                files: { nodes: [{ path: "skills/infra-review/SKILL.md", additions: 20, deletions: 2 }] },
                commits: { nodes: [{ commit: { committedDate: "2026-11-11T13:44:26Z" } }] },
              },
            ],
          },
        },
      },
    });
  };

  const prs = fetchMergedPrs("divydvd/dev-loop", { execFn: fakeExec });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "gh");
  assert.equal(calls[0].args[0], "api");
  assert.equal(calls[0].args[1], "graphql");
  assert.ok(!calls[0].args.includes("-F"), "must use -f raw string fields, not -F typed coercion");
  assert.ok(calls[0].args.join(" ").includes("commits(last:50)"), "must fetch newest commits");
  assert.ok(!calls[0].args.join(" ").includes("authors"), "must not query authors connection");
  assert.equal(prs.length, 1);
  assert.deepEqual(prs[0].files, [{ path: "skills/infra-review/SKILL.md", additions: 20, deletions: 2 }]);
  assert.deepEqual(prs[0].commits, [{ committedDate: "2026-11-11T13:44:26Z" }]);
});

test("T9: review regressions — renames, bounded mature cohort, post-window fixups, repo#N reverts, truncated files, and invalid SHAs", () => {
  const dir = initGitRepo();
  try {
    // Old PR #1 (40 days before to -> outside [from - 14d, to - 14d) cohort!)
    writeFileSync(join(dir, "src/ancient.js"), "export const old1 = 1;\nexport const old2 = 2;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: ancient (#1)"]);
    const sha1 = git(dir, ["rev-parse", "HEAD"]);

    // Mature PR #2 (16 days before to -> inside [from - 14d, to - 14d) cohort!): adds 3 lines in src/renameme.js
    writeFileSync(join(dir, "src/renameme.js"), "export const r1 = 1;\nexport const r2 = 2;\nexport const r3 = 3;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: renameme (#2)"]);
    const sha2 = git(dir, ["rev-parse", "HEAD"]);

    // In-window PR #3: renames src/renameme.js -> src/renamed.js and modifies 1 line (2 of 3 lines from PR #2 survive!)
    git(dir, ["mv", "src/renameme.js", "src/renamed.js"]);
    writeFileSync(join(dir, "src/renamed.js"), "export const r1 = 100;\nexport const r2 = 2;\nexport const r3 = 3;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "refactor: rename file (#3)"]);
    const sha3 = git(dir, ["rev-parse", "HEAD"]);

    // Post-window PR #4 (merged AFTER `to`): Reverts org/app#3 — must NOT count inside [from, to) report!
    writeFileSync(join(dir, "src/after.js"), "export const a = 1;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "revert (#4)"]);
    const sha4 = git(dir, ["rev-parse", "HEAD"]);

    const allPrs = [
      { number: 1, title: "feat: ancient", body: "", mergedAt: "2026-10-01T10:00:00Z", headRefOid: sha1, mergeCommit: { oid: sha1 }, files: [{ path: "src/ancient.js", additions: 2, deletions: 0 }] },
      { number: 2, title: "feat: renameme", body: "", mergedAt: "2026-10-28T10:00:00Z", headRefOid: sha2, mergeCommit: { oid: sha2 }, files: [{ path: "src/renameme.js", additions: 3, deletions: 0 }] },
      { number: 3, title: "refactor: rename", body: "", mergedAt: "2026-11-10T10:00:00Z", headRefOid: sha3, mergeCommit: { oid: sha3 }, files: [{ path: "src/renamed.js", additions: 1, deletions: 1 }] },
      { number: 4, title: "Revert \"refactor: rename\"", body: "Reverts org/app#3 and fixes https://github.com/org/app/pull/3", mergedAt: "2026-11-15T10:00:00Z", headRefOid: sha4, mergeCommit: { oid: sha4 }, files: [{ path: "src/after.js", additions: 1, deletions: 0 }] },
    ];

    // Direct detectFixups catches Reverts org/app#3 and PR URL when #4 is in scope
    const fullFixups = detectFixups(allPrs, { checkoutDir: dir, windowDays: 14 });
    assert.deepEqual(fullFixups.fixupPrNumbers, [4]);
    assert.equal(fullFixups.details.length, 1);

    // Windowed collectMetrics [2026-11-06, 2026-11-13) excludes #1 from mature cohort and excludes post-to #4!
    const rep = collectMetrics({
      repo: "org/app",
      prs: allPrs,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      targetRef: sha3,
    });
    assert.equal(rep.durability.codeSurvival.addedLines, 3, "only PR #2 is in [from-14d, to-14d), not ancient PR #1");
    assert.equal(rep.durability.codeSurvival.survivingLines, 2, "follows rename src/renameme.js -> src/renamed.js");
    assert.equal(rep.durability.fixupPrCount, 0, "post-to PR #4 excluded");

    // Truncated files list must NOT be classified trivial or exempt_no_prod_code
    assert.equal(classifyRoute({ files: [{ path: "README.md", additions: 2, deletions: 0 }], filesTruncated: true }), "multi-task");
    const truncEv = verifyPrEvidence(
      { number: 90, headRefOid: sha3, files: [{ path: "README.md", additions: 2, deletions: 0 }], filesTruncated: true },
      { repo: "org/app", ledgerData: { units: {}, validations: [] }, checkoutDir: dir },
    );
    assert.equal(truncEv.verified, false);

    // Invalid flag-like headRefOid rejected safely; missing local SHA gets distinct unverified status
    const badSha = verifyPrEvidence(
      { number: 91, headRefOid: "--all", files: [{ path: "src/renamed.js", additions: 1, deletions: 0 }] },
      { repo: "org/app", ledgerData: { units: {}, validations: [] }, checkoutDir: dir },
    );
    assert.equal(badSha.verified, false);
    assert.equal(badSha.status, "invalid_head_sha");

    const missingLocal = verifyPrEvidence(
      { number: 92, headRefOid: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", files: [{ path: "src/renamed.js", additions: 1, deletions: 0 }] },
      { repo: "org/app", ledgerData: { units: {}, validations: [] }, checkoutDir: dir },
    );
    assert.equal(missingLocal.verified, false);
    assert.equal(missingLocal.status, "unverified_head_missing_locally");

    // Accurate Markdown n/a labels on empty window and commit_missing mature PR
    const emptyMd = formatMarkdownReport(collectMetrics({ repo: "org/app", prs: [] }));
    assert.doesNotMatch(emptyMd, /n\/a \(ok\)/);
    assert.match(emptyMd, /n\/a \(no_prs\)/);

    const missingMatureMd = formatMarkdownReport(
      collectMetrics({
        repo: "org/app",
        prs: [{ number: 99, mergedAt: "2026-10-28T10:00:00Z", mergeCommit: { oid: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }, files: [{ path: "src/x.js", additions: 5, deletions: 0 }] }],
        from: "2026-11-06T00:00:00Z",
        to: "2026-11-13T00:00:00Z",
        checkoutDir: dir,
        targetRef: sha3,
      }),
    );
    assert.match(missingMatureMd, /n\/a \(commit_missing\)/);

    // Shared session with 0 repeat reminders must still be excluded from durableFirstPassYield.eligibleCount (no selection bias!)
    const zeroRepeatSharedDir = makeTempDir("zero-shared");
    try {
      const zs = join(zeroRepeatSharedDir, "s-shared");
      mkdirSync(zs, { recursive: true });
      writeFileSync(join(zs, "workspace.yaml"), "id: s-shared\nrepository: org/app\ncreated_at: 2026-11-09T00:00:00Z\n");
      writeFileSync(
        join(zs, "events.jsonl"),
        JSON.stringify({ type: "assistant.message", data: { content: "https://github.com/org/app/pull/50 and https://github.com/org/app/pull/51" } }) + "\n",
      );
      const biasCheck = collectMetrics({
        repo: "org/app",
        prs: [
          { number: 50, url: "https://github.com/org/app/pull/50", mergedAt: "2026-11-10T10:00:00Z", headRefOid: sha3, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
          { number: 51, url: "https://github.com/org/app/pull/51", mergedAt: "2026-11-10T11:00:00Z", headRefOid: sha3, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
        ],
        from: "2026-11-06T00:00:00Z",
        to: "2026-11-13T00:00:00Z",
        sessionsDir: zeroRepeatSharedDir,
      });
      assert.equal(biasCheck.durableFirstPassYield.eligibleCount, 0);
      assert.equal(biasCheck.durableFirstPassYield.status, "no_attributed_sessions");
    } finally {
      rmSync(zeroRepeatSharedDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("T10: Copilot review regressions — mixed commit_missing cohort, missing repo workspace, deduplicated shared-session cost, cross-window shared session, and truncated PR pagination", () => {
  const dir = initGitRepo();
  const sessionsDir = makeTempDir("sessions-r10");
  try {
    writeFileSync(join(dir, "src/present.js"), "export const p = 1;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: present (#1)"]);
    const sha1 = git(dir, ["rev-parse", "HEAD"]);

    // 1. Mixed mature cohort: PR #1 present (1 added surviving line) + PR #2 commit_missing -> aggregate rate MUST be null ("commit_missing"), NOT 1/1 (100%)!
    const mixedSurvival = computeCodeSurvival(
      [
        { number: 1, mergeCommit: { oid: sha1 } },
        { number: 2, mergeCommit: { oid: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" } },
      ],
      { checkoutDir: dir, targetRef: sha1 },
    );
    assert.equal(mixedSurvival.status, "commit_missing");
    assert.equal(mixedSurvival.rate, null);
    assert.equal(mixedSurvival.perPr[0].rate, 1);

    // 2. Session without `repository:` in workspace.yaml must be excluded when `repo` is specified;
    //    cross-window shared session (handling PR #10 before `from`, PR #11 inside `[from, to)`, and PR #12 AFTER `to`) must mark #11 `ambiguous` and surface deduplicated sharedSession summary!
    const sNoRepo = join(sessionsDir, "s-no-repo");
    mkdirSync(sNoRepo, { recursive: true });
    writeFileSync(join(sNoRepo, "workspace.yaml"), "id: s-no-repo\ncreated_at: 2026-11-01T00:00:00Z\n");
    writeFileSync(
      join(sNoRepo, "events.jsonl"),
      [
        JSON.stringify({ type: "assistant.message", data: { content: Array(10).fill("https://github.com/org/app/pull/11").join(" ") } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 999999999 } }),
      ].join("\n") + "\n",
    );

    const sCross = join(sessionsDir, "s-cross");
    mkdirSync(sCross, { recursive: true });
    writeFileSync(join(sCross, "workspace.yaml"), "id: s-cross\nrepository: org/app\ncreated_at: 2026-11-01T00:00:00Z\n");
    writeFileSync(
      join(sCross, "events.jsonl"),
      [
        JSON.stringify({ type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ type: "assistant.message", data: { content: "https://github.com/org/app/pull/11 and https://github.com/org/app/pull/12" } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 450000 } }),
      ].join("\n") + "\n",
    );

    const crossRep = collectMetrics({
      repo: "org/app",
      prs: [
        // Pre-cohort PR #5 (older than from - 14d) with missing commit must NOT poison fixupStatus!
        { number: 5, title: "feat: very old", mergedAt: "2026-09-01T10:00:00Z", headRefOid: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", mergeCommit: { oid: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }, files: [{ path: "src/old.js", additions: 5, deletions: 0 }] },
        { number: 11, title: "feat: in-window", url: "https://github.com/org/app/pull/11", mergedAt: "2026-11-10T10:00:00Z", headRefOid: sha1, mergeCommit: { oid: sha1 }, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
        { number: 12, title: "feat: post-to-window", url: "https://github.com/org/app/pull/12", mergedAt: "2026-11-14T10:00:00Z", headRefOid: sha1, mergeCommit: { oid: sha1 }, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
      ],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      targetRef: sha1,
    });
    assert.equal(crossRep.durability.fixupStatus, "ok", "ancient pre-cohort PR #5 must not poison fixupStatus");
    assert.deepEqual(crossRep.autonomy.sharedPrNumbers, [11], "in-window PR #11 shares s-cross with post-to PR #12");
    assert.equal(crossRep.durableFirstPassYield.eligibleCount, 0, "cross-to shared session must not be treated as unique");
    assert.equal(crossRep.autonomy.sharedSessions.length, 1);
    assert.equal(crossRep.autonomy.sharedSessions[0].totalNanoAiu, 450000);
    assert.match(formatMarkdownReport(crossRep), /4\.50e\+5/);

    // 3. Truncated PR pagination marks affected metrics `prs_truncated` and suppresses route session medians
    const truncFetch = fetchMergedPrs("org/app", {
      maxPages: 1,
      execFn: () =>
        JSON.stringify({
          data: {
            repository: {
              pullRequests: {
                pageInfo: { hasNextPage: true, endCursor: "c1" },
                nodes: [
                  {
                    number: 11,
                    title: "feat: in-window",
                    url: "https://github.com/org/app/pull/11",
                    body: "",
                    createdAt: "2026-11-10T09:00:00Z",
                    mergedAt: "2026-11-10T10:00:00Z",
                    updatedAt: "2026-11-10T10:00:00Z",
                    headRefOid: sha1,
                    mergeCommit: { oid: sha1 },
                    files: { pageInfo: { hasNextPage: false }, nodes: [{ path: "README.md", additions: 1, deletions: 0 }] },
                    commits: { totalCount: 1, nodes: [{ commit: { committedDate: "2026-11-10T09:00:00Z" } }] },
                  },
                ],
              },
            },
          },
        }),
    });
    assert.equal(truncFetch.truncated, true);
    const truncRep = collectMetrics({
      repo: "org/app",
      prs: truncFetch,
      prsTruncated: truncFetch.truncated,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      targetRef: sha1,
    });
    assert.equal(truncRep.prsTruncated, true);
    assert.equal(truncRep.durability.codeSurvival.status, "prs_truncated");
    assert.equal(truncRep.durability.fixupStatus, "prs_truncated");
    assert.equal(truncRep.durableFirstPassYield.status, "prs_truncated");
    assert.equal(truncRep.durableFirstPassYield.rate, null);
    assert.equal(truncRep.routeBuckets.trivial.medianNanoAiu, null, "truncated PR list must not treat cross-page session as unique");
    assert.match(formatMarkdownReport(truncRep), /First-push green rate \| n\/a \(prs_truncated\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("T11: Copilot review round-2 regressions — underscore test paths, truncated size medians, repo plan task count, validated-only ledger kind, overlapping view_range lines, and per-line URL session matching", () => {
  const dir = initGitRepo();
  const sessionsDir = makeTempDir("sessions-r11");
  try {
    // 1. Underscore test suffixes excluded from production paths; numbered `### 1. Title` plan headings match while `### 1.1` subsections do not
    assert.equal(isProductionPath("src/parser_test.go"), false);
    assert.equal(isProductionPath("src/parser_test.py"), false);
    assert.equal(isProductionPath("src/parser_spec.rb"), false);
    assert.equal(
      classifyRoute({ body: "### 1. A\n### 2. B\n### 3. C\n### 4. D\n", files: [{ path: "src/a.js", additions: 10, deletions: 0 }] }),
      "multi-task",
    );
    assert.equal(
      classifyRoute({ body: "### 1.1 A\n### 1.2 B\n### 1.3 C\n### 1.4 D\n", files: [{ path: "src/a.js", additions: 10, deletions: 0 }] }),
      "small",
    );

    // 2. Plan file in checkoutDir with 4 tasks classifies a 30-line PR as multi-task even when PR body omits ### Task headings
    mkdirSync(join(dir, "docs/superpowers/plans"), { recursive: true });
    writeFileSync(
      join(dir, "docs/superpowers/plans/2026-11-12-sync.md"),
      "# Plan\n### Task 1: A\n### Task 2: B\n### Task 3: C\n### Task 4: D\n",
    );
    writeFileSync(join(dir, "src/sync.js"), Array.from({ length: 10 }, (_, i) => `export const s${i} = ${i};`).join("\n") + "\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: sync (#60)"]);
    const sha60 = git(dir, ["rev-parse", "HEAD"]);

    assert.equal(
      classifyRoute(
        {
          body: "Copied acceptance record only.",
          headRefOid: sha60,
          mergeCommit: { oid: sha60 },
          files: [
            { path: "docs/superpowers/plans/2026-11-12-sync.md", additions: 5, deletions: 0 },
            { path: "src/sync.js", additions: 10, deletions: 0 },
          ],
        },
        { checkoutDir: dir },
      ),
      "multi-task",
    );

    // 3. `device_tested` alone without `validated` or passing `validations` does NOT verify head
    const deviceOnly = verifyPrEvidence(
      { number: 60, headRefOid: sha60, files: [{ path: "src/sync.js", additions: 10, deletions: 0 }] },
      {
        repo: "org/app",
        checkoutDir: dir,
        ledgerData: {
          units: { "org/app#60": { repo: "org/app", pr: 60, evidence: [{ kind: "device_tested", sha: sha60, text: "adb pass" }] } },
          validations: [],
        },
      },
    );
    assert.equal(deviceOnly.verified, false);

    // 4. Overlapping view_range ([1, 4] then [2, 3], and [1, 2] then full) + per-JSONL-line URL matching
    const sSpam = join(sessionsDir, "s-spam-one-line");
    mkdirSync(sSpam, { recursive: true });
    writeFileSync(join(sSpam, "workspace.yaml"), "id: s-spam-one-line\nrepository: org/app\ncreated_at: 2026-11-10T00:00:00Z\n");
    writeFileSync(
      join(sSpam, "events.jsonl"),
      [
        // Single JSONL line repeating the URL 5 times -> counts as 1 line, NOT 5!
        JSON.stringify({ type: "assistant.message", data: { content: Array(5).fill("https://github.com/org/app/pull/60").join(" ") } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 999999 } }),
      ].join("\n") + "\n",
    );

    const sReal = join(sessionsDir, "s-real-three-lines");
    mkdirSync(sReal, { recursive: true });
    writeFileSync(join(sReal, "workspace.yaml"), "id: s-real-three-lines\nrepository: org/app\ncreated_at: 2026-11-10T00:00:00Z\n");
    writeFileSync(
      join(sReal, "events.jsonl"),
      [
        JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "v1", toolName: "view", arguments: { path: "/w/src/sync.js", view_range: [1, 4] } } }),
        JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "v1", success: true, result: { content: "aaaa\nbbbb\ncccc\ndddd" } } }), // 19 chars (lines 1..4)
        JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "v2", toolName: "view", arguments: { path: "/w/src/sync.js", view_range: [2, 3] } } }),
        JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "v2", success: true, result: { content: "bbbb\ncccc" } } }), // 9 chars, 100% subset overlap of lines 2..3!
        JSON.stringify({ type: "assistant.message", data: { content: "Opened https://github.com/org/app/pull/60" } }),
        JSON.stringify({ type: "assistant.message", data: { content: "Checked https://github.com/org/app/pull/60" } }),
        JSON.stringify({ type: "assistant.message", data: { content: "Ready https://github.com/org/app/pull/60" } }),
        JSON.stringify({ type: "session.usage_checkpoint", data: { totalNanoAiu: 120000 } }),
      ].join("\n") + "\n",
    );

    // 5. Truncated files on PR #61 must mark size medians null instead of contributing a partial 0-line sum
    const rep = collectMetrics({
      repo: "org/app",
      prs: [
        {
          number: 60,
          title: "feat: sync",
          body: "Copied acceptance record only.",
          url: "https://github.com/org/app/pull/60",
          mergedAt: "2026-11-11T10:00:00Z",
          headRefOid: sha60,
          mergeCommit: { oid: sha60 },
          files: [
            { path: "docs/superpowers/plans/2026-11-12-sync.md", additions: 5, deletions: 0 },
            { path: "src/sync.js", additions: 10, deletions: 0 },
          ],
        },
        {
          number: 61,
          title: "feat: huge",
          body: "",
          url: "https://github.com/org/app/pull/61",
          mergedAt: "2026-11-11T11:00:00Z",
          headRefOid: sha60,
          mergeCommit: { oid: sha60 },
          filesTruncated: true,
          files: [{ path: "README.md", additions: 2, deletions: 0 }],
        },
      ],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      targetRef: sha60,
    });

    assert.equal(rep.medianProdLines, null, "filesTruncated PR must prevent misleading partial overall size median");
    assert.equal(rep.routeBuckets["multi-task"].count, 2, "both PR #60 (4-task plan) and PR #61 (filesTruncated) route to multi-task");
    assert.equal(rep.routeBuckets["multi-task"].medianProdLines, null, "filesTruncated PR in bucket marks bucket size median null");
    assert.equal(rep.routeBuckets["multi-task"].medianNanoAiu, 120000, "3 matching JSONL lines beat 1 line with 5 URL repeats");
    assert.equal(rep.routeBuckets["multi-task"].medianDuplicateReadRate, 9 / 28, "subset view_range [2,3] after [1,4] counts 9/28 duplicate chars");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("T12: trailing newline in view_range output does not mark endLine + 1 as already read", () => {
  const sessionsDir = makeTempDir("sessions-r12");
  try {
    const s = join(sessionsDir, "s-nl");
    mkdirSync(s, { recursive: true });
    writeFileSync(join(s, "workspace.yaml"), "id: s-nl\nrepository: org/app\ncreated_at: 2026-11-10T00:00:00Z\n");
    writeFileSync(
      join(s, "events.jsonl"),
      [
        JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "n1", toolName: "view", arguments: { path: "/w/src/f.js", view_range: [1, 1] } } }),
        JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "n1", success: true, result: { content: "a\n" } } }), // 2 chars, line 1 only
        JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "n2", toolName: "view", arguments: { path: "/w/src/f.js", view_range: [2, 2] } } }),
        JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "n2", success: true, result: { content: "b\n" } } }), // 2 chars, line 2 (disjoint -> 0 dup!)
        JSON.stringify({ type: "tool.execution_start", data: { toolCallId: "n3", toolName: "view", arguments: { path: "/w/src/f.js", view_range: [2, 2] } } }),
        JSON.stringify({ type: "tool.execution_complete", data: { toolCallId: "n3", success: true, result: { content: "b\n" } } }), // 2 chars, line 2 reread -> 2 dup!
        JSON.stringify({ type: "assistant.message", data: { content: "https://github.com/org/app/pull/70" } }),
      ].join("\n") + "\n",
    );
    const out = analyzeSessions([{ number: 70, url: "https://github.com/org/app/pull/70", mergedAt: "2026-11-11T00:00:00Z" }], {
      sessionsDir,
      repo: "org/app",
    });
    assert.equal(out.perPr[70].totalReadChars, 6);
    assert.equal(out.perPr[70].duplicateReadChars, 2, "disjoint [2,2] after newline-terminated [1,1] must add 0 duplicate chars");
    assert.equal(out.perPr[70].duplicateReadRate, 2 / 6);
  } finally {
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("M1-T1: shallow clone refuses blame-backed survival and churn while preserving explicit_ref fixups and recording plan unreadability", () => {
  const originDir = initGitRepo();
  const shallowParent = makeTempDir("shallow-parent");
  const shallowDir = join(shallowParent, "shallow");
  try {
    mkdirSync(join(originDir, "docs/superpowers/plans"), { recursive: true });
    writeFileSync(
      join(originDir, "docs/superpowers/plans/2026-10-20-multi.md"),
      "# Plan\n### Task 1: A\n### Task 2: B\n### Task 3: C\n### Task 4: D\n",
    );
    writeFileSync(join(originDir, "src/feature.js"), "export const a = 1;\nexport const b = 2;\n");
    git(originDir, ["add", "."]);
    git(originDir, ["commit", "-m", "feat: mature (#10)"]);
    const shaMature = git(originDir, ["rev-parse", "HEAD"]);

    writeFileSync(join(originDir, "src/feature.js"), "export const a = 10;\nexport const b = 2;\n");
    git(originDir, ["add", "."]);
    git(originDir, ["commit", "-m", "fix: explicit fixup (#11)"]);
    const sha11 = git(originDir, ["rev-parse", "HEAD"]);

    writeFileSync(join(originDir, "README.md"), "# Example v2\n");
    git(originDir, ["add", "."]);
    git(originDir, ["commit", "-m", "docs: post-window tip"]);
    const shaHead = git(originDir, ["rev-parse", "HEAD"]);

    execFileSync("git", ["clone", "--depth", "1", `file://${originDir}`, shallowDir], {
      env: cleanChildEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    assert.equal(isShallowCheckout(originDir), false);
    assert.equal(isShallowCheckout(shallowDir), true);

    const prs = [
      {
        number: 10,
        title: "feat: mature",
        body: "",
        mergedAt: "2026-10-28T10:00:00Z",
        headRefOid: shaMature,
        mergeCommit: { oid: shaMature },
        files: [
          { path: "docs/superpowers/plans/2026-10-20-multi.md", additions: 5, deletions: 0 },
          { path: "src/feature.js", additions: 2, deletions: 0 },
        ],
      },
      {
        number: 11,
        title: "fix: explicit fixup",
        body: "Fixes #10",
        mergedAt: "2026-11-10T10:00:00Z",
        headRefOid: sha11,
        mergeCommit: { oid: sha11 },
        files: [
          { path: "docs/superpowers/plans/2026-10-20-multi.md", additions: 1, deletions: 0 },
          { path: "src/feature.js", additions: 1, deletions: 1 },
        ],
      },
    ];

    const survival = computeCodeSurvival([prs[0]], { checkoutDir: shallowDir, targetRef: shaHead });
    assert.equal(survival.status, "shallow_clone");
    assert.equal(survival.rate, null);
    assert.equal(survival.coverage, "unavailable");
    assert.deepEqual(survival.unknownBecause, ["shallow_clone"]);

    const fixups = detectFixups(prs, { checkoutDir: shallowDir, windowDays: 14 });
    assert.equal(fixups.status, "shallow_clone");
    assert.equal(fixups.coverage, "partial");
    assert.deepEqual(fixups.unknownBecause, ["shallow_clone"]);
    assert.deepEqual(fixups.fixupPrNumbers, [11], "explicit_ref match still works on shallow clone");

    const rep = collectMetrics({
      repo: "org/app",
      prs,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: shallowDir,
      targetRef: shaHead,
    });
    assert.equal(rep.durability.codeSurvival.status, "shallow_clone");
    assert.equal(rep.durability.codeSurvival.coverage, "unavailable");
    assert.equal(rep.durability.fixupStatus, "shallow_clone");
    assert.equal(rep.durability.fixupPrCount, 1);
    assert.equal(rep.durability.coverage, "partial");
    assert.ok(rep.durability.unknownBecause.includes("shallow_clone"));
    assert.ok(rep.routeBuckets.small.unknownBecause.includes("shallow_clone_plan_unreadable"));

    // SJ-1: PR validated at parent commit sha11 with docs-only tip shaHead on shallow clone must NOT produce a false 0% complete verification
    const ledgerDir = join(shallowParent, "ledger");
    mkdirSync(ledgerDir, { recursive: true });
    writeFileSync(
      join(ledgerDir, "ledger.json"),
      JSON.stringify({ units: { "org/app#12": { repo: "org/app", pr: 12, evidence: [{ kind: "validated", sha: sha11, text: "npm test pass" }] } } }),
    );
    const prAtShallowTip = {
      number: 12,
      title: "feat: tip with ancestor validation",
      body: "",
      mergedAt: "2026-11-11T10:00:00Z",
      headRefOid: shaHead,
      mergeCommit: { oid: shaHead },
      files: [{ path: "src/feature.js", additions: 2, deletions: 0 }, { path: "README.md", additions: 1, deletions: 0 }],
    };
    const shallowEv = verifyPrEvidence(prAtShallowTip, { repo: "org/app", ledgerData: JSON.parse(readFileSync(join(ledgerDir, "ledger.json"), "utf8")), checkoutDir: shallowDir });
    assert.equal(shallowEv.verified, null);
    assert.equal(shallowEv.status, "shallow_clone");

    const shallowVerifyRep = collectMetrics({
      repo: "org/app",
      prs: [prAtShallowTip],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: shallowDir,
      ledgerDir,
      targetRef: shaHead,
    });
    assert.equal(shallowVerifyRep.verification.status, "shallow_clone");
    assert.equal(shallowVerifyRep.verification.rate, null);
    assert.equal(shallowVerifyRep.verification.coverage, "unavailable");
    assert.deepEqual(shallowVerifyRep.verification.unknownBecause, ["shallow_clone"]);
    assert.equal(shallowVerifyRep.durableFirstPassYield.status, "shallow_clone");
  } finally {
    rmSync(originDir, { recursive: true, force: true });
    rmSync(shallowParent, { recursive: true, force: true });
  }
});

test("M1-T2: collectMetrics attaches additive coverage and unknownBecause across complete, partial, and unavailable inputs", () => {
  const dir = initGitRepo();
  const sessionsDir = makeTempDir("sessions-m1-t2");
  try {
    writeFileSync(join(dir, "src/feature.js"), "export const x = 1;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: mature (#1)"]);
    const sha1 = git(dir, ["rev-parse", "HEAD"]);

    writeFileSync(join(dir, "src/next.js"), "export const y = 2;\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "feat: in-window (#2)"]);
    const sha2 = git(dir, ["rev-parse", "HEAD"]);

    const sDir = join(sessionsDir, "s-1");
    mkdirSync(sDir, { recursive: true });
    writeFileSync(join(sDir, "workspace.yaml"), "id: s-1\nrepository: org/app\ncreated_at: 2026-11-10T08:00:00Z\n");
    writeFileSync(
      join(sDir, "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-10T08:00:00Z", type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-10T08:00:10Z", type: "assistant.message", data: { content: "Opened https://github.com/org/app/pull/2" } }),
        JSON.stringify({ timestamp: "2026-11-10T08:00:10Z", type: "assistant.turn_end", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-10T08:00:10Z", type: "session.usage_checkpoint", data: { totalNanoAiu: 1000 } }),
      ].join("\n") + "\n",
    );

    const ledgerPath = join(sessionsDir, "ledger.json");
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        units: {
          "org/app#2": {
            repo: "org/app",
            pr: 2,
            evidence: [{ kind: "validated", sha: sha2, text: "npm test pass" }],
          },
        },
        validations: [],
      }),
    );

    const basePrs = [
      {
        number: 1,
        title: "feat: mature",
        body: "",
        url: "https://github.com/org/app/pull/1",
        createdAt: "2026-10-28T09:00:00Z",
        mergedAt: "2026-10-28T10:00:00Z",
        headRefOid: sha1,
        mergeCommit: { oid: sha1 },
        commits: [{ committedDate: "2026-10-28T08:55:00Z" }],
        files: [{ path: "src/feature.js", additions: 1, deletions: 0 }],
      },
      {
        number: 2,
        title: "feat: in-window",
        body: "",
        url: "https://github.com/org/app/pull/2",
        createdAt: "2026-11-10T09:00:00Z",
        mergedAt: "2026-11-10T10:00:00Z",
        headRefOid: sha2,
        mergeCommit: { oid: sha2 },
        commits: [{ committedDate: "2026-11-10T08:55:00Z" }],
        files: [{ path: "src/next.js", additions: 1, deletions: 0 }],
      },
    ];

    const completeRep = collectMetrics({
      repo: "org/app",
      prs: basePrs,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      ledgerDir: sessionsDir,
      targetRef: sha2,
    });
    assert.deepEqual(completeRep.coverageSummary, { coverage: "complete", unknownBecause: [] });
    assert.equal(completeRep.durability.coverage, "complete");
    assert.equal(completeRep.verification.coverage, "complete");
    assert.equal(completeRep.autonomy.coverage, "complete");
    assert.equal(completeRep.durableFirstPassYield.coverage, "complete");
    assert.equal(completeRep.routeBuckets.small.coverage, "complete");
    assert.match(formatMarkdownReport(completeRep), /\[coverage: complete\]/);

    const partialPrs = [basePrs[0], { ...basePrs[1], filesTruncated: true }];
    const partialRep = collectMetrics({
      repo: "org/app",
      prs: partialPrs,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      ledgerDir: sessionsDir,
      targetRef: sha2,
    });
    assert.equal(partialRep.coverageSummary.coverage, "partial");
    assert.ok(partialRep.coverageSummary.unknownBecause.includes("files_truncated"));
    assert.equal(partialRep.verification.coverage, "partial");
    assert.match(formatMarkdownReport(partialRep), /\[coverage: partial — [^\]]*files_truncated[^\]]*\]/);

    const unavailRep = collectMetrics({
      repo: "org/app",
      prs: basePrs,
      prsTruncated: true,
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      ledgerDir: sessionsDir,
      targetRef: sha2,
    });
    assert.equal(unavailRep.coverageSummary.coverage, "unavailable");
    assert.deepEqual(unavailRep.coverageSummary.unknownBecause, ["prs_truncated"]);
    assert.match(formatMarkdownReport(unavailRep), /\[coverage: unavailable — prs_truncated\]/);

    // CCR-1: Uniquely matched session lacking timestamps and usage checkpoints marks route bucket partial
    const bareSessionsDir = makeTempDir("cov-bare-sessions");
    try {
      const bareSDir = join(bareSessionsDir, "s-bare");
      mkdirSync(bareSDir, { recursive: true });
      writeFileSync(join(bareSDir, "workspace.yaml"), "id: s-bare\nrepository: org/app\ncreated_at: 2026-11-10T08:00:00Z\n");
      writeFileSync(join(bareSDir, "events.jsonl"), `${JSON.stringify({ type: "assistant.message", data: { content: "https://github.com/org/app/pull/2" } })}\n`);
      const bareRep = collectMetrics({
        repo: "org/app",
        prs: basePrs,
        from: "2026-11-06T00:00:00Z",
        to: "2026-11-13T00:00:00Z",
        checkoutDir: dir,
        sessionsDir: bareSessionsDir,
        ledgerDir: sessionsDir,
        targetRef: sha2,
      });
      assert.equal(bareRep.routeBuckets.small.coverage, "partial");
      assert.ok(bareRep.routeBuckets.small.unknownBecause.includes("timing_unavailable"));
      assert.ok(bareRep.routeBuckets.small.unknownBecause.includes("usage_unavailable"));
    } finally {
      rmSync(bareSessionsDir, { recursive: true, force: true });
    }

    // CCR-2: Production PR with non-matching head SHA and no checkoutDir records checkout_unavailable instead of 0% complete
    const noCheckoutUnresolved = collectMetrics({
      repo: "org/app",
      prs: [{ ...basePrs[1], headRefOid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: null,
      sessionsDir,
      ledgerDir: sessionsDir,
    });
    assert.equal(noCheckoutUnresolved.verification.status, "checkout_unavailable");
    assert.equal(noCheckoutUnresolved.verification.rate, null);
    assert.equal(noCheckoutUnresolved.verification.coverage, "unavailable");
    assert.ok(noCheckoutUnresolved.verification.unknownBecause.includes("checkout_unavailable"));
    assert.equal(noCheckoutUnresolved.durableFirstPassYield.status, "checkout_unavailable");

    // CCR-3: Missing head commit locally propagates verification commits_missing into durableFirstPassYield coverage
    const missingHeadRep = collectMetrics({
      repo: "org/app",
      prs: [{ ...basePrs[1], headRefOid: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      ledgerDir: sessionsDir,
      targetRef: sha2,
    });
    assert.equal(missingHeadRep.verification.coverage, "partial");
    assert.ok(missingHeadRep.verification.unknownBecause.includes("commits_missing"));
    assert.equal(missingHeadRep.durableFirstPassYield.coverage, "partial");
    assert.ok(missingHeadRep.durableFirstPassYield.unknownBecause.includes("commits_missing"));

    // CCR-R2-1: Empty commits[] or non-finite commit/createdAt dates stay out of commitInfoCount and mark autonomy commits_missing
    const missingCommitMetaRep = collectMetrics({
      repo: "org/app",
      prs: [
        basePrs[1],
        { ...basePrs[1], number: 3, commits: [] },
        { ...basePrs[1], number: 4, commits: [{ oid: sha2 }] },
        { ...basePrs[1], number: 5, createdAt: "invalid-date", commits: [{ committedDate: "2026-11-10T08:55:00Z" }] },
      ],
      from: "2026-11-06T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      checkoutDir: dir,
      sessionsDir,
      ledgerDir: sessionsDir,
      targetRef: sha2,
    });
    assert.equal(missingCommitMetaRep.autonomy.commitInfoCount, 1);
    assert.equal(missingCommitMetaRep.autonomy.firstPushGreenCount, 1);
    assert.equal(missingCommitMetaRep.autonomy.firstPushGreenRate, 1);
    assert.equal(missingCommitMetaRep.autonomy.coverage, "partial");
    assert.ok(missingCommitMetaRep.autonomy.unknownBecause.includes("commits_missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("M1-T2b: non-shallow blobless partial clone marks diff/rename/blame failures as commits_missing while full-clone deleted files stay complete and explicit-ref fix-ups survive", () => {
  const delOrigin = initGitRepo();
  const bloblessParent = makeTempDir("cov-blobless");
  const bloblessDir = join(bloblessParent, "clone");
  try {
    mkdirSync(join(delOrigin, "src"), { recursive: true });
    writeFileSync(join(delOrigin, "src/gone.js"), "export const a = 1;\nexport const b = 2;\n");
    git(delOrigin, ["add", "src/gone.js"]);
    git(delOrigin, ["commit", "-m", "feat: add gone (#10)"]);
    const shaDel1 = git(delOrigin, ["rev-parse", "HEAD"]);

    rmSync(join(delOrigin, "src/gone.js"));
    writeFileSync(join(delOrigin, "src/live.js"), "export const live = 1;\nexport const live2 = 2;\n");
    git(delOrigin, ["add", "-A"]);
    git(delOrigin, ["commit", "-m", "feat: replace gone with live (#11)"]);
    const shaDel2 = git(delOrigin, ["rev-parse", "HEAD"]);

    writeFileSync(join(delOrigin, "src/live.js"), "export const live = 99;\nexport const live2 = 2;\n");
    git(delOrigin, ["add", "src/live.js"]);
    git(delOrigin, ["commit", "-m", "fix: patch live (#12)"]);
    const shaDel3 = git(delOrigin, ["rev-parse", "HEAD"]);

    // Full clone: genuinely deleted src/gone.js must be status "ok", coverage "complete", 0/2 surviving
    const fullDeletedSurvival = computeCodeSurvival(
      [{ number: 10, mergedAt: "2026-10-20T10:00:00Z", headRefOid: shaDel1, mergeCommit: { oid: shaDel1 }, files: [{ path: "src/gone.js", additions: 2, deletions: 0 }] }],
      { checkoutDir: delOrigin, targetRef: shaDel3 },
    );
    assert.equal(fullDeletedSurvival.status, "ok");
    assert.equal(fullDeletedSurvival.coverage, "complete");
    assert.deepEqual(fullDeletedSurvival.unknownBecause, []);
    assert.equal(fullDeletedSurvival.addedLines, 2);
    assert.equal(fullDeletedSurvival.survivingLines, 0);
    assert.equal(fullDeletedSurvival.rate, 0);

    // Non-shallow blobless clone: add a pure-addition commit shaAddOnly so its --numstat diff succeeds with only shaAddOnly:src/extra.js fetched,
    // while targetRef shaDel3 blobs stay missing so downstream rename/blame guards are directly exercised!
    writeFileSync(join(delOrigin, "src/extra.js"), "export const extra = 1;\nexport const extra2 = 2;\n");
    git(delOrigin, ["add", "src/extra.js"]);
    git(delOrigin, ["commit", "-m", "feat: add extra (#14)"]);
    const shaAddOnly = git(delOrigin, ["rev-parse", "HEAD"]);
    writeFileSync(join(delOrigin, "src/extra.js"), "export const extra = 10;\nexport const extra2 = 2;\n");
    git(delOrigin, ["add", "src/extra.js"]);
    git(delOrigin, ["commit", "-m", "fix: patch extra (#15)"]);
    const shaTarget = git(delOrigin, ["rev-parse", "HEAD"]);

    git(delOrigin, ["config", "uploadpack.allowFilter", "true"]);
    execFileSync("git", ["clone", "--no-checkout", "--filter=blob:none", `file://${delOrigin}`, bloblessDir], { env: cleanChildEnv(), stdio: "ignore" });
    git(bloblessDir, ["cat-file", "-p", `${shaAddOnly}:src/extra.js`]);
    rmSync(delOrigin, { recursive: true, force: true });
    assert.equal(isShallowCheckout(bloblessDir), false);
    // Confirm --numstat diff on shaAddOnly^1..shaAddOnly succeeds in bloblessDir so downstream rename/blame guards are reached:
    const numstatCheck = git(bloblessDir, ["diff", "--no-ext-diff", "--no-textconv", "--numstat", `${shaAddOnly}^1`, shaAddOnly]);
    assert.match(numstatCheck, /2\t0\tsrc\/extra\.js/);

    // 1) Downstream rename/blame fails at targetRef shaTarget because shaTarget:src/extra.js blob is missing -> must NOT report complete 0% survival!
    const bloblessBlameSurvival = computeCodeSurvival(
      [{ number: 14, mergedAt: "2026-10-21T10:00:00Z", headRefOid: shaAddOnly, mergeCommit: { oid: shaAddOnly }, files: [{ path: "src/extra.js", additions: 2, deletions: 0 }] }],
      { checkoutDir: bloblessDir, targetRef: shaTarget },
    );
    assert.equal(bloblessBlameSurvival.status, "commit_missing");
    assert.equal(bloblessBlameSurvival.coverage, "unavailable");
    assert.deepEqual(bloblessBlameSurvival.unknownBecause, ["commits_missing"]);
    assert.equal(bloblessBlameSurvival.rate, null);

    // 2) Initial --numstat diff fails when mergeSha blobs (shaDel1) were never fetched -> also commit_missing
    const bloblessDiffSurvival = computeCodeSurvival(
      [{ number: 10, mergedAt: "2026-10-20T10:00:00Z", headRefOid: shaDel1, mergeCommit: { oid: shaDel1 }, files: [{ path: "src/gone.js", additions: 2, deletions: 0 }] }],
      { checkoutDir: bloblessDir, targetRef: shaTarget },
    );
    assert.equal(bloblessDiffSurvival.status, "commit_missing");
    assert.deepEqual(bloblessDiffSurvival.unknownBecause, ["commits_missing"]);

    // 3) detectFixups retains explicit-reference fix-up (#13 -> #11) while flagging missing blobs on #12 (`diff -U0` / `blame -L` fails)
    const bloblessFixups = detectFixups(
      [
        { number: 11, title: "feat: live", body: "", mergedAt: "2026-10-21T10:00:00Z", headRefOid: shaDel2, mergeCommit: { oid: shaDel2 }, files: [{ path: "src/live.js", additions: 2, deletions: 0 }] },
        { number: 12, title: "fix: patch live", body: "", mergedAt: "2026-10-22T10:00:00Z", headRefOid: shaDel3, mergeCommit: { oid: shaDel3 }, files: [{ path: "src/live.js", additions: 1, deletions: 1 }] },
        { number: 13, title: "fix: explicit ref", body: "Fixes #11", mergedAt: "2026-10-23T10:00:00Z", headRefOid: shaDel3, mergeCommit: { oid: shaDel3 }, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
      ],
      { repo: "org/app", checkoutDir: bloblessDir },
    );
    assert.equal(bloblessFixups.status, "commit_missing");
    assert.equal(bloblessFixups.coverage, "partial");
    assert.deepEqual(bloblessFixups.unknownBecause, ["commits_missing"]);
    assert.deepEqual(bloblessFixups.fixupPrNumbers, [13]);
    assert.deepEqual(bloblessFixups.details, [{ fixupPr: 13, targetPr: 11, method: "explicit_ref" }]);
  } finally {
    rmSync(delOrigin, { recursive: true, force: true });
    rmSync(bloblessParent, { recursive: true, force: true });
  }
});

test("M1-T3 & M1-T4: --forge-provider executes external provider script safely via runMetricsCli and runDevLoopCli and rejects invalid flags", () => {
  const dir = makeTempDir("forge-provider");
  try {
    const argvLogPath = join(dir, "argv.json");
    const providerScript = join(dir, "mock-ado-provider.mjs");
    writeFileSync(
      providerScript,
      [
        'import { writeFileSync } from "node:fs";',
        `writeFileSync(${JSON.stringify(argvLogPath)}, JSON.stringify(process.argv.slice(2)));`,
        "process.stdout.write(JSON.stringify({",
        "  truncated: true,",
        "  prs: [{",
        '    number: 88,',
        '    title: "feat: ado pr",',
        '    body: "",',
        '    url: "https://dev.azure.com/acme/app/_git/app/pullrequest/88",',
        '    createdAt: "2026-12-03T09:00:00.000Z",',
        '    mergedAt: "2026-12-03T10:00:00.000Z",',
        '    headRefOid: "0123456789abcdef0123456789abcdef01234567",',
        '    mergeCommit: { oid: "0123456789abcdef0123456789abcdef01234567" },',
        '    files: [{ path: "README.md", additions: 2, deletions: 0 }],',
        '    commits: [{ committedDate: "2026-12-03T08:55:00.000Z" }]',
        "  }]",
        "}));",
      ].join("\n"),
    );

    const directOut = invokeForgeProvider(providerScript, {
      repo: "acme/app",
      fromIso: "2026-12-01T00:00:00.000Z",
      toIso: "2026-12-08T00:00:00.000Z",
      cutoffMs: Date.parse("2026-11-03T00:00:00.000Z"),
      cwd: dir,
    });
    assert.equal(directOut.length, 1);
    assert.equal(directOut.truncated, true);

    const lines = [];
    const errs = [];
    const code = runDevLoopCli(
      [
        "metrics",
        "--repo",
        "acme/app",
        "--from",
        "2026-12-01T00:00:00.000Z",
        "--to",
        "2026-12-08T00:00:00.000Z",
        "--forge-provider",
        providerScript,
        "--checkout",
        join(dir, "no-git"),
        "--sessions-dir",
        join(dir, "no-sessions"),
        "--ledger-dir",
        join(dir, "no-ledger"),
        "--format",
        "json",
      ],
      { stdout: (l) => lines.push(l), stderr: (l) => errs.push(l) },
    );
    assert.equal(code, 0, `expected exit 0, got stderr: ${errs.join("\n")}`);
    const receivedArgv = JSON.parse(readFileSync(argvLogPath, "utf8"));
    assert.deepEqual(receivedArgv, [
      "--op",
      "merged-prs",
      "--repo",
      "acme/app",
      "--from",
      "2026-12-01T00:00:00.000Z",
      "--to",
      "2026-12-08T00:00:00.000Z",
      "--cutoff",
      "2026-11-03T00:00:00.000Z",
    ]);
    const parsedReport = JSON.parse(lines.join("\n"));
    assert.equal(parsedReport.mergedPrCount, 1);
    assert.equal(parsedReport.prsTruncated, true);
    assert.equal(parsedReport.coverageSummary.coverage, "unavailable");

    // Help advertises --forge-provider
    const helpLines = [];
    assert.equal(runMetricsCli(["--help"], { stdout: (l) => helpLines.push(l), stderr: () => {} }), 0);
    assert.match(helpLines.join("\n"), /--forge-provider/);

    // Reject --prs-file + --forge-provider together
    const conflictErrs = [];
    assert.equal(
      runMetricsCli(["--prs-file", join(dir, "a.json"), "--forge-provider", providerScript], {
        stdout: () => {},
        stderr: (l) => conflictErrs.push(l),
      }),
      1,
    );
    assert.match(conflictErrs.join("\n"), /dev-loop metrics error:/);

    // Reject missing provider or flag-like provider path
    for (const badPath of [join(dir, "does-not-exist.mjs"), "-malicious"]) {
      const badErrs = [];
      assert.equal(
        runMetricsCli(["--repo", "acme/app", "--forge-provider", badPath], {
          stdout: () => {},
          stderr: (l) => badErrs.push(l),
        }),
        1,
      );
      assert.match(badErrs.join("\n"), /dev-loop metrics error:/);
    }

    // Reject malformed JSON output from provider
    const brokenScript = join(dir, "broken.mjs");
    writeFileSync(brokenScript, 'process.stdout.write("not-json");\n');
    const brokenErrs = [];
    assert.equal(
      runMetricsCli(["--repo", "acme/app", "--forge-provider", brokenScript], {
        stdout: () => {},
        stderr: (l) => brokenErrs.push(l),
      }),
      1,
    );
    assert.match(brokenErrs.join("\n"), /dev-loop metrics error:/);

    // SJ-2: Redact secrets on stderr when --forge-provider fails
    const dynPat = `ghp_${"X9y8Z7w6V5u4".repeat(3)}`;
    const dynBearer = `Bearer ${"eyJhbGciOiJIUzI1NiJ9.secretpayload"}`;
    const dynUrl = `https://svc:${"s3cr3tPass"}@ghe.internal/api`;
    const secretScript = join(dir, "leaking-provider.mjs");
    writeFileSync(
      secretScript,
      `process.stderr.write(${JSON.stringify(`auth failed: ${dynPat} | ${dynBearer} | ${dynUrl}`)}); process.exit(2);\n`,
    );
    const leakErrs = [];
    assert.equal(
      runMetricsCli(["--repo", "acme/app", "--forge-provider", secretScript], {
        stdout: () => {},
        stderr: (l) => leakErrs.push(l),
      }),
      1,
    );
    const leakText = leakErrs.join("\n");
    assert.ok(!leakText.includes(dynPat), "PAT must be redacted from stderr");
    assert.ok(!leakText.includes("eyJhbGciOiJIUzI1NiJ9"), "Bearer token must be redacted from stderr");
    assert.ok(!leakText.includes("s3cr3tPass"), "URL credentials must be redacted from stderr");
    assert.match(leakText, /\[REDACTED\]/);

    // SJ-3: Reject directories (including .js-named directory) and resolve symlink target extension
    const fakeJsDir = join(dir, "not-a-file.js");
    mkdirSync(fakeJsDir, { recursive: true });
    const dirErrs = [];
    assert.equal(
      runMetricsCli(["--repo", "acme/app", "--forge-provider", fakeJsDir], {
        stdout: () => {},
        stderr: (l) => dirErrs.push(l),
      }),
      1,
    );
    assert.match(dirErrs.join("\n"), /regular file/i);

    const symlinkBin = join(dir, "ado-provider-link");
    symlinkSync(providerScript, symlinkBin);
    const symOut = invokeForgeProvider(symlinkBin, { repo: "acme/app", cwd: dir });
    assert.equal(symOut.length, 1);

    // SJ-5: Reject invalid --from and --from > --to
    for (const badArgs of [
      ["--repo", "acme/app", "--from", ""],
      ["--repo", "acme/app", "--from", "not-a-date"],
      ["--repo", "acme/app", "--from", "2026-12-10T00:00:00Z", "--to", "2026-12-01T00:00:00Z"],
    ]) {
      const fromErrs = [];
      assert.equal(runMetricsCli(badArgs, { stdout: () => {}, stderr: (l) => fromErrs.push(l) }), 1);
      assert.match(fromErrs.join("\n"), /dev-loop metrics error:/);
    }

    // SJ-7: Accept prsTruncated: true from --forge-provider and --prs-file
    const prsTruncScript = join(dir, "prs-trunc-provider.mjs");
    writeFileSync(prsTruncScript, 'process.stdout.write(JSON.stringify({ prsTruncated: true, prs: [] }));\n');
    const prsTruncOut = invokeForgeProvider(prsTruncScript, { repo: "acme/app", cwd: dir });
    assert.equal(prsTruncOut.truncated, true);

    // CCR-4: Reject explicit empty --forge-provider "" / --forge-provider= and --prs-file ""
    const emptyIsoFlags = ["--sessions-dir", join(dir, "no-sess"), "--ledger-dir", join(dir, "no-led")];
    for (const emptyArgs of [
      ["--forge-provider", "", ...emptyIsoFlags],
      ["--forge-provider=", ...emptyIsoFlags],
      ["--repo", "acme/app", "--forge-provider", "", ...emptyIsoFlags],
      ["--prs-file", "", ...emptyIsoFlags],
    ]) {
      const emptyErrs = [];
      assert.equal(runMetricsCli(emptyArgs, { stdout: () => {}, stderr: (l) => emptyErrs.push(l) }), 1);
      assert.match(emptyErrs.join("\n"), /dev-loop metrics error:/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("S-T1: mergeIntervals merges unsorted, overlapping, and touching intervals while ignoring invalid pairs", () => {
  assert.deepEqual(
    mergeIntervals([
      [5000, 8000],
      [1000, 3000],
      [2500, 4000],
      [4000, 4500], // touching
      [7000, 6000], // negative duration -> ignored
      [NaN, 9000], // NaN -> ignored
      null,
    ]),
    [
      [1000, 4500],
      [5000, 8000],
    ],
  );
  assert.deepEqual(mergeIntervals([]), []);
});

test("S-T2: parseSessionEvents excludes ask_user human waits, reading pauses, and unclosed intervals from activeSec", () => {
  const dir = makeTempDir("speed-t2");
  try {
    const evPath = join(dir, "events.jsonl");
    writeFileSync(
      evPath,
      [
        // Turn 0: 10s model thinking, then 2-hour (7200s) ask_user wait
        JSON.stringify({ timestamp: "2026-11-14T10:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:10.000Z", type: "assistant.message", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:10.000Z", type: "tool.execution_start", data: { toolCallId: "ask1", toolName: "ask_user", arguments: {} } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:10.000Z", type: "tool.execution_complete", data: { toolCallId: "ask1", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:10.000Z", type: "assistant.turn_end", data: { turnId: "0" } }),
        // 40-minute human reading pause before user replies at 12:40:10Z!
        JSON.stringify({ timestamp: "2026-11-14T12:40:10.000Z", type: "user.message", data: { content: "Approved" } }),
        // Turn 1: 5s model thinking + 2s view + unclosed bash call (must not poison activeSec)
        JSON.stringify({ timestamp: "2026-11-14T12:40:10.000Z", type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-14T12:40:15.000Z", type: "assistant.message", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-14T12:40:15.000Z", type: "tool.execution_start", data: { toolCallId: "v1", toolName: "view", arguments: { path: "/a.js" } } }),
        JSON.stringify({ timestamp: "2026-11-14T12:40:17.000Z", type: "tool.execution_complete", data: { toolCallId: "v1", success: true, result: "x" } }),
        JSON.stringify({ timestamp: "2026-11-14T12:40:17.000Z", type: "tool.execution_start", data: { toolCallId: "unclosed", toolName: "bash", arguments: { command: "sleep 999" } } }),
      ].join("\n") + "\n",
    );
    const parsed = parseSessionEvents(evPath);
    assert.equal(parsed.humanWaitSec, 7200);
    assert.equal(parsed.activeSec, 17, "only 10s + 5s model + 2s view = 17s active, excluding 7200s ask_user and 40m reading pause");
    assert.equal(parsed.timeBuckets.modelSec, 15);
    assert.equal(parsed.timeBuckets.ioOtherSec, 2);

    // Timestampless events.jsonl returns activeSec: null (not 0)
    const noTsPath = join(dir, "no-ts.jsonl");
    writeFileSync(noTsPath, JSON.stringify({ type: "assistant.turn_start", data: { turnId: "0" } }) + "\n");
    const noTs = parseSessionEvents(noTsPath);
    assert.equal(noTs.activeSec, null);
    assert.equal(noTs.parallelismFactor, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("S-T3: parseSessionEvents deduplicates parallel subagents, ignores nested evt.agentId events, and classifies 5 boxes", () => {
  const dir = makeTempDir("speed-t3");
  try {
    const evPath = join(dir, "events.jsonl");
    writeFileSync(
      evPath,
      [
        // 4s model turn dispatching 3 parallel 60s subagents (10:00:04 -> 10:01:04)
        JSON.stringify({ timestamp: "2026-11-14T10:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:04.000Z", type: "assistant.message", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:04.000Z", type: "tool.execution_start", data: { toolCallId: "t1", toolName: "task", arguments: {} } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:04.000Z", type: "tool.execution_start", data: { toolCallId: "t2", toolName: "task", arguments: {} } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:04.000Z", type: "tool.execution_start", data: { toolCallId: "t3", toolName: "task", arguments: {} } }),
        // Nested subagent events carrying agentId must NOT inflate modelSec or ioOtherSec!
        JSON.stringify({ timestamp: "2026-11-14T10:00:05.000Z", agentId: "sub-1", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:35.000Z", agentId: "sub-1", type: "assistant.message", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:35.000Z", agentId: "sub-1", type: "tool.execution_start", data: { toolCallId: "sv1", toolName: "view", arguments: { path: "/x.js" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:40.000Z", agentId: "sub-1", type: "tool.execution_complete", data: { toolCallId: "sv1", success: true, result: "abc" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:04.000Z", type: "tool.execution_complete", data: { toolCallId: "t1", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:04.000Z", type: "tool.execution_complete", data: { toolCallId: "t2", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:04.000Z", type: "tool.execution_complete", data: { toolCallId: "t3", success: true } }),
        // Compaction (6s) + Gradle test (20s) + GitHub check-runs poll (30s)
        JSON.stringify({ timestamp: "2026-11-14T10:01:10.000Z", type: "session.compaction_start", data: {} }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:16.000Z", type: "session.compaction_complete", data: {} }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:20.000Z", type: "tool.execution_start", data: { toolCallId: "b1", toolName: "bash", arguments: { command: "./gradlew :app:testDebugUnitTest" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:40.000Z", type: "tool.execution_complete", data: { toolCallId: "b1", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:40.000Z", type: "tool.execution_start", data: { toolCallId: "p1", toolName: "bash", arguments: { command: "gh api repos/o/r/commits/abc/check-runs && sleep 10" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:02:10.000Z", type: "tool.execution_complete", data: { toolCallId: "p1", success: true } }),
      ].join("\n") + "\n",
    );
    const p = parseSessionEvents(evPath);
    assert.equal(p.timeBuckets.modelSec, 10, "4s turn + 6s compaction, ignoring nested sub-1 turn");
    const phase = timing.summarizeTimingWindow(p.timingIntervals, {
      fromMs: Date.parse("2026-11-14T10:00:10Z"), toMs: Date.parse("2026-11-14T10:00:20Z"),
    });
    assert.equal(phase.activeSec, 10);
    assert.equal(phase.timeBuckets.subagentSec, 10);
    assert.equal(phase.timeBuckets.modelSec, 0);
    assert.equal(phase.parallelismFactor, 3);
    assert.equal(p.timeBuckets.subagentSec, 60, "3x60s parallel task calls merge to 60s");
    assert.equal(p.timeBuckets.buildTestSec, 20);
    assert.equal(p.timeBuckets.pollSec, 30);
    assert.equal(p.timeBuckets.ioOtherSec, 0, "nested sub-1 view call must not leak into main ioOtherSec");
    assert.equal(p.activeSec, 120);
    // Tool work sum = 60+60+60 (tasks) + 20 (build) + 30 (poll) = 230s; merged tool clock = 60 + 20 + 30 = 110s
    assert.equal(Number(p.parallelismFactor.toFixed(2)), Number((230 / 110).toFixed(2)));
    assert.equal(p.totalReadChars, 3, "existing duplicate-read character accounting still includes subagent reads");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("S-T4: collectMetrics and formatMarkdownReport compute route medianActiveSec, dominantBottleneck, medianParallelism, and null shared sessions", () => {
  const gitDir = initGitRepo();
  const sessionsDir = makeTempDir("speed-t4-sess");
  try {
    writeFileSync(join(gitDir, "src/a.js"), "export const a = 1;\n");
    git(gitDir, ["add", "."]);
    git(gitDir, ["commit", "-m", "feat: a (#1)"]);
    const sha1 = git(gitDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(gitDir, "src/b.js"), "export const b = 2;\n");
    git(gitDir, ["add", "."]);
    git(gitDir, ["commit", "-m", "feat: b (#2)"]);
    const sha2 = git(gitDir, ["rev-parse", "HEAD"]);

    // Unique session for PR #1 (small): 10s model + 40s poll = 50s active (pollSec = 80%)
    const s1 = join(sessionsDir, "s-1");
    mkdirSync(s1, { recursive: true });
    writeFileSync(join(s1, "workspace.yaml"), "id: s-1\nrepository: org/app\ncreated_at: 2026-11-10T09:00:00Z\n");
    writeFileSync(
      join(s1, "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-10T09:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-10T09:00:10.000Z", type: "assistant.message", data: { turnId: "0", content: "https://github.com/org/app/pull/1" } }),
        JSON.stringify({ timestamp: "2026-11-10T09:00:10.000Z", type: "tool.execution_start", data: { toolCallId: "p1", toolName: "bash", arguments: { command: "gh api repos/org/app/commits/x/check-runs && sleep 10" } } }),
        JSON.stringify({ timestamp: "2026-11-10T09:00:50.000Z", type: "tool.execution_complete", data: { toolCallId: "p1", success: true } }),
      ].join("\n") + "\n",
    );

    // Shared session for PR #2 and PR #3: 300s active -> must be excluded (null) from per-PR route speed!
    const sShared = join(sessionsDir, "s-shared");
    mkdirSync(sShared, { recursive: true });
    writeFileSync(join(sShared, "workspace.yaml"), "id: s-shared\nrepository: org/app\ncreated_at: 2026-11-10T09:00:00Z\n");
    writeFileSync(
      join(sShared, "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-10T09:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-10T09:05:00.000Z", type: "assistant.message", data: { turnId: "0", content: "https://github.com/org/app/pull/2 and https://github.com/org/app/pull/3" } }),
      ].join("\n") + "\n",
    );

    const prs = [
      { number: 1, url: "https://github.com/org/app/pull/1", mergedAt: "2026-11-10T10:00:00Z", headRefOid: sha1, mergeCommit: { oid: sha1 }, files: [{ path: "src/a.js", additions: 1, deletions: 0 }] },
      { number: 2, url: "https://github.com/org/app/pull/2", mergedAt: "2026-11-10T10:30:00Z", headRefOid: sha2, mergeCommit: { oid: sha2 }, files: [{ path: "src/b.js", additions: 1, deletions: 0 }] },
      { number: 3, url: "https://github.com/org/app/pull/3", mergedAt: "2026-11-10T10:45:00Z", headRefOid: sha2, mergeCommit: { oid: sha2 }, files: [{ path: "README.md", additions: 1, deletions: 0 }] },
    ];
    const sessOut = analyzeSessions(prs, { sessionsDir, repo: "org/app" });
    assert.equal(sessOut.perPr[2].activeSec, null, "shared session per-PR activeSec must be null");
    assert.equal(sessOut.perPr[2].parallelismFactor, null);
    assert.equal(sessOut.perPr[2].timeBuckets, null);
    assert.equal(sessOut.sharedSessions[0].activeSec, 300);

    const rep = collectMetrics({
      repo: "org/app",
      prs,
      from: "2026-11-08T00:00:00Z",
      to: "2026-11-13T00:00:00Z",
      sessionsDir,
      checkoutDir: gitDir,
    });
    assert.equal(rep.routeBuckets.small.medianActiveSec, 50);
    assert.equal(rep.routeBuckets.small.dominantBottleneck, "pollSec");
    assert.equal(rep.routeBuckets.small.dominantBottleneckShare, 0.8);
    assert.equal(rep.routeBuckets.small.medianParallelism, 1);
    assert.equal(rep.routeBuckets.trivial.medianActiveSec, null);
    assert.equal(rep.routeBuckets.trivial.dominantBottleneck, null);

    const md = formatMarkdownReport(rep);
    assert.match(md, /Median active \(s\)/);
    assert.match(md, /pollSec \(80\.0%\)/);
    assert.match(md, /1\.00x/);
    assert.match(md, /300\.0s active/);
  } finally {
    rmSync(gitDir, { recursive: true, force: true });
    rmSync(sessionsDir, { recursive: true, force: true });
  }
});

test("S-T6: review regressions — multi-digit sleep, verdict repo slug vs CLI, runtime shellId on read_bash, read_agent/sub-subagent/subagent.failed, and 0s sessions", () => {
  const dir = makeTempDir("speed-t6");
  try {
    const evPath = join(dir, "events.jsonl");
    writeFileSync(
      evPath,
      [
        // 1. Multi-digit `sleep 30` and `divydvd/verdict` repo poll must go to pollSec (not ioOtherSec or buildTestSec!)
        JSON.stringify({ timestamp: "2026-11-14T10:00:00.000Z", type: "tool.execution_start", data: { toolCallId: "p1", toolName: "bash", arguments: { command: "sleep 30" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:30.000Z", type: "tool.execution_complete", data: { toolCallId: "p1", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:30.000Z", type: "tool.execution_start", data: { toolCallId: "p2", toolName: "bash", arguments: { command: "gh api graphql -f query='{reviewThreads}' && gh pr view 9 -R divydvd/verdict && sleep 10s" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:40.000Z", type: "tool.execution_complete", data: { toolCallId: "p2", success: true } }),
        // Plain git command in /copilot-worktrees/verdict/ path -> ioOtherSec; real `verdict run` CLI -> buildTestSec
        JSON.stringify({ timestamp: "2026-11-14T10:00:40.000Z", type: "tool.execution_start", data: { toolCallId: "io1", toolName: "bash", arguments: { command: "git -C /tmp/copilot-worktrees/verdict/main status" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:42.000Z", type: "tool.execution_complete", data: { toolCallId: "io1", success: true } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:42.000Z", type: "tool.execution_start", data: { toolCallId: "vcli", toolName: "bash", arguments: { command: "verdict run login-flow" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:00:50.000Z", type: "tool.execution_complete", data: { toolCallId: "vcli", success: true } }),

        // 2. bash without explicit args.shellId emits runtime `<command with shellId: 1374 ...>`, followed by read_bash({ shellId: "1374" }) -> both in buildTestSec!
        JSON.stringify({ timestamp: "2026-11-14T10:01:00.000Z", type: "tool.execution_start", data: { toolCallId: "b1", toolName: "bash", arguments: { command: "./gradlew :app:testDebugUnitTest" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:30.000Z", type: "tool.execution_complete", data: { toolCallId: "b1", success: true, result: "<command with shellId: 1374 is still running after 30 seconds>" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:01:30.000Z", type: "tool.execution_start", data: { toolCallId: "rb1", toolName: "read_bash", arguments: { shellId: "1374", delay: 120 } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:03:30.000Z", type: "tool.execution_complete", data: { toolCallId: "rb1", success: true, result: "BUILD SUCCESSFUL\n<shellId: 1374 completed with exit code 0>" } }),

        // 3. Single background task (10:04:00 -> 10:05:40 = 100s, ending in subagent.failed) with blocking read_agent(5s..100s) AND nested sub-subagent (10s..50s):
        //    must count 100s subagentSec once with 1.00x serial parallelism!
        JSON.stringify({ timestamp: "2026-11-14T10:04:00.000Z", type: "tool.execution_start", data: { toolCallId: "bg1", toolName: "task", arguments: { mode: "background" } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:04:00.050Z", agentId: "ag-bg-1", parentId: "evt-1", type: "subagent.started", data: { toolCallId: "bg1", executionMode: "background" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:04:00.100Z", type: "tool.execution_complete", data: { toolCallId: "bg1", success: true, result: { content: "Agent started in background with agent_id: ag-bg-1." } } }),
        // Nested sub-subagent inside ag-bg-1 (must be ignored by main subagentBounds!)
        JSON.stringify({ timestamp: "2026-11-14T10:04:10.000Z", agentId: "ag-bg-1", type: "tool.execution_start", data: { toolCallId: "nested-t1", toolName: "task", arguments: {} } }),
        JSON.stringify({ timestamp: "2026-11-14T10:04:10.010Z", agentId: "ag-nested-1", type: "subagent.started", data: { toolCallId: "nested-t1" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:04:50.000Z", agentId: "ag-nested-1", type: "subagent.completed", data: { toolCallId: "nested-t1" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:04:50.010Z", agentId: "ag-bg-1", type: "tool.execution_complete", data: { toolCallId: "nested-t1", success: true } }),
        // Blocking read_agent on ag-bg-1
        JSON.stringify({ timestamp: "2026-11-14T10:04:05.000Z", type: "tool.execution_start", data: { toolCallId: "ra1", toolName: "read_agent", arguments: { agent_id: "ag-bg-1", wait: true } } }),
        JSON.stringify({ timestamp: "2026-11-14T10:05:40.000Z", agentId: "ag-bg-1", type: "subagent.failed", data: { toolCallId: "bg1" } }),
        JSON.stringify({ timestamp: "2026-11-14T10:05:40.000Z", type: "tool.execution_complete", data: { toolCallId: "ra1", success: true } }),
        // Delayed read_agent(wait: false) 7 hours later (17:05:40 -> 17:05:41 = 1s) must NOT bridge the 7-hour idle gap!
        JSON.stringify({ timestamp: "2026-11-14T17:05:40.000Z", type: "tool.execution_start", data: { toolCallId: "ra2", toolName: "read_agent", arguments: { agent_id: "ag-bg-1", wait: false } } }),
        JSON.stringify({ timestamp: "2026-11-14T17:05:41.000Z", type: "tool.execution_complete", data: { toolCallId: "ra2", success: true } }),
      ].join("\n") + "\n",
    );

    const p = parseSessionEvents(evPath);
    assert.equal(p.timeBuckets.pollSec, 40, "30s sleep + 10s reviewThreads/divydvd/verdict poll = 40s");
    assert.equal(p.timeBuckets.ioOtherSec, 2, "only git status in verdict worktree = 2s");
    assert.equal(p.timeBuckets.buildTestSec, 158, "8s verdict CLI + 30s bash + 120s runtime-shellId read_bash = 158s");
    assert.equal(p.timeBuckets.subagentSec, 101, "100s background task + 1s delayed read_agent without bridging 7h gap = 101s");
    assert.equal(Number(p.parallelismFactor.toFixed(2)), 1.0, "strictly serial intervals (including read_agent wait and nested sub-subagent) = 1.00x");

    // 4. Valid 0s (same-ms) session stays included in bucketMediansSec alongside 10s session (median = 5s)
    const sessDir = join(dir, "sessions");
    mkdirSync(join(sessDir, "s0"), { recursive: true });
    mkdirSync(join(sessDir, "s10"), { recursive: true });
    writeFileSync(join(sessDir, "s0", "workspace.yaml"), "id: s0\nrepository: org/app\ncreated_at: 2026-11-14T09:00:00Z\n");
    writeFileSync(
      join(sessDir, "s0", "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-14T09:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T09:00:00.000Z", type: "assistant.message", data: { turnId: "0", content: "https://github.com/org/app/pull/1" } }),
      ].join("\n") + "\n",
    );
    writeFileSync(join(sessDir, "s10", "workspace.yaml"), "id: s10\nrepository: org/app\ncreated_at: 2026-11-14T09:00:00Z\n");
    writeFileSync(
      join(sessDir, "s10", "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-14T09:00:00.000Z", type: "assistant.turn_start", data: { turnId: "0" } }),
        JSON.stringify({ timestamp: "2026-11-14T09:00:10.000Z", type: "assistant.message", data: { turnId: "0", content: "https://github.com/org/app/pull/2" } }),
      ].join("\n") + "\n",
    );
    const zeroRep = collectMetrics({
      repo: "org/app",
      prs: [
        { number: 1, url: "https://github.com/org/app/pull/1", mergedAt: "2026-11-14T10:00:00Z", files: [{ path: "README.md", additions: 1, deletions: 0, changeType: "MODIFIED" }] },
        { number: 2, url: "https://github.com/org/app/pull/2", mergedAt: "2026-11-14T10:05:00Z", files: [{ path: "README.md", additions: 1, deletions: 0, changeType: "MODIFIED" }] },
      ],
      sessionsDir: sessDir,
    });
    assert.equal(zeroRep.routeBuckets.trivial.medianActiveSec, 5);
    assert.equal(zeroRep.routeBuckets.trivial.bucketMediansSec.modelSec, 5, "0s session must be retained in bucketMediansSec");
    assert.equal(zeroRep.routeBuckets.trivial.medianNonMovedProdLines, 0);
    assert.equal(zeroRep.perPrMoveStats[0].nonMovedProdLines, 0);
    assert.equal(zeroRep.perPrMoveStats[0].movedProdLines, 0);
    const testOnlyRep = collectMetrics({
      repo: "org/app",
      prs: [
        { number: 1, url: "https://github.com/org/app/pull/1", mergedAt: "2026-11-14T10:00:00Z", files: [{ path: "scripts/foo.test.mjs", additions: 2, deletions: 0, changeType: "ADDED" }] },
        { number: 2, url: "https://github.com/org/app/pull/2", mergedAt: "2026-11-14T10:05:00Z", files: [{ path: "scripts/bar.test.mjs", additions: 3, deletions: 0, changeType: "ADDED" }] },
      ],
      sessionsDir: sessDir,
    });
    assert.equal(testOnlyRep.routeBuckets.trivial.medianNonMovedProdLines, 0);

    // 5. Copilot Round-1 regressions:
    // (a) assistant.message omitting data.turnId still closes sole numbered open turn ("1")
    // (b) async bash (0..1s) confirmed still running at read_bash (60..61s) with parallel view (10..20s), then completed at read_bash (120..121s)
    const r1Path = join(dir, "r1-round1.jsonl");
    writeFileSync(
      r1Path,
      [
        JSON.stringify({ timestamp: "2026-11-14T11:00:00.000Z", type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-14T11:00:10.000Z", type: "assistant.message", data: { content: "No turnId field" } }),
        JSON.stringify({ timestamp: "2026-11-14T11:01:00.000Z", type: "tool.execution_start", data: { toolCallId: "ab1", toolName: "bash", arguments: { command: "./gradlew assembleDebug", mode: "async" } } }),
        JSON.stringify({ timestamp: "2026-11-14T11:01:01.000Z", type: "tool.execution_complete", data: { toolCallId: "ab1", success: true, result: "<command started in background with shellId: bg-99>" } }),
        JSON.stringify({ timestamp: "2026-11-14T11:01:10.000Z", type: "tool.execution_start", data: { toolCallId: "v99", toolName: "view", arguments: { path: "/a.kt" } } }),
        JSON.stringify({ timestamp: "2026-11-14T11:01:20.000Z", type: "tool.execution_complete", data: { toolCallId: "v99", success: true, result: "ok" } }),
        JSON.stringify({ timestamp: "2026-11-14T11:02:00.000Z", type: "tool.execution_start", data: { toolCallId: "rb99a", toolName: "read_bash", arguments: { shellId: "bg-99", delay: 1 } } }),
        JSON.stringify({ timestamp: "2026-11-14T11:02:01.000Z", type: "tool.execution_complete", data: { toolCallId: "rb99a", success: true, result: "compiling...\n<command with shellId: bg-99 is still running after 1 seconds.>" } }),
        JSON.stringify({ timestamp: "2026-11-14T11:03:00.000Z", type: "tool.execution_start", data: { toolCallId: "rb99b", toolName: "read_bash", arguments: { shellId: "bg-99", delay: 1 } } }),
        JSON.stringify({ timestamp: "2026-11-14T11:03:01.000Z", type: "tool.execution_complete", data: { toolCallId: "rb99b", success: true, result: "BUILD SUCCESSFUL\n<shellId: bg-99 completed with exit code 0>" } }),
      ].join("\n") + "\n",
    );
    const r1 = parseSessionEvents(r1Path);
    assert.equal(r1.timeBuckets.modelSec, 10, "assistant.message without turnId closes sole open turn");
    assert.equal(r1.timeBuckets.buildTestSec, 62, "async shell [0..61s] confirmed running + [120..121s] final read = 62s without bridging [61..120s]");
    assert.equal(r1.timeBuckets.ioOtherSec, 10);
    assert.equal(r1.activeSec, 72, "10s model + 62s merged [0..61, 120..121] (covering 10..20s view) = 72s");
    assert.equal(Number(r1.parallelismFactor.toFixed(2)), Number((72 / 62).toFixed(2)));

    // 6. Synthetic mid-turn auto-dispatch assistant.message (empty content + toolRequests + no turnId/model) must NOT steal open turn "39";
    //    stdout mentioning `shellId: bg-det` before `<shellId: 1861 completed with exit code 0>` must NOT clobber running detached shell `bg-det`;
    //    "shell continues in background" confirms running, and failed stop_bash (`success: false`) does NOT bridge idle time!
    const r1EdgePath = join(dir, "r1-edge.jsonl");
    writeFileSync(
      r1EdgePath,
      [
        // Stale unclosed turn "7" before session.resume must be cleared on resume/next turn_start
        JSON.stringify({ timestamp: "2026-11-14T08:00:00.000Z", type: "assistant.turn_start", data: { turnId: "7" } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:00.000Z", type: "session.resume", data: {} }),
        // Start detached build bg-det at 12:00:00..12:00:01
        JSON.stringify({ timestamp: "2026-11-14T12:00:00.000Z", type: "tool.execution_start", data: { toolCallId: "d1", toolName: "bash", arguments: { command: "node --test", mode: "async", detach: true } } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:01.000Z", type: "tool.execution_complete", data: { toolCallId: "d1", success: true, result: "<command started in detached background with shellId: bg-det>" } }),
        // Sync bash command at 12:00:05..12:00:06 prints `shellId: bg-det` in stdout before its own `<shellId: 1861 completed with exit code 0>` footer!
        JSON.stringify({ timestamp: "2026-11-14T12:00:05.000Z", type: "tool.execution_start", data: { toolCallId: "sync1", toolName: "bash", arguments: { command: "echo checking shellId: bg-det" } } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:06.000Z", type: "tool.execution_complete", data: { toolCallId: "sync1", success: true, result: "checking shellId: bg-det\n<shellId: 1861 completed with exit code 0>" } }),
        // Turn "39" starts at 12:00:10; synthetic auto-dispatch assistant.message at 12:00:11 omits turnId/model; real LLM assistant.message for "39" arrives at 12:00:35 (25s modelSec!)
        JSON.stringify({ timestamp: "2026-11-14T12:00:10.000Z", type: "assistant.turn_start", data: { turnId: "39" } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:11.000Z", type: "assistant.message", data: { content: "", toolRequests: [{ toolCallId: "rb-auto" }] } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:35.000Z", type: "assistant.message", data: { turnId: "39", model: "gemini-4-carbon", content: "Done thinking" } }),
        // Steering-interrupted read_bash at 12:00:50..12:00:51 confirms bg-det still running (0..51s = 51s!)
        JSON.stringify({ timestamp: "2026-11-14T12:00:50.000Z", type: "tool.execution_start", data: { toolCallId: "rb-steer", toolName: "read_bash", arguments: { shellId: "bg-det", delay: 5 } } }),
        JSON.stringify({ timestamp: "2026-11-14T12:00:51.000Z", type: "tool.execution_complete", data: { toolCallId: "rb-steer", success: true, result: "Read interrupted by user steering; shell continues in background." } }),
        // Detached completion read at 12:02:00..12:02:01 (+1s = 52s buildTestSec), followed 1 hour later by failed stop_bash (success: false -> must NOT bridge!)
        JSON.stringify({ timestamp: "2026-11-14T12:02:00.000Z", type: "tool.execution_start", data: { toolCallId: "rb-done", toolName: "read_bash", arguments: { shellId: "bg-det", delay: 1 } } }),
        JSON.stringify({ timestamp: "2026-11-14T12:02:01.000Z", type: "tool.execution_complete", data: { toolCallId: "rb-done", success: true, result: "pass\n<detached command with shellId: bg-det completed with exit code 0>" } }),
        JSON.stringify({ timestamp: "2026-11-14T13:02:00.000Z", type: "tool.execution_start", data: { toolCallId: "sb-fail", toolName: "stop_bash", arguments: { shellId: "bg-det" } } }),
        JSON.stringify({ timestamp: "2026-11-14T13:02:01.000Z", type: "tool.execution_complete", data: { toolCallId: "sb-fail", success: false, result: "No active shell" } }),
      ].join("\n") + "\n",
    );
    const r1Edge = parseSessionEvents(r1EdgePath);
    assert.equal(r1Edge.timeBuckets.modelSec, 25, "turn 39 keeps full 25s modelSec despite mid-turn synthetic assistant.message and prior unclosed turn 7");
    assert.equal(r1Edge.timeBuckets.buildTestSec, 52, "bg-det stays intact across stdout shellId collision: [0..51s] steering-confirmed + [120..121s] detached completion = 52s");

    // 7. User-backgrounded shell footers (`moved to background by the user` and `is running in the background`)
    const r1UserBgPath = join(dir, "r1-userbg.jsonl");
    writeFileSync(
      r1UserBgPath,
      [
        JSON.stringify({ timestamp: "2026-11-14T15:00:00.000Z", type: "tool.execution_start", data: { toolCallId: "ub1", toolName: "bash", arguments: { command: "./gradlew :app:testDebugUnitTest" } } }),
        JSON.stringify({ timestamp: "2026-11-14T15:00:05.000Z", type: "tool.execution_complete", data: { toolCallId: "ub1", success: true, result: "<command with shellId: 3562 moved to background by the user. You will be automatically notified when it completes.>" } }),
        JSON.stringify({ timestamp: "2026-11-14T15:01:00.000Z", type: "tool.execution_start", data: { toolCallId: "ub-r1", toolName: "read_bash", arguments: { shellId: "3562", delay: 2 } } }),
        JSON.stringify({ timestamp: "2026-11-14T15:01:02.000Z", type: "tool.execution_complete", data: { toolCallId: "ub-r1", success: true, result: "running...\n<command with shellId: 3562 is running in the background after the user moved it off the main turn.>" } }),
        JSON.stringify({ timestamp: "2026-11-14T15:01:20.000Z", type: "tool.execution_start", data: { toolCallId: "ub-stop", toolName: "stop_bash", arguments: { shellId: "3562" } } }),
        JSON.stringify({ timestamp: "2026-11-14T15:01:21.000Z", type: "tool.execution_complete", data: { toolCallId: "ub-stop", success: true, result: "Stopped" } }),
      ].join("\n") + "\n",
    );
    assert.equal(parseSessionEvents(r1UserBgPath).timeBuckets.buildTestSec, 81, "user-backgrounded shell [0..81s] up to successful stop_bash = 81s");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("T-M5-1: mixed-host Copilot and non-Copilot PRs preserve Git/GitHub metrics and report unmatched_non_copilot_or_missing_session", () => {
  const root = makeTempDir("m5-mixed");
  const gitDir = initGitRepo();
  try {
    // Matured PR #10 (21 days before nowIso): adds 10 production lines in src/matured.js
    const maturedLines = Array.from({ length: 10 }, (_, i) => `export const m${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(gitDir, "src/matured.js"), maturedLines);
    git(gitDir, ["add", "src/matured.js"]);
    git(gitDir, ["commit", "-m", "feat: matured pr (#10)"]);
    const sha10 = git(gitDir, ["rev-parse", "HEAD"]);

    // In-window Copilot PR #41 (small: 20 prod lines)
    const copilotLines = Array.from({ length: 20 }, (_, i) => `export const c${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(gitDir, "src/copilot.js"), copilotLines);
    git(gitDir, ["add", "src/copilot.js"]);
    git(gitDir, ["commit", "-m", "feat: copilot feature (#41)"]);
    const sha41 = git(gitDir, ["rev-parse", "HEAD"]);

    // In-window Claude Code PR #42 (trivial: docs only)
    writeFileSync(join(gitDir, "README.md"), "# Example\n\nUpdated from Claude Code.\n");
    git(gitDir, ["add", "README.md"]);
    git(gitDir, ["commit", "-m", "docs: claude readme (#42)"]);
    const sha42 = git(gitDir, ["rev-parse", "HEAD"]);

    // In-window Gemini CLI PR #43 (multi-task: 130 prod lines)
    const geminiLines = Array.from({ length: 130 }, (_, i) => `export const g${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(gitDir, "src/gemini.js"), geminiLines);
    git(gitDir, ["add", "src/gemini.js"]);
    git(gitDir, ["commit", "-m", "feat: gemini adapter (#43)"]);
    const sha43 = git(gitDir, ["rev-parse", "HEAD"]);

    // In-window Claude Code fix-up PR #44: overwrites 2 of PR #10's lines in src/matured.js
    const churnedLines = [
      "export const m0 = 100;",
      "export const m1 = 101;",
      ...Array.from({ length: 8 }, (_, i) => `export const m${i + 2} = ${i + 2};`),
    ].join("\n") + "\n";
    writeFileSync(join(gitDir, "src/matured.js"), churnedLines);
    git(gitDir, ["add", "src/matured.js"]);
    git(gitDir, ["commit", "-m", "fix: follow-up on #10 (#44)"]);
    const sha44 = git(gitDir, ["rev-parse", "HEAD"]);

    // Copilot work-ledger only records Copilot PR #41 (and older #10); Claude/Gemini PRs #43 and #44 have no work-ledger entries
    const ledgerDir = join(root, "ledger");
    mkdirSync(ledgerDir, { recursive: true });
    writeFileSync(
      join(ledgerDir, "ledger.json"),
      JSON.stringify({
        units: {
          "org/app#10": { repo: "org/app", evidence: [{ kind: "validated", sha: sha10 }] },
          "org/app#41": { repo: "org/app", evidence: [{ kind: "validated", sha: sha41 }] },
        },
        validations: [],
      }),
    );

    // ~/.copilot/session-state has sessions for #10, #41, and another repo, but NONE for #42, #43, or #44
    const sessionsDir = join(root, "sessions");
    mkdirSync(join(sessionsDir, "s-10"), { recursive: true });
    mkdirSync(join(sessionsDir, "s-41"), { recursive: true });
    mkdirSync(join(sessionsDir, "s-other"), { recursive: true });
    writeFileSync(
      join(sessionsDir, "s-10", "workspace.yaml"),
      "id: s-10\nrepository: org/app\ncreated_at: 2026-10-30T09:00:00Z\n",
    );
    writeFileSync(
      join(sessionsDir, "s-10", "events.jsonl"),
      JSON.stringify({ timestamp: "2026-10-30T09:05:00Z", type: "assistant.message", data: { content: "Opened https://github.com/org/app/pull/10" } }) + "\n",
    );
    writeFileSync(
      join(sessionsDir, "s-41", "workspace.yaml"),
      "id: s-41\nrepository: org/app\ncreated_at: 2026-11-12T09:00:00Z\n",
    );
    writeFileSync(
      join(sessionsDir, "s-41", "events.jsonl"),
      [
        JSON.stringify({ timestamp: "2026-11-12T09:00:00Z", type: "user.message", data: { content: "Implement feature 41" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:05Z", type: "assistant.turn_start", data: { turnId: "1" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:25Z", type: "assistant.message", data: { turnId: "1", content: "Opened https://github.com/org/app/pull/41 (relates to #42 and #43)" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:30Z", type: "user.message", data: { content: "Remember small PRs" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:35Z", type: "assistant.turn_start", data: { turnId: "2" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:45Z", type: "assistant.message", data: { turnId: "2", content: "Updated https://github.com/org/app/pull/41" } }),
        JSON.stringify({ timestamp: "2026-11-12T09:00:46Z", type: "session.usage_checkpoint", data: { totalNanoAiu: 400000 } }),
      ].join("\n") + "\n",
    );
    writeFileSync(
      join(sessionsDir, "s-other", "workspace.yaml"),
      "id: s-other\nrepository: org/other\ncreated_at: 2026-11-12T09:00:00Z\n",
    );
    writeFileSync(
      join(sessionsDir, "s-other", "events.jsonl"),
      JSON.stringify({ timestamp: "2026-11-12T09:05:00Z", type: "assistant.message", data: { content: "Opened https://github.com/org/other/pull/42" } }) + "\n",
    );

    // Intentionally pass in-window PRs out of numeric order (#44, #41, #43, #42) to verify sorted unmatchedPrNumbers
    const prs = [
      {
        number: 10,
        title: "feat: matured pr",
        url: "https://github.com/org/app/pull/10",
        createdAt: "2026-10-30T09:30:00Z",
        mergedAt: "2026-10-30T10:00:00Z",
        mergeCommit: { oid: sha10 },
        headRefOid: sha10,
        body: "Initial matured PR",
        commits: [{ committedDate: "2026-10-30T09:20:00Z" }],
        files: [{ path: "src/matured.js", additions: 10, deletions: 0 }],
      },
      {
        number: 44,
        title: "fix: follow-up on #10",
        url: "https://github.com/org/app/pull/44",
        createdAt: "2026-11-11T14:30:00Z",
        mergedAt: "2026-11-11T15:00:00Z",
        mergeCommit: { oid: sha44 },
        headRefOid: sha44,
        body: "Fixes #10 from Claude Code",
        commits: [{ committedDate: "2026-11-11T14:20:00Z" }],
        files: [{ path: "src/matured.js", additions: 2, deletions: 2 }],
      },
      {
        number: 41,
        title: "feat: copilot feature",
        url: "https://github.com/org/app/pull/41",
        createdAt: "2026-11-12T09:30:00Z",
        mergedAt: "2026-11-12T10:00:00Z",
        mergeCommit: { oid: sha41 },
        headRefOid: sha41,
        body: "Copilot PR",
        commits: [{ committedDate: "2026-11-12T09:25:00Z" }],
        files: [{ path: "src/copilot.js", additions: 20, deletions: 0 }],
      },
      {
        number: 43,
        title: "feat: gemini adapter",
        url: "https://github.com/org/app/pull/43",
        createdAt: "2026-11-13T11:00:00Z",
        mergedAt: "2026-11-13T12:00:00Z",
        mergeCommit: { oid: sha43 },
        headRefOid: sha43,
        body: "Gemini CLI PR",
        commits: [
          { committedDate: "2026-11-13T10:50:00Z" },
          { committedDate: "2026-11-13T11:30:00Z" },
        ],
        files: [{ path: "src/gemini.js", additions: 130, deletions: 0 }],
      },
      {
        number: 42,
        title: "docs: claude readme",
        url: "https://github.com/org/app/pull/42",
        createdAt: "2026-11-12T13:30:00Z",
        mergedAt: "2026-11-12T14:00:00Z",
        mergeCommit: { oid: sha42 },
        headRefOid: sha42,
        body: "Claude Code docs PR",
        commits: [{ committedDate: "2026-11-12T13:20:00Z" }],
        files: [{ path: "README.md", additions: 2, deletions: 0 }],
      },
    ];

    const sessOut = analyzeSessions(prs, {
      sessionsDir,
      repo: "org/app",
      windowPrNumbers: [44, 41, 43, 42],
    });
    assert.equal(sessOut.mappedCount, 1);
    assert.deepEqual(sessOut.unmatchedPrNumbers, [42, 43, 44], "unmatchedPrNumbers must be sorted ascending");
    for (const unmatchedNum of [42, 43, 44]) {
      assert.deepEqual(sessOut.perPr[unmatchedNum], {
        sessionId: null,
        sharedSession: false,
        attribution: "unmatched_non_copilot_or_missing_session",
        totalNanoAiu: null,
        modelCalls: null,
        duplicateReadRate: null,
        ownerRepeatMessages: null,
        activeSec: null,
        humanWaitSec: null,
        parallelismFactor: null,
        timeBuckets: null,
        phaseTiming: {
          basis: "session_start_and_pr_timestamps",
          ...Object.fromEntries(["beforePr", "prOpen", "afterMerge"].map((key) => [key, {
            fromMs: null, toMs: null, status: "unmatched_non_copilot_or_missing_session",
            activeSec: null, humanWaitSec: null, parallelismFactor: null, timeBuckets: null,
          }])),
        },
      });
    }

    const mixed = collectMetrics({
      repo: "org/app",
      prs,
      from: "2026-11-08T12:00:00Z",
      to: "2026-11-15T12:00:00Z",
      maturityDays: 14,
      checkoutDir: gitDir,
      ledgerDir,
      sessionsDir,
    });

    // 1. All Git and GitHub metrics remain intact across Copilot + Claude + Gemini PRs
    assert.equal(mixed.mergedPrCount, 4);
    assert.equal(mixed.durability.codeSurvival.survivingLines, 8);
    assert.equal(mixed.durability.codeSurvival.addedLines, 10);
    assert.equal(mixed.durability.codeSurvival.rate, 0.8);
    assert.equal(mixed.durability.fixupStatus, "ok");
    assert.equal(mixed.durability.fixupPrCount, 1);
    assert.equal(mixed.autonomy.firstPushGreenCount, 3);
    assert.equal(mixed.autonomy.commitInfoCount, 4);
    assert.equal(mixed.autonomy.firstPushGreenRate, 0.75);
    assert.equal(mixed.medianProdLines, 12); // median of [0, 4, 20, 130] -> (4 + 20) / 2 = 12
    assert.equal(mixed.routeBuckets.trivial.count, 1);
    assert.equal(mixed.routeBuckets.small.count, 2);
    assert.equal(mixed.routeBuckets["multi-task"].count, 1);
    assert.equal(mixed.routeBuckets["multi-task"].medianProdLines, 130);
    assert.equal(mixed.verification.verifiedCount, 2); // #41 ledger + #42 exempt_no_prod_code
    assert.equal(mixed.verification.verifiableCount, 4);
    assert.equal(mixed.verification.rate, 0.5);

    // 2. Session-only metrics cover ONLY matched Copilot PR #41 without cross-attribution or null crashes
    assert.equal(mixed.routeBuckets.trivial.uniqueSessions, 0);
    assert.equal(mixed.routeBuckets.trivial.medianNanoAiu, null);
    assert.equal(mixed.routeBuckets["multi-task"].uniqueSessions, 0);
    assert.equal(mixed.routeBuckets["multi-task"].meanModelCalls, null);
    assert.equal(mixed.routeBuckets.small.uniqueSessions, 1);
    assert.equal(mixed.routeBuckets.small.medianNanoAiu, 400000);
    assert.equal(mixed.routeBuckets.small.meanModelCalls, 2);
    assert.deepEqual(mixed.autonomy.unmatchedPrNumbers, [42, 43, 44]);
    assert.equal(mixed.autonomy.ownerRepeatMessages, 1);
    assert.equal(mixed.durableFirstPassYield.status, "ok");
    assert.equal(mixed.durableFirstPassYield.eligibleCount, 1); // #41 only

    const mixedMd = formatMarkdownReport(mixed);
    assert.match(
      mixedMd,
      /\| Unmatched PRs \(non-Copilot or missing session\) \| unmatched_non_copilot_or_missing_session on #42, #43, #44 \| observe \|/,
    );
    assert.doesNotMatch(mixedMd, /n\/a \(ok\)/);

    // 3. All-unmatched window (only non-Copilot PRs #42, #43, #44 in window; mappedCount === 0 while windowPrs.length > 0)
    const nonCopilotOnly = collectMetrics({
      repo: "org/app",
      prs: prs.filter((p) => p.number !== 41),
      from: "2026-11-08T12:00:00Z",
      to: "2026-11-15T12:00:00Z",
      maturityDays: 14,
      checkoutDir: gitDir,
      ledgerDir,
      sessionsDir,
    });
    assert.equal(nonCopilotOnly.mergedPrCount, 3);
    assert.deepEqual(nonCopilotOnly.autonomy.unmatchedPrNumbers, [42, 43, 44]);
    assert.equal(
      nonCopilotOnly.autonomy.ownerRepeatMessages,
      null,
      "must NOT report ownerRepeatMessages as 0 when mappedCount === 0 and windowPrs.length > 0",
    );
    assert.equal(
      nonCopilotOnly.durableFirstPassYield.status,
      "unmatched_non_copilot_or_missing_session",
      "yieldStatus must report unmatched_non_copilot_or_missing_session when all in-window PRs lack Copilot sessions",
    );
    assert.equal(nonCopilotOnly.durableFirstPassYield.rate, null);

    const nonCopilotMd = formatMarkdownReport(nonCopilotOnly);
    assert.match(
      nonCopilotMd,
      /\| Durable first-pass yield \| n\/a \(unmatched_non_copilot_or_missing_session\) \| 90\.0% or higher \|/,
    );
    assert.match(
      nonCopilotMd,
      /\| Owner repeat-rule messages \(matched sessions\) \| n\/a \(unmatched_non_copilot_or_missing_session\) \| 0 \|/,
    );
    assert.match(
      nonCopilotMd,
      /\| Unmatched PRs \(non-Copilot or missing session\) \| unmatched_non_copilot_or_missing_session on #42, #43, #44 \| observe \|/,
    );
    assert.doesNotMatch(
      nonCopilotMd,
      /\| Owner repeat-rule messages \(matched sessions\) \| 0 \|/,
    );
    assert.doesNotMatch(nonCopilotMd, /n\/a \(ok\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(gitDir, { recursive: true, force: true });
  }
});

test("CLI entry resolves .bin symlinks and exports runMetricsCli with --help and invalid-option handling", () => {
  const dir = makeTempDir("metrics-symlink");
  try {
    assert.equal(typeof timing.runMetricsCli, "function");
    const helpLines = [];
    assert.equal(timing.runMetricsCli(["--help"], { stdout: (s) => helpLines.push(s) }), 0);
    assert.match(helpLines.join("\n"), /Usage:.*metrics/i);

    const errLines = [];
    const emptyOpts = ["--ledger-dir", join(dir, "no-ledger"), "--sessions-dir", join(dir, "no-sessions")];
    assert.equal(timing.runMetricsCli(["--unknown-flag"], { stderr: (s) => errLines.push(s) }), 1);
    assert.match(errLines.join("\n"), /unknown/i);
    assert.equal(timing.runMetricsCli(["--format", "yaml", ...emptyOpts], { stderr: (s) => errLines.push(s) }), 1);
    assert.equal(timing.runMetricsCli(["--maturity-days", "abc", ...emptyOpts], { stderr: (s) => errLines.push(s) }), 1);
    assert.equal(timing.runMetricsCli(["--maturity-days", "-1", ...emptyOpts], { stderr: (s) => errLines.push(s) }), 1);

    const binDir = join(dir, ".bin");
    mkdirSync(binDir);
    const shim = join(binDir, "dev-loop-metrics");
    symlinkSync(resolve("scripts/collect-metrics.mjs"), shim);
    const prsPath = join(dir, "prs.json");
    writeFileSync(prsPath, "[]");
    const cleanEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS" && !k.startsWith("GIT_"),
      ),
    );

    const raw = execFileSync(
      process.execPath,
      [
        shim,
        "--repo",
        "org/app",
        "--prs-file",
        prsPath,
        "--ledger-dir",
        join(dir, "no-ledger"),
        "--sessions-dir",
        join(dir, "no-sessions"),
        "--format",
        "json",
      ],
      { encoding: "utf8", env: cleanEnv },
    );
    const parsed = JSON.parse(raw);
    assert.equal(parsed.mergedPrCount, 0);

    const rollingPrsPath = join(dir, "rolling-prs.json");
    writeFileSync(
      rollingPrsPath,
      JSON.stringify([
        { number: 11, title: "Old PR", mergedAt: "2026-11-20T00:00:00Z", createdAt: "2026-11-19T23:00:00Z", body: "", files: [], commits: [] },
        { number: 12, title: "Recent PR", mergedAt: "2026-12-03T12:00:00Z", createdAt: "2026-12-03T11:00:00Z", body: "", files: [], commits: [] },
        { number: 13, title: "After-window PR", mergedAt: "2026-12-06T00:00:00Z", createdAt: "2026-12-05T23:00:00Z", body: "", files: [], commits: [] },
      ]),
    );
    const fixedNowMs = Date.parse("2026-12-05T00:00:00Z");
    const rollingOut = [];
    assert.equal(
      timing.runMetricsCli(
        ["--prs-file", rollingPrsPath, "--days", "7", "--format", "json", ...emptyOpts],
        { stdout: (s) => rollingOut.push(s), nowMs: fixedNowMs },
      ),
      0,
    );
    const rollingReport = JSON.parse(rollingOut.join("\n"));
    assert.equal(rollingReport.window.from, "2026-11-28T00:00:00.000Z");
    assert.equal(rollingReport.window.to, "2026-12-05T00:00:00.000Z");
    assert.equal(rollingReport.mergedPrCount, 1);

    const toAnchoredOut = [];
    assert.equal(
      timing.runMetricsCli(
        ["--prs-file", rollingPrsPath, "--days", "7", "--to", "2026-12-04T00:00:00Z", "--format", "json", ...emptyOpts],
        { stdout: (s) => toAnchoredOut.push(s), nowMs: fixedNowMs },
      ),
      0,
    );
    assert.equal(JSON.parse(toAnchoredOut.join("\n")).window.from, "2026-11-27T00:00:00.000Z");

    // Verify nowMs forwards into collectMetrics matureCutoffMs so future fixedNowMs (without --to) evaluates 14-day survival deterministically
    const survivalRepo = initGitRepo();
    try {
      writeFileSync(join(survivalRepo, "src/index.js"), "export const x = 1;\n");
      git(survivalRepo, ["add", "src/index.js"]);
      git(survivalRepo, ["commit", "-q", "-m", "feat: add index"]);
      const sha = git(survivalRepo, ["rev-parse", "HEAD"]);
      const futurePrsPath = join(dir, "future-prs.json");
      writeFileSync(
        futurePrsPath,
        JSON.stringify([
          {
            number: 21,
            title: "Future cohort PR",
            mergedAt: "2099-01-01T00:00:00Z",
            createdAt: "2098-12-31T23:00:00Z",
            mergeCommit: { oid: sha },
            headRefOid: sha,
            body: "",
            files: [{ path: "src/index.js", additions: 1, deletions: 0 }],
            commits: [{ oid: sha }],
          },
        ]),
      );
      const futureOut = [];
      assert.equal(
        timing.runMetricsCli(
          ["--prs-file", futurePrsPath, "--checkout", survivalRepo, "--days", "21", "--format", "json", ...emptyOpts],
          { stdout: (s) => futureOut.push(s), nowMs: Date.parse("2099-01-16T00:00:00Z") },
        ),
        0,
      );
      const futureReport = JSON.parse(futureOut.join("\n"));
      assert.equal(futureReport.durability.codeSurvival.status, "ok");
      assert.equal(futureReport.durability.codeSurvival.survivingLines, 1);
    } finally {
      rmSync(survivalRepo, { recursive: true, force: true });
    }

    for (const [badArgs, pattern] of [
      [["--days", "0", ...emptyOpts], /--days/i],
      [["--days=-3", ...emptyOpts], /Invalid --days "-3"/i],
      [["--days", "abc", ...emptyOpts], /--days/i],
      [["--days", "7", "--from", "2026-12-01T00:00:00Z", ...emptyOpts], /--days/i],
      [["--days", "7", "--to", "", ...emptyOpts], /Invalid --to/i],
      [["--days", "7", "--to", "not-a-date", ...emptyOpts], /Invalid --to/i],
    ]) {
      const badErr = [];
      assert.equal(timing.runMetricsCli(badArgs, { stderr: (s) => badErr.push(s), nowMs: fixedNowMs }), 1);
      assert.match(badErr.join("\n"), pattern);
    }

    const outJsonPath = join(dir, "nested", "report.json");
    const jsonOut = [];
    const jsonErr = [];
    assert.equal(
      timing.runMetricsCli(["--output", outJsonPath, "--format", "json", ...emptyOpts], {
        cwd: dir,
        stdout: (s) => jsonOut.push(s),
        stderr: (s) => jsonErr.push(s),
        nowMs: fixedNowMs,
      }),
      0,
    );
    assert.equal(jsonOut.length, 0);
    assert.match(jsonErr.join("\n"), /Wrote json report/);
    const parsedJson = JSON.parse(readFileSync(outJsonPath, "utf8"));
    assert.equal(typeof parsedJson.window, "object");

    const outMdPath = join(dir, "report.md");
    const mdOut = [];
    const mdErr = [];
    assert.equal(
      timing.runMetricsCli(["-o", outMdPath, ...emptyOpts], {
        cwd: dir,
        stdout: (s) => mdOut.push(s),
        stderr: (s) => mdErr.push(s),
        nowMs: fixedNowMs,
      }),
      0,
    );
    assert.equal(mdOut.length, 0);
    assert.match(mdErr.join("\n"), /Wrote markdown report/);
    assert.match(readFileSync(outMdPath, "utf8"), /# /);

    // Safety regressions:
    // 1. Higher ancestor symlink (outsideDir <- ancestorLink/sub/report.md) must fail closed.
    const outsideTarget = join(dir, "outside-target");
    mkdirSync(outsideTarget, { recursive: true });
    const ancestorLink = join(dir, "ancestor-link");
    symlinkSync(outsideTarget, ancestorLink);
    const ancErr = [];
    assert.equal(
      timing.runMetricsCli(["--output", join("ancestor-link", "sub", "nested", "report.md"), ...emptyOpts], {
        cwd: dir,
        stdout: () => {},
        stderr: (s) => ancErr.push(s),
        nowMs: fixedNowMs,
      }),
      1,
    );
    assert.match(ancErr.join("\n"), /symlink/i);
    assert.deepEqual(readdirSync(outsideTarget), []);

    // 2. Dangling destination symlink must fail closed without creating the target.
    const danglingTarget = join(dir, "nonexistent-target.md");
    const danglingLink = join(dir, "dangling-report.md");
    symlinkSync(danglingTarget, danglingLink);
    const dangErr = [];
    assert.equal(
      timing.runMetricsCli(["--output", "dangling-report.md", ...emptyOpts], {
        cwd: dir,
        stdout: () => {},
        stderr: (s) => dangErr.push(s),
        nowMs: fixedNowMs,
      }),
      1,
    );
    assert.match(dangErr.join("\n"), /symlink/i);

    // 3. Partial/failed staged write must preserve existing bytes, permissions, and leave no temp files.
    const guardedOutDir = join(dir, "guarded");
    mkdirSync(guardedOutDir, { recursive: true });
    const existingReport = join(guardedOutDir, "existing.md");
    writeFileSync(existingReport, "ORIGINAL_REPORT_BYTES\n", "utf8");
    chmodSync(existingReport, 0o640);
    const beforeMode = statSync(existingReport).mode & 0o777;
    const failErr = [];
    assert.equal(
      timing.runMetricsCli(["--output", join("guarded", "existing.md"), ...emptyOpts], {
        cwd: dir,
        stdout: () => {},
        stderr: (s) => failErr.push(s),
        nowMs: fixedNowMs,
        stageWrite: (tmpPath) => {
          writeFileSync(tmpPath, "PARTIAL_", "utf8");
          throw new Error("simulated partial write failure");
        },
      }),
      1,
    );
    assert.match(failErr.join("\n"), /simulated partial write failure/);
    assert.equal(readFileSync(existingReport, "utf8"), "ORIGINAL_REPORT_BYTES\n");
    assert.equal(statSync(existingReport).mode & 0o777, beforeMode);
    assert.deepEqual(readdirSync(guardedOutDir), ["existing.md"]);

    // Successful overwrite preserves existing file permissions as well.
    assert.equal(
      timing.runMetricsCli(["--output", join("guarded", "existing.md"), ...emptyOpts], {
        cwd: dir,
        stdout: () => {},
        stderr: () => {},
        nowMs: fixedNowMs,
      }),
      0,
    );
    assert.match(readFileSync(existingReport, "utf8"), /# /);
    assert.equal(statSync(existingReport).mode & 0o777, beforeMode);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reports move-adjusted perPrMoveStats and medianNonMovedProdLines while preserving medianProdLines and Markdown columns", () => {
  const repoDir = initGitRepo();
  try {
    const movedBody = Array.from({ length: 40 }, (_, i) => `export const orderRule${i} = ${i * 5 + 1};`);
    writeFileSync(
      join(repoDir, "src/OrderCoordinator.js"),
      ["export const keepCoordinator = true;", ...movedBody, ""].join("\n"),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "seed coordinator"]);

    // PR #101: move 40 lines to src/OrderRules.js + 10 glue lines in src/OrderCoordinator.js (raw prodLines = 90, moved = 40, nonMoved = 10)
    const glueLines = Array.from({ length: 10 }, (_, i) => `export const delegateOrderRule${i} = () => ${i};`);
    writeFileSync(
      join(repoDir, "src/OrderCoordinator.js"),
      ["export const keepCoordinator = true;", ...glueLines, ""].join("\n"),
    );
    writeFileSync(join(repoDir, "src/OrderRules.js"), [...movedBody, ""].join("\n"));
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "refactor: extract order rules"]);
    const sha101 = git(repoDir, ["rev-parse", "HEAD"]);

    // PR #102: add 30 net-new lines in src/NewFeature.js (raw prodLines = 30, moved = 0, nonMoved = 30)
    const netNewLines = Array.from({ length: 30 }, (_, i) => `export const featureFlag${i} = ${i + 1};`);
    writeFileSync(join(repoDir, "src/NewFeature.js"), [...netNewLines, ""].join("\n"));
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "feat: add feature flags"]);
    const sha102 = git(repoDir, ["rev-parse", "HEAD"]);

    const prs = [
      {
        number: 101,
        title: "refactor: extract order rules",
        mergedAt: "2026-12-20T10:00:00Z",
        createdAt: "2026-12-20T09:00:00Z",
        mergeCommit: { oid: sha101 },
        headRefOid: sha101,
        body: "",
        files: [
          { path: "src/OrderCoordinator.js", additions: 10, deletions: 40 },
          { path: "src/OrderRules.js", additions: 40, deletions: 0 },
        ],
        commits: [{ committedDate: "2026-12-20T08:55:00Z" }],
      },
      {
        number: 102,
        title: "feat: add feature flags",
        mergedAt: "2026-12-21T10:00:00Z",
        createdAt: "2026-12-21T09:00:00Z",
        mergeCommit: { oid: sha102 },
        headRefOid: sha102,
        body: "",
        files: [{ path: "src/NewFeature.js", additions: 30, deletions: 0 }],
        commits: [{ committedDate: "2026-12-21T08:55:00Z" }],
      },
    ];

    const withGit = collectMetrics({
      repo: "owner/repo",
      prs,
      checkoutDir: repoDir,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.equal(withGit.medianProdLines, 60);
    assert.equal(withGit.medianNonMovedProdLines, 20);
    assert.equal(withGit.routeBuckets.small.medianProdLines, 60);
    assert.equal(withGit.routeBuckets.small.medianNonMovedProdLines, 20);
    assert.deepEqual(withGit.perPrMoveStats, [
      { number: 101, prodLines: 90, movedProdLines: 40, nonMovedProdLines: 10 },
      { number: 102, prodLines: 30, movedProdLines: 0, nonMovedProdLines: 30 },
    ]);

    const md = formatMarkdownReport(withGit);
    assert.match(md, /\| Task route \| PRs \| Unique sessions \| Median prod lines \| Median `totalNanoAiu` \|/);

    const withoutGit = collectMetrics({
      repo: "owner/repo",
      prs,
      checkoutDir: null,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.equal(withoutGit.medianProdLines, 60);
    assert.equal(withoutGit.medianNonMovedProdLines, null);
    assert.equal(withoutGit.routeBuckets.small.medianNonMovedProdLines, null);
    assert.equal(withoutGit.routeBuckets.small.coverage, "partial");
    assert.ok(withoutGit.routeBuckets.small.unknownBecause.includes("checkout_unavailable"));
    assert.deepEqual(withoutGit.perPrMoveStats, [
      { number: 101, prodLines: 90, movedProdLines: null, nonMovedProdLines: null },
      { number: 102, prodLines: 30, movedProdLines: null, nonMovedProdLines: null },
    ]);

    // >120 prodLines refactor without plan still routes to multi-task, and shallow clone records shallow_clone
    const bigMoveLines = Array.from({ length: 70 }, (_, i) => `  const bigStep${i} = ${i};`);
    writeFileSync(join(repoDir, "src/BigLegacy.js"), ["export function big() {", ...bigMoveLines, "}", ""].join("\n"));
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "seed big legacy"]);
    git(repoDir, ["checkout", "-b", "refactor/big-move"]);
    writeFileSync(join(repoDir, "src/BigLegacy.js"), "export { big } from './BigExtracted.js';\n");
    writeFileSync(join(repoDir, "src/BigExtracted.js"), ["export function big() {", ...bigMoveLines, "}", ""].join("\n"));
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "extract BigExtracted"]);
    const bigHeadSha = git(repoDir, ["rev-parse", "HEAD"]);
    git(repoDir, ["checkout", "main"]);
    git(repoDir, ["merge", "--no-ff", "refactor/big-move", "-m", "Merge big move"]);
    const bigMergeSha = git(repoDir, ["rev-parse", "HEAD"]);

    const shallowDir = makeTempDir("shallow-move-metrics");
    try {
      git(shallowDir, ["clone", "--depth", "1", `file://${repoDir}`, "repo"]);
      const shallowRepo = join(shallowDir, "repo");
      const shallowRep = collectMetrics({
        repo: "owner/repo",
        prs: [{
          number: 103,
          title: "refactor: extract BigExtracted",
          state: "MERGED",
          createdAt: "2026-12-21T11:00:00Z",
          mergedAt: "2026-12-21T12:00:00Z",
          headRefOid: bigHeadSha,
          mergeCommit: { oid: bigMergeSha },
          body: "",
          files: [
            { path: "src/BigLegacy.js", additions: 1, deletions: 72 },
            { path: "src/BigExtracted.js", additions: 72, deletions: 0 },
          ],
          commits: [{ committedDate: "2026-12-21T10:55:00Z" }],
        }],
        checkoutDir: shallowRepo,
        from: "2026-12-19T00:00:00Z",
        to: "2026-12-22T00:00:00Z",
        nowMs: Date.parse("2026-12-22T00:00:00Z"),
      });
      assert.equal(shallowRep.routeBuckets["multi-task"].count, 1);
      assert.equal(shallowRep.routeBuckets["multi-task"].coverage, "partial");
      assert.ok(shallowRep.routeBuckets["multi-task"].unknownBecause.includes("shallow_clone"));
    } finally {
      rmSync(shallowDir, { recursive: true, force: true });
    }

    // Pure file rename (GitHub files API reports additions: 0, deletions: 0) still computes movedProdLines via --no-renames
    writeFileSync(join(repoDir, "src/RenameSource.js"), "export const r1 = 1;\nexport const r2 = 2;\nexport const r3 = 3;\nexport const r4 = 4;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "seed rename source"]);
    const preRenameSha = git(repoDir, ["rev-parse", "HEAD"]);
    git(repoDir, ["mv", "src/RenameSource.js", "src/RenameDest.js"]);
    git(repoDir, ["commit", "-m", "refactor: pure file rename"]);
    const renameSha = git(repoDir, ["rev-parse", "HEAD"]);

    // Multi-commit rebase-merge (2 linear commits on main, mergeCommit = tip) diffs across all 2 commits, not just tip^1..tip
    writeFileSync(join(repoDir, "src/RebasePart1.js"), "export const p1 = 1;\nexport const p2 = 2;\nexport const p3 = 3;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "feat: rebase commit 1"]);
    const rbCommit1 = git(repoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(repoDir, "src/RebasePart2.js"), "export const q1 = 10;\nexport const q2 = 20;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "feat: rebase commit 2"]);
    const rbCommit2 = git(repoDir, ["rev-parse", "HEAD"]);

    const renameAndRebaseRep = collectMetrics({
      repo: "owner/repo",
      prs: [
        {
          number: 104,
          title: "refactor: pure file rename",
          createdAt: "2026-12-21T13:00:00Z",
          mergedAt: "2026-12-21T13:10:00Z",
          baseRefOid: preRenameSha,
          headRefOid: renameSha,
          mergeCommit: { oid: renameSha },
          body: "",
          files: [{ path: "src/RenameDest.js", additions: 0, deletions: 0 }],
          commits: [{ oid: renameSha, committedDate: "2026-12-21T13:05:00Z" }],
        },
        {
          number: 105,
          title: "feat: two-commit rebase merge",
          createdAt: "2026-12-21T14:00:00Z",
          mergedAt: "2026-12-21T14:10:00Z",
          baseRefOid: renameSha,
          headRefOid: rbCommit2,
          mergeCommit: { oid: rbCommit2 },
          body: "",
          files: [
            { path: "src/RebasePart1.js", additions: 3, deletions: 0 },
            { path: "src/RebasePart2.js", additions: 2, deletions: 0 },
          ],
          commits: [
            { oid: rbCommit1, committedDate: "2026-12-21T14:02:00Z" },
            { oid: rbCommit2, committedDate: "2026-12-21T14:05:00Z" },
          ],
        },
        {
          number: 106,
          title: "feat: multi-commit PR without mergeCommit uses baseRefOid",
          createdAt: "2026-12-21T14:20:00Z",
          mergedAt: "2026-12-21T14:30:00Z",
          baseRefOid: renameSha,
          headRefOid: rbCommit2,
          mergeCommit: null,
          body: "",
          files: [
            { path: "src/RebasePart1.js", additions: 3, deletions: 0 },
            { path: "src/RebasePart2.js", additions: 2, deletions: 0 },
          ],
          commits: [
            { oid: rbCommit1, committedDate: "2026-12-21T14:02:00Z" },
            { oid: rbCommit2, committedDate: "2026-12-21T14:05:00Z" },
          ],
        },
      ],
      checkoutDir: repoDir,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(renameAndRebaseRep.perPrMoveStats, [
      { number: 104, prodLines: 0, movedProdLines: 4, nonMovedProdLines: 0 },
      { number: 105, prodLines: 5, movedProdLines: 0, nonMovedProdLines: 5 },
      { number: 106, prodLines: 5, movedProdLines: 0, nonMovedProdLines: 5 },
    ]);

    // Ambiguous multi-commit headRefOid fallback without baseRefOid marks pr_range_unknown and nulls nonMovedProdLines instead of diffing only tip^1..tip
    const unknownRangeRep = collectMetrics({
      repo: "owner/repo",
      prs: [{
        number: 107,
        title: "feat: multi-commit PR without mergeCommit or baseRefOid",
        createdAt: "2026-12-21T15:00:00Z",
        mergedAt: "2026-12-21T15:10:00Z",
        headRefOid: rbCommit2,
        mergeCommit: null,
        body: "",
        files: [
          { path: "src/RebasePart1.js", additions: 3, deletions: 0 },
          { path: "src/RebasePart2.js", additions: 2, deletions: 0 },
        ],
        commits: [
          { oid: rbCommit1, committedDate: "2026-12-21T14:02:00Z" },
          { oid: rbCommit2, committedDate: "2026-12-21T14:05:00Z" },
        ],
      }],
      checkoutDir: repoDir,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(unknownRangeRep.perPrMoveStats, [
      { number: 107, prodLines: 5, movedProdLines: null, nonMovedProdLines: null },
    ]);
    assert.equal(unknownRangeRep.medianNonMovedProdLines, null);
    assert.ok(unknownRangeRep.routeBuckets.small.unknownBecause.includes("pr_range_unknown"));

    // SJ-1 regressions:
    // (1) 2-commit PR squash-merged after 1 unrelated main commit where baseRefOid === m~2 must diff m^1..m, not m~2..m
    const unrelatedMoved = Array.from({ length: 15 }, (_, i) => `export const mainMove${i} = ${i * 3};`);
    writeFileSync(join(repoDir, "src/MainLegacy.js"), [...unrelatedMoved, ""].join("\n"));
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "seed main legacy"]);
    const squashBaseSha = git(repoDir, ["rev-parse", "HEAD"]);

    git(repoDir, ["checkout", "-b", "feat/two-commit-squash"]);
    writeFileSync(join(repoDir, "src/SquashA.js"), "export const sa1 = 1;\nexport const sa2 = 2;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "squash branch commit 1"]);
    const sqBranch1 = git(repoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(repoDir, "src/SquashB.js"), "export const sb1 = 3;\nexport const sb2 = 4;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "squash branch commit 2"]);
    const sqBranch2 = git(repoDir, ["rev-parse", "HEAD"]);

    // Meanwhile on main: 1 unrelated commit moves 15 lines from MainLegacy.js -> MainExtracted.js
    git(repoDir, ["checkout", "main"]);
    rmSync(join(repoDir, "src/MainLegacy.js"));
    writeFileSync(join(repoDir, "src/MainExtracted.js"), [...unrelatedMoved, ""].join("\n"));
    git(repoDir, ["add", "-A"]);
    git(repoDir, ["commit", "-m", "refactor: unrelated main move"]);

    // Squash-merge the 2-commit PR onto main as 1 commit (so squashMergeSha~2 === squashBaseSha!)
    writeFileSync(join(repoDir, "src/SquashA.js"), "export const sa1 = 1;\nexport const sa2 = 2;\n");
    writeFileSync(join(repoDir, "src/SquashB.js"), "export const sb1 = 3;\nexport const sb2 = 4;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "feat: two-commit squash (#108)"]);
    const squashMergeSha = git(repoDir, ["rev-parse", "HEAD"]);
    assert.equal(git(repoDir, ["rev-parse", `${squashMergeSha}~2`]), squashBaseSha);

    git(repoDir, ["commit", "--allow-empty", "-m", "chore: empty first commit"]);
    const ffEmpty1 = git(repoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(repoDir, "src/UpperCaseOid.js"), "export const u1 = 1;\nexport const u2 = 2;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "feat: second commit with uppercase abbreviated OIDs (#111)"]);
    const ffUpper2 = git(repoDir, ["rev-parse", "HEAD"]);

    const sj1Rep = collectMetrics({
      repo: "owner/repo",
      prs: [
        {
          // (1) Squash merge after 1 main commit where baseRefOid === m~2 (40-char lowercase): must NOT sweep unrelated main move!
          number: 108,
          title: "feat: two-commit squash",
          createdAt: "2026-12-21T16:00:00Z",
          mergedAt: "2026-12-21T16:10:00Z",
          baseRefOid: squashBaseSha,
          headRefOid: sqBranch2,
          mergeCommit: { oid: squashMergeSha },
          body: "",
          files: [
            { path: "src/SquashA.js", additions: 2, deletions: 0 },
            { path: "src/SquashB.js", additions: 2, deletions: 0 },
          ],
          commits: [
            { oid: sqBranch1, committedDate: "2026-12-21T15:50:00Z" },
            { oid: sqBranch2, committedDate: "2026-12-21T15:55:00Z" },
          ],
        },
        {
          // (2a) Multi-commit linear PR with commits: null + baseRefOid resolves full 2-commit range via matchesPrFiles
          number: 109,
          title: "feat: forge-provider linear PR with null commits and baseRefOid",
          createdAt: "2026-12-21T16:20:00Z",
          mergedAt: "2026-12-21T16:30:00Z",
          baseRefOid: renameSha,
          headRefOid: rbCommit2,
          mergeCommit: { oid: rbCommit2 },
          body: "",
          files: [
            { path: "src/RebasePart1.js", additions: 3, deletions: 0 },
            { path: "src/RebasePart2.js", additions: 2, deletions: 0 },
          ],
          commits: null,
        },
        {
          // (2b) Multi-commit linear PR with commits: [] and no baseRefOid reports pr_range_unknown instead of diffing m^1..m
          number: 110,
          title: "feat: linear PR with empty commits and no baseRefOid",
          createdAt: "2026-12-21T16:40:00Z",
          mergedAt: "2026-12-21T16:50:00Z",
          headRefOid: rbCommit2,
          mergeCommit: { oid: rbCommit2 },
          body: "",
          files: [
            { path: "src/RebasePart1.js", additions: 3, deletions: 0 },
            { path: "src/RebasePart2.js", additions: 2, deletions: 0 },
          ],
          commits: [],
        },
        {
          // (3) Abbreviated uppercase SHA_RE OIDs on a 2-commit FF PR where commit 1 is empty (so m1 and mn both match files; only canonical OID ancestry resolves!)
          number: 111,
          title: "feat: uppercase abbreviated OIDs on 2-commit FF merge",
          createdAt: "2026-12-21T16:52:00Z",
          mergedAt: "2026-12-21T16:55:00Z",
          headRefOid: ffUpper2.slice(0, 10).toUpperCase(),
          mergeCommit: { oid: ffUpper2.slice(0, 10).toUpperCase() },
          body: "",
          files: [{ path: "src/UpperCaseOid.js", additions: 2, deletions: 0 }],
          commits: [
            { oid: ffEmpty1.slice(0, 10).toUpperCase(), committedDate: "2026-12-21T16:53:00Z" },
            { oid: ffUpper2.slice(0, 10).toUpperCase(), committedDate: "2026-12-21T16:54:00Z" },
          ],
        },
      ],
      checkoutDir: repoDir,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(sj1Rep.perPrMoveStats, [
      { number: 108, prodLines: 4, movedProdLines: 0, nonMovedProdLines: 4 },
      { number: 109, prodLines: 5, movedProdLines: 0, nonMovedProdLines: 5 },
      { number: 110, prodLines: 5, movedProdLines: null, nonMovedProdLines: null },
      { number: 111, prodLines: 2, movedProdLines: 0, nonMovedProdLines: 2 },
    ]);
    assert.ok(sj1Rep.routeBuckets.small.unknownBecause.includes("pr_range_unknown"));

    // Round-2 regressions:
    // (a) Exact 0/0 rename from src/ -> docs/ keeps legacy prodLines = 0, computes nonMovedProdLines = 6 from local diff,
    //     and without git checkout does NOT infer 0 when changeType is RENAMED or omitted.
    // (b) >100-file PR (filesTruncated: true, prodLines = null) still computes movedProdLines & nonMovedProdLines when local git range resolves.
    assert.equal(isProductionPath("src/TEST_orders.py"), true);
    assert.equal(isProductionPath("src/test_orders.py"), false);

    const r2Base = git(repoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(repoDir, "src/LegacyMovedToDocs.js"), Array.from({ length: 6 }, (_, i) => `export const legacy${i} = ${i};`).join("\n") + "\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "seed legacy file"]);
    const seedSha = git(repoDir, ["rev-parse", "HEAD"]);
    mkdirSync(join(repoDir, "docs"), { recursive: true });
    git(repoDir, ["mv", "src/LegacyMovedToDocs.js", "docs/LegacyMovedToDocs.js"]);
    git(repoDir, ["commit", "-m", "rename src to docs"]);
    const renameToDocsSha = git(repoDir, ["rev-parse", "HEAD"]);
    void r2Base;

    const r2Prs = [
      {
        number: 112,
        title: "chore: move legacy file into docs",
        createdAt: "2026-12-21T17:00:00Z",
        mergedAt: "2026-12-21T17:05:00Z",
        baseRefOid: seedSha,
        headRefOid: renameToDocsSha,
        mergeCommit: { oid: renameToDocsSha },
        body: "",
        files: [{ path: "docs/LegacyMovedToDocs.js", additions: 0, deletions: 0, changeType: "RENAMED" }],
        commitsTotalCount: 1,
        commits: [{ oid: renameToDocsSha, committedDate: "2026-12-21T17:01:00Z" }],
      },
      {
        number: 113,
        title: "refactor: >100-file truncated list with local git range",
        createdAt: "2026-12-21T17:10:00Z",
        mergedAt: "2026-12-21T17:15:00Z",
        headRefOid: sha101,
        mergeCommit: { oid: sha101 },
        body: "",
        filesTruncated: true,
        files: [],
        commitsTotalCount: 1,
        commits: [{ oid: sha101, committedDate: "2026-12-21T17:11:00Z" }],
      },
    ];

    const r2WithGit = collectMetrics({
      repo: "org/app",
      prs: r2Prs,
      checkoutDir: repoDir,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(r2WithGit.perPrMoveStats, [
      { number: 112, prodLines: 0, movedProdLines: 0, nonMovedProdLines: 6 },
      { number: 113, prodLines: null, movedProdLines: 40, nonMovedProdLines: 10 },
    ]);

    const r2NoGit = collectMetrics({
      repo: "org/app",
      prs: [
        r2Prs[0],
        {
          number: 114,
          title: "docs: in-place README update",
          createdAt: "2026-12-21T17:20:00Z",
          mergedAt: "2026-12-21T17:25:00Z",
          body: "",
          files: [{ path: "README.md", additions: 2, deletions: 1, changeType: "MODIFIED" }],
          commits: [],
        },
      ],
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-22T00:00:00Z",
      nowMs: Date.parse("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(r2NoGit.perPrMoveStats, [
      { number: 112, prodLines: 0, movedProdLines: null, nonMovedProdLines: null },
      { number: 114, prodLines: 0, movedProdLines: 0, nonMovedProdLines: 0 },
    ]);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

