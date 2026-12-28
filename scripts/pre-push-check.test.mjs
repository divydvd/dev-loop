import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { classifyRedOutput, dirSymlinkType, isTestFilePath, runPrePushCheck, runPrePushCli } from "./pre-push-check.mjs";

function cleanGitEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_"))
  );
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, env: cleanGitEnv(), encoding: "utf8" }).trim();
}

function writeRepoFile(root, relPath, content, executable = false) {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  if (executable) chmodSync(full, 0o755);
  return full;
}

function makeFixtureRepo(t) {
  const rawRoot = mkdtempSync(join(tmpdir(), "dev-loop-pre-push-"));
  t.after(() => rmSync(rawRoot, { recursive: true, force: true }));
  const root = realpathSync(rawRoot);
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test User"]);
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  return a / b;\n}\n");
  writeRepoFile(
    root,
    "test/old.test.mjs",
    'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("old", () => assert.equal(1, 1));\n'
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "initial main"]);
  const baseSha = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", "feature/topic"]);
  return { root, baseSha };
}

function makeFakeGh(t, scriptBody) {
  const binDir = mkdtempSync(join(tmpdir(), "dev-loop-fake-gh-"));
  t.after(() => rmSync(binDir, { recursive: true, force: true }));
  const ghPath = join(binDir, "gh");
  writeFileSync(ghPath, `#!/usr/bin/env node\n${scriptBody}\n`, "utf8");
  chmodSync(ghPath, 0o755);
  return ghPath;
}

test("M1-T1: clean_worktree passes on clean repo, fails on untracked or modified files, and validates CLI flags", (t) => {
  const { root } = makeFixtureRepo(t);
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  return b === 0 ? 0 : a / b;\n}\n");
  git(root, ["add", "src/calc.mjs"]);
  git(root, ["commit", "-m", "feat: guard zero divisor"]);

  const cleanRes = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.checks.cleanWorktree.ok, true);

  // Untracked file must fail clean_worktree
  writeRepoFile(root, "scratch.tmp", "leftover\n");
  const untrackedRes = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(untrackedRes.ok, false);
  assert.equal(untrackedRes.failures[0]?.code, "dirty_worktree");
  rmSync(join(root, "scratch.tmp"));

  // Modified tracked file must fail clean_worktree
  writeRepoFile(root, "src/calc.mjs", "// dirty\n");
  const dirtyOut = [];
  const dirtyExit = runPrePushCli(["--repo-root", root, "--base", "main", "--route", "feature", "--offline", "--json"], {
    stdout: (s) => dirtyOut.push(s),
    stderr: () => {},
  });
  assert.equal(dirtyExit, 1);
  assert.equal(JSON.parse(dirtyOut.join("\n")).failures[0]?.code, "dirty_worktree");
  git(root, ["checkout", "--", "src/calc.mjs"]);

  // Invalid CLI route exits 2
  const errLines = [];
  assert.equal(
    runPrePushCli(["--repo-root", root, "--route", "invalid-route"], {
      stdout: () => {},
      stderr: (s) => errLines.push(s),
    }),
    2
  );
  assert.match(errLines.join("\n"), /--route/i);

  // --help exits 0
  const helpLines = [];
  assert.equal(runPrePushCli(["--help"], { stdout: (s) => helpLines.push(s), stderr: () => {} }), 0);
  assert.match(helpLines.join("\n"), /--route/);
});

test("M1-T2: signature-based no_sha_chase_commit blocks SHA-chasing plan commits while allowing legitimate prose fixes and initial plan commits", (t) => {
  const { root } = makeFixtureRepo(t);

  // 1. Initial plan commit BEFORE any code commit passes
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-calc.md",
    "| Case | Status | Tested identity |\n| --- | --- | --- |\n| T1 | not run | none |\n"
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): save initial acceptance record"]);
  assert.equal(runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true }).ok, true);

  // 2. Real code commit passes
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  return b === 0 ? null : a / b;\n}\n");
  git(root, ["add", "src/calc.mjs"]);
  git(root, ["commit", "-m", "feat: return null on zero"]);
  const codeSha = git(root, ["rev-parse", "HEAD"]);
  assert.equal(runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true }).ok, true);

  // 3. Legitimate reviewer-requested prose edit in docs/superpowers/plans/ MUST pass
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-calc.md",
    "Clarify scope boundary for zero denominator.\n\n| Case | Status | Tested identity |\n| --- | --- | --- |\n| T1 | not run | none |\n"
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): clarify scope boundary"]);
  const proseRes = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(proseRes.ok, true, `legitimate plan prose edit must pass: ${JSON.stringify(proseRes.failures)}`);

  // 4. Trailing SHA-chase commit referencing prior branch commit SHA fails with sha_chase_commit
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-calc.md",
    `Clarify scope boundary for zero denominator.\n\n| Case | Status | Tested identity |\n| --- | --- | --- |\n| T1 | passed | \`${codeSha.slice(0, 7)}\` |\n`
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): record step-6 evidence"]);
  const chaseRes = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(chaseRes.ok, false);
  assert.ok(chaseRes.failures.some((f) => f.code === "sha_chase_commit"));

  // 5. Fixing prose on a row that ALREADY held the ancestor SHA in the parent commit must pass
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-calc.md",
    `Clarify zero denominator edge case.\n\n| Case | Note | Status | Tested identity |\n| --- | --- | --- | --- |\n| T1 | fixed typo | passed | \`${codeSha.slice(0, 7)}\` |\n`
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): fix table typo"]);
  const typoOnShaRow = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(typoOnShaRow.ok, true, `prose edit preserving existing SHA must pass: ${JSON.stringify(typoOnShaRow.failures)}`);

  // 6. SHA-less "tested at HEAD" evidence chase commit also fails
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-calc.md",
    `Clarify zero denominator edge case.\n\n- Evidence: tested at HEAD\n`
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): mark tested at HEAD"]);
  const shaLessChase = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(shaLessChase.ok, false);
  assert.ok(shaLessChase.failures.some((f) => f.code === "sha_chase_commit"));
});

test("M1-T3: route-aware size_budget enforces 400-line feature/bug ceiling, refactor move budget, and 0-line trivial ceiling", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // 1. Trivial route with >0 prod lines fails
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  return b === 0 ? 0 : a / b;\n}\n");
  git(root, ["add", "src/calc.mjs"]);
  git(root, ["commit", "-m", "fix: change code"]);
  const trivialFail = runPrePushCheck({ repoRoot: root, base: "main", route: "trivial", offline: true });
  assert.equal(trivialFail.ok, false);
  assert.ok(trivialFail.failures.some((f) => f.code === "size_budget_exceeded"));

  // 2. Feature route with 405 added prod lines fails
  git(root, ["checkout", "-B", "feature/oversized", baseSha]);
  const bigLines = Array.from({ length: 405 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  writeRepoFile(root, "src/big.mjs", bigLines);
  git(root, ["add", "src/big.mjs"]);
  git(root, ["commit", "-m", "feat: add 405 lines"]);
  const featureFail = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(featureFail.ok, false);
  assert.ok(featureFail.failures.some((f) => f.code === "size_budget_exceeded"));

  // 3. Refactor route moving 260 lines (520 changed lines > 400 standard) + 10 glue lines passes move budget
  git(root, ["checkout", "-B", "main-refactor-base", baseSha]);
  const movedBody = Array.from({ length: 260 }, (_, i) => `export function helper_${i}(x) { return x + ${i} * 3; }`).join("\n") + "\n";
  writeRepoFile(root, "src/legacy.mjs", movedBody);
  git(root, ["add", "src/legacy.mjs"]);
  git(root, ["commit", "-m", "seed legacy file"]);
  const refactorBase = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", "refactor/move-helpers"]);
  rmSync(join(root, "src/legacy.mjs"));
  writeRepoFile(root, "src/helpers.mjs", `${movedBody}\nexport const extraGlue = true;\n`);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "refactor: move helpers"]);
  const refactorPass = runPrePushCheck({ repoRoot: root, base: refactorBase, route: "refactor", offline: true });
  assert.equal(refactorPass.ok, true, JSON.stringify(refactorPass.failures));
  assert.equal(refactorPass.checks.sizeBudget.withinBudget, true);
});

test("M1-T4: review_round_cap handles no_open_pr, deduplicates Copilot commit OIDs, enforces 3-round cap, and fails closed on gh errors unless --offline", (t) => {
  const { root } = makeFixtureRepo(t);
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  return b ? a / b : 0;\n}\n");
  git(root, ["add", "src/calc.mjs"]);
  git(root, ["commit", "-m", "feat: safe divide"]);

  const ghBin = makeFakeGh(
    t,
    `const mode = process.env.FAKE_GH_MODE || "no_pr";
if (mode === "no_pr") {
  process.stderr.write("no pull requests found for branch \\"feature/topic\\"\\n");
  process.exit(1);
}
if (mode === "auth_err") {
  process.stderr.write("HTTP 401: Bad credentials (https://api.github.com/graphql)\\n");
  process.exit(1);
}
if (mode === "two_rounds") {
  process.stdout.write(JSON.stringify({
    number: 101,
    state: "OPEN",
    headRefOid: "ccc3333",
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "aaa1111" } },
      { author: { login: "copilot-pull-request-reviewer" }, state: "COMMENTED", commit: { oid: "aaa1111" } },
      { author: { login: "human-reviewer" }, state: "COMMENTED", commit: { oid: "bbb2222" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "ccc3333" } }
    ]
  }));
  process.exit(0);
}
if (mode === "three_rounds") {
  process.stdout.write(JSON.stringify({
    number: 101,
    state: "OPEN",
    headRefOid: "ddd4444",
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "aaa1111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "bbb2222" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "ccc3333" } }
    ]
  }));
  process.exit(0);
}
if (mode === "missing_oid_rounds") {
  process.stdout.write(JSON.stringify({
    number: 101,
    state: "OPEN",
    headRefOid: "ddd4444",
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "aaa1111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: null },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "" } }
    ]
  }));
  process.exit(0);
}
if (mode === "closed_pr") {
  process.stdout.write(JSON.stringify({
    number: 99,
    state: "CLOSED",
    headRefOid: "ddd4444",
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "aaa1111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "bbb2222" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "ccc3333" } }
    ]
  }));
  process.exit(0);
}`
  );

  // 1. No open PR -> pass (status: no_open_pr)
  process.env.FAKE_GH_MODE = "no_pr";
  t.after(() => delete process.env.FAKE_GH_MODE);
  const noPr = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(noPr.ok, true);
  assert.equal(noPr.checks.reviewRounds.status, "no_open_pr");

  process.env.FAKE_GH_MODE = "closed_pr";
  const closedPr = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(closedPr.ok, true);
  assert.equal(closedPr.checks.reviewRounds.status, "no_open_pr");

  // 2. Two deduplicated Copilot rounds -> pass (copilotRounds === 2)
  process.env.FAKE_GH_MODE = "two_rounds";
  const twoRounds = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(twoRounds.ok, true);
  assert.equal(twoRounds.checks.reviewRounds.copilotRounds, 2);

  // 3. Three Copilot rounds (including missing commit.oid entries) -> fail unless ownerExtraRound
  process.env.FAKE_GH_MODE = "missing_oid_rounds";
  const missingOidFail = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(missingOidFail.ok, false);
  assert.ok(missingOidFail.failures.some((f) => f.code === "review_round_cap_reached"));

  process.env.FAKE_GH_MODE = "three_rounds";
  const threeFail = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(threeFail.ok, false);
  assert.ok(threeFail.failures.some((f) => f.code === "review_round_cap_reached"));

  const threeOverride = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "feature",
    ghBin,
    ownerExtraRound: true,
  });
  assert.equal(threeOverride.ok, true);
  assert.equal(threeOverride.checks.reviewRounds.status, "owner_extra_round");

  // 4. gh auth error fails closed unless --offline
  process.env.FAKE_GH_MODE = "auth_err";
  const authFail = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin });
  assert.equal(authFail.ok, false);
  assert.ok(authFail.failures.some((f) => f.code === "review_lookup_failed"));

  const authOffline = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", ghBin, offline: true });
  assert.equal(authOffline.ok, true);
  assert.equal(authOffline.checks.reviewRounds.status, "offline_skipped");
});

test("M1-T5: revert_to_red proves base failure, rejects 0-test bug diffs, weak tests, runner errors/timeouts, and symlink escapes, and cleans up temp worktrees", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // (a) Bug route with 0 test files changed fails missing_bug_regression_test
  writeRepoFile(
    root,
    "src/calc.mjs",
    'export function divide(a, b) {\n  if (b === 0) throw new RangeError("zero divisor");\n  return a / b;\n}\n'
  );
  git(root, ["add", "src/calc.mjs"]);
  git(root, ["commit", "-m", "fix: throw RangeError on zero divisor"]);
  const noTestRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test",
    offline: true,
  });
  assert.equal(noTestRes.ok, false);
  assert.ok(noTestRes.failures.some((f) => f.code === "missing_bug_regression_test"));

  // (b) Explicit --skip-revert-to-red reason passes
  const skipRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    skipRevertToRed: "Instruction-only fix without executable runtime",
    offline: true,
  });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.checks.revertToRed.status, "skipped_with_reason");

  // (c) Real regression test (plus JSON fixture and deleting obsolete test/old.test.mjs) fails on base (exit 1) and passes on HEAD
  rmSync(join(root, "test/old.test.mjs"));
  writeRepoFile(root, "test/fixtures/expected.json", '{"error":"zero divisor"}\n');
  writeRepoFile(
    root,
    "test/calc.test.mjs",
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { existsSync, readFileSync } from "node:fs";',
      'import { divide } from "../src/calc.mjs";',
      'const oldUrl = new URL("./old.test.mjs", import.meta.url);',
      'const fixtureUrl = new URL("./fixtures/expected.json", import.meta.url);',
      'if (existsSync(oldUrl) || !existsSync(fixtureUrl)) process.exit(0);',
      'const expected = JSON.parse(readFileSync(fixtureUrl, "utf8"));',
      'test("throws RangeError on zero with JSON fixture and removes old.test.mjs", () => {',
      '  assert.throws(() => divide(4, 0), { name: "RangeError", message: expected.error });',
      "});",
      "",
    ].join("\n")
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "test: add zero-divisor regression test with json fixture and remove obsolete test"]);

  // Missing --test-cmd fails missing_revert_to_red_cmd
  const noCmdRes = runPrePushCheck({ repoRoot: root, base: "main", route: "bug", offline: true });
  assert.equal(noCmdRes.ok, false);
  assert.ok(noCmdRes.failures.some((f) => f.code === "missing_revert_to_red_cmd"));

  // Valid Revert-to-Red passes with proven_red_on_base and leaves live repo untouched + 1 worktree
  const provenRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/calc.test.mjs",
    offline: true,
  });
  assert.equal(provenRes.ok, true, JSON.stringify(provenRes.failures));
  assert.equal(provenRes.checks.revertToRed.status, "proven_red_on_base");
  assert.equal(git(root, ["status", "--porcelain", "--untracked-files=all"]), "");
  const wtBlocks = git(root, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .filter((b) => b.trim());
  assert.equal(wtBlocks.length, 1, "temporary detached worktree must be removed");

  // (d) Runner error (exit 127) and timeout must fail with revert_to_red_runner_error (never pass as false red!)
  const missingBinRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "definitely-nonexistent-runner-cmd-999",
    offline: true,
  });
  assert.equal(missingBinRes.ok, false);
  assert.ok(missingBinRes.failures.some((f) => f.code === "revert_to_red_runner_error"));

  const timeoutRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 5000)"`,
    timeoutMs: 120,
    offline: true,
  });
  assert.equal(timeoutRes.ok, false);
  assert.ok(timeoutRes.failures.some((f) => f.code === "revert_to_red_runner_error"));

  // (e) Weak test that passes on base (exit 0) fails revert_to_red_passed_on_base
  writeRepoFile(
    root,
    "test/calc.test.mjs",
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { divide } from "../src/calc.mjs";\ntest("weak", () => assert.equal(divide(4, 2), 2));\n'
  );
  git(root, ["add", "test/calc.test.mjs"]);
  git(root, ["commit", "-m", "test: weaken test"]);
  const weakRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/calc.test.mjs",
    offline: true,
  });
  assert.equal(weakRes.ok, false);
  assert.ok(weakRes.failures.some((f) => f.code === "revert_to_red_passed_on_base"));

  // (f) Symlinked test file in HEAD OR symlinked ancestor in base fails closed with revert_to_red_unsafe_path
  git(root, ["checkout", "-B", "bug/symlink", baseSha]);
  writeRepoFile(root, "src/calc.mjs", "export const divide = () => 0;\n");
  symlinkSync("/etc/hosts", join(root, "test/escape.test.mjs"));
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "test: add symlink test"]);
  const symRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test",
    offline: true,
  });
  assert.equal(symRes.ok, false);
  assert.ok(symRes.failures.some((f) => f.code === "revert_to_red_unsafe_path"));

  git(root, ["checkout", "-B", "base-with-symlink-dir", baseSha]);
  symlinkSync("/tmp", join(root, "tests"));
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "chore: symlink tests dir on base"]);
  const symBase = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", "bug/replace-symlink-dir"]);
  rmSync(join(root, "tests"), { force: true });
  writeRepoFile(root, "src/calc.mjs", "export const divide = () => 0;\n");
  writeRepoFile(root, "tests/escape.test.mjs", 'import test from "node:test";\ntest("x", () => { throw new Error("fail"); });\n');
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: replace symlink dir"]);
  const symBaseRes = runPrePushCheck({
    repoRoot: root,
    base: symBase,
    route: "bug",
    testCmd: "node --test",
    offline: true,
  });
  assert.equal(symBaseRes.ok, false);
  assert.ok(symBaseRes.failures.some((f) => f.code === "revert_to_red_unsafe_path"));
});

test("SJ-1..SJ-12: path hardening, explicit --pr fail-closed, deletion-only bug rejection, 10-col SHA chase, process-group timeout, gitignore dep symlinks, secret redaction, and safe integer timeout", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // SJ-1 & SJ-3: isTestFilePath rejects backslashes, drive prefixes, .., .git segments, and .md docs
  assert.equal(isTestFilePath("tests\\..\\src\\calc.mjs"), false);
  assert.equal(isTestFilePath("C:/tests/calc.test.mjs"), false);
  assert.equal(isTestFilePath(".Git/tests/calc.test.mjs"), false);
  assert.equal(isTestFilePath("test/../src/calc.mjs"), false);
  assert.equal(isTestFilePath("test/README.md"), false);
  assert.equal(isTestFilePath("./test/calc.test.mjs"), true);
  assert.equal(isTestFilePath("test/fixtures/expected.json"), true);

  // SJ-11: Fractional timeoutMs throws exitCode 2 instead of ERR_OUT_OF_RANGE
  assert.throws(
    () => runPrePushCheck({ repoRoot: root, base: "main", route: "feature", timeoutMs: 100.5, offline: true }),
    (err) => err.exitCode === 2
  );

  // SJ-6: 10-column matrix status update (| passed | without hex SHA) after code commit fails sha_chase_commit
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-ten-col.md",
    "| Case | Cat | Risk | Setup | Action | Expected | Level | Status | Evidence | Tested identity |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| T1 | Unit | High | s | a | e | L1 | not run | none | none |\n"
  );
  writeRepoFile(root, "src/calc.mjs", "export const divide = (a, b) => (b === 0 ? 0 : a / b);\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feat: code + initial 10-col matrix"]);
  writeRepoFile(
    root,
    "docs/superpowers/plans/2026-12-28-ten-col.md",
    "| Case | Cat | Risk | Setup | Action | Expected | Level | Status | Evidence | Tested identity |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| T1 | Unit | High | s | a | e | L1 | passed | node --test | HEAD |\n"
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "docs(plan): mark 10-col row passed"]);
  const tenColChase = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", offline: true });
  assert.equal(tenColChase.ok, false);
  assert.ok(tenColChase.failures.some((f) => f.code === "sha_chase_commit"));

  // SJ-2: Explicit --pr fails closed when PR is missing, CLOSED, or on a mismatched headRefName, and uses cleanHead
  git(root, ["checkout", "-B", "feature/clean-branch", baseSha]);
  writeRepoFile(root, "src/calc.mjs", "export const divide = (a, b) => (b === 0 ? 0 : a / b);\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feat: clean branch"]);
  const ghPrCheck = makeFakeGh(
    t,
    `const mode = process.env.FAKE_GH_PR_MODE;
if (mode === "not_found") {
  process.stderr.write("no pull requests found for branch \\"999\\"\\n");
  process.exit(1);
}
if (mode === "closed") {
  process.stdout.write(JSON.stringify({ number: 12, state: "CLOSED", headRefName: "feature/clean-branch", reviews: [] }));
  process.exit(0);
}
if (mode === "wrong_branch") {
  process.stdout.write(JSON.stringify({ number: 12, state: "OPEN", headRefName: "feature/other-branch", headRefOid: "deadbeef", reviews: [] }));
  process.exit(0);
}
if (mode === "missing_head_ref") {
  process.stdout.write(JSON.stringify({ number: 12, state: "OPEN", headRefName: "", headRefOid: "deadbeef", reviews: [] }));
  process.exit(0);
}
if (mode === "echo_target") {
  const target = process.argv[4];
  if (target !== "feature/other-head") {
    process.stderr.write("expected cleanHead target feature/other-head, got " + target + "\\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ number: 15, state: "OPEN", headRefName: "feature/other-head", headRefOid: process.env.FAKE_GH_PR_OID || "", reviews: [] }));
  process.exit(0);
}
if (mode === "detached_pr") {
  process.stdout.write(JSON.stringify({ number: 16, state: "OPEN", headRefName: "feature/clean-branch", headRefOid: process.env.FAKE_GH_PR_OID || "", reviews: [] }));
  process.exit(0);
}`
  );
  t.after(() => {
    delete process.env.FAKE_GH_PR_MODE;
    delete process.env.FAKE_GH_PR_OID;
  });
  for (const badMode of ["not_found", "closed", "wrong_branch", "missing_head_ref"]) {
    process.env.FAKE_GH_PR_MODE = badMode;
    const prRes = runPrePushCheck({ repoRoot: root, base: "main", route: "feature", pr: 12, ghBin: ghPrCheck });
    assert.equal(prRes.ok, false, `explicit --pr mode=${badMode} must fail closed`);
    assert.ok(prRes.failures.some((f) => f.code === "review_lookup_failed"));
  }
  const cleanHeadSha = git(root, ["rev-parse", "HEAD"]);
  git(root, ["branch", "feature/other-head", "HEAD"]);
  process.env.FAKE_GH_PR_MODE = "echo_target";
  const headTargetRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    head: "feature/other-head",
    route: "feature",
    ghBin: ghPrCheck,
  });
  assert.equal(headTargetRes.ok, true, JSON.stringify(headTargetRes.failures));

  // Detached HEAD (--head <sha>) with explicit --pr: valid branch OID passes, baseSha or non-hex OID fails closed
  process.env.FAKE_GH_PR_MODE = "detached_pr";
  process.env.FAKE_GH_PR_OID = cleanHeadSha;
  assert.equal(
    runPrePushCheck({ repoRoot: root, base: "main", head: cleanHeadSha, route: "feature", pr: 16, ghBin: ghPrCheck }).ok,
    true
  );
  for (const badOid of [baseSha, "main"]) {
    process.env.FAKE_GH_PR_OID = badOid;
    const badDetached = runPrePushCheck({
      repoRoot: root,
      base: "main",
      head: cleanHeadSha,
      route: "feature",
      pr: 16,
      ghBin: ghPrCheck,
    });
    assert.equal(badDetached.ok, false, `detached --pr with headRefOid=${badOid} must fail closed`);
    assert.ok(badDetached.failures.some((f) => f.code === "review_lookup_failed"));
  }

  // SJ-3: Bug diff that ONLY deletes test/old.test.mjs must fail missing_bug_regression_test
  git(root, ["checkout", "-B", "bug/delete-only", baseSha]);
  writeRepoFile(root, "src/calc.mjs", "export const divide = () => 0;\n");
  rmSync(join(root, "test/old.test.mjs"));
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: delete test only"]);
  const delOnlyRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/old.test.mjs",
    offline: true,
  });
  assert.equal(delOnlyRes.ok, false);
  assert.ok(delOnlyRes.failures.some((f) => f.code === "missing_bug_regression_test"));

  // SJ-12: Replacing directory test/x/y.test.mjs on base with file test/x.test.mjs (or file test/x) preserves added file
  git(root, ["checkout", "-B", "base-dir-replace", baseSha]);
  writeRepoFile(root, "test/sub/nested.test.mjs", 'import test from "node:test";\ntest("n", () => {});\n');
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "chore: add test/sub/nested.test.mjs"]);
  const dirReplaceBase = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", "bug/dir-to-file"]);
  rmSync(join(root, "test/sub"), { recursive: true, force: true });
  writeRepoFile(root, "src/calc.mjs", "export const divide = () => 42;\n");
  writeRepoFile(
    root,
    "test/sub",
    'import assert from "node:assert/strict";\nimport { divide } from "../src/calc.mjs";\nassert.equal(divide(1, 0), 42);\n'
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: replace test/sub dir with test/sub file"]);
  const dirToFileRes = runPrePushCheck({
    repoRoot: root,
    base: dirReplaceBase,
    route: "bug",
    testCmd: `${JSON.stringify(process.execPath)} --input-type=module -e 'import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { divide } from "./src/calc.mjs"; assert.match(readFileSync("test/sub", "utf8"), /42/); assert.equal(divide(1, 0), 42);'`,
    offline: true,
  });
  assert.equal(dirToFileRes.ok, true, JSON.stringify(dirToFileRes.failures));

  // SJ-8: Tracked (non-gitignored) vendor/ on HEAD must NOT be symlinked into Revert-to-Red base worktree
  git(root, ["checkout", "-B", "bug/tracked-vendor", baseSha]);
  writeRepoFile(root, "vendor/helper.mjs", "export const VENDOR_FLAG = true;\n");
  writeRepoFile(root, "src/calc.mjs", "export const divide = () => 99;\n");
  writeRepoFile(
    root,
    "test/vendor-leak.test.mjs",
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { existsSync } from "node:fs";\nimport { divide } from "../src/calc.mjs";\ntest("no tracked vendor leak", () => {\n  if (existsSync("vendor/helper.mjs")) return;\n  assert.equal(divide(1, 0), 99);\n});\n'
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: tracked vendor dir must not leak into base worktree"]);
  const vendorRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/vendor-leak.test.mjs",
    offline: true,
  });
  assert.equal(vendorRes.ok, true, `tracked vendor/ leaked into base worktree: ${JSON.stringify(vendorRes.failures)}`);

  // POSIX git tree with drive-prefixed test path C:/tests/bad.test.mjs triggers revert_to_red_unsafe_path
  if (process.platform !== "win32") {
    git(root, ["checkout", "-B", "bug/drive-prefix-path", baseSha]);
    writeRepoFile(root, "src/calc.mjs", "export const divide = () => 1;\n");
    writeRepoFile(root, "C:/tests/bad.test.mjs", "export default 1;\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-m", "test: add drive-prefixed path"]);
    const driveRes = runPrePushCheck({
      repoRoot: root,
      base: "main",
      route: "bug",
      testCmd: "node --test",
      offline: true,
    });
    assert.equal(driveRes.ok, false);
    assert.ok(driveRes.failures.some((f) => f.code === "revert_to_red_unsafe_path"));
    git(root, ["checkout", "bug/tracked-vendor"]);
  }

  const waitForDeadPid = (pid, maxMs = 1500) => {
    const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      Atomics.wait(sleepBuf, 0, 0, 25);
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
    return false;
  };

  // SJ-7: Timeout kills detached child process group so background child workers do not survive
  const pidFile = join(mkdtempSync(join(tmpdir(), "dev-loop-pgid-")), "child.pid");
  t.after(() => rmSync(dirname(pidFile), { recursive: true, force: true }));
  const spawnBgCmd = `sleep 30 </dev/null >/dev/null 2>&1 & printf '%s\\n' "$!" > ${JSON.stringify(pidFile)}; wait`;
  const pgTimeoutRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: spawnBgCmd,
    timeoutMs: 1200,
    offline: true,
  });
  assert.equal(pgTimeoutRes.ok, false);
  const childPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
  assert.ok(Number.isSafeInteger(childPid) && childPid > 0, "expected child PID file to be written");
  assert.equal(waitForDeadPid(childPid), true, `grandchild worker PID ${childPid} must be killed on Revert-to-Red timeout`);

  // F-3: Even when --test-cmd exits 1 normally (without timeout), detached background child workers are cleaned up
  const exit1PidFile = join(dirname(pidFile), "exit1-child.pid");
  const spawnExit1Cmd = `sleep 30 </dev/null >/dev/null 2>&1 & printf '%s\\n' "$!" > ${JSON.stringify(exit1PidFile)}; printf 'ASSERTION_FAILED\\n' >&2; exit 1`;
  const exit1Res = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: spawnExit1Cmd,
    offline: true,
  });
  assert.equal(exit1Res.ok, true);
  const exit1ChildPid = Number.parseInt(readFileSync(exit1PidFile, "utf8").trim(), 10);
  assert.equal(waitForDeadPid(exit1ChildPid), true, `background child PID ${exit1ChildPid} must be cleaned up after Revert-to-Red exit 1`);

  // SJ-10: Secret token in --skip-revert-to-red and --test-cmd is redacted from output JSON
  const fakeToken = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
  const skipSecretRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    skipRevertToRed: `Token ${fakeToken} blocked`,
    offline: true,
  });
  assert.doesNotMatch(JSON.stringify(skipSecretRes), new RegExp(fakeToken));

  const passOnBaseSecretRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: `${JSON.stringify(process.execPath)} -e "process.exit(0)" -- ${fakeToken}`,
    offline: true,
  });
  assert.equal(passOnBaseSecretRes.ok, false);
  assert.doesNotMatch(JSON.stringify(passOnBaseSecretRes), new RegExp(fakeToken));
});

test("CCR-1..CCR-6: Round-1 review fixes (--head SHA branch lookup & detached fail-closed, named-branch --pr OID ancestry, zero-worktree base snapshot, workspace symlink rebinding + Windows junction, and setup/load vs assertion failure contract)", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // CCR-6: Windows directory links use junction (no elevation required), POSIX uses dir
  assert.equal(dirSymlinkType("win32"), "junction");
  assert.equal(dirSymlinkType("darwin"), "dir");
  assert.equal(dirSymlinkType("linux"), "dir");

  // CCR-1 & CCR-2: --head <sha> matching current branch tip resolves branch name; detached HEAD without --pr/--offline fails closed; named-branch --pr checks OID ancestry
  git(root, ["checkout", "-B", "feature/ccr-branch", baseSha]);
  writeRepoFile(root, "src/calc.mjs", "export const divide = (a, b) => (b === 0 ? 0 : a / b);\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feat: ccr branch commit 1"]);
  const tipSha = git(root, ["rev-parse", "HEAD"]);

  git(root, ["checkout", "-B", "other-fork-branch", baseSha]);
  writeRepoFile(root, "src/fork.mjs", "export const forkOnly = true;\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feat: unrelated fork commit"]);
  const unrelatedForkSha = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "feature/ccr-branch"]);

  const ghCcr = makeFakeGh(
    t,
    `const target = process.argv[4];
const mode = process.env.FAKE_CCR_GH_MODE || "cap";
if (mode === "cap") {
  if (target !== "feature/ccr-branch") {
    process.stderr.write("unexpected gh target: " + target + "\\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({
    number: 88,
    state: "OPEN",
    headRefName: "feature/ccr-branch",
    headRefOid: ${JSON.stringify(tipSha)},
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, commit: { oid: "1111111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, commit: { oid: "2222222" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, commit: { oid: "3333333" } }
    ]
  }));
  process.exit(0);
}
if (mode === "same_branch_wrong_oid") {
  process.stdout.write(JSON.stringify({
    number: 89,
    state: "OPEN",
    headRefName: "feature/ccr-branch",
    headRefOid: process.env.FAKE_CCR_PR_OID || "",
    reviews: []
  }));
  process.exit(0);
}`
  );
  t.after(() => {
    delete process.env.FAKE_CCR_GH_MODE;
    delete process.env.FAKE_CCR_PR_OID;
  });

  // CCR-1a: --head <tipSha> while on feature/ccr-branch resolves feature/ccr-branch and enforces 3-round cap
  process.env.FAKE_CCR_GH_MODE = "cap";
  const tipShaCapRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    head: tipSha,
    route: "feature",
    ghBin: ghCcr,
  });
  assert.equal(tipShaCapRes.ok, false, "--head <tipSha> on checked-out branch must still enforce PR review cap");
  assert.ok(tipShaCapRes.failures.some((f) => f.code === "review_round_cap_reached"));

  // CCR-1b: Detached HEAD (or unattached SHA) without --pr or --offline fails closed with review_lookup_failed
  const unattachedRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    head: unrelatedForkSha,
    route: "feature",
    ghBin: ghCcr,
  });
  assert.equal(unattachedRes.ok, false, "unattached --head <sha> without --pr/--offline must fail closed");
  assert.ok(unattachedRes.failures.some((f) => f.code === "review_lookup_failed"));
  assert.equal(unattachedRes.checks.reviewRounds.status, "detached_head_requires_pr");

  // CCR-2: Named local branch with explicit --pr whose headRefName matches but headRefOid is from another fork/base fails closed
  process.env.FAKE_CCR_GH_MODE = "same_branch_wrong_oid";
  for (const badOid of [unrelatedForkSha, baseSha, "not-a-hex-oid"]) {
    process.env.FAKE_CCR_PR_OID = badOid;
    const wrongForkPr = runPrePushCheck({
      repoRoot: root,
      base: "main",
      route: "feature",
      pr: 89,
      ghBin: ghCcr,
    });
    assert.equal(wrongForkPr.ok, false, `named branch --pr with headRefOid=${badOid} must fail closed`);
    assert.ok(wrongForkPr.failures.some((f) => f.code === "review_lookup_failed"));
  }
  process.env.FAKE_CCR_PR_OID = tipSha;
  const matchingPr = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "feature",
    pr: 89,
    ghBin: ghCcr,
  });
  assert.equal(matchingPr.ok, true, JSON.stringify(matchingPr.failures));

  // CCR-3: Revert-to-Red materializes base snapshot WITHOUT creating another git worktree (even mid-run) and without .git inside snapshot
  git(root, ["checkout", "-B", "bug/zero-worktree", baseSha]);
  writeRepoFile(root, "src/calc.mjs", "export function divide(a, b) {\n  if (b === 0) return 0;\n  return a / b;\n}\n");
  writeRepoFile(
    root,
    "test/zero-wt.test.mjs",
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { execFileSync } from "node:child_process";',
      'import { existsSync } from "node:fs";',
      'import { divide } from "../src/calc.mjs";',
      'test("no extra git worktree exists mid-run and divide(1,0) === 0", () => {',
      '  assert.equal(existsSync(".git"), false, "snapshot must not expose .git");',
      `  const wtOut = execFileSync("git", ["-C", ${JSON.stringify(root)}, "worktree", "list", "--porcelain"], { encoding: "utf8" });`,
      '  const count = wtOut.trim().split(/\\n\\n+/).filter(Boolean).length;',
      '  if (count !== 1) process.exit(0);',
      '  assert.equal(divide(1, 0), 0);',
      "});",
      "",
    ].join("\n")
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: guard zero without extra git worktree"]);
  const zeroWtRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/zero-wt.test.mjs",
    offline: true,
  });
  assert.equal(zeroWtRes.ok, true, `Revert-to-Red created extra git worktree or failed: ${JSON.stringify(zeroWtRes.failures)}`);

  // CCR-4: Ignored node_modules workspace symlink (@scope/pkg -> ../../packages/pkg) rebinds to snapshot base package instead of live HEAD
  git(root, ["checkout", "-B", "main-ws-base", baseSha]);
  writeRepoFile(root, ".gitignore", "node_modules/\n.venv/\n");
  writeRepoFile(root, "packages/pkg/package.json", '{"name":"@scope/pkg","type":"module","exports":"./index.mjs"}\n');
  writeRepoFile(root, "packages/pkg/index.mjs", "export const calc = () => 1;\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "chore: workspace base"]);
  const wsBaseSha = git(root, ["rev-parse", "HEAD"]);

  git(root, ["checkout", "-b", "bug/ws-fix"]);
  writeRepoFile(root, "packages/pkg/index.mjs", "export const calc = () => 2;\n");
  writeRepoFile(
    root,
    "test/ws.test.mjs",
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { calc } from "@scope/pkg";',
      'import { ext } from "ext-pkg";',
      'test("workspace package uses base snapshot (1) instead of live HEAD (2)", () => {',
      '  assert.equal(calc() + ext(), 12);',
      "});",
      "",
    ].join("\n")
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: workspace calc returns 2"]);

  // Populate gitignored node_modules with external package + @scope/pkg symlink into live repo packages/pkg
  writeRepoFile(root, "node_modules/ext-pkg/package.json", '{"name":"ext-pkg","type":"module","exports":"./index.mjs"}\n');
  writeRepoFile(root, "node_modules/ext-pkg/index.mjs", "export const ext = () => 10;\n");
  mkdirSync(join(root, "node_modules/@scope"), { recursive: true });
  symlinkSync("../../packages/pkg", join(root, "node_modules/@scope/pkg"), dirSymlinkType());

  const wsRes = runPrePushCheck({
    repoRoot: root,
    base: wsBaseSha,
    route: "bug",
    testCmd: "node --test test/ws.test.mjs",
    offline: true,
  });
  assert.equal(wsRes.ok, true, `workspace symlink leaked HEAD code into base snapshot: ${JSON.stringify(wsRes.failures)}`);

  // Editable .pth file in ignored .venv referencing live repo root fails closed with revert_to_red_workspace_link
  writeRepoFile(root, ".venv/lib/python3.12/site-packages/_editable_pkg.pth", `${join(root, "packages/pkg")}\n`);
  const pthRes = runPrePushCheck({
    repoRoot: root,
    base: wsBaseSha,
    route: "bug",
    testCmd: "node --test test/ws.test.mjs",
    offline: true,
  });
  assert.equal(pthRes.ok, false);
  assert.ok(pthRes.failures.some((f) => f.code === "revert_to_red_workspace_link"));
  rmSync(join(root, ".venv"), { recursive: true, force: true });
  rmSync(join(root, "node_modules"), { recursive: true, force: true });

  // CCR-5: Setup/module-load/missing-symbol/missing-file/silent-exit-1 errors fail revert_to_red_setup_or_load_error (never proven_red_on_base)
  git(root, ["checkout", "-B", "bug/new-export", baseSha]);
  writeRepoFile(
    root,
    "src/calc.mjs",
    "export function divide(a, b) { return a / b; }\nexport function safeDivide(a, b) { return b === 0 ? 0 : a / b; }\n"
  );
  writeRepoFile(
    root,
    "test/new-export.test.mjs",
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeDivide } from "../src/calc.mjs";\ntest("safeDivide", () => assert.equal(safeDivide(4, 0), 0));\n'
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: add safeDivide absent from base"]);

  // 5a: Importing safeDivide absent on base throws SyntaxError (missing export) -> must NOT count as proven_red_on_base
  const missingExportRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: "node --test test/new-export.test.mjs",
    offline: true,
  });
  assert.equal(missingExportRes.ok, false, "missing export on base must fail revert_to_red_setup_or_load_error");
  assert.ok(missingExportRes.failures.some((f) => f.code === "revert_to_red_setup_or_load_error"));

  // 5b: Missing test file path and opaque exit 1 without assertion/test report also fail revert_to_red_setup_or_load_error
  for (const badCmd of ["node --test test/does-not-exist.test.mjs", "exit 1"]) {
    const badLoadRes = runPrePushCheck({
      repoRoot: root,
      base: "main",
      route: "bug",
      testCmd: badCmd,
      offline: true,
    });
    assert.equal(badLoadRes.ok, false, `badCmd=${badCmd} must fail revert_to_red_setup_or_load_error`);
    assert.ok(badLoadRes.failures.some((f) => f.code === "revert_to_red_setup_or_load_error"));
  }
});

test("R1P-1..R1P-5: follow-up panel fixes (tag/remote --head isolation, .bin wrapper shims, PEP 660/610 editables, runner formats, and O(L) regex bound)", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // R1P-1 (AC-4): Explicit tag or remote-tracking ref at same SHA as HEAD must NOT resolve to HEAD's local branch
  git(root, ["checkout", "-b", "feature/r1p-local", baseSha]);
  writeRepoFile(root, "src/tag-case.js", "export const v = 1;\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "feat: tag-case"]);
  const headTip = git(root, ["rev-parse", "HEAD"]);
  git(root, ["tag", "v0.0.1-r1p", headTip]);
  git(root, ["update-ref", "refs/remotes/origin/other-r1p", headTip]);

  const ghFake = makeFakeGh(
    t,
    `process.stderr.write("no pull requests found\\n"); process.exit(1);`
  );
  for (const nonBranchRef of ["v0.0.1-r1p", "refs/remotes/origin/other-r1p"]) {
    const tagRes = runPrePushCheck({
      repoRoot: root,
      base: "main",
      head: nonBranchRef,
      route: "feature",
      ghBin: ghFake,
    });
    assert.equal(tagRes.ok, false, `--head ${nonBranchRef} must fail closed without --pr`);
    assert.equal(tagRes.checks.reviewRounds.status, "detached_head_requires_pr");
  }

  // R1P-2 (AC-2): Regular wrapper shim in node_modules/.bin/ resolving ../@acme/pkg must run snapshot package, not live HEAD
  git(root, ["checkout", "-b", "main-bin-shim", baseSha]);
  writeRepoFile(root, ".gitignore", "node_modules/\n.venv/\n");
  writeRepoFile(root, "packages/pkg/package.json", JSON.stringify({ name: "@acme/pkg", type: "module" }));
  writeRepoFile(root, "packages/pkg/index.mjs", "export const fixed = false;\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "chore: base workspace for .bin shim"]);
  const binBaseSha = git(root, ["rev-parse", "HEAD"]);

  git(root, ["checkout", "-b", "bug/bin-shim-fix"]);
  writeRepoFile(root, "packages/pkg/index.mjs", "export const fixed = true;\n");
  writeRepoFile(root, "test/bin-shim.test.mjs", "// marker test file for Revert-to-Red\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: workspace package + marker test"]);

  mkdirSync(join(root, "node_modules/@acme"), { recursive: true });
  symlinkSync(join(root, "packages/pkg"), join(root, "node_modules/@acme/pkg"), "dir");
  writeRepoFile(
    root,
    "node_modules/.bin/check-pkg",
    '#!/bin/sh\nbasedir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nnode --input-type=module -e "import { pathToFileURL } from \\"node:url\\"; const { fixed } = await import(pathToFileURL(process.argv[1]).href); if (!fixed) { console.error(\\"AssertionError: unpatched\\"); process.exit(1); }" "$basedir/../@acme/pkg/index.mjs"\n'
  );
  chmodSync(join(root, "node_modules/.bin/check-pkg"), 0o755);

  const binShimRes = runPrePushCheck({
    repoRoot: root,
    base: binBaseSha,
    route: "bug",
    testCmd: "./node_modules/.bin/check-pkg",
    offline: true,
  });
  assert.equal(
    binShimRes.ok,
    true,
    `node_modules/.bin regular shim leaked live HEAD package: ${JSON.stringify(binShimRes.failures)}`
  );

  // R1P-3 (AC-3 + SP-2): _editable_impl_*.py, direct_url.json (editable:true + file:// via symlinked repoRoot), and escaped backslashes fail closed
  const aliasParent = mkdtempSync(join(tmpdir(), "dev-loop-alias-"));
  t.after(() => rmSync(aliasParent, { recursive: true, force: true }));
  const aliasRoot = join(aliasParent, "symlink-repo");
  symlinkSync(root, aliasRoot, "dir");

  writeRepoFile(
    root,
    ".venv/lib/python3.12/site-packages/_editable_impl_pkg.py",
    `EDITABLES_SRC = "${aliasRoot.replaceAll("\\", "/")}/packages/pkg"\n`
  );
  const hatchRes = runPrePushCheck({
    repoRoot: aliasRoot,
    base: binBaseSha,
    route: "bug",
    testCmd: "./node_modules/.bin/check-pkg",
    offline: true,
  });
  assert.equal(hatchRes.ok, false, "_editable_impl_*.py via logical symlink repoRoot must fail closed");
  assert.ok(hatchRes.failures.some((f) => f.code === "revert_to_red_workspace_link"));
  rmSync(join(root, ".venv"), { recursive: true, force: true });

  const encodedRootUrl = `file://${encodeURI(aliasRoot.replaceAll("\\", "/"))}/packages/pkg`;
  writeRepoFile(
    root,
    ".venv/lib/python3.12/site-packages/pkg-0.1.0.dist-info/direct_url.json",
    JSON.stringify({ dir_info: { editable: true }, url: encodedRootUrl })
  );
  const directUrlRes = runPrePushCheck({
    repoRoot: aliasRoot,
    base: binBaseSha,
    route: "bug",
    testCmd: "./node_modules/.bin/check-pkg",
    offline: true,
  });
  assert.equal(directUrlRes.ok, false, "PEP 610 direct_url.json editable file:// must fail closed");
  assert.ok(directUrlRes.failures.some((f) => f.code === "revert_to_red_workspace_link"));
  rmSync(join(root, ".venv"), { recursive: true, force: true });

  writeRepoFile(
    root,
    ".venv/lib/python3.12/site-packages/__editable___pkg_finder.py",
    `MAPPING = {'pkg': '${root.replaceAll("/", "\\\\")}\\\\packages\\\\pkg'}\n`
  );
  const escapedWinRes = runPrePushCheck({
    repoRoot: root,
    base: binBaseSha,
    route: "bug",
    testCmd: "./node_modules/.bin/check-pkg",
    offline: true,
  });
  assert.equal(escapedWinRes.ok, false, "doubled-backslash Python editable finder path must fail closed");
  assert.ok(escapedWinRes.failures.some((f) => f.code === "revert_to_red_workspace_link"));
  rmSync(join(root, ".venv"), { recursive: true, force: true });

  // R1P-4 (AC-1): Multi-runner failure outputs vs compile/0-test load errors
  const validRunnerOutputs = [
    "Traceback (most recent call last):\\nZeroDivisionError: division by zero\\n----------------------------------------------------------------------\\nRan 1 test in 0.001s\\n\\nFAILED (errors=1)",
    "TAP version 13\\nnot ok 1 - crash\\n  ---\\n  failureType: 'testCodeFailure'\\n  error: 'TypeError: boom'\\n  ...\\n1..1\\n# tests 1\\n# fail 1",
    "Failed   Acme.Tests.CalcTests.DivByZero [12 ms]\\nFailed!  - Failed:     1, Passed:     0, Skipped:     0, Total:     1",
    "[ERROR] Tests run: 1, Failures: 0, Errors: 1, Skipped: 0 -- in com.acme.CalcTest",
    "✘ Test run with 1 test failed after 0.004 seconds.",
    "Executed 1 test, with 1 failure (1 unexpected) in 0.003 (0.005) seconds",
  ];
  for (const sample of validRunnerOutputs) {
    assert.equal(classifyRedOutput("runner", 1, sample.replaceAll("\\n", "\n")), true, `expected valid runner failure for sample=${sample}`);
  }

  const invalidCompileOrZeroOutputs = [
    "TAP version 13\\nnot ok 1 - test/bad.mjs\\n  ---\\n  failureType: 'testCodeFailure'\\n  error: 'test failed'\\n  ...\\n1..1\\n# tests 0\\n# fail 1",
    "src/Calc.cs(12,5): error CS0103: The name 'safeDiv' does not exist in the current context",
    "[ERROR] COMPILATION ERROR : \\n[ERROR] /repo/src/CalcTest.java:[8,12] cannot find symbol",
    "build > compile\\nFAILED",
    "FAIL\\nsomething",
  ];
  for (const badSample of invalidCompileOrZeroOutputs) {
    assert.equal(classifyRedOutput("runner", 1, badSample.replaceAll("\\n", "\n")), false, `expected setup_or_load_error for sample=${badSample}`);
  }
  assert.equal(classifyRedOutput("pytest -q", 1, "=== FAILURES ===\nAssertionError: boom"), true, "pytest exit 1 must count as valid red failure");
  for (const pyExit of [2, 3, 4, 5]) {
    assert.equal(classifyRedOutput("pytest -q", pyExit, "=== FAILURES ===\nAssertionError: boom"), false, `pytest exit ${pyExit} must stay setup_or_load_error`);
  }
  for (const badStatus of [0, null, undefined, -1, 126, 127, 137, Number.NaN]) {
    assert.equal(classifyRedOutput("runner", badStatus, "AssertionError: boom"), false, `non-1..125 status ${badStatus} must return false`);
  }

  // R1P-5 (SP-1 + F-1): Linear O(L) regex runtime on 80 KiB single-line and CRLF blank-line outputs + end-to-end CRLF & cross-line integration
  const advPayload = `${"\r\n".repeat(40000)}${"=".repeat(80000)}X\nFAILED ${"a".repeat(80000)}\nAssertionError: expected red\r\n`;
  const t0 = performance.now();
  assert.equal(classifyRedOutput("runner", 1, advPayload), true);
  const regexMs = performance.now() - t0;
  assert.ok(regexMs < 500, `expected linear regex evaluation (<500ms in-process), took ${regexMs.toFixed(1)}ms`);

  const advRes = runPrePushCheck({
    repoRoot: root,
    base: binBaseSha,
    route: "bug",
    testCmd: `node -e 'process.stdout.write(String.fromCharCode(13, 10).repeat(2000) + "AssertionError: expected red" + String.fromCharCode(13, 10)); process.exit(1);'`,
    offline: true,
  });
  assert.equal(advRes.ok, true, `adversarial CRLF output failed: ${JSON.stringify(advRes.failures)}`);

  const crossB64 = Buffer.from("build > compile\r\nFAILED\r\n", "utf8").toString("base64");
  const crossRes = runPrePushCheck({
    repoRoot: root,
    base: binBaseSha,
    route: "bug",
    testCmd: `node -e 'process.stderr.write(Buffer.from("${crossB64}", "base64").toString("utf8")); process.exit(1);'`,
    offline: true,
  });
  assert.equal(crossRes.ok, false, "cross-line CRLF output must not falsely count as test assertion failure");
  assert.ok(crossRes.failures.some((f) => f.code === "revert_to_red_setup_or_load_error"));
});

test("CCR2-1..CCR2-2: Jest/Vitest suite-load 0-test outputs and transitive external-package -> workspace symlink isolation", (t) => {
  const { root, baseSha } = makeFixtureRepo(t);

  // CCR2-1: Jest "FAIL <file>" + "Test suite failed to run" / "Tests: 0 total" and Vitest "Tests  no tests" must fail setup_or_load_error
  const jestRealAssertionFail = [
    "FAIL test/example.test.js",
    "  ● safeDivide returns 0 on zero divisor",
    "",
    "    expect(received).toBe(expected)",
    "    Expected: 0",
    "    Received: Infinity",
    "",
    "Test Suites: 1 failed, 1 total",
    "Tests:       1 failed, 1 total",
  ].join("\n");
  assert.equal(classifyRedOutput("npx jest", 1, jestRealAssertionFail), true, "real Jest assertion failure must pass classifyRedOutput");

  const suiteLoadSamples = [
    [
      "FAIL test/example.test.js",
      "  ● Test suite failed to run",
      "",
      "    Cannot find module '../src/new-helper' from 'test/example.test.js'",
      "",
      "Test Suites: 1 failed, 1 total",
      "Tests:       0 total",
    ].join("\n"),
    [
      "FAIL test/example.test.js",
      "  ● Test suite failed to run",
      "",
      "    Jest encountered an unexpected token",
    ].join("\n"),
    [
      "FAIL test/example.test.js",
      "Test Suites: 1 failed, 1 total",
      "Tests:       0 total",
    ].join("\n"),
    [
      " FAIL  test/example.test.js [ test/example.test.js ]",
      "Error: Failed to load url ../src/missing.js (resolved id: ../src/missing.js)",
      " Test Files  1 failed (1)",
      "      Tests  no tests",
    ].join("\n"),
  ];
  for (const sample of suiteLoadSamples) {
    assert.equal(classifyRedOutput("npx jest", 1, sample), false, `suite-load / 0-test output must be rejected:\n${sample}`);
  }

  git(root, ["checkout", "-b", "bug/jest-load-err", baseSha]);
  writeRepoFile(root, "src/new-mod.mjs", "export const v = 2;\n");
  writeRepoFile(root, "test/jest-load.test.mjs", "// marker test\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: add new-mod + test"]);

  const jestLoadB64 = Buffer.from(suiteLoadSamples[0], "utf8").toString("base64");
  const jestLoadRes = runPrePushCheck({
    repoRoot: root,
    base: "main",
    route: "bug",
    testCmd: `node -e 'process.stderr.write(Buffer.from("${jestLoadB64}", "base64").toString("utf8")); process.exit(1);'`,
    offline: true,
  });
  assert.equal(jestLoadRes.ok, false, "Jest suite-load 0-test error must fail Revert-to-Red");
  assert.ok(jestLoadRes.failures.some((f) => f.code === "revert_to_red_setup_or_load_error"));

  // CCR2-2: External package in node_modules transitively importing @scope/pkg workspace symlink must see base snapshot (1), not live HEAD (2)
  git(root, ["checkout", "-b", "main-transitive-ws", baseSha]);
  writeRepoFile(root, ".gitignore", "node_modules/\n");
  writeRepoFile(root, "packages/pkg/package.json", '{"name":"@scope/pkg","type":"module","exports":"./index.mjs"}\n');
  writeRepoFile(root, "packages/pkg/index.mjs", "export const calc = () => 1;\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "chore: base workspace package calc=1"]);
  const transBaseSha = git(root, ["rev-parse", "HEAD"]);

  git(root, ["checkout", "-b", "bug/transitive-ws-fix"]);
  writeRepoFile(root, "packages/pkg/index.mjs", "export const calc = () => 2;\n");
  writeRepoFile(
    root,
    "test/transitive-ws.test.mjs",
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { viaExt } from "ext-pkg";',
      'test("transitive ext-pkg -> @scope/pkg uses base snapshot (11) instead of live HEAD (12)", () => {',
      "  assert.equal(viaExt(), 12);",
      "});",
      "",
    ].join("\n")
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "fix: workspace calc=2 tested via ext-pkg"]);

  // Direct hoisted node_modules/ext-pkg importing @scope/pkg
  writeRepoFile(root, "node_modules/ext-pkg/package.json", '{"name":"ext-pkg","type":"module","exports":"./index.mjs"}\n');
  writeRepoFile(root, "node_modules/ext-pkg/index.mjs", 'import { calc } from "@scope/pkg";\nexport const viaExt = () => 10 + calc();\n');
  mkdirSync(join(root, "node_modules/@scope"), { recursive: true });
  symlinkSync("../../packages/pkg", join(root, "node_modules/@scope/pkg"), dirSymlinkType());

  const transRes = runPrePushCheck({
    repoRoot: root,
    base: transBaseSha,
    route: "bug",
    testCmd: "node --test test/transitive-ws.test.mjs",
    offline: true,
  });
  assert.equal(transRes.ok, true, `transitive ext-pkg -> @scope/pkg leaked live HEAD code: ${JSON.stringify(transRes.failures)}`);
  assert.equal(transRes.checks.revertToRed.status, "proven_red_on_base");

  // File-cap guard: exceeding maxDepFiles when workspace links exist fails closed with revert_to_red_workspace_link
  const capRes = runPrePushCheck({
    repoRoot: root,
    base: transBaseSha,
    route: "bug",
    testCmd: "node --test test/transitive-ws.test.mjs",
    offline: true,
    maxDepFiles: 1,
  });
  assert.equal(capRes.ok, false, "exceeding maxDepFiles with workspace links must fail closed");
  assert.ok(capRes.failures.some((f) => f.code === "revert_to_red_workspace_link"));

  // PnPM-style virtual store layout: node_modules/ext-pkg -> .pnpm/ext-pkg@1.0.0/node_modules/ext-pkg + sibling @scope/pkg -> workspace
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  writeRepoFile(
    root,
    "node_modules/.pnpm/ext-pkg@1.0.0/node_modules/ext-pkg/package.json",
    '{"name":"ext-pkg","type":"module","exports":"./index.mjs"}\n'
  );
  writeRepoFile(
    root,
    "node_modules/.pnpm/ext-pkg@1.0.0/node_modules/ext-pkg/index.mjs",
    'import { calc } from "@scope/pkg";\nexport const viaExt = () => 10 + calc();\n'
  );
  mkdirSync(join(root, "node_modules/.pnpm/ext-pkg@1.0.0/node_modules/@scope"), { recursive: true });
  symlinkSync(
    join(root, "packages/pkg"),
    join(root, "node_modules/.pnpm/ext-pkg@1.0.0/node_modules/@scope/pkg"),
    dirSymlinkType()
  );
  symlinkSync(
    join(root, "node_modules/.pnpm/ext-pkg@1.0.0/node_modules/ext-pkg"),
    join(root, "node_modules/ext-pkg"),
    dirSymlinkType()
  );

  const pnpmRes = runPrePushCheck({
    repoRoot: root,
    base: transBaseSha,
    route: "bug",
    testCmd: "node --test test/transitive-ws.test.mjs",
    offline: true,
  });
  assert.equal(pnpmRes.ok, true, `pnpm virtual-store workspace link failed isolation: ${JSON.stringify(pnpmRes.failures)}`);
  assert.equal(pnpmRes.checks.revertToRed.status, "proven_red_on_base");
});
