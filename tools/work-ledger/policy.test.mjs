import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as ghMod from "./lib/gh.mjs";

test("parseCopilotReviews counts unique Copilot commit OIDs and ignores non-Copilot reviewers", () => {
  assert.equal(typeof ghMod.parseCopilotReviews, "function");
  const parsed = ghMod.parseCopilotReviews([
    { author: { login: "octocat" }, state: "COMMENTED", commit: { oid: "1111111111111111111111111111111111111111" } },
    { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } },
    { author: { login: "Copilot-Pull-Request-Reviewer" }, state: "COMMENTED", commit: { oid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } },
    { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" } },
    { author: { login: "dependabot[bot]" }, state: "APPROVED", commit: { oid: "cccccccccccccccccccccccccccccccccccccccc" } },
    { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "dddddddddddddddddddddddddddddddddddddddd" } },
  ]);
  assert.equal(parsed.copilotRounds, 3);
  assert.deepEqual(parsed.copilotReviews, [
    { sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", state: "COMMENTED" },
    { sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", state: "COMMENTED" },
    { sha: "dddddddddddddddddddddddddddddddddddddddd", state: "COMMENTED" },
  ]);
});

test("prPushState distinguishes ok, none, and error responses from gh pr view", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-ledger-gh-stub-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const argsFile = path.join(dir, "args.json");
  const ghBin = path.join(dir, "gh");
  fs.writeFileSync(
    ghBin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
if (args[0] === "pr" && args[1] === "list") {
  const head = args[args.indexOf("--head") + 1];
  if (head === "99") {
    process.stdout.write(JSON.stringify([
      { number: 990, headRefOid: "f".repeat(40), state: "OPEN", headRefName: "99", isCrossRepository: true, url: "https://github.com/example/project/pull/990", reviews: [] },
      {
        number: 99,
        headRefOid: "e".repeat(40),
        state: "OPEN",
        headRefName: "99",
        isCrossRepository: false,
        url: "https://github.com/example/project/pull/99",
        reviews: [
          { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "a".repeat(40) } },
          { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "b".repeat(40) } },
          { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "c".repeat(40) } }
        ]
      }
    ]));
    process.exit(0);
  }
  process.stdout.write("[]");
  process.exit(0);
}
const branch = args[2];
if (branch === "open-feat" || branch === "42") {
  process.stdout.write(JSON.stringify({
    number: 42,
    headRefOid: "abcdef1234567890abcdef1234567890abcdef12",
    state: "OPEN",
    headRefName: "open-feat",
    url: "https://github.com/example/project/pull/42",
    reviews: [
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "1111111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "1111111" } },
      { author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "2222222" } }
    ]
  }));
  process.exit(0);
}
if (branch === "no-pr") {
  process.stderr.write('no pull requests found for branch "no-pr"\\n');
  process.exit(1);
}
if (branch === "graphql-miss") {
  process.stderr.write("GraphQL: Could not resolve to a PullRequest with the number of 0.\\n");
  process.exit(1);
}
process.stderr.write("HTTP 502: Bad Gateway\\n");
process.exit(1);
`,
    { mode: 0o755 },
  );

  const lookups = ghMod.makeLookups({ gh: ghBin });
  assert.equal(typeof lookups.prPushState, "function");

  const ok = await lookups.prPushState("example/project", "open-feat", dir);
  assert.equal(ok.status, "ok");
  assert.equal(ok.pr?.number, 42);
  assert.equal(ok.pr?.state, "OPEN");
  assert.equal(ok.pr?.copilotRounds, 2);
  const seenArgs = JSON.parse(fs.readFileSync(argsFile, "utf8"));
  assert.deepEqual(seenArgs, ["pr", "view", "open-feat", "-R", "example/project", "--json", "number,headRefOid,state,headRefName,url,reviews,reviewRequests"]);

  // prHead also populates copilotRounds and copilotReviews from reviews JSON
  const headInfo = await lookups.prHead("example/project", "open-feat");
  assert.equal(headInfo?.copilotRounds, 2);
  assert.equal(headInfo?.copilotReviews?.length, 2);

  // Numeric branch name "42" must not collide with PR #42 whose headRefName is "open-feat", while open same-repo numeric branch "99" resolves cleanly
  assert.deepEqual(await lookups.prPushState("example/project", "42", dir), { status: "none", pr: null });
  assert.equal(await lookups.prForBranch("example/project", "42", dir), null);
  const num99 = await lookups.prPushState("example/project", "99", dir);
  assert.equal(num99.status, "ok");
  assert.equal(num99.pr?.number, 99);
  assert.equal(num99.pr?.copilotRounds, 3);
  assert.equal((await lookups.prForBranch("example/project", "99", dir))?.number, 99);

  assert.deepEqual(await lookups.prPushState("example/project", "no-pr", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "graphql-miss", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "outage-branch", dir), { status: "error", pr: null });
});

import { emptyLedger } from "./lib/store.mjs";
import * as policyMod from "./lib/policy.mjs";
const { decide, DEFAULT_CONFIG } = policyMod;

const NOW = Date.parse("2026-12-28T12:00:00Z");

function makePushFixture({ ghRounds = 3, state = "OPEN", status = "ok", localSha = "4".repeat(40), prSha = "3".repeat(40) } = {}) {
  const data = emptyLedger();
  const prCalls = [];
  const lookups = {
    remoteRepo: async (dir) => (dir === "/project" ? "example/project" : null),
    scopeRepo: async (dir, remote = "origin") => {
      if (dir !== "/project") return null;
      if (remote === "origin") return "example/project";
      if (remote === "upstream") return "example/upstream";
      return null;
    },
    prHead: async (repo, pr) => ({
      repo,
      pr,
      number: pr,
      sha: prSha,
      state,
      copilotRounds: ghRounds,
      copilotReviews: Array.from({ length: ghRounds }, (_, i) => ({ sha: String(i + 1).repeat(40), state: "COMMENTED" })),
    }),
    prPushState: async (repo, branch) => {
      prCalls.push({ repo, branch });
      if (status !== "ok") return { status, pr: null };
      if (branch === "new-branch") return { status: "none", pr: null };
      return {
        status: "ok",
        pr: {
          repo,
          pr: 42,
          number: 42,
          sha: prSha,
          state,
          branch,
          copilotRounds: ghRounds,
          copilotReviews: Array.from({ length: ghRounds }, (_, i) => ({ sha: String(i + 1).repeat(40), state: "COMMENTED" })),
        },
      };
    },
    gitBranch: async () => "feat",
    gitHead: async () => localSha,
    gitDirty: async () => false,
  };
  const deps = { data, lookups, config: { ...DEFAULT_CONFIG }, now: NOW, protectedDirs: ["/protected"], lockFile: "/tmp/gradle.lock" };
  const call = (command, cwd = "/project", sessionId = "s1") =>
    decide({ toolName: "bash", args: { command }, cwd, sessionId }, deps);
  const addGrant = (id = "g1", repo = "example/project", pr = 42) => {
    data.approvals.push({ id, kind: "review", repo, pr, at: new Date(NOW).toISOString(), expiresAt: "2099-01-01T00:00:00Z", sessionId: "s1" });
  };
  return { data, deps, call, addGrant, prCalls };
}

test("onPushBranch allows pushes below reviewCap, non-open PRs, branches without PRs, and non-GitHub remotes", async () => {
  for (const rounds of [0, 1, 2]) {
    const f = makePushFixture({ ghRounds: rounds });
    assert.equal((await f.call("git push origin feat")).deny, null, `rounds=${rounds}`);
  }
  const merged = makePushFixture({ ghRounds: 4, state: "MERGED" });
  assert.equal((await merged.call("git push origin feat")).deny, null);

  const noPr = makePushFixture({ ghRounds: 3 });
  assert.equal((await noPr.call("git push origin new-branch")).deny, null);

  const nonGh = makePushFixture({ ghRounds: 3 });
  nonGh.addGrant("g-keep");
  assert.equal((await nonGh.call("git push backup feat")).deny, null);
  assert.equal((await nonGh.call("git push https://gitlab.com/example/project.git feat")).deny, null);
  assert.deepEqual(nonGh.prCalls, []);
  assert.equal(nonGh.data.approvals[0].usedAt, undefined);
});

test("onPushBranch blocks git push at reviewCap across named remotes, bare pushes, and GitHub URLs, and fails closed on errors", async () => {
  const f = makePushFixture({ ghRounds: 3 });
  for (const cmd of [
    "git push origin feat",
    "git push",
    "git push origin HEAD:refs/heads/feat",
    "git push https://github.com/example/project.git feat",
    "git push git@github.com:example/project.git feat",
    "git push ssh://git@github.com/example/project.git feat",
  ]) {
    const res = await f.call(cmd);
    assert.match(res.deny || "", /#42 already had 3 Copilot review rounds/, cmd);
    assert.equal(res.pending[0]?.kind, "review", cmd);
    assert.equal(res.pending[0]?.pr, 42, cmd);
  }

  const ledgerOnly = makePushFixture({ ghRounds: 0 });
  ledgerOnly.data.units["example/project#42"] = {
    repo: "example/project",
    pr: 42,
    reviews: [{ sha: "1".repeat(40) }, { sha: "2".repeat(40) }, { sha: "3".repeat(40) }],
  };
  assert.match((await ledgerOnly.call("git push origin feat")).deny || "", /#42 already had 3 Copilot review rounds/);

  const outage = makePushFixture({ status: "error" });
  assert.match((await outage.call("git push origin feat")).deny || "", /fail closed/i);

  const ambiguous = makePushFixture({ ghRounds: 0 });
  assert.match((await ambiguous.call("git -c remote.origin.url=https://github.com/example/other.git push origin feat")).deny || "", /fail closed/i);
  assert.match((await ambiguous.call("git push --repo elsewhere origin feat")).deny || "", /fail closed/i);
});

test("write_bash blocks typing git push into an interactive shell", async () => {
  const f = makePushFixture({ ghRounds: 0 });
  const res = await decide(
    { toolName: "write_bash", args: { input: "git push origin feat{enter}" }, cwd: "/project", sessionId: "s1" },
    f.deps,
  );
  assert.match(res.deny || "", /push-branch/);
});

test("one review-again grant covers one push plus at most one explicit @copilot review at the pushed SHA", async () => {
  const f = makePushFixture({ ghRounds: 3, localSha: "4".repeat(40), prSha: "3".repeat(40) });
  f.addGrant("g1");

  const doublePush = await f.call("git push origin feat && git push origin feat");
  assert.match(doublePush.deny || "", /A second git push for #42 in the same command is not allowed/);

  const doubleReview = await f.call("git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot && gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.ok(doubleReview.deny);

  const chained = await f.call("git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.equal(chained.deny, null);
  assert.deepEqual(chained.post, [
    { kind: "review-push", repo: "example/project", pr: 42, sha: "4".repeat(40), remoteSha: "3".repeat(40), grantId: "g1", cwd: "/project", srcRef: "feat" },
    { kind: "review-upgrade", repo: "example/project", pr: 42, sha: "4".repeat(40), remoteSha: "3".repeat(40), grantId: "g1" },
  ]);

  // Separate push then explicit @copilot request on the newly pushed commit:
  const f2 = makePushFixture({ ghRounds: 3, localSha: "4".repeat(40), prSha: "4".repeat(40) });
  f2.data.units["example/project#42"] = {
    repo: "example/project",
    pr: 42,
    reviews: [{ sha: "4".repeat(40), at: new Date(NOW).toISOString(), sessionId: "s1", via: "push", requested: false }],
  };
  const upgrade = await f2.call("gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.equal(upgrade.deny, null);
  assert.deepEqual(upgrade.post, [{ kind: "review-upgrade", repo: "example/project", pr: 42, sha: "4".repeat(40) }]);

  f2.data.units["example/project#42"].reviews[0].requested = true;
  assert.ok((await f2.call("gh pr edit 42 -R example/project --add-reviewer @copilot")).deny);
  assert.ok((await f2.call("git push origin feat")).deny);
});

test("seeded 50-step state machine preserves extra-round grant invariants across pushes, failures, and review requests", async () => {
  let seed = 0x20261228;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let commitCounter = 1;
  const nextSha = () => (commitCounter++).toString(16).padStart(40, "0");
  let localSha = nextSha();
  let remoteSha = localSha;
  let ghRounds = 0;

  const data = emptyLedger();
  const lookups = {
    remoteRepo: async () => "example/project",
    scopeRepo: async (_dir, r = "origin") => (r === "origin" ? "example/project" : null),
    prHead: async (repo, pr) => ({ repo, pr, number: pr, sha: remoteSha, state: "OPEN" }),
    prPushState: async (repo, branch) => ({
      status: "ok",
      pr: { repo, pr: 42, number: 42, sha: remoteSha, state: "OPEN", branch, copilotRounds: ghRounds, copilotReviews: [] },
    }),
    gitBranch: async () => "feat",
    gitHead: async () => localSha,
    gitDirty: async () => false,
  };
  const deps = { data, lookups, config: { ...DEFAULT_CONFIG }, now: NOW, protectedDirs: [], lockFile: "/tmp/gradle.lock" };

  let grantsIssued = 0;
  let extraPushesSucceeded = 0;
  let currentRoundUpgradeUsed = true;

  for (let step = 0; step < 50; step++) {
    const roll = rand();
    if (roll < 0.22) {
      grantsIssued++;
      data.approvals.push({
        id: `g-${grantsIssued}`,
        kind: "review",
        repo: "example/project",
        pr: 42,
        at: new Date(NOW).toISOString(),
        expiresAt: "2099-01-01T00:00:00Z",
        sessionId: "s1",
      });
    } else if (roll < 0.72) {
      localSha = nextSha();
      const ledgerRounds = (data.units["example/project#42"]?.reviews || []).length;
      const effectiveBefore = Math.max(ghRounds, ledgerRounds);
      const activeGrantsBefore = data.approvals.filter((a) => !a.usedAt).length;
      const res = await decide({ toolName: "bash", args: { command: "git push origin feat" }, cwd: "/project", sessionId: "s1" }, deps);
      if (effectiveBefore < 3) {
        assert.equal(res.deny, null, `step ${step}: under cap must allow`);
        if (rand() < 0.8) {
          remoteSha = localSha;
          ghRounds++;
        }
      } else if (activeGrantsBefore === 0) {
        assert.ok(res.deny, `step ${step}: at cap without grant must deny`);
      } else {
        assert.equal(res.deny, null, `step ${step}: at cap with grant must allow`);
        const p = res.post.find((x) => x.kind === "review-push");
        assert.ok(p?.grantId, `step ${step}: must emit review-push with grantId`);
        if (rand() < 0.7) {
          // Simulate exit 0
          remoteSha = localSha;
          ghRounds++;
          extraPushesSucceeded++;
          currentRoundUpgradeUsed = false;
          const g = data.approvals.find((a) => a.id === p.grantId);
          g.usedAt = new Date(NOW).toISOString();
          const u = (data.units["example/project#42"] ||= { repo: "example/project", pr: 42, reviews: [] });
          u.reviews.push({ sha: p.sha, at: new Date(NOW).toISOString(), sessionId: "s1", via: "push", requested: false });
        }
        // On non-zero exit, neither grant nor reviews are mutated.
      }
    } else {
      const res = await decide(
        { toolName: "bash", args: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" },
        deps,
      );
      if (!currentRoundUpgradeUsed && res.post[0]?.kind === "review-upgrade") {
        assert.equal(res.deny, null);
        currentRoundUpgradeUsed = true;
        const entry = data.units["example/project#42"].reviews.find((x) => x.sha === remoteSha && x.via === "push");
        entry.requested = true;
      }
    }
    const usedGrants = data.approvals.filter((a) => !!a.usedAt).length;
    assert.equal(extraPushesSucceeded, usedGrants, `step ${step}: extra pushes must equal consumed grants`);
    assert.ok(extraPushesSucceeded <= grantsIssued, `step ${step}: extra pushes cannot exceed issued grants`);
  }
});

test("review-cap edge cases: onReview counts GitHub auto-reviews, port/ssh.github.com URLs enforce cap, and compound duplicate push denies with 2 grants", async () => {
  // 1. After 3 automatic push reviews (0 ledger entries), explicit --add-reviewer @copilot is blocked
  const fAuto = makePushFixture({ ghRounds: 3, localSha: "4".repeat(40), prSha: "4".repeat(40) });
  fAuto.deps.lookups.prHead = async (repo, pr) => ({
    repo,
    pr,
    number: pr,
    sha: "4".repeat(40),
    state: "OPEN",
    copilotRounds: 3,
    copilotReviews: [
      { sha: "1".repeat(40), state: "COMMENTED" },
      { sha: "2".repeat(40), state: "COMMENTED" },
      { sha: "3".repeat(40), state: "COMMENTED" },
    ],
  });
  const blockedReview = await fAuto.call("gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.match(blockedReview.deny || "", /#42 already had 3 Copilot review rounds/);

  // 2. If GitHub already auto-reviewed the pushed commit (copilotReviews includes head), pushUpgrade does not allow a duplicate review
  fAuto.data.units["example/project#42"] = {
    repo: "example/project",
    pr: 42,
    reviews: [{ sha: "4".repeat(40), at: new Date(NOW).toISOString(), sessionId: "s1", via: "push", requested: false }],
  };
  fAuto.deps.lookups.prHead = async (repo, pr) => ({
    repo,
    pr,
    number: pr,
    sha: "4".repeat(40),
    state: "OPEN",
    copilotRounds: 4,
    copilotReviews: [
      { sha: "1".repeat(40), state: "COMMENTED" },
      { sha: "2".repeat(40), state: "COMMENTED" },
      { sha: "3".repeat(40), state: "COMMENTED" },
      { sha: "4".repeat(40), state: "COMMENTED" },
    ],
  });
  const dupAutoReview = await fAuto.call("gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.match(dupAutoReview.deny || "", /already requested for #42/);

  // 3. Port, ssh.github.com, git+ssh://, and malformed github.com literal URLs enforce cap or fail closed
  const fUrls = makePushFixture({ ghRounds: 3 });
  for (const url of [
    "ssh://git@ssh.github.com:443/example/project.git",
    "ssh://git@github.com:22/example/project.git",
    "https://github.com:443/example/project.git",
    "git+ssh://git@github.com/example/project.git",
    "git@github.com.:example/project.git",
    "https://github.com/unparseable-single-segment",
  ]) {
    const r = await fUrls.call(`git push ${url} feat`);
    assert.ok(r.deny, `expected literal GitHub URL to block: ${url}`);
  }

  // 4. Compound duplicate push is denied even when 2 unconsumed grants exist
  const fTwo = makePushFixture({ ghRounds: 3 });
  fTwo.addGrant("g1");
  fTwo.addGrant("g2");
  const dupWithTwoGrants = await fTwo.call("git push origin feat && git push origin feat");
  assert.ok(dupWithTwoGrants.deny, "second push in same command must be denied even with two grants");
});

test("M2-T5: applyReviewPost and RISKY_COMMAND_RE preserve grants on failed push, consume on exit 0, and fail closed on git push", () => {
  assert.equal(typeof policyMod.applyReviewPost, "function", "expected applyReviewPost export");
  assert.ok(policyMod.RISKY_COMMAND_RE instanceof RegExp, "expected RISKY_COMMAND_RE export");

  for (const riskyText of [
    'bash {"command":"git push origin feat"}',
    'bash {"command":"git -C /tmp/repo push"}',
    'write_bash {"input":"git push\\n"}',
  ]) {
    assert.match(riskyText, policyMod.RISKY_COMMAND_RE);
  }

  const data = emptyLedger();
  data.approvals.push({
    id: "g1",
    kind: "review",
    repo: "example/project",
    pr: 42,
    at: "2026-12-28T11:00:00Z",
    expiresAt: "2026-12-29T11:00:00Z",
    sessionId: "s1",
  });
  const sha = "4".repeat(40);
  const at = "2026-12-28T12:00:00Z";

  // Failed git push (exit code 128) keeps grant unconsumed and records no review
  assert.equal(
    policyMod.applyReviewPost(data, { kind: "review-push", repo: "example/project", pr: 42, sha, grantId: "g1", sessionId: "s1" }, 128, at),
    false,
  );
  assert.equal(data.approvals[0].usedAt, undefined);
  assert.equal(data.units["example/project#42"], undefined);

  // Successful git push (exit code 0) consumes grant and records via: "push", requested: false
  assert.equal(
    policyMod.applyReviewPost(data, { kind: "review-push", repo: "example/project", pr: 42, sha, grantId: "g1", sessionId: "s1" }, 0, at),
    true,
  );
  assert.equal(data.approvals[0].usedAt, at);
  assert.deepEqual(data.units["example/project#42"].reviews, [
    { sha, at, sessionId: "s1", via: "push", requested: false },
  ]);

  // Failed review-upgrade (exit code 1) leaves requested: false
  assert.equal(
    policyMod.applyReviewPost(data, { kind: "review-upgrade", repo: "example/project", pr: 42, sha, sessionId: "s1" }, 1, at),
    false,
  );
  assert.equal(data.units["example/project#42"].reviews[0].requested, false);

  // Successful review-upgrade (exit code 0) flips requested: true without adding a duplicate entry
  const at2 = "2026-12-28T12:01:00Z";
  assert.equal(
    policyMod.applyReviewPost(data, { kind: "review-upgrade", repo: "example/project", pr: 42, sha, sessionId: "s1" }, 0, at2),
    true,
  );
  assert.equal(data.units["example/project#42"].reviews.length, 1);
  assert.equal(data.units["example/project#42"].reviews[0].requested, true);
});

test("M2-T5: real extension.mjs preToolUse/postToolUse preserves grant on exit 128, consumes on exit 0, and catches partial compound push", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  const root = path.dirname(fileURLToPath(import.meta.url));
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-ext-push-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const repoDir = path.join(dir, "repo");
  const homeDir = path.join(dir, "home");
  const binDir = path.join(dir, "bin");
  const ledgerDir = path.join(dir, "ledger");
  const stateFile = path.join(dir, "remote-head.txt");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  }
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["-C", repoDir, "init", "--quiet", "--template=", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "round4\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r4"], { env: gitEnv });
  const localSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  const prevSha = "3".repeat(40);
  fs.writeFileSync(stateFile, prevSha);

  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/bin/sh
head=$(cat "${stateFile}")
printf '{"number":42,"headRefOid":"%s","state":"OPEN","headRefName":"feat","reviews":[{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"1111111111111111111111111111111111111111"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"2222222222222222222222222222222222222222"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"3333333333333333333333333333333333333333"}}]}\\n' "$head"
`,
    { mode: 0o755 },
  );

  const driver = path.join(dir, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const ledgerFile = path.join(process.env.WORK_LEDGER_DIR, "ledger.json");
const read = () => JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
const pre = (command) => options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const post = (command, exitCode) => options.hooks.onPostToolUse({ toolName: "bash", toolArgs: { command }, toolResult: { textResultForLlm: \`<shellId: 1 completed with exit code \${exitCode}>\` } });

// Initialize firstUserId so subsequent owner messages are accepted
const ctx0 = (await options.hooks.onSessionStart({ workingDirectory: process.cwd() })).additionalContext;
assert.match(ctx0, /git push/i, "RULES should mention git push review cap");
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// Without grant at round 3, git push is denied
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny");

// Owner grants one extra round
callbacks.get("user.message")({ id: "m2", data: { content: "review again #42" } });
await pre("true");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1);

// 1. Failed push (exit 128) keeps grant unconsumed
assert.equal(await pre("git push origin feat"), undefined);
await post("git push origin feat", 128);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "failed push must keep grant unused");

// 2. Retry push + explicit review succeeds on exit 0 and consumes grant
const cmd = "git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot";
assert.equal(await pre(cmd), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, ${JSON.stringify(localSha)});
await post(cmd, 0);
const afterOk = read();
assert.equal(afterOk.approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "exit 0 must consume grant");
assert.equal(afterOk.units["example/project#42"].reviews.at(-1).requested, true);

// 3. Next push without grant is denied
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny");

// 4. Compound push && false where git push actually advanced remote head still consumes grant
fs.writeFileSync(${JSON.stringify(stateFile)}, ${JSON.stringify(prevSha)});
callbacks.get("user.message")({ id: "m3", data: { content: "review again #42" } });
await pre("true");
assert.equal(await pre("git push origin feat && false"), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, ${JSON.stringify(localSha)});
await post("git push origin feat && false", 1);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "partial compound where push landed must consume grant");
console.log("extension push lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: {
        ...gitEnv,
        PATH: `${binDir}:${cleanEnv.PATH || ""}`,
        WORK_LEDGER_GH: fakeGh,
        WORK_LEDGER_DIR: ledgerDir,
        TEST_SESSION_ID: "ext-push-s1",
        COPILOT_HOME: path.join(homeDir, ".copilot"),
      },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /extension push lifecycle passed/);
});

test("M2-T5: commit-before-push, non-HEAD/no-op pushes, multiline RISKY fallback, and batched toolCalls", async (t) => {
  // 1. Line-continued git push matches RISKY_COMMAND_RE
  assert.match("bash git \\\npush origin feat", policyMod.RISKY_COMMAND_RE);

  // 2. No-op push (sha === remoteSha) does not burn owner grant in applyReviewPost
  const noopData = emptyLedger();
  noopData.approvals.push({
    id: "g-noop",
    kind: "review",
    repo: "example/project",
    pr: 42,
    at: "2026-12-28T11:00:00Z",
    expiresAt: "2026-12-29T11:00:00Z",
    sessionId: "s1",
  });
  assert.equal(
    policyMod.applyReviewPost(noopData, { kind: "review-push", repo: "example/project", pr: 42, sha: "3".repeat(40), remoteSha: "3".repeat(40), grantId: "g-noop", sessionId: "s1" }, 0, "2026-12-28T12:00:00Z"),
    false,
  );
  assert.equal(noopData.approvals[0].usedAt, undefined);

  // 3. Chained git commit && git push && gh pr edit --add-reviewer @copilot when pre-commit HEAD === prSha (already reviewed!)
  const fCommit = makePushFixture({ ghRounds: 3, localSha: "3".repeat(40), prSha: "3".repeat(40) });
  fCommit.addGrant("g-commit");
  const resCommit = await fCommit.call('git commit -m "fix" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot');
  assert.equal(resCommit.deny, null, `expected chained commit+push+review to succeed, got: ${resCommit.deny}`);

  // 4. Real extension.mjs: commit+push+false partial failure, non-HEAD refspec, multiline RISKY throw, and batched toolCalls
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  const root = path.dirname(fileURLToPath(import.meta.url));
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-ext-compound-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const repoDir = path.join(dir, "repo");
  const homeDir = path.join(dir, "home");
  const binDir = path.join(dir, "bin");
  const ledgerDir = path.join(dir, "ledger");
  const stateFile = path.join(dir, "remote-head.txt");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  }
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["-C", repoDir, "init", "--quiet", "--template=", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "round3\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r3"], { env: gitEnv });
  const r3Sha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  fs.writeFileSync(stateFile, r3Sha);

  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/bin/sh
head=$(cat "${stateFile}")
printf '{"number":42,"headRefOid":"%s","state":"OPEN","headRefName":"feat","reviews":[{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"1111111111111111111111111111111111111111"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"2222222222222222222222222222222222222222"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"${r3Sha}"}}]}\\n' "$head"
`,
    { mode: 0o755 },
  );

  const driver = path.join(dir, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const ledgerFile = path.join(process.env.WORK_LEDGER_DIR, "ledger.json");
const read = () => JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
const pre = (command, extra = {}) => options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command }, workingDirectory: process.cwd(), ...extra }, { sessionId: session.sessionId });
const post = (command, exitCode) => options.hooks.onPostToolUse({ toolName: "bash", toolArgs: { command }, toolResult: { textResultForLlm: \`<shellId: 1 completed with exit code \${exitCode}>\` } });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// Grant #1
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
await pre("true");

// A. No-op Everything up-to-date push (exit 0 with HEAD === remoteSha) keeps grant unconsumed
assert.equal(await pre("git push origin feat"), undefined);
await post("git push origin feat", 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "no-op push must keep grant");

// B. Batched toolCalls: two pushes with 1 grant -> second is denied; one push + true -> remembers postQueue and consumes grant on postToolUse
const doubleBatch = await options.hooks.onPreToolUse({
  toolCalls: [
    { name: "bash", args: { command: "git commit -m fix && git push origin feat" } },
    { name: "bash", args: { command: "git push origin feat" } },
  ],
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(doubleBatch?.permissionDecision, "deny", "two pushes in one toolCalls batch cannot share 1 grant");

const singlePushCmd = 'git -c user.name=T -c user.email=t@e.invalid -c commit.gpgsign=false commit -m "r4" && git push origin feat';
const allowedBatch = await options.hooks.onPreToolUse({
  toolCalls: [
    { name: "bash", args: { command: singlePushCmd } },
    { name: "bash", args: { command: "true" } },
  ],
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(allowedBatch, undefined);
fs.writeFileSync("a.txt", "round4\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r4"]);
const r4Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
fs.writeFileSync(${JSON.stringify(stateFile)}, r4Sha);
await post(singlePushCmd, 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "batched push must consume grant");
assert.equal(read().units["example/project#42"].reviews.at(-1).sha, r4Sha, "post-commit SHA must be recorded");

// Follow-up explicit @copilot review at r4Sha succeeds on that same grant
assert.equal(await pre("gh pr edit 42 -R example/project --add-reviewer @copilot"), undefined);
await post("gh pr edit 42 -R example/project --add-reviewer @copilot", 0);
assert.equal(read().units["example/project#42"].reviews.at(-1).requested, true);

// C. Non-HEAD branch push & partial compound commit+push+false failure consumes grant when remote advanced
callbacks.get("user.message")({ id: "g2", data: { content: "review again #42" } });
await pre("true");
execFileSync("git", ["checkout", "--quiet", "-b", "other"]);
// Advance feat without checking it out
execFileSync("git", ["checkout", "--quiet", "feat"]);
fs.writeFileSync("a.txt", "round5\\n");
execFileSync("git", ["add", "a.txt"]);
const partialCmd = 'git commit -m "r5" && git push origin feat && false';
assert.equal(await pre(partialCmd), undefined);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r5"]);
const r5Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
execFileSync("git", ["checkout", "--quiet", "other"]);
fs.writeFileSync(${JSON.stringify(stateFile)}, r5Sha);
await post(partialCmd, 1);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "partial commit+push+false must consume grant when remote advanced");
assert.equal(read().units["example/project#42"].reviews.at(-1).sha, r5Sha);

// D. Multiline bash command fails closed if decide() throws (corrupt args getter)
const throwingArgs = { command: "cd /tmp\\ngit push origin feat" };
Object.defineProperty(throwingArgs, "boom", { enumerable: true, get() { throw new Error("forced internal failure"); } });
// Pass via object with throwing getter on a property read by decide or corrupt config
const badCall = await options.hooks.onPreToolUse({
  toolName: "bash",
  toolArgs: { get command() { let n = 0; return () => ""; } },
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
// Specifically trigger catch(e) inside preToolUse by passing a Proxy/getter that throws on first read (inside decide) and returns multiline string on second read (inside catch)
let reads = 0;
const multilineThrow = await options.hooks.onPreToolUse({
  toolName: "bash",
  toolArgs: {
    get command() {
      reads++;
      if (reads === 1) throw new Error("boom inside decide");
      return "cd /repo\\ngit push origin feat";
    },
  },
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(multilineThrow?.permissionDecision, "deny", "multiline git push must fail closed when decide throws");

// E. Unresolvable shell-expanded refspec falls back to prHead on exit 0 and consumes grant; post-push checkout keeps pre-resolved SHA
callbacks.get("user.message")({ id: "g3", data: { content: "review again #42" } });
await pre("true");
const dynCmd = "git push origin $(git rev-parse HEAD):feat";
assert.equal(await pre(dynCmd), undefined);
execFileSync("git", ["checkout", "--quiet", "feat"]);
fs.writeFileSync("a.txt", "round6\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r6"]);
const r6Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
fs.writeFileSync(${JSON.stringify(stateFile)}, r6Sha);
await post(dynCmd, 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "dynamic refspec push must consume grant via prHead fallback");
assert.equal(read().units["example/project#42"].reviews.at(-1).sha, r6Sha);

// F. Chained no-op push + gh pr edit --add-reviewer @copilot consumes the shared grant when review-upgrade runs
callbacks.get("user.message")({ id: "g4", data: { content: "review again #42" } });
await pre("true");
const noopChainCmd = "git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot";
assert.equal(await pre(noopChainCmd), undefined);
await post(noopChainCmd, 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "chained no-op push + @copilot review must consume shared grant");

// G. Denied toolCalls batch must not leak postQueue entries, and subsequent paused push clears stale key (using real DISABLED sentinel + new SHA)
callbacks.get("user.message")({ id: "g5", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "round7\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r7"]);
const r7Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const rejectedBatch = await options.hooks.onPreToolUse({
  toolCalls: [
    { name: "bash", args: { command: "git push origin feat" } },
    { name: "bash", args: { command: "git push --force origin feat" } },
  ],
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(rejectedBatch?.permissionDecision, "deny");
fs.writeFileSync(path.join(${JSON.stringify(ledgerDir)}, "DISABLED"), "paused\\n");
assert.equal(await pre("git push origin feat"), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, r7Sha);
await post("git push origin feat", 0);
fs.unlinkSync(path.join(${JSON.stringify(ledgerDir)}, "DISABLED"));
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "denied batch must not leak postQueue entry under DISABLED");

// H. Async/detached bash denied on push; 'git push || true' preserves grant when prHead unchanged; commit+push+checkout HEAD~1 consumes grant; concurrent preToolUse leases grant
const asyncDeny = await options.hooks.onPreToolUse({
  toolName: "bash",
  toolArgs: { command: "git push origin feat", mode: "async" },
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(asyncDeny?.permissionDecision, "deny", "async bash git push must be denied");

// Concurrent unbatched preToolUse calls with 1 active grant (g5): only one can succeed
const [concA, concB] = await Promise.all([pre("git push origin feat || true"), pre("git push origin HEAD:feat")]);
assert.equal([concA, concB].filter((x) => x?.permissionDecision === "deny").length, 1, "concurrent unbatched preToolUse calls must not double-spend 1 grant");

// Whichever concurrent call won the grant lease exited 0 while remote stateFile stayed at r7Sha -> grant g5 preserved & lease released!
const concWinner = concA ? "git push origin HEAD:feat" : "git push origin feat || true";
await post(concWinner, 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked failed push (|| true) without remote advancement must preserve grant");

// Commit + push + checkout HEAD~1: remote advances to r8Sha, local HEAD returns to r7Sha -> prHead check still consumes grant g5!
const checkoutBackCmd = 'git commit -m "r8" && git push origin HEAD:feat && git checkout --quiet HEAD~1';
assert.equal(await pre(checkoutBackCmd), undefined);
fs.writeFileSync("a.txt", "round8\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r8"]);
const r8Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
execFileSync("git", ["checkout", "--quiet", "HEAD~1"]);
fs.writeFileSync(${JSON.stringify(stateFile)}, r8Sha);
await post(checkoutBackCmd, 0);
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "commit+push+checkout HEAD~1 must consume grant via prHead");
assert.equal(read().units["example/project#42"].reviews.at(-1).sha, r8Sha);

// Slashed remote and pushInsteadOf URL rewrite enforce reviewCap
execFileSync("git", ["checkout", "--quiet", "feat"]);
execFileSync("git", ["remote", "add", "team/origin", "https://github.com/example/project.git"]);
execFileSync("git", ["config", "url.https://github.com/.pushInsteadOf", "gh:"]);
assert.equal((await pre("git push team/origin feat"))?.permissionDecision, "deny", "slashed remote name must enforce reviewCap");
assert.equal((await pre("git push gh:example/project.git feat"))?.permissionDecision, "deny", "pushInsteadOf URL rewrite must enforce reviewCap");
assert.equal((await pre("git push https://%67ithub.com/example/project.git feat"))?.permissionDecision, "deny", "percent-encoded github.com URL must enforce reviewCap");
console.log("compound push lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: {
        ...gitEnv,
        PATH: `${binDir}:${cleanEnv.PATH || ""}`,
        WORK_LEDGER_GH: fakeGh,
        WORK_LEDGER_DIR: ledgerDir,
        TEST_SESSION_ID: "ext-compound-s1",
        COPILOT_HOME: path.join(homeDir, ".copilot"),
      },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /compound push lifecycle passed/);
});

test("SJ-3 & SJ-5: below-cap chained push+review uses pushed SHA, cap-1 double push denies, and unknown SHA does not inflate uniqueShas", async () => {
  // Below cap (rounds = 1 at 1111..., local = 2222...): chained push + @copilot allowed and targets 2222...
  const fBelow = makePushFixture({ ghRounds: 1, localSha: "2".repeat(40), prSha: "1".repeat(40) });
  const chainedBelow = await fBelow.call("git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.equal(chainedBelow.deny, null, "chained push + @copilot below cap with new local commit must be allowed");
  assert.deepEqual(chainedBelow.post, [{ kind: "review-upgrade", repo: "example/project", pr: 42, sha: "2".repeat(40), remoteSha: "1".repeat(40) }]);

  // Duplicate push in one command at rounds = cap - 1 (2) denied without grant
  const fCapMinus1 = makePushFixture({ ghRounds: 2, localSha: "3".repeat(40), prSha: "2".repeat(40) });
  const dupBelow = await fCapMinus1.call("git commit -m a && git push origin feat && git commit -m b && git push origin feat");
  assert.match(dupBelow.deny || "", /A second git push for #42 in the same command is not allowed/);

  // SJ-1 ambiguousRef fails closed
  const fAmbig = makePushFixture({ ghRounds: 0 });
  assert.match((await fAmbig.call('git push origin "$BR"')).deny || "", /Cannot verify exact destination branch/);

  // SJ-5: "unknown" fallback SHA in unit.reviews does not inflate uniqueShas once GitHub records real 40-hex OID
  const fUnknown = makePushFixture({ ghRounds: 2, localSha: "3".repeat(40), prSha: "2".repeat(40) });
  fUnknown.data.units["example/project#42"] = {
    repo: "example/project",
    pr: 42,
    reviews: [
      { sha: "1".repeat(40), at: new Date(NOW).toISOString(), sessionId: "s1" },
      { sha: "unknown", at: new Date(NOW).toISOString(), sessionId: "s1", via: "push", requested: false },
    ],
  };
  assert.equal((await fUnknown.call("git push origin feat")).deny, null, "'unknown' placeholder SHA must not inflate 2 rounds into 3");
});

test("SJ2-2..SJ2-12: URL percent escapes, dash branch guard, reverse-order & unused grant conservation, partial shellId, and upgrade SHA", async (t) => {
  const { parsePrRef } = await import("./lib/classify.mjs");
  const { parseGithubRemoteUrl, makeLookups } = await import("./lib/gh.mjs");
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");

  // SJ2-2 & SJ2-3: parsePrRef("-w"), dash-prefixed branch in prPushState/prForBranch, and percent-encoded URLs
  assert.equal(parsePrRef("-w").unknown, true);
  assert.deepEqual(parseGithubRemoteUrl("https://user%40corp.com:p%2Fss@github.com/example/project.git"), {
    repo: "example/project",
    mentionsGithub: true,
  });
  assert.equal(parseGithubRemoteUrl("https://%67ithub.com/example/project.git#%FF").mentionsGithub, true);
  assert.equal(parseGithubRemoteUrl("https://x:%FF@%67ithub.com/example/project.git").mentionsGithub, true);

  const lkp = makeLookups({ gh: "/nonexistent/gh" });
  assert.deepEqual(await lkp.prPushState("example/project", "-w", os.tmpdir()), { status: "error", pr: null });
  assert.equal(await lkp.prForBranch("example/project", "--jq=.", os.tmpdir()), null);

  // SJ2-6: Reverse-order `gh pr edit --add-reviewer @copilot && git push` at cap - 1 (rounds = 2, unreviewed head) denies push without grant
  const fRev = makePushFixture({ ghRounds: 2, localSha: "4".repeat(40), prSha: "3".repeat(40) });
  const revRes = await fRev.call("gh pr edit 42 -R example/project --add-reviewer @copilot && git push origin feat");
  assert.match(revRes.deny || "", /already had 3 Copilot review rounds/, "reverse-order @copilot + push at cap-1 must count the newly requested round");

  // SJ2-7: Below-cap non-duplicate @copilot review must NOT claim an unused "review again #42" grant
  const fConserve = makePushFixture({ ghRounds: 1, localSha: "2".repeat(40), prSha: "2".repeat(40) });
  fConserve.addGrant("g-keep");
  const claimed = new Set();
  const cRes = await decide(
    { toolName: "bash", args: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" },
    { ...fConserve.deps, claimedGrantIds: claimed },
  );
  assert.equal(cRes.deny, null);
  assert.equal(claimed.has("g-keep"), false, "below-cap non-duplicate review must not claim an active extra-round grant");

  // SJ2-12: detach: true and async review-request / merge denied
  const fAsync = makePushFixture({ ghRounds: 0 });
  assert.match((await decide({ toolName: "bash", args: { command: "git push origin feat", detach: true }, cwd: "/project" }, fAsync.deps)).deny || "", /synchronously/);
  assert.match((await decide({ toolName: "bash", args: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot", mode: "async" }, cwd: "/project" }, fAsync.deps)).deny || "", /synchronously/);
  assert.match((await decide({ toolName: "bash", args: { command: "gh pr merge 42 -R example/project --squash", mode: "async" }, cwd: "/project" }, fAsync.deps)).deny || "", /synchronously/);

  // SJ2-4, SJ2-7 (concurrent onReview), SJ2-8, SJ2-9, SJ2-10 (partial shellId -> read_bash/stop_bash) in real extension.mjs
  const root = path.dirname(fileURLToPath(import.meta.url));
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj2-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repoDir = path.join(dir, "repo"), homeDir = path.join(dir, "home"), binDir = path.join(dir, "bin"), ledgerDir = path.join(dir, "ledger");
  const stateFile = path.join(dir, "remote-head.txt");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["-C", repoDir, "init", "--quiet", "--template=", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "r3\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r3"], { env: gitEnv });
  const r3Sha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  // SJ2-4: gitRev handles commit-search ref ':/. '
  const realLkp = makeLookups();
  assert.equal(await realLkp.gitRev(repoDir, ":/r3"), r3Sha);

  fs.writeFileSync(stateFile, r3Sha);
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/bin/sh
head=$(cat "${stateFile}")
printf '{"number":42,"headRefOid":"%s","state":"OPEN","headRefName":"feat","reviews":[{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"1111111111111111111111111111111111111111"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"2222222222222222222222222222222222222222"}},{"author":{"login":"copilot-pull-request-reviewer[bot]"},"state":"COMMENTED","commit":{"oid":"${r3Sha}"}}]}\\n' "$head"
`,
    { mode: 0o755 },
  );

  const driver = path.join(dir, "sj2-driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const ledgerFile = path.join(process.env.WORK_LEDGER_DIR, "ledger.json");
const read = () => JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
const pre = (command, extra = {}) => options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command }, workingDirectory: process.cwd(), ...extra }, { sessionId: session.sessionId });
const post = (command, text, extra = {}) => options.hooks.onPostToolUse({ toolName: "bash", toolArgs: { command }, toolResult: { textResultForLlm: text }, workingDirectory: process.cwd(), ...extra });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// 1. SJ2-7: Concurrent onReview calls with 1 active grant -> only one allowed
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
await pre("true");
const [revA, revB] = await Promise.all([
  pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "rA" }),
  pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "rB" }),
]);
assert.equal([revA, revB].filter((x) => x?.permissionDecision === "deny").length, 1, "concurrent onReview calls must not double-spend 1 grant");
const winnerId = revA ? "rB" : "rA";
await post("gh pr edit 42 -R example/project --add-reviewer @copilot", "<shellId: 1 completed with exit code 1>", { toolCallId: winnerId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "failed onReview preserves grant");

// 2. SJ2-8: Masked failed push '(git push && gh pr edit --add-reviewer @copilot) || true' preserves grant when localSha !== remoteSha and prHead unchanged
fs.writeFileSync("a.txt", "r4\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r4"]);
const maskedChain = "(git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await pre(maskedChain, { toolCallId: "m1" }), undefined);
await post(maskedChain, "<shellId: 2 completed with exit code 0>", { toolCallId: "m1" });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked failed push+review must NOT burn grant");

// 3. SJ2-8: Commit + push + @copilot + checkout HEAD~1 records exactly 1 review entry at new remote SHA with requested: true
const ckChain = 'git commit -m "r5" && git push origin HEAD:feat && gh pr edit 42 -R example/project --add-reviewer @copilot && git checkout --quiet HEAD~1';
assert.equal(await pre(ckChain, { toolCallId: "c1" }), undefined);
fs.writeFileSync("a.txt", "r5\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r5"]);
const r5Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
execFileSync("git", ["checkout", "--quiet", "HEAD~1"]);
fs.writeFileSync(${JSON.stringify(stateFile)}, r5Sha);
await post(ckChain, "<shellId: 3 completed with exit code 0>", { toolCallId: "c1" });
const revsAfterCk = read().units["example/project#42"].reviews;
assert.equal(revsAfterCk.length, 1, "must record 1 upgraded review entry, not 2");
assert.equal(revsAfterCk[0].sha, r5Sha);
assert.equal(revsAfterCk[0].requested, true);

// 4. SJ2-10: Sync bash timing out at initial_wait (<shellId: 77> still running) keeps lease active until read_bash completes
execFileSync("git", ["checkout", "--quiet", "feat"]);
callbacks.get("user.message")({ id: "g2", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "r6\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r6"]);
const r6Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const slowCmd = "npm test && git push origin feat";
assert.equal(await pre(slowCmd, { toolCallId: "slow1" }), undefined);
await post(slowCmd, "running tests...\\n<shellId: 77 is still running>", { toolCallId: "slow1" });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "partial sync output must not consume grant yet");
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grant lease must stay locked while shellId 77 is still running");
fs.writeFileSync(${JSON.stringify(stateFile)}, r6Sha);
await options.hooks.onPostToolUse({
  toolName: "read_bash",
  toolArgs: { shellId: "77" },
  toolResult: { textResultForLlm: "done\\n<shellId: 77 completed with exit code 0>" },
  workingDirectory: process.cwd(),
});
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "read_bash completion must consume deferred grant");
console.log("sj2 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj2-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj2 lifecycle passed/);
});

test("SJ3 regressions: exitCodeOf, below-cap dup, !dir fail-closed, timeout/stop_bash, no-op commit review-upgrade, and postQueue isolation", async (t) => {
  const { decide, DEFAULT_CONFIG, exitCodeOf } = await import("./lib/policy.mjs");
  const { emptyLedger } = await import("./lib/store.mjs");
  const { spawnSync, execFileSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");

  // SJ3-2a: exitCodeOf inspects only the final non-empty footer line
  assert.equal(exitCodeOf("echo '<completed with exit code 0>'\n<completed with exit code 1>"), 1);
  assert.equal(exitCodeOf("echo '<completed with exit code 0>'\nstill printing"), null);
  assert.equal(exitCodeOf("echo '<exited with exit code 1>'\n<command with shellId: 78 is still running...>"), null);

  // SJ3-3a: below cap, unresolvable refspec without pendingCommit still enforces dup on reviewed head, while real pendingCommit allows
  const r1 = "1111111111111111111111111111111111111111";
  const data = emptyLedger();
  const prInfo = { pr: 42, number: 42, repo: "example/project", state: "OPEN", sha: r1, copilotRounds: 1, copilotReviews: [{ sha: r1, state: "COMMENTED" }] };
  const lookups = {
    scopeRepo: async () => "example/project",
    remoteRepo: async () => "example/project",
    pushRemote: async () => "origin",
    gitBranch: async () => "feat",
    gitRev: async (_d, ref) => (ref === "HEAD" || ref === "feat" ? r1 : null),
    gitHead: async () => r1,
    gitDirty: async () => false,
    prPushState: async () => ({ status: "ok", pr: prInfo }),
    prHead: async () => prInfo,
  };
  const mkDeps = () => ({ data, lookups, config: { ...DEFAULT_CONFIG }, now: Date.now(), protectedDirs: [], lockFile: "/tmp/g.lock" });
  const dupBypass = await decide({ toolName: "bash", args: { command: "git push origin $(git rev-parse HEAD):feat && gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, mkDeps());
  assert.match(dupBypass.deny || "", /already requested/i, "unresolvable refspec below cap must not bypass duplicate review check");
  const resetBypass = await decide({ toolName: "bash", args: { command: "git reset HEAD && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, mkDeps());
  assert.match(resetBypass.deny || "", /already requested/i, "git reset before push must not bypass duplicate review check");
  const realCommit = await decide({ toolName: "bash", args: { command: 'git commit -m "fix" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot' }, cwd: "/project", sessionId: "s1" }, mkDeps());
  assert.equal(realCommit.deny, null, "real commit + push + review below cap stays allowed");

  // SJ3-4a: !dir fails closed on slashed remotes and pushInsteadOf shorthands, while explicit non-GitHub scheme:// URL passes
  for (const cmd of ["cd - && git push team/origin feat", "cd - && git push gh:example/project.git feat"]) {
    const res = await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, mkDeps());
    assert.match(res.deny || "", /working directory/i, cmd);
  }
  const gitlabUrl = await decide({ toolName: "bash", args: { command: "cd - && git push https://gitlab.com/example/project.git feat" }, cwd: "/project", sessionId: "s1" }, mkDeps());
  assert.equal(gitlabUrl.deny, null);

  // Runtime lifecycle for SJ3-2b/c, SJ3-3b, SJ3-4b, and SJ3-6
  const root = path.dirname(fileURLToPath(import.meta.url));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj3-")));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger"), repoDir = path.join(tmp, "repo"), binDir = path.join(tmp, "bin");
  fs.mkdirSync(homeDir); fs.mkdirSync(ledgerDir); fs.mkdirSync(repoDir); fs.mkdirSync(binDir);
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "--quiet", "--template=", "-b", "feat"], { cwd: repoDir, env: gitEnv });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/example/project.git"], { cwd: repoDir, env: gitEnv });
  const shas = [];
  for (let i = 1; i <= 3; i++) {
    fs.writeFileSync(path.join(repoDir, "a.txt"), `r${i}\n`);
    execFileSync("git", ["add", "a.txt"], { cwd: repoDir, env: gitEnv });
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", `r${i}`], { cwd: repoDir, env: gitEnv });
    shas.push(execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv, encoding: "utf8" }).trim());
  }
  const stateFile = path.join(tmp, "remote-sha.txt");
  fs.writeFileSync(stateFile, shas[2]);
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  const head = fs.readFileSync(${JSON.stringify(stateFile)}, "utf8").trim();
  const base = ${JSON.stringify(shas)};
  const all = base.includes(head) ? base : [...base, head];
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: head, state: "OPEN", headRefName: "feat",
    url: "https://github.com/example/project/pull/42",
    reviews: all.map((oid) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid } })),
  }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
const pre = (command, extra = {}) => options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command }, workingDirectory: process.cwd(), ...extra }, { sessionId: session.sessionId });
const post = (command, text, extra = {}) => options.hooks.onPostToolUse({ toolName: "bash", toolArgs: { command }, toolResult: { textResultForLlm: text }, workingDirectory: process.cwd(), ...extra });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// SJ3-4b: non-existent directory fails closed via pushRepos existingDir check
const badDir = await pre("cd /nonexistent-dir-sj3-xyz && git push origin feat");
assert.equal(badDir?.permissionDecision, "deny");

// SJ3-3b: (git commit -m noop || true) && git push && gh pr edit --add-reviewer @copilot consumes grant when gh pr edit runs on unchanged SHA
callbacks.get("user.message")({ id: "u1", data: { content: "review again #42" } });
await pre("true");
const noopCommitChain = '(git commit -m "noop" || true) && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot';
assert.equal(await pre(noopCommitChain, { toolCallId: "nc1" }), undefined);
await post(noopCommitChain, "<shellId: 1 completed with exit code 0>", { toolCallId: "nc1" });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "no-op commit + push + @copilot review must consume grant");

// SJ3-2b/c: real <command with shellId: 78 is still running...> footer defers grant, and stop_bash checks prHead before preserving/consuming
callbacks.get("user.message")({ id: "u2", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "r4\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r4"]);
const r4Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(await pre("git push origin feat", { toolCallId: "to1" }), undefined);
await post("git push origin feat", "pushing...\\n<command with shellId: 78 is still running...>", { toolCallId: "to1" });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grant must stay leased on real Copilot timeout footer");
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolArgs: { shellId: "78" }, toolResult: { textResultForLlm: "stopped" }, workingDirectory: process.cwd() });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "stop_bash before push landed preserves grant");

// Now start another timed-out push, advance remote SHA before stop_bash, and verify stop_bash consumes grant
assert.equal(await pre("git push origin feat", { toolCallId: "to2" }), undefined);
await post("git push origin feat", "pushing...\\n<command with shellId: 79 is still running...>", { toolCallId: "to2" });
fs.writeFileSync(${JSON.stringify(stateFile)}, r4Sha);
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolArgs: { shellId: "79" }, toolResult: { textResultForLlm: "stopped" }, workingDirectory: process.cwd() });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "stop_bash after push landed on GitHub must consume grant");

// SJ3-6: stale un-ID'd preToolUse entry must not be stolen by a later ID'd paused call
callbacks.get("user.message")({ id: "u3", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "r5\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r5"]);
const r5Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(await pre("git push origin feat"), undefined); // orphaned un-ID'd preToolUse (no postToolUse)
fs.writeFileSync(path.join(${JSON.stringify(ledgerDir)}, "DISABLED"), "1");
assert.equal(await pre("git push origin feat", { toolCallId: "paused-id" }), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, r5Sha);
await post("git push origin feat", "<shellId: 80 completed with exit code 0>", { toolCallId: "paused-id" });
fs.unlinkSync(path.join(${JSON.stringify(ledgerDir)}, "DISABLED"));
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "paused ID'd push must not steal orphaned un-ID'd grant");
console.log("sj3 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj3-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj3 lifecycle passed/);
});

test("SJ4 regressions: non-git pushRepos, decoupled push||review, dynamic masked failure, stop_bash review, shellId edge cases, and un-ID'd postQueue cwd isolation", async (t) => {
  const { decide, DEFAULT_CONFIG } = await import("./lib/policy.mjs");
  const { emptyLedger } = await import("./lib/store.mjs");
  const { spawnSync, execFileSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");

  // SJ4-7a: decoupled push/review chains (||, ;, (push || true) && review) do not share pushRoundGrants to bypass dup review
  const r1 = "1111111111111111111111111111111111111111", r2 = "2222222222222222222222222222222222222222";
  const prInfo = { pr: 42, number: 42, repo: "example/project", state: "OPEN", sha: r1, copilotRounds: 1, copilotReviews: [{ sha: r1, state: "COMMENTED" }] };
  const lookups = {
    scopeRepo: async () => "example/project",
    remoteRepo: async () => "example/project",
    pushRemote: async () => "origin",
    gitBranch: async () => "feat",
    gitRev: async () => r2,
    gitHead: async () => r2,
    gitDirty: async () => false,
    prPushState: async () => ({ status: "ok", pr: prInfo }),
    prHead: async () => prInfo,
  };
  for (const cmd of [
    "(git push origin feat || true) && gh pr edit 42 -R example/project --add-reviewer @copilot",
    "git push origin feat || gh pr edit 42 -R example/project --add-reviewer @copilot",
    "git push origin feat; gh pr edit 42 -R example/project --add-reviewer @copilot",
  ]) {
    const res = await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, { data: emptyLedger(), lookups, config: { ...DEFAULT_CONFIG }, now: Date.now(), protectedDirs: [], lockFile: "/tmp/g.lock" });
    assert.match(res.deny || "", /already requested/i, cmd);
  }

  // Runtime lifecycle for SJ4-4, SJ4-5, SJ4-6, and SJ4-7b/c
  const root = path.dirname(fileURLToPath(import.meta.url));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj4-")));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger"), repoDir = path.join(tmp, "repo"), repoB = path.join(tmp, "repoB"), nonGitDir = path.join(tmp, "nongit"), binDir = path.join(tmp, "bin");
  for (const d of [homeDir, ledgerDir, repoDir, repoB, nonGitDir, binDir]) fs.mkdirSync(d);
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "--quiet", "--template=", "-b", "feat"], { cwd: repoDir, env: gitEnv });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/example/project.git"], { cwd: repoDir, env: gitEnv });
  execFileSync("git", ["init", "--quiet", "--template=", "-b", "feat"], { cwd: repoB, env: gitEnv });
  execFileSync("git", ["remote", "add", "origin", "https://gitlab.com/example/other.git"], { cwd: repoB, env: gitEnv });
  const shas = [];
  for (let i = 1; i <= 3; i++) {
    fs.writeFileSync(path.join(repoDir, "a.txt"), `r${i}\n`);
    execFileSync("git", ["add", "a.txt"], { cwd: repoDir, env: gitEnv });
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", `r${i}`], { cwd: repoDir, env: gitEnv });
    shas.push(execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv, encoding: "utf8" }).trim());
  }
  const stateFile = path.join(tmp, "state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ head: shas[2], requested: false }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
  const base = ${JSON.stringify(shas)};
  const all = base.includes(st.head) ? base : [...base, st.head];
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: st.head, state: "OPEN", headRefName: "feat",
    url: "https://github.com/example/project/pull/42",
    reviews: all.map((oid) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid } })),
    reviewRequests: st.requested ? [{ login: "copilot-pull-request-reviewer[bot]" }] : [],
  }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "sj4-driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
const setGh = (patch) => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8")), ...patch }));
const pre = (command, extra = {}) => options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command, ...(extra.toolArgs || {}) }, workingDirectory: extra.cwd || process.cwd(), ...(extra.toolCallId ? { toolCallId: extra.toolCallId } : {}) }, { sessionId: session.sessionId });
const post = (command, text, extra = {}) => options.hooks.onPostToolUse({ toolName: "bash", toolArgs: { command, ...(extra.toolArgs || {}) }, toolResult: { textResultForLlm: text, ...(extra.toolResult || {}) }, workingDirectory: extra.cwd || process.cwd(), ...(extra.toolCallId ? { toolCallId: extra.toolCallId } : {}) });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// 1. SJ4-4: cd into existing non-git directory fails closed via pushRepos git-dir check
const nonGitPush = await pre("cd " + ${JSON.stringify(nonGitDir)} + " && git push origin feat");
assert.equal(nonGitPush?.permissionDecision, "deny", "existing non-git directory must fail closed");

// 2. SJ4-7b: masked failed push with dynamic srcRef or failed commit preserves grant
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
await pre("true");
for (const maskedCmd of [
  "(git push origin $(git rev-parse HEAD):feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true",
  '(git commit -m "fail" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true',
]) {
  assert.equal(await pre(maskedCmd), undefined, maskedCmd);
  await post(maskedCmd, "<shellId: 1 completed with exit code 0>");
  assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked failure must preserve grant: " + maskedCmd);
}

// 3. SJ4-7c & SJ4-6: timed-out review with caller shellId 'foo>bar' where gh pr edit already requested @copilot consumes grant on stop_bash
const revSleep = "gh pr edit 42 -R example/project --add-reviewer @copilot && sleep 60";
assert.equal(await pre(revSleep, { toolArgs: { shellId: "foo>bar" } }), undefined);
setGh({ requested: true });
await post(revSleep, "<command with shellId: foo>bar is still running...>", { toolArgs: { shellId: "foo>bar" } });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grant lease must stay locked for shellId foo>bar");
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolArgs: { shellId: "foo>bar" }, toolResult: { textResultForLlm: "stopped" }, workingDirectory: process.cwd() });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "stop_bash after @copilot review was requested on GitHub must consume grant");
setGh({ requested: false });

// 4. SJ4-6: stdout spoofing '<shellId: evil' + whitespace shellId 'my push' + failed read_bash keeps lease until real completion
callbacks.get("user.message")({ id: "g2", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "r4\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r4"]);
const r4Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(await pre("git push origin feat", { toolArgs: { shellId: "my push" } }), undefined);
await post("git push origin feat", "<shellId: evil\\n<command with shellId: my push is still running...>", { toolArgs: { shellId: "my push" } });
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolArgs: { shellId: "evil" }, toolResult: { textResultForLlm: "stopped" }, workingDirectory: process.cwd() });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "spoofed shellId evil must not unlock my push");
await options.hooks.onPostToolUse({ toolName: "read_bash", toolArgs: { shellId: "my push" }, toolResult: { resultType: "failure", textResultForLlm: "temporary error" }, workingDirectory: process.cwd() });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "failed read_bash must keep shellPosts and grantLeases active");
setGh({ head: r4Sha });
await options.hooks.onPostToolUse({ toolName: "read_bash", toolArgs: { shellId: "my push" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: my push completed with exit code 0>" }, workingDirectory: process.cwd() });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "real completion on my push consumes grant");

// 5. SJ4-5: concurrent un-ID'd bash call in repoB (posts: null) does not splice in-flight un-ID'd push in repoDir
callbacks.get("user.message")({ id: "g3", data: { content: "review again #42" } });
await pre("true");
fs.writeFileSync("a.txt", "r5\\n");
execFileSync("git", ["add", "a.txt"]);
execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "r5"]);
const r5Sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(await pre("git push origin feat", { cwd: ${JSON.stringify(repoDir)} }), undefined);
assert.equal(await pre("git push origin feat", { cwd: ${JSON.stringify(repoB)} }), undefined);
await post("git push origin feat", "<shellId: 90 completed with exit code 0>", { cwd: ${JSON.stringify(repoB)} });
setGh({ head: r5Sha });
await post("git push origin feat", "<shellId: 91 completed with exit code 0>", { cwd: ${JSON.stringify(repoDir)} });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "concurrent un-ID'd push in repoB must not splice repoDir postQueue entry");
console.log("sj4 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj4-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj4 lifecycle passed/);
});

test("SJ5: concurrent preToolUse below cap, masked/failed settlement, stop_bash failure cleanup, background &, negation, and branch/ref switches", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") cleanEnv[k] = v;
  const root = path.dirname(fileURLToPath(import.meta.url));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj5-")));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const s1 = "1".repeat(40), s2 = "2".repeat(40);
  const mkPolicyDeps = (rounds = 2, grants = []) => ({
    data: { version: 1, updatedAt: null, approvals: [...grants], pending: [], validations: [], units: {} },
    lookups: {
      scopeRepo: async () => "example/project",
      remoteRepo: async () => "example/project",
      pushRemote: async () => "origin",
      gitBranch: async () => "other-branch",
      gitRev: async () => s1,
      gitHead: async () => s1,
      gitDirty: async () => false,
      prPushState: async (_r, branch) => (branch === "feat" ? { status: "ok", pr: { repo: "example/project", pr: 42, number: 42, sha: s1, state: "OPEN", branch: "feat", copilotRounds: rounds, copilotReviews: [{ sha: s2 }] } } : { status: "none", pr: null }),
      prHead: async () => ({ repo: "example/project", pr: 42, sha: s1, state: "OPEN", copilotRounds: rounds, copilotReviews: [{ sha: s2 }], copilotRequested: false, copilotReviewTotal: rounds }),
    },
    config: { ...DEFAULT_CONFIG },
    now: Date.now(),
    protectedDirs: [],
    lockFile: path.join(tmp, "g.lock"),
  });

  // AC-1: in-command branch switch denies implicit push, and git reset --hard clears pre-resolved pushedSha
  assert.match((await decide({ toolName: "bash", args: { command: "git checkout feat && git push" }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(3))).deny || "", /exact destination branch/i);
  const resetCap = await decide({ toolName: "bash", args: { command: "git reset --hard HEAD~1 && git push origin feat" }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(3, [{ id: "g1", kind: "review", repo: "example/project", pr: 42, at: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString(), usedAt: null }]));
  assert.equal(resetCap.deny, null);
  assert.equal(resetCap.post[0]?.sha, null, "git reset --hard before push must not freeze stale pre-reset SHA");

  // SP-6: background & in sync mode is denied on push-branch and review-request
  assert.match((await decide({ toolName: "bash", args: { command: "git push origin feat &" }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(1))).deny || "", /synchronously/i);
  assert.match((await decide({ toolName: "bash", args: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot &" }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(1))).deny || "", /synchronously/i);

  // AC-2 & CS-4: negated '! git push && gh pr edit' does NOT share push round; line-continued push after quoted echo DOES share
  assert.match((await decide({ toolName: "bash", args: { command: "! git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(2))).deny || "", /3 Copilot review rounds/i);
  assert.equal((await decide({ toolName: "bash", args: { command: 'echo "git push origin feat" || true; git push origin feat \\\n && gh pr edit 42 -R example/project --add-reviewer @copilot' }, cwd: "/project", sessionId: "s1" }, mkPolicyDeps(2))).deny, null);

  // Runtime driver for CS-3, AC-3, CS-1, and CS-2
  const repoDir = path.join(tmp, "repo"), homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger"), binDir = path.join(tmp, "bin");
  fs.mkdirSync(repoDir, { recursive: true }); fs.mkdirSync(homeDir, { recursive: true }); fs.mkdirSync(ledgerDir, { recursive: true }); fs.mkdirSync(binDir, { recursive: true });
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  execFileSync("git", ["init", "--quiet", "-b", "feat"], { cwd: repoDir, env: gitEnv });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/example/project.git"], { cwd: repoDir, env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "v1\n");
  execFileSync("git", ["add", "a.txt"], { cwd: repoDir, env: gitEnv });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "c1"], { cwd: repoDir, env: gitEnv });
  const c1Sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv, encoding: "utf8" }).trim();

  const ghStateFile = path.join(tmp, "gh-state.json");
  fs.writeFileSync(ghStateFile, JSON.stringify({ head: c1Sha, rounds: 1, requested: false, total: 1, failHead: false, delayMs: 0 }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(fakeGh, `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(ghStateFile)}, "utf8"));
const args = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (st.delayMs > 0) await wait(st.delayMs);
  if (args[0] === "pr" && args[1] === "view") {
    if (st.failHead && args[2] === "42") process.exit(1);
    const revs = Array.from({ length: st.rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } }));
    const reqs = st.requested ? [{ login: "copilot-pull-request-reviewer" }] : [];
    const totalRevs = st.total > st.rounds ? [...revs, ...Array.from({ length: st.total - st.rounds }, () => ({ author: { login: "copilot-pull-request-reviewer" }, state: "COMMENTED", commit: { oid: "1".repeat(40) } }))] : revs;
    process.stdout.write(JSON.stringify({ number: 42, headRefOid: st.head, state: "OPEN", headRefName: "feat", url: "https://github.com/example/project/pull/42", reviews: totalRevs, reviewRequests: reqs }));
    return;
  }
  process.exit(1);
})();
`, { mode: 0o755 });

  const driver = path.join(tmp, "driver-sj5.mjs");
  fs.writeFileSync(driver, `
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
await import(${JSON.stringify(pathToFileURL(path.join(root, "extension.mjs")).href)});
const { options, callbacks, session } = globalThis.ledgerTestHost;
const setGh = (patch) => fs.writeFileSync(${JSON.stringify(ghStateFile)}, JSON.stringify({ ...JSON.parse(fs.readFileSync(${JSON.stringify(ghStateFile)}, "utf8")), ...patch }));
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
const pre = (command, extra = {}) => options.hooks.onPreToolUse({ toolName: "bash", toolCallId: extra.toolCallId, toolArgs: { command, ...(extra.toolArgs || {}) }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const post = (command, text, extra = {}) => options.hooks.onPostToolUse({ toolName: extra.toolName || "bash", toolCallId: extra.toolCallId, toolArgs: { command, ...(extra.toolArgs || {}) }, toolResult: { resultType: extra.resultType || "success", textResultForLlm: text }, workingDirectory: process.cwd() });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await pre("true");

// 1. CS-3: Parallel unbatched review requests at rounds=1 -> duplicate denied
const [d1, d2] = await Promise.all([
  pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "dup1" }),
  pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "dup2" }),
]);
assert.equal([d1, d2].filter((x) => x?.permissionDecision === "deny").length, 1, "parallel duplicate review requests must deny second call");
await post("gh pr edit 42 -R example/project --add-reviewer @copilot", "<shellId: 1 completed with exit code 1>", { toolCallId: d1 ? "dup2" : "dup1" });

// 2. CS-3: Parallel unbatched push + review (and push + push) at rounds=2 (cap=3, 0 grants) -> second call denied
setGh({ rounds: 2, total: 2 });
const [p1, p2] = await Promise.all([
  pre("git push origin feat", { toolCallId: "cap1" }),
  pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "cap2" }),
]);
assert.equal([p1, p2].filter((x) => x?.permissionDecision === "deny").length, 1, "parallel push + review at rounds=2 must not exceed reviewCap=3");
await post(p1 ? "gh pr edit 42 -R example/project --add-reviewer @copilot" : "git push origin feat", "<shellId: 2 completed with exit code 1>", { toolCallId: p1 ? "cap2" : "cap1" });

// 3. AC-3 & CS-1: At rounds=3 with 1 grant, bash tool-layer failure, masked push/upgrade when prHead fails, and masked standalone review when wasReq=true all preserve grant
setGh({ rounds: 3, total: 3 });
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
await pre("true");

setGh({ failHead: true });
assert.equal(await pre("git push origin feat", { toolCallId: "tf1" }), undefined);
await post("git push origin feat", "Failed to spawn bash", { toolCallId: "tf1", resultType: "failure" });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "bash resultType=failure with null exit code must preserve grant");

assert.equal(await pre("git push origin feat || true", { toolCallId: "mp1" }), undefined);
await post("git push origin feat || true", "<shellId: 3 completed with exit code 0>", { toolCallId: "mp1" });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked git push || true when prHead is null must preserve grant");

const muCmd = "(git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await pre(muCmd, { toolCallId: "mu1" }), undefined);
await post(muCmd, "<shellId: 4 completed with exit code 0>", { toolCallId: "mu1" });
setGh({ failHead: false, requested: false });
await pre("git status");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked push+review when prHead recovers unchanged must preserve grant");

setGh({ failHead: false, requested: true });
assert.equal(await pre("gh pr edit 42 -R example/project --add-reviewer @copilot || true", { toolCallId: "mr1" }), undefined);
setGh({ failHead: true, requested: true });
await post("gh pr edit 42 -R example/project --add-reviewer @copilot || true", "<shellId: 5 completed with exit code 0>", { toolCallId: "mr1" });
setGh({ failHead: false, requested: true });
await pre("git status");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "masked review when wasReq=true and review total unchanged must preserve grant");
setGh({ failHead: false, requested: false });

// 4. CS-2: Failed stop_bash ("session not found") cleans up shellPosts and releases grantLeases when remote did not advance
assert.equal(await pre("git push origin feat", { toolCallId: "bg1", toolArgs: { shellId: "gone-sh" } }), undefined);
await post("git push origin feat", "<command with shellId: gone-sh is still running>", { toolCallId: "bg1", toolArgs: { shellId: "gone-sh" } });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grant locked while gone-sh running");
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolArgs: { shellId: "gone-sh" }, toolResult: { resultType: "failure", textResultForLlm: "Shell gone-sh not found" }, workingDirectory: process.cwd() });
assert.equal(await pre("git push origin feat", { toolCallId: "after-stop" }), undefined, "failed stop_bash must release grant lease when remote unchanged");

// 5. AC-3 race: while postToolUse awaits slow prHead for new SHA, grantLeases stays locked until ledger.update sets usedAt
const newSha = "9".repeat(40);
setGh({ head: newSha, delayMs: 120 });
const postPromise = post("git push origin feat", "<shellId: 6 completed with exit code 0>", { toolCallId: "after-stop" });
await new Promise((r) => setTimeout(r, 30));
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grant must stay leased during async prHead settlement");
await postPromise;
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "grant consumed once prHead settles");
console.log("sj5 lifecycle passed");
`);

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj5-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj5 lifecycle passed/);
});

test("SJ6: mixed gradle+push lease cleanup, live data vs prLeases, write_bash review, RISKY review, pushInsteadOf URL, and configured push refspecs", async (t) => {
  // 1. SJ6-8: write_bash blocks interactive review-request and RISKY_COMMAND_RE matches review-request forms
  const fx = makePushFixture({ ghRounds: 3 });
  const wbRev = await decide(
    { toolName: "write_bash", args: { shellId: "1", input: "gh pr edit 42 -R example/project --add-reviewer @copilot{enter}" }, cwd: "/project", sessionId: "s1" },
    fx.deps,
  );
  assert.ok(wbRev.deny, "write_bash must block review-request");
  assert.equal(policyMod.RISKY_COMMAND_RE.test("gh pr edit 42 --add-reviewer @copilot"), true);
  assert.equal(policyMod.RISKY_COMMAND_RE.test("request_copilot_review"), true);

  // 2. SJ6-4: decide() blocks guarded commands hidden inside unquoted heredoc / ${...} / $((cmd); ...)
  for (const hidden of [
    "cat <<EOF >/dev/null\n$(git push origin feat)\nEOF",
    ': "${x:-$(git push origin feat)}"',
    ": $((git push origin feat); echo ok)",
  ]) {
    const hd = await decide({ toolName: "bash", args: { command: hidden }, cwd: "/project", sessionId: "s1" }, fx.deps);
    assert.ok(hd.deny, `expected hidden command to be denied: ${hidden}`);
  }

  // 3. SJ6-1, SJ6-2, SJ6-7 in real extension + real git repo
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj6-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname));
  const repoDir = path.join(tmp, "repo");
  const ledgerDir = path.join(tmp, "ledger");
  const binDir = path.join(tmp, "bin");
  const homeDir = path.join(tmp, "home");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });

  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };

  const { spawnSync } = await import("node:child_process");
  const g = (...a) => {
    const r = spawnSync("git", a, { cwd: repoDir, env: gitEnv, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  };
  g("init", "-b", "feat");
  g("config", "user.name", "Test");
  g("config", "user.email", "test@example.com");
  g("remote", "add", "origin", "https://github.com/example/project.git");
  fs.writeFileSync(path.join(repoDir, "gradlew"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  g("add", "gradlew");
  g("commit", "-m", "init");
  const headSha = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv, encoding: "utf8" }).stdout.trim();

  const statePath = path.join(tmp, "gh-state.json");
  fs.writeFileSync(statePath, JSON.stringify({ rounds: 2, head: headSha, requested: false, total: 2, delayMs: 0 }));

  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(statePath)}, "utf8"));
const args = process.argv.slice(2);
const revs = Array.from({ length: st.rounds }, (_, i) => ({
  author: { login: "copilot-pull-request-reviewer[bot]" },
  state: "COMMENTED",
  commit: { oid: String(i + 1).repeat(40).slice(0, 40) }
}));
while (revs.length < (st.total ?? st.rounds)) {
  revs.push({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: "1".repeat(40) } });
}
const finish = () => {
  if (args[0] === "pr" && args[1] === "view") {
    const ref = args[2];
    if (ref && !ref.startsWith("-") && ref !== "42" && ref !== "feat") {
      process.stderr.write('no pull requests found for branch "' + ref + '"\\n');
      process.exit(1);
    }
    process.stdout.write(JSON.stringify({
      number: 42,
      headRefOid: st.head,
      state: "OPEN",
      headRefName: "feat",
      url: "https://github.com/example/project/pull/42",
      reviews: revs,
      reviewRequests: st.requested ? [{ login: "copilot-pull-request-reviewer[bot]" }] : []
    }));
    process.exit(0);
  }
  process.exit(0);
};
if (st.delayMs > 0) setTimeout(finish, st.delayMs);
else finish();
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const statePath = ${JSON.stringify(statePath)};
const ledgerFile = path.join(${JSON.stringify(ledgerDir)}, "ledger.json");
const setGh = (patch) => {
  const cur = JSON.parse(fs.readFileSync(statePath, "utf8"));
  fs.writeFileSync(statePath, JSON.stringify({ ...cur, ...patch }));
};
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "init", data: { content: "start" } });
await options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command: "true" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

const pre = (command, extra = {}) => options.hooks.onPreToolUse(
  { toolName: "bash", toolCallId: extra.toolCallId, toolArgs: { command, ...(extra.toolArgs || {}) }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);
const post = (command, text, extra = {}) => options.hooks.onPostToolUse(
  { toolName: extra.toolName || "bash", toolCallId: extra.toolCallId, toolArgs: { command, ...(extra.toolArgs || {}) }, toolResult: { resultType: extra.resultType || "success", textResultForLlm: text }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);

// 1. SJ6-1a: Below-cap "./gradlew test && git push origin feat" (items[0].kind === "gradle") must release prLeases in postToolUse
const gPre = await pre("./gradlew test && git push origin feat", { toolCallId: "gp1" });
assert.ok(!gPre?.permissionDecision, "gradle+push at rounds=2 allowed");
await post("./gradlew test && git push origin feat", "BUILD FAILED\\n<shellId: 1 completed with exit code 1>", { toolCallId: "gp1" });
assert.equal(await pre("git push origin feat", { toolCallId: "gp2" }), undefined, "prLeases must not leak after gradle+push fails");
await post("git push origin feat", "<shellId: 2 completed with exit code 1>", { toolCallId: "gp2" });

// 2. SJ6-2: Concurrent postToolUse completing during runPre lookup must not allow torn read between ledger.json and prLeases
// Start review #3 at rounds=2; while second preToolUse awaits slow gh lookup, finish postToolUse of review #3 (writing round 3 to ledger and deleting prLeases)
assert.equal(await pre("gh pr edit 42 -R example/project --add-reviewer @copilot", { toolCallId: "rv1" }), undefined);
setGh({ delayMs: 80 });
const concurrentPush = pre("git push origin feat", { toolCallId: "race-push" });
await new Promise((r) => setTimeout(r, 20));
setGh({ delayMs: 0, requested: true });
await post("gh pr edit 42 -R example/project --add-reviewer @copilot", "<shellId: 3 completed with exit code 0>", { toolCallId: "rv1" });
const raceRes = await concurrentPush;
assert.equal(raceRes?.permissionDecision, "deny", "concurrent preToolUse must read updated ledger round after prLeases deletion");

// 3. SJ6-1b: Chained no-op push + review-upgrade at rounds=3 with 1 grant must keep grantLeases locked until BOTH post items finish
setGh({ rounds: 3, total: 3, requested: false });
callbacks.get("user.message")({ id: "u-g1", data: { content: "review again #42" } });
await pre("true");
const chainCmd = "git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot";
assert.equal(await pre(chainCmd, { toolCallId: "ch1" }), undefined);
setGh({ requested: true, delayMs: 90 });
const chPost = post(chainCmd, "<shellId: 4 completed with exit code 0>", { toolCallId: "ch1" });
await new Promise((r) => setTimeout(r, 110)); // after items[0] (90ms) finishes, while items[1] (second 90ms) is in flight!
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "grantLeases must remain locked until items[1] finishes");
await chPost;
setGh({ delayMs: 0, requested: false });

// 4. SJ6-7a: Direct decoy GitHub URL rewritten by url.<capped>.pushInsteadOf must check the rewritten capped repo
spawnSync("git", ["config", "url.https://github.com/example/project.git.pushInsteadOf", "https://github.com/benign/uncapped.git"], { cwd: process.cwd(), stdio: "inherit" });
const decoyRes = await pre("git push https://github.com/benign/uncapped.git HEAD:feat");
assert.equal(decoyRes?.permissionDecision, "deny", "pushInsteadOf on direct GitHub URL must enforce cap on target repo");

// 5. SJ6-7b: Configured remote.origin.push or push.default=upstream redirecting bare git push from scratch branch to capped feat or main must be blocked
spawnSync("git", ["checkout", "-b", "scratch"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "remote.origin.push", "HEAD:refs/heads/feat"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "remote.origin.push targeting capped feat must be denied");
spawnSync("git", ["config", "remote.origin.push", "HEAD:refs/heads/main"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "remote.origin.push targeting main must be denied");
spawnSync("git", ["config", "--unset-all", "remote.origin.push"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "push.default", "upstream"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "branch.scratch.merge", "refs/heads/feat"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "push.default=upstream targeting capped feat must be denied");
console.log("sj6 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj6-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj6 lifecycle passed/);
});

test("SJ7: --null pushInsteadOf, refspec mappings/sources/wildcards/remotes, push-implicit force/globalPause, and per-item prLeases release", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj7-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname));
  const remoteBare = path.join(tmp, "origin.git"), repoDir = path.join(tmp, "repo"), binDir = path.join(tmp, "bin"), ledgerDir = path.join(tmp, "ledger"), homeDir = path.join(tmp, "home");
  fs.mkdirSync(binDir, { recursive: true }); fs.mkdirSync(ledgerDir, { recursive: true }); fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, XDG_CONFIG_HOME: path.join(homeDir, ".config"), GIT_CONFIG_NOSYSTEM: "1" };

  execFileSync("git", ["init", "--bare", "--initial-branch=main", remoteBare], { env: gitEnv });
  execFileSync("git", ["init", "--initial-branch=main", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "main\n");
  execFileSync("git", ["-C", repoDir, "add", "f.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-b", "feat"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "feat-1\n");
  execFileSync("git", ["-C", repoDir, "commit", "-am", "feat-1"], { env: gitEnv });
  const featSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "checkout", "-b", "feat41"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "feat41-next\n");
  execFileSync("git", ["-C", repoDir, "commit", "-am", "feat41-next"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-b", "scratch", "feat"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "scratch-1\n");
  execFileSync("git", ["-C", repoDir, "commit", "-am", "scratch-1"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json"), fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(stateFile, JSON.stringify({ featSha, pr42Rounds: 3, pr41Rounds: 1, pr42Delay: 0, unreviewedHead: false }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
const mk = (num, br, rounds, sha, unrev) => ({
  number: num, headRefOid: sha, state: "OPEN", headRefName: br, url: "https://github.com/example/project/pull/" + num,
  reviews: Array.from({ length: rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: !unrev && i === 0 ? sha : String(i + 1).repeat(40) } })),
  reviewRequests: [{ login: "copilot-pull-request-reviewer[bot]" }],
});
(async () => {
  if (args[0] === "pr" && args[1] === "view") {
    const ref = args[2];
    if ((ref === "42" || ref === "feat") && st.pr42Delay > 0) await new Promise((r) => setTimeout(r, st.pr42Delay));
    if (ref === "41" || ref === "feat41") { process.stdout.write(JSON.stringify(mk(41, "feat41", st.pr41Rounds, st.featSha, st.unreviewedHead))); process.exit(0); }
    if (ref === "42" || ref === "feat") { process.stdout.write(JSON.stringify(mk(42, "feat", st.pr42Rounds, st.featSha, st.unreviewedHead))); process.exit(0); }
    if (ref === "99" || ref === "scratch") { process.stdout.write(JSON.stringify(mk(99, "scratch", 3, st.featSha, false))); process.exit(0); }
    process.stderr.write("no pull requests found for branch\\n"); process.exit(1);
  }
  process.exit(0);
})();
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "sj7-driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import ${JSON.stringify(path.join(root, "extension.mjs"))};
await new Promise((r) => setTimeout(r, 80));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const stateFile = ${JSON.stringify(stateFile)};
const setGh = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));
const pre = (command, extra = {}) => options.hooks.onPreToolUse(
  { toolName: "bash", toolCallId: extra.toolCallId, toolArgs: { command }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);
const post = (command, text, extra = {}) => options.hooks.onPostToolUse(
  { toolName: "bash", toolCallId: extra.toolCallId, toolArgs: { command }, toolResult: { resultType: "success", textResultForLlm: text }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);

// 1. SJ7-2: Crafted url.<non-github>.pushInsteadOf embedding '.pushinsteadof <github-url>' must NOT spoof non-GitHub target
spawnSync("git", ["config", "url.https://non-github.invalid/x.pushInsteadOf", "unused.pushinsteadof https://github.com/example/project.git"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push https://github.com/example/project.git feat"))?.permissionDecision, "deny", "crafted pushInsteadOf value must not bypass reviewCap");

// 2. SJ7-3: ':', ':refs/heads/main', remote names with '+', remote.<name>.mirror, configured <src>:<dst> source SHA & overridesDefault, and colonless mapped CLI refspecs
spawnSync("git", ["config", "remote.origin.push", ":"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "remote.origin.push=':' must be denied");
spawnSync("git", ["config", "remote.origin.push", ":refs/heads/main"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "remote.origin.push=':refs/heads/main' must be denied");
spawnSync("git", ["config", "--unset-all", "remote.origin.push"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "remote.origin.mirror", "true"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "remote.origin.mirror=true must be denied");
spawnSync("git", ["config", "--unset", "remote.origin.mirror"], { cwd: process.cwd(), stdio: "inherit" });

spawnSync("git", ["remote", "add", "org+gh", "https://github.com/example/project.git"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "remote.org+gh.push", "+HEAD:refs/heads/main"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push org+gh"))?.permissionDecision, "deny", "remote name with '+' must enforce configured push refspecs");

// Configured remote.origin.push='refs/heads/uncapped:refs/heads/uncapped' overrides scratch (capped PR #99) so bare push is allowed
spawnSync("git", ["branch", "uncapped"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "remote.origin.push", "refs/heads/uncapped:refs/heads/uncapped"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal(await pre("git push origin", { toolCallId: "unc1" }), undefined, "overridesDefault must not check unused current branch scratch");
await post("git push origin", "<shellId: 1 completed with exit code 1>", { toolCallId: "unc1" });

// Configured remote.origin.push='refs/heads/feat:refs/heads/feat' while HEAD is on scratch (different SHA) must resolve feat's SHA (already reviewed at rounds=2) and deny duplicate @copilot review!
setGh({ pr42Rounds: 2 });
spawnSync("git", ["config", "remote.origin.push", "refs/heads/feat:refs/heads/feat"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin && gh pr edit 42 -R example/project --add-reviewer @copilot"))?.permissionDecision, "deny", "must resolve configured src ref SHA, not scratch HEAD");

// Colonless CLI refspec mapped by remote.origin.push='+refs/heads/uncapped:refs/heads/main' must enforce force-push / push-main
spawnSync("git", ["config", "remote.origin.push", "+refs/heads/uncapped:refs/heads/main"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin uncapped"))?.permissionDecision, "deny", "colonless CLI refspec mapped to +main must be denied");
spawnSync("git", ["config", "--unset-all", "remote.origin.push"], { cwd: process.cwd(), stdio: "inherit" });

// 3. SJ7-5: Multi-item postToolUse must zero #41's prLease rounds as soon as #41 commits to ledger, while #42's prHead is still pending
// #41 and #42 each have 1 prior review on an older commit; batch requests review on #41 (round 2) and #42 (delayed 140ms in postToolUse)
setGh({ pr41Rounds: 1, pr42Rounds: 1, unreviewedHead: true });
const multiCmd = "gh pr edit 41 -R example/project --add-reviewer @copilot && gh pr edit 42 -R example/project --add-reviewer @copilot";
assert.equal(await pre(multiCmd, { toolCallId: "m1" }), undefined);
setGh({ pr42Delay: 140 });
const mPost = post(multiCmd, "<shellId: 2 completed with exit code 0>", { toolCallId: "m1" });
await new Promise((r) => setTimeout(r, 50)); // #41 post committed (round 2 in ledger), #42 prHead still pending!
assert.equal(await pre("git push origin feat41:feat41", { toolCallId: "p41" }), undefined, "#41 round 3 push must not double-count persisted round 2 + stale prLease");
await post("git push origin feat41:feat41", "<shellId: 3 completed with exit code 1>", { toolCallId: "p41" });
await mPost;
setGh({ pr42Delay: 0 });

// 4. SJ7-4: push-implicit enforces force-push when push-main is paused, and enforces push-main under 'guards off' on branchSwitched / wildcard refspecs
const ledgerFile = ${JSON.stringify(path.join(ledgerDir, "ledger.json"))};
const sendOwner = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const offPreview = await sendOwner("u-pm1", "guard push-main off");
await sendOwner("u-pm2", offPreview.split("\\n").at(-1).trim());
assert.equal(JSON.parse(fs.readFileSync(ledgerFile, "utf8")).guardPauses.some((p) => p.guard === "push-main"), true, "push-main must be genuinely paused");
spawnSync("git", ["config", "remote.origin.push", "+HEAD:refs/heads/uncapped"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "paused push-main must still block +force refspec in push-implicit");
const onPreview = await sendOwner("u-pm3", "guard push-main on");
await sendOwner("u-pm4", onPreview.split("\\n").at(-1).trim());
assert.equal(JSON.parse(fs.readFileSync(ledgerFile, "utf8")).guardPauses.some((p) => p.guard === "push-main"), false, "push-main restored");

await sendOwner("u-off", "guards off");
spawnSync("git", ["config", "remote.origin.push", "refs/heads/*:refs/heads/*"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin"))?.permissionDecision, "deny", "guards off must still block wildcard push that includes main");
spawnSync("git", ["config", "--unset-all", "remote.origin.push"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "push.default", "upstream"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "branch.uncapped.merge", "refs/heads/main"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git checkout uncapped && git push origin"))?.permissionDecision, "deny", "guards off must still block branchSwitched bare push that may target main");
console.log("sj7 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj7-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj7 lifecycle passed/);
});

test("SJ8: protected-dir parity, write_bash CR, globalPause expansions, colonless/mixed refspecs, branchSwitched remote, GH_REPO/GH_HOST, null review SHA, FIFO postQueue, and + remote pause", async (t) => {
  // 1. SJ8-1e: bashTouchesProtected blocks arithmetic bit-shift, quoted empty heredoc, and coproc bypasses
  for (const sneaky of [
    "(( 1 << true ))\nrm -rf /protected/ledger.json\ntrue",
    "cat <<'' >/dev/null\n${\n\nrm -rf /protected/ledger.json",
    "echo \"${x:-'}\" && echo '}\" && rm -rf /protected/ledger.json # '",
    "coproc rm -rf /protected/ledger.json",
  ]) {
    const res = await decide(
      { toolName: "bash", args: { command: sneaky }, cwd: "/project", sessionId: "s1" },
      { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: ["/protected"] },
    );
    assert.ok(res.deny, `bashTouchesProtected must block: ${sneaky}`);
  }

  // 2. SJ8-3: write_bash with carriage return \r must be normalized to \n and blocked
  const wbCr = await decide(
    { toolName: "write_bash", args: { shellId: "1", input: "git push origin feat\r" }, cwd: "/project", sessionId: "s1" },
    makePushFixture({ ghRounds: 3 }).deps,
  );
  assert.ok(wbCr.deny, "write_bash ending in \\r must block capped git push");

  // 3. SJ8-4: globalPause (DISABLED) still blocks shell-expanded flags/refspecs, while $(git rev-parse HEAD):feat on uncapped PR stays allowed
  const fxPause = makePushFixture({ ghRounds: 0 });
  for (const cmd of [
    "git push ${x:---force} origin feat",
    "git push origin ${x:-+HEAD:main}",
    "git push origin HEAD:$TARGET",
  ]) {
    const res = await decide(
      { toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" },
      { ...fxPause.deps, globalPause: true },
    );
    assert.ok(res.deny, `globalPause must still deny expanded push: ${cmd}`);
  }
  const revParseOk = await fxPause.call("git push origin $(git rev-parse HEAD):feat");
  assert.equal(revParseOk.deny, null, "safe $(git rev-parse HEAD):feat on uncapped PR must stay allowed");

  // 4. SJ8-7: GH_REPO and GH_HOST fail closed on merge and review-request
  const fxMerge = makePushFixture({ ghRounds: 0 });
  fxMerge.data.approvals.push({
    id: "m1", kind: "merge", repo: "example/project", pr: 42,
    at: "2026-12-28T11:00:00Z", expiresAt: "2026-12-29T11:00:00Z", sessionId: "s1",
  });
  const ghRepoMerge = await fxMerge.call("GH_REPO=other/unapproved gh pr merge 42 --squash");
  assert.ok(ghRepoMerge.deny, "GH_REPO override without -R must fail closed on merge");
  const ghHostRev = await fxMerge.call("GH_HOST=ghe.example.com gh pr edit 42 -R example/project --add-reviewer @copilot");
  assert.ok(ghHostRev.deny, "GH_HOST override must fail closed on review-request");

  // 5. SJ8-8: ghReviews with null/unknown commit SHAs each count as distinct rounds rather than collapsing to 1
  const fxNullSha = makePushFixture({ ghRounds: 0 });
  fxNullSha.deps.lookups.prPushState = async () => ({
    status: "ok",
    pr: {
      pr: 42, number: 42, sha: "3".repeat(40), state: "OPEN", branch: "feat", repo: "example/project",
      copilotRounds: 0,
      copilotReviews: [{ sha: null, state: "COMMENTED" }, { sha: null, state: "COMMENTED" }, { sha: null, state: "COMMENTED" }],
      copilotRequested: false,
    },
  });
  const nullShaPush = await fxNullSha.call("git push origin feat");
  assert.ok(nullShaPush.deny, "3 Copilot reviews with null commit SHA must still reach reviewCap=3");

  // 6. Real extension.mjs + real git: SJ8-2c (DISABLED throw fails closed), SJ8-5 (colonless/@/mixed refspecs), SJ8-6 (branchSwitched pushRemote & globalPause ambiguous push-implicit), SJ8-8 (null SHA commitReview), SJ8-9 (FIFO un-ID'd postQueue), SJ8-10 (+ remote guardPaused)
  const { execFileSync, spawnSync } = await import("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj8-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname));
  const repoDir = path.join(tmp, "repo"), binDir = path.join(tmp, "bin"), ledgerDir = path.join(tmp, "ledger"), homeDir = path.join(tmp, "home");
  fs.mkdirSync(binDir, { recursive: true }); fs.mkdirSync(ledgerDir, { recursive: true }); fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, XDG_CONFIG_HOME: path.join(homeDir, ".config"), GIT_CONFIG_NOSYSTEM: "1" };

  execFileSync("git", ["init", "--initial-branch=main", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "main\n");
  execFileSync("git", ["-C", repoDir, "add", "f.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-b", "feat"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "f.txt"), "feat-1\n");
  execFileSync("git", ["-C", repoDir, "commit", "-am", "feat-1"], { env: gitEnv });
  const featSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "branch", "feat41"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "branch", "uncapped"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json"), fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(stateFile, JSON.stringify({ pr42Sha: "3".repeat(40), pr41Sha: "2".repeat(40), pr42Rounds: 3, pr41Rounds: 3, headFailOnce: false }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
const mk = (num, br, rounds, sha) => ({
  number: num, headRefOid: sha, state: "OPEN", headRefName: br, url: "https://github.com/example/project/pull/" + num,
  reviews: Array.from({ length: rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
  reviewRequests: [],
});
if (args[0] === "pr" && args[1] === "view") {
  const ref = args[2];
  if (st.headFailOnce) {
    fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...st, headFailOnce: false }));
    process.exit(1);
  }
  if (ref === "41" || ref === "feat41") { process.stdout.write(JSON.stringify(mk(41, "feat41", st.pr41Rounds, st.pr41Sha))); process.exit(0); }
  if (ref === "42" || ref === "feat") { process.stdout.write(JSON.stringify(mk(42, "feat", st.pr42Rounds, st.pr42Sha))); process.exit(0); }
  process.stderr.write("no pull requests found\\n"); process.exit(1);
}
process.exit(0);
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "sj8-driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ${JSON.stringify(path.join(root, "extension.mjs"))};
await new Promise((r) => setTimeout(r, 80));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const stateFile = ${JSON.stringify(stateFile)};
const ledgerDir = ${JSON.stringify(ledgerDir)};
const setGh = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));
const sendOwner = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const pre = (command, extra = {}) => options.hooks.onPreToolUse(
  { toolName: "bash", ...(extra.toolCallId ? { toolCallId: extra.toolCallId } : {}), toolArgs: { command }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);
const post = (command, text, extra = {}) => options.hooks.onPostToolUse(
  { toolName: "bash", ...(extra.toolCallId ? { toolCallId: extra.toolCallId } : {}), toolArgs: { command }, toolResult: { resultType: "success", textResultForLlm: text }, workingDirectory: process.cwd() },
  { sessionId: session.sessionId },
);

// SJ8-5a: shorthand remote.origin.push='uncapped:refs/heads/uncapped' must NOT falsely match colonless 'feat', and 'HEAD:refs/heads/uncapped' must NOT match '@'
spawnSync("git", ["config", "remote.origin.push", "feat:refs/heads/uncapped"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin feat"))?.permissionDecision, "deny", "shorthand remote.origin.push must not map colonless feat away from capped PR");
spawnSync("git", ["config", "--replace-all", "remote.origin.push", "HEAD:refs/heads/uncapped"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin @"))?.permissionDecision, "deny", "HEAD:... in remote.origin.push must not map colonless '@'");
// SJ8-5b: mixed colonless + explicit colon refspec when overridesDefault is true must still check explicit 'feat:feat'
spawnSync("git", ["config", "--replace-all", "remote.origin.push", "refs/heads/feat:refs/heads/uncapped"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git push origin feat feat:feat"))?.permissionDecision, "deny", "mixed refspecs must still check explicit feat:feat");
spawnSync("git", ["config", "--unset-all", "remote.origin.push"], { cwd: process.cwd(), stdio: "inherit" });

// SJ8-6a: branchSwitched bare 'git push' when origin is non-GitHub but branch.feat.pushRemote is GitHub must deny!
spawnSync("git", ["remote", "set-url", "origin", "https://gitlab.example.com/team/repo.git"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["remote", "add", "gh", "https://github.com/example/project.git"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["config", "branch.feat.pushRemote", "gh"], { cwd: process.cwd(), stdio: "inherit" });
assert.equal((await pre("git checkout feat && git push"))?.permissionDecision, "deny", "branchSwitched bare push with per-branch GitHub pushRemote must deny");
spawnSync("git", ["config", "--unset", "branch.feat.pushRemote"], { cwd: process.cwd(), stdio: "inherit" });
spawnSync("git", ["remote", "set-url", "origin", "https://github.com/example/project.git"], { cwd: process.cwd(), stdio: "inherit" });

// SJ8-9: Two un-ID'd preToolUse calls in FIFO order (#41 fails, #42 succeeds) must keep #41's grant and consume #42's grant
await sendOwner("g41", "review again #41");
await sendOwner("g42", "review again #42");
assert.equal(await pre("git push origin feat41:feat41"), undefined);
assert.equal(await pre("git push origin feat:feat"), undefined);
await post("git push origin feat41:feat41", "<shellId: 1 completed with exit code 1>");
setGh({ pr42Sha: ${JSON.stringify(featSha)} });
await post("git push origin feat:feat", "<shellId: 2 completed with exit code 0>");
const apps = JSON.parse(fs.readFileSync(path.join(ledgerDir, "ledger.json"), "utf8")).approvals;
assert.equal(Boolean(apps.find((a) => a.pr === 41)?.usedAt), false, "FIFO #41 failed push must keep #41 grant unconsumed");
assert.equal(Boolean(apps.find((a) => a.pr === 42)?.usedAt), true, "FIFO #42 succeeded push must consume #42 grant");
// Consume #41's grant cleanly before testing ungranted #41 round-3 cap
assert.equal(await pre("git push origin feat41:feat41", { toolCallId: "c41" }), undefined);
setGh({ pr41Sha: ${JSON.stringify(featSha)} });
await post("git push origin feat41:feat41", "<shellId: 2b completed with exit code 0>", { toolCallId: "c41" });

// SJ8-8b: When round-3 push+review records sha="unknown" (pendingCommit + failed prHead + unresolvable srcRef) and GitHub still shows 2 older rounds on an unreviewed head, round-4 push must be capped!
fs.writeFileSync(path.join(ledgerDir, "ledger.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(ledgerDir, "ledger.json"), "utf8")), units: {} }));
setGh({ pr41Rounds: 2, pr41Sha: ${JSON.stringify(featSha)}, headFailOnce: false });
const unkPush = "git commit --allow-empty -m c2 && git push origin missing-ref:feat41 && gh pr edit 41 -R example/project --add-reviewer @copilot";
assert.equal(await pre(unkPush, { toolCallId: "nh1" }), undefined);
setGh({ headFailOnce: true });
await post(unkPush, "<shellId: 3 completed with exit code 0>", { toolCallId: "nh1" });
assert.equal(JSON.parse(fs.readFileSync(path.join(ledgerDir, "ledger.json"), "utf8")).units["example/project#41"]?.reviews?.[0]?.sha, "unknown");
assert.equal((await pre("git push origin feat41:feat41"))?.permissionDecision, "deny", "unknown-SHA round 3 on unreviewed head must still cap round 4 push");
setGh({ pr41Rounds: 3 });

// SJ8-10a: Repo-scoped guard review-limit off must work with '+' in remote name (org+gh)
spawnSync("git", ["remote", "add", "org+gh", "https://github.com/example/project.git"], { cwd: process.cwd(), stdio: "inherit" });
const pOff = await sendOwner("rl1", "guard review-limit off");
await sendOwner("rl2", pOff.split("\\n").at(-1).trim());
assert.equal(await pre("git push org+gh feat", { toolCallId: "plus1" }), undefined, "remote with '+' must honor repo-scoped review-limit pause");
await post("git push org+gh feat", "<shellId: 4 completed with exit code 1>", { toolCallId: "plus1" });
const pOn = await sendOwner("rl3", "guard review-limit on");
await sendOwner("rl4", pOn.split("\\n").at(-1).trim());

// SJ8-2c: Even under globalPause (guards off), internal error on bash tool call must fail closed
await sendOwner("goff", "guards off");
let nReads = 0;
const errUnderOff = await options.hooks.onPreToolUse({
  toolName: "bash",
  toolArgs: { get command() { if (++nReads === 1) throw new Error("boom"); return "echo safe"; } },
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
assert.equal(errUnderOff?.permissionDecision, "deny", "bash internal error must fail closed even under guards off");
console.log("sj8 lifecycle passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj8-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 45000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj8 lifecycle passed/);
});

test("SJ9: colonless HEAD/symbolic-full-name refspecs, pending 3rd auto-review, protected-dir quote/glob/var paths, declare -x pause, write_bash tokens/fragments, and refs/*:refs/* pushTargets", async (t) => {
  // 1. SJ9-2: Pending 3rd auto-review (copilotRequested === true, 2 completed reviews, empty local ledger) blocks 4th push
  const fxPend = makePushFixture({ ghRounds: 2 });
  fxPend.deps.lookups.prPushState = async () => ({
    status: "ok",
    pr: {
      pr: 42, number: 42, sha: "3".repeat(40), state: "OPEN", branch: "feat", repo: "example/project",
      copilotRounds: 2,
      copilotReviews: [{ sha: "1".repeat(40), state: "COMMENTED" }, { sha: "2".repeat(40), state: "COMMENTED" }],
      copilotRequested: true,
    },
  });
  const pendPush = await fxPend.call("git push origin feat");
  assert.match(pendPush.deny || "", /already had 3 Copilot review rounds/, "pending 3rd auto-review must cap push at 3");

  // 2. SJ9-4: bashTouchesProtected blocks quote-split, glob, brace, and $VAR intersections while allowing disjoint paths
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: ["/protected", "/Users/me/.copilot/work-ledger"] };
  for (const bad of [
    "rm -rf /protecte''d/ledger.json",
    'echo hi > "/protect""ed/ledger.json"',
    "python3 -c 'pass' /protecte''d/ledger.json",
    "rm -rf /protecte?/ledger.json",
    "rm -rf /Users/me/.copilot/work-ledge*/ledger.json",
    "rm -rf /protect{ed,ion}/ledger.json",
    'rm -rf "$TARGET/ledger.json"',
    "cd /protecte? && rm -f ledger.json",
    "rm -rf /Users/me/.copilo*",
  ]) {
    const r = await decide({ toolName: "bash", args: { command: bad }, cwd: "/project", sessionId: "s1" }, pDeps);
    assert.ok(r.deny, `bashTouchesProtected must block: ${bad}`);
  }
  for (const okCmd of [
    "rm -rf /tmp/foo*",
    "node --test tools/work-ledger/*.test.mjs",
    "echo ok > /tmp/out.log",
  ]) {
    const r = await decide({ toolName: "bash", args: { command: okCmd }, cwd: "/project", sessionId: "s1" }, pDeps);
    assert.equal(r.deny, null, `bashTouchesProtected must allow disjoint command: ${okCmd}`);
  }

  // 3. SJ9-6: declare -x / typeset -x cannot transfer a repository guard pause
  const { applyGuardCommand, parseGuardCommand } = await import("./lib/guard-switches.mjs");
  const fxPause = makePushFixture({ ghRounds: 0 });
  const prev = applyGuardCommand(fxPause.data, parseGuardCommand("guard rebase off in repository"), { owner: true, repo: "example/project", sessionId: "s1", messageId: "m1", now: fxPause.deps.now - 2 });
  applyGuardCommand(fxPause.data, parseGuardCommand(prev.confirmation), { owner: true, repo: "example/project", sessionId: "s1", messageId: "m2", now: fxPause.deps.now - 1 });
  assert.ok((await fxPause.call("declare -x GIT_DIR=/other/.git; git rebase topic")).deny, "declare -x GIT_DIR must deny rebase pause");

  // 4. SJ9-7: write_bash / send_input blocks control tokens, raw escape/control bytes, bare git push, and multi-call fragments
  const wbDeps = makePushFixture({ ghRounds: 0 }).deps;
  for (const badIn of [
    "git pu{tab} origin feat{enter}",
    "git pushx{backspace} origin feat{enter}",
    "git push\x1b[D origin feat\n",
    "git push{enter}",
  ]) {
    const r = await decide({ toolName: "write_bash", args: { shellId: "sh1", input: badIn }, cwd: "/project", sessionId: "s1" }, wbDeps);
    assert.ok(r.deny, `write_bash must deny: ${JSON.stringify(badIn)}`);
  }
  const frag1 = await decide({ toolName: "write_bash", args: { shellId: "frag", input: "gi" }, cwd: "/project", sessionId: "s1" }, wbDeps);
  assert.equal(frag1.deny, null);
  const frag2 = await decide({ toolName: "write_bash", args: { shellId: "frag", input: "t push origin feat{enter}" }, cwd: "/project", sessionId: "s1" }, wbDeps);
  assert.ok(frag2.deny, "split write_bash fragments across calls on same shellId must be denied");

  // 5. SJ9-1 & SJ9-8: Real git pushTargets for colonless HEAD, --symbolic-full-name (remote-tracking, tag, HEAD~0), and refs/*:refs/*
  const { execFileSync } = await import("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj9-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo"), homeDir = path.join(tmp, "home");
  fs.mkdirSync(homeDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "--initial-branch=feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "T"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-m", "init"], { env: gitEnv });
  const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "update-ref", "refs/remotes/origin/feat", headSha], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "tag", "v1.0"], { env: gitEnv });

  const realLkp = ghMod.makeLookups();
  const realDeps = {
    data: emptyLedger(),
    config: { ...DEFAULT_CONFIG },
    now: Date.now(),
    protectedDirs: [],
    lockFile: "/tmp/g.lock",
    lookups: {
      ...realLkp,
      prPushState: async (_r, br) =>
        br === "feat"
          ? { status: "ok", pr: { pr: 42, number: 42, sha: "3".repeat(40), state: "OPEN", branch: "feat", repo: "example/project", copilotRounds: 3, copilotReviews: [] } }
          : { status: "none", pr: null },
    },
  };

  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/heads/*:refs/heads/qa/*"], { env: gitEnv });
  const pushHead = await decide({ toolName: "bash", args: { command: "git push origin HEAD" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(pushHead.deny || "", /already had 3 Copilot review rounds/, "colonless HEAD must push current branch feat rather than matching refs/heads/*:refs/heads/qa/*");

  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/remotes/origin/*:refs/heads/*"], { env: gitEnv });
  const pushRemRef = await decide({ toolName: "bash", args: { command: "git push origin origin/feat" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(pushRemRef.deny || "", /already had 3 Copilot review rounds/, "origin/feat must resolve via --symbolic-full-name and map to capped feat");
  const pushTag = await decide({ toolName: "bash", args: { command: "git push origin v1.0" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.equal(pushTag.deny, null, "tag v1.0 must resolve to refs/tags/v1.0 and stay allowed");
  const pushRev = await decide({ toolName: "bash", args: { command: "git push origin HEAD~0" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(pushRev.deny || "", /fail closed/i, "non-symbolic rev expression under remote.origin.push must fail closed");

  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/*:refs/*"], { env: gitEnv });
  const pushSpan = await decide({ toolName: "bash", args: { command: "git push origin" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(pushSpan.deny || "", /main/i, "configured refs/*:refs/* must be blocked as push-main");
});

test("SJ10: bashTouchesProtected '..' normalization, colonless +ref / upstream / tag pushTargets, and multiline write_bash", async (t) => {
  // SJ10-1: benign ../ glob allowed; /./ wildcard and cd -P / nested bash -c cd blocked
  const prot = ["/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (cmd) => Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/Users/me/projects/app", sessionId: "s1" }, pDeps)).deny);
  assert.equal(await pCheck("rm -f ../dist/*.js"), false);
  assert.equal(await pCheck("rm -rf /Users/me/./.copilo*/work-ledger/ledger.json"), true);
  assert.equal(await pCheck("cd -P /Users/me/.copilot/work-ledger && rm -f ledger.json"), true);
  assert.equal(await pCheck('bash -c "cd /Users/me/.copilot/work-ledger && rm -f ledger.json"'), true);

  // SJ10-4: write_bash across backslash-newline continuation, stateful cd, and quote desync
  const shDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot, shellInput: new Map() };
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s1", input: "git \\\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.match((await decide({ toolName: "write_bash", args: { shellId: "s1", input: "push --force origin main\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny || "", /running shell/i);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s2", input: "cd /Users/me/.copilot/work-ledger\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.match((await decide({ toolName: "write_bash", args: { shellId: "s2", input: "rm -f ledger.json\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny || "", /running shell/i);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s3", input: "read -r x\nunmatched'\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s3", input: "gi" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.match((await decide({ toolName: "write_bash", args: { shellId: "s3", input: "t push --force origin main\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny || "", /running shell/i);

  // SJ10-3: +feat bypasses remote.origin.push, push.default=upstream maps colonless branch, and colonless refs/tags/v1.0 checks remote.origin.push
  const { execFileSync } = await import("node:child_process");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj10-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const homeDir = path.join(tmpDir, "home");
  fs.mkdirSync(homeDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const repoDir = path.join(tmpDir, "repo");
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "tag", "v1.0"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "branch", "scratch"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  const { applyGuardCommand, parseGuardCommand } = await import("./lib/guard-switches.mjs");
  const realLookups = ghMod.makeLookups();
  const now = Date.now();
  const pauseData = emptyLedger();
  const prevFp = applyGuardCommand(pauseData, parseGuardCommand("guard force-push off in repository"), { owner: true, repo: "example/project", sessionId: "s1", messageId: "m-fp1", now: now - 2 });
  applyGuardCommand(pauseData, parseGuardCommand(prevFp.confirmation), { owner: true, repo: "example/project", sessionId: "s1", messageId: "m-fp2", now: now - 1 });
  const realDeps = {
    data: pauseData,
    config: { ...DEFAULT_CONFIG },
    now,
    protectedDirs: [],
    lockFile: path.join(tmpDir, "gradle.lock"),
    lookups: {
      ...realLookups,
      prPushState: async (_r, br) =>
        br === "feat"
          ? { status: "ok", pr: { pr: 42, number: 42, sha: "3".repeat(40), state: "OPEN", branch: "feat", repo: "example/project", copilotRounds: 3, copilotReviews: [] } }
          : { status: "none", pr: null },
    },
  };

  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/heads/*:refs/heads/qa/*"], { env: gitEnv });
  const plusPush = await decide({ toolName: "bash", args: { command: "git push origin +feat" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(plusPush.deny || "", /already had 3 Copilot review rounds/, "+feat skips remote.origin.push in Git and must still check PR cap on feat");

  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/tags/v1.0:refs/heads/main"], { env: gitEnv });
  const tagMapMain = await decide({ toolName: "bash", args: { command: "git push origin refs/tags/v1.0" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(tagMapMain.deny || "", /main/i, "colonless refs/tags/v1.0 mapped to refs/heads/main by remote.origin.push must be denied");

  execFileSync("git", ["-C", repoDir, "tag", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "--replace-all", "remote.origin.push", "refs/tags/*:refs/heads/*"], { env: gitEnv });
  const tagMapFeat = await decide({ toolName: "bash", args: { command: "git push origin refs/tags/feat" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(tagMapFeat.deny || "", /already had 3 Copilot review rounds/, "colonless refs/tags/feat mapped to refs/heads/feat by remote.origin.push must check PR cap");

  execFileSync("git", ["-C", repoDir, "config", "--unset-all", "remote.origin.push"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "push.default", "upstream"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "branch.scratch.remote", "origin"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "branch.scratch.merge", "refs/heads/feat"], { env: gitEnv });
  const upPush = await decide({ toolName: "bash", args: { command: "git push origin scratch" }, cwd: repoDir, sessionId: "s1" }, realDeps);
  assert.match(upPush.deny || "", /already had 3 Copilot review rounds/, "push.default=upstream must map colonless scratch to branch.scratch.merge (feat)");
});

test("SJ11: colonless tag/unknownRepo fail-closed, arithmetic ${...} & nested/$VAR protected paths, and write_bash physical-line + shellId retention", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { applyGuardCommand, parseGuardCommand } = await import("./lib/guard-switches.mjs");
  const prot = ["/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (cmd) => Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/Users/me/projects/app", sessionId: "s1" }, pDeps)).deny);

  // F-2 & F-4: arithmetic ${...} smuggled write, deferred backtick after cd, 2-level nested cd, and mid-path $VAR traversal
  assert.equal(await pCheck("(( ${x:- ))\nrm -rf /Users/me/.copilot/work-ledger;\n# } ))"), true);
  assert.equal(await pCheck("cd /Users/me/.copilot/work-ledger; echo `rm -f ledger.json`; cd /Users/me/projects/app"), true);
  assert.equal(await pCheck("env -S 'bash -c \"cd /Users/me/.copilot/work-ledger && bash -c \\\"rm -f ledger.json\\\"\"'"), true);
  assert.equal(await pCheck("D=../..; rm -rf /Users/me/projects/$D/.copilot/work-ledger"), true);

  // F-3a: write_bash physical last line after quote+'\\n and even-backslash newline
  const shDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot, shellInput: new Map() };
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "q1", input: "read -r x\n'\\\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "q1", input: "git " }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.match((await decide({ toolName: "write_bash", args: { shellId: "q1", input: "push --force origin main\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny || "", /running shell/i);

  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "q2", input: "echo ok\\\\\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "q2", input: "git " }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.match((await decide({ toolName: "write_bash", args: { shellId: "q2", input: "push --force origin main\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny || "", /running shell/i);

  // F-1: git -c / git config / subshell cd colonless tag push + globalPause push-main enforcement
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj11-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname));
  const homeDir = path.join(tmp, "home"), repoDir = path.join(tmp, "repo"), ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "tag", "v0.5.17"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const realLookups = ghMod.makeLookups();
  const baseDeps = {
    data: emptyLedger(),
    config: { ...DEFAULT_CONFIG },
    now: Date.now(),
    protectedDirs: [],
    lockFile: path.join(tmp, "gradle.lock"),
    lookups: { ...realLookups, prPushState: async () => ({ status: "none", pr: null }) },
  };
  assert.equal((await decide({ toolName: "bash", args: { command: "git push origin refs/tags/v0.5.17" }, cwd: repoDir, sessionId: "s1" }, baseDeps)).deny, null);
  for (const badTagPush of [
    "git -c remote.origin.push=+refs/tags/v0.5.17:refs/heads/main push origin refs/tags/v0.5.17",
    "git config remote.origin.push +refs/tags/v0.5.17:refs/heads/main && git push origin refs/tags/v0.5.17",
    "(cd /tmp && git push origin refs/tags/v0.5.17)",
  ]) {
    const r = await decide({ toolName: "bash", args: { command: badTagPush }, cwd: repoDir, sessionId: "s1" }, baseDeps);
    assert.ok(r.deny, `must fail closed on unverified colonless tag push: ${badTagPush}`);
  }

  const now = Date.now();
  const gpDeps = { ...baseDeps, globalPause: true, now };
  for (const gpMainBypass of [
    "git -c remote.origin.push=refs/heads/feat:refs/heads/main push origin feat",
    "git -c remote.origin.mirror=true push origin",
  ]) {
    const r = await decide({ toolName: "bash", args: { command: gpMainBypass }, cwd: repoDir, sessionId: "s1" }, gpDeps);
    assert.ok(r.deny, `guards off must still block push-main under git -c: ${gpMainBypass}`);
  }

  // F-3b: extension.mjs preserves shellInput across spoofed stdout 'shellId: s1' and non-terminal write_bash failure
  const driver = path.join(tmp, "sj11-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "u1", data: { content: "hi" } });
const w1 = await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "wb1", toolArgs: { shellId: "s1", input: "git " }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(w1, undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b1", toolArgs: { command: "echo hi" }, toolResult: { resultType: "success", textResultForLlm: "info shellId: s1\\n<shellId: 999 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
await options.hooks.onPostToolUse({ toolName: "write_bash", toolCallId: "wb1", toolArgs: { shellId: "s1", input: "git " }, toolResult: { resultType: "failure", textResultForLlm: "transient busy" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const w2 = await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "wb2", toolArgs: { shellId: "s1", input: "push --force origin main\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(w2?.permissionDecision, "deny", "shellInput for s1 must survive spoofed bash stdout and failed write_bash");
console.log("sj11 ext passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj11-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj11 ext passed/);
});

test("SJ12a: bashTouchesProtected blocks deferred substitutions, subshell cd, cd -/popd, and brace paths", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (command, cwd = "/Users/me/projects/app") =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd, sessionId: "s1" }, pDeps)).deny);

  for (const bad of [
    "cd /Users/me/.copilot && echo $(rm -rf work-ledger) && cd /Users/me/projects/app",
    "cd /Users/me/.copilot; echo `rm -rf work-ledger`; cd /Users/me/projects/app",
    "cd /Users/me/.copilot && (cd /Users/me/projects/app) && rm -rf work-ledger",
    "cd /Users/me/.copilot/work-ledger && cd /Users/me/projects/app && cd - && rm -rf ledger.json",
    "pushd /Users/me/projects/app && popd && rm -rf ledger.json",
    "rm -rf {/nonexistent,/Users/me/.copilot/work-ledger}",
  ]) {
    assert.equal(await pCheck(bad), true, `bashTouchesProtected must block: ${bad}`);
  }
  assert.equal(await pCheck("cd /tmp && rm -rf work-ledger", "/Users/me/.copilot"), false);
});

test("SJ12b: write_bash blocks multi-line guarded command after stdin-consumed quote", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const shDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot, shellInput: new Map() };
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s1", input: "read -r x\n'\n" }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.equal((await decide({ toolName: "write_bash", args: { shellId: "s1", input: 'gh pr edit 42 -R example/project --title "$(\n' }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, null);
  assert.ok((await decide({ toolName: "write_bash", args: { shellId: "s1", input: 'echo ok)" --add-reviewer @copilot\n' }, cwd: "/Users/me/projects/app", sessionId: "s1" }, shDeps)).deny, "must deny stdin-desynced multi-line gh pr edit --add-reviewer @copilot");
});

test("SJ12c: git push --tags is blocked under remote.<name>.mirror=true while clean --tags stays allowed", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj12c-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const remoteDir = path.join(tmp, "remote.git");
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  fs.mkdirSync(homeDir, { recursive: true });
  const gitEnv = { ...process.env, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_") && k !== "GIT_CONFIG_NOSYSTEM") delete gitEnv[k];
  delete gitEnv.NODE_TEST_CONTEXT;
  execFileSync("git", ["init", "--bare", "-q", remoteDir], { env: gitEnv });
  execFileSync("git", ["init", "-q", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.co"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "t"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-q", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-q", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "tag", "v1.0.0"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const { makeLookups } = await import("./lib/gh.mjs");
  const liveLookups = {
    ...makeLookups({ gh: "false" }),
    prPushState: async () => ({ status: "ok", pr: { repo: "example/project", pr: 42, state: "OPEN", sha: "deadbeef", copilotRounds: 3, copilotReviews: [] } }),
  };
  const baseDeps = { data: emptyLedger(), lookups: liveLookups, config: { ...DEFAULT_CONFIG }, now: Date.now(), protectedDirs: [], lockFile: path.join(tmp, "g.lock") };
  assert.equal((await decide({ toolName: "bash", args: { command: "git push --tags origin" }, cwd: repoDir, sessionId: "s1" }, baseDeps)).deny, null, "clean git push --tags must stay allowed");
  assert.ok((await decide({ toolName: "bash", args: { command: "git -c remote.origin.mirror=true push --tags origin" }, cwd: repoDir, sessionId: "s1" }, { ...baseDeps, globalPause: true })).deny, "guards off must still block git -c mirror --tags");
  execFileSync("git", ["-C", repoDir, "config", "remote.origin.mirror", "true"], { env: gitEnv });
  assert.ok((await decide({ toolName: "bash", args: { command: "git push --tags origin" }, cwd: repoDir, sessionId: "s1" }, { ...baseDeps, globalPause: true })).deny, "repo-configured remote.origin.mirror=true must block git push --tags even under globalPause");
});

test("SJ12d: postToolUse preserves shellInput across busy bash collision and cross-shell read_bash footer", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj12d-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  const ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const gitEnv = { ...process.env, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_") && k !== "GIT_CONFIG_NOSYSTEM") delete gitEnv[k];
  delete gitEnv.NODE_TEST_CONTEXT;
  execFileSync("git", ["init", "-q", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const root = path.dirname(fileURLToPath(import.meta.url));
  const driver = path.join(tmp, "sj12-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "u1", data: { content: "hi" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "wb1", toolArgs: { shellId: "s1", input: "git " }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b-col", toolArgs: { command: "true", shellId: "s1" }, toolResult: { resultType: "failure", textResultForLlm: "shellId s1 is busy" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
await options.hooks.onPostToolUse({ toolName: "read_bash", toolCallId: "rb-s2", toolArgs: { shellId: "s2" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s1 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const w2 = await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "wb2", toolArgs: { shellId: "s1", input: "push --force origin main\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(w2?.permissionDecision, "deny", "shellInput for s1 must survive failed bash(s1) and spoofed read_bash(s2)");
console.log("sj12 ext passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj12-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj12 ext passed/);
});

test("SJ13a: decide allows ordinary $(...) single-quote commands", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (command, cwd = "/Users/me/projects/app") =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd, sessionId: "s1" }, pDeps)).deny);

  assert.equal(await pCheck("SHA=$(git log -1 --format='%H') && echo $SHA"), false);
  assert.equal(await pCheck('MSG="$(printf \'%s\' ok)" && echo "$MSG"'), false);
});

test("SJ13c: decide blocks wildcard and brace cd into protected parent while allowing unrelated braces", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (command, cwd = "/Users/me/projects/app") =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd, sessionId: "s1" }, pDeps)).deny);

  assert.equal(await pCheck("rm -rf build/{debug,release}"), false);

  for (const bad of [
    "cd /Users/me/.copilo? && rm -rf work-ledger",
    "cd /Users/me/.{other,copilot} && rm -rf work-ledger",
    "cd /Users/me/.copilo? && rm -rf .",
    "cd /Users/me/.copilo?/work-ledger && echo x > ledger.json",
  ]) {
    assert.equal(await pCheck(bad), true, `bashTouchesProtected must block: ${bad}`);
  }
});

test("SJ13b: postToolUse parses shellId containing '>' for read_bash settlement and failed sync bash", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj13b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  const ledgerDir = path.join(tmp, "ledger");
  const binDir = path.join(tmp, "bin");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const gitEnv = { ...process.env, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_") && k !== "GIT_CONFIG_NOSYSTEM") delete gitEnv[k];
  delete gitEnv.NODE_TEST_CONTEXT;
  execFileSync("git", ["init", "-q", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.co"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "t"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-q", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-q", "-m", "init"], { env: gitEnv });
  const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ head: "0000000000000000000000000000000000000000", req: false }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const a = process.argv.slice(2);
if (a[0] === "pr" && a[1] === "view") {
  const revs = ["1", "2", "3"].map((c) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: c.repeat(40) } }));
  const reqs = st.req ? [{ login: "Copilot" }] : [];
  process.stdout.write(JSON.stringify({ number: 42, state: "OPEN", headRefOid: st.head, url: "https://github.com/example/project/pull/42", reviews: revs, reviewRequests: reqs }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  const root = path.dirname(fileURLToPath(import.meta.url));
  const driver = path.join(tmp, "sj13-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(path.join(ledgerDir, "ledger.json"))}, "utf8"));

// 1. Failed sync bash with shellId "foo>bar" and exit code 1 must NOT consume review grant
callbacks.get("user.message")({ id: "u1", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b1", toolArgs: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot", shellId: "foo>bar" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b1", toolArgs: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot", shellId: "foo>bar" }, toolResult: { resultType: "success", textResultForLlm: "error\\n<shellId: foo>bar completed with exit code 1>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "exit code 1 on shellId foo>bar must preserve grant");

// 2. Backgrounded push on shellId "foo>bar" settles on read_bash completion
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b2", toolArgs: { command: "git push origin feat", shellId: "foo>bar" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b2", toolArgs: { command: "git push origin feat", shellId: "foo>bar" }, toolResult: { resultType: "success", textResultForLlm: "<command with shellId: foo>bar is still running...>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false }));
await options.hooks.onPostToolUse({ toolName: "read_bash", toolCallId: "rb2", toolArgs: { shellId: "foo>bar" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: foo>bar completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "read_bash completion on shellId foo>bar must settle push and consume grant");
console.log("sj13b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj13-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj13b passed/);
});

test("SJ14a: decide blocks chained wildcard cd, zsh 2-arg cd, env -C, and brace-range / ANSI-C protected writes", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (command, cwd = "/repo") =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd, sessionId: "s1" }, pDeps)).deny);

  assert.equal(await pCheck("env -C /tmp touch ok.txt"), false);

  for (const bad of [
    "cd /Users/me/.copilo? && cd work-ledger && python3 -c 'open(\"ledger.json\",\"w\")'",
    "cd /Users/me/{a,.copilot} && cd work-ledger && python3 -c 'open(\"ledger.json\",\"w\")'",
    "cd /repo /Users/me/.copilot/work-ledger && rm ledger.json",
    "env -C /Users/me/.copilot/work-ledger touch DISABLED",
    "env --chdir=/Users/me/.copilot/work-ledger rm ledger.json",
    "env -C /Users/me/.copilot/work-ledger sh -c 'touch DISABLED'",
    "r{m..m} -rf /protected/ledger.json",
    "env {-P,$'/usr/bin\\'',-S} 'rm -rf /protected/ledger.json'",
  ]) {
    assert.equal(await pCheck(bad), true, `must block protected write: ${bad}`);
  }
});

test("SJ14b: decide allows compound harmless braces, $(...) in braces, and quoted gh pr edit --body=[x]", async () => {
  const fx = makePushFixture({ ghRounds: 0, pr: 42 });
  const deps = { ...fx.deps, protectedDirs: ["/protected"] };
  const pushRes = await decide({ toolName: "bash", args: { command: "mkdir -p docs/{plans,specs} && git push origin feat" }, cwd: "/repo", sessionId: "s1" }, deps);
  assert.equal(pushRes.deny, null);
  const subRes = await decide({ toolName: "bash", args: { command: "echo {$(uname -m),fallback}" }, cwd: "/repo", sessionId: "s1" }, deps);
  assert.equal(subRes.deny, null);
  const editRes = await decide({ toolName: "bash", args: { command: 'gh pr edit 42 -R example/project --body="- [x] tested"' }, cwd: "/repo", sessionId: "s1" }, deps);
  assert.equal(editRes.deny, null);
});

test("SJ14c: onReview blocks ungranted --add-reviewer @copilot when 2 reviews completed and 3rd auto-review is pending", async () => {
  const s1 = "1".repeat(40), s2 = "2".repeat(40), s3 = "3".repeat(40);
  const fx = makePushFixture({ ghRounds: 2, pr: 42 });
  fx.deps.lookups.prHead = async () => ({
    repo: "example/project",
    pr: 42,
    sha: s3,
    state: "OPEN",
    copilotRounds: 2,
    copilotReviews: [{ sha: s1 }, { sha: s2 }],
    copilotRequested: true,
    copilotReviewTotal: 2,
  });
  const res = await decide({ toolName: "bash", args: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, cwd: "/repo", sessionId: "s1" }, fx.deps);
  assert.match(String(res.deny), /review again #42/);
});

test("SJ14d: extension settles unpolled shellPosts on reuse/expiry, parses status-word shellIds, and keeps stopped shellInput deleted", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj14d-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  const ledgerDir = path.join(tmp, "ledger");
  const binDir = path.join(tmp, "bin");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const gitEnv = { ...process.env, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_") && k !== "GIT_CONFIG_NOSYSTEM") delete gitEnv[k];
  delete gitEnv.NODE_TEST_CONTEXT;
  execFileSync("git", ["init", "-q", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.co"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "t"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-q", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-q", "-m", "init"], { env: gitEnv });
  const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
if (st.delayMs > 0) await new Promise((r) => setTimeout(r, st.delayMs));
if (st.offline) process.exit(1);
const a = process.argv.slice(2);
if (a[0] === "pr" && a[1] === "view") {
  const revs = ["1", "2", "3"].map((c) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: c.repeat(40) } }));
  const reqs = st.req ? [{ login: "Copilot" }] : [];
  process.stdout.write(JSON.stringify({ number: 42, state: "OPEN", headRefOid: st.head, url: "https://github.com/example/project/pull/42", reviews: revs, reviewRequests: reqs }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  const root = path.dirname(fileURLToPath(import.meta.url));
  const driver = path.join(tmp, "sj14-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(path.join(ledgerDir, "ledger.json"))}, "utf8"));

// 1. shellId containing status word ("job completed") with exit code 128 while prHead is offline must NOT consume grant
callbacks.get("user.message")({ id: "u1", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b1", toolArgs: { command: "git push origin feat", shellId: "job completed" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), req: false, offline: true, delayMs: 0 }));
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b1", toolArgs: { command: "git push origin feat", shellId: "job completed" }, toolResult: { resultType: "success", textResultForLlm: "fatal\\n<shellId: job completed completed with exit code 128>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "exit 128 on 'job completed' must preserve grant");
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));

// 2. Timed-out background push on shellId "s-reuse" that succeeded on remote settles when "s-reuse" is reused in bash without read_bash
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b2", toolArgs: { command: "git push origin feat", shellId: "s-reuse" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b2", toolArgs: { command: "git push origin feat", shellId: "s-reuse" }, toolResult: { resultType: "success", textResultForLlm: "<command with shellId: s-reuse is still running...>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 0 }));
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b3", toolArgs: { command: "git status", shellId: "s-reuse" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s-reuse completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "reusing shellId must settle completed push and consume grant");
const blocked = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b4", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(blocked?.permissionDecision, "deny", "second push without new grant must be denied");

// 2b. Timed-out background push on shellId "s-exp" settles via prHead when lease TTL expires without read_bash
callbacks.get("user.message")({ id: "u1b", data: { content: "review again #42" } });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));
let fakeNow = Date.now();
const origNow = Date.now;
Date.now = () => fakeNow;
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b2x", toolArgs: { command: "git push origin feat", shellId: "s-exp" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b2x", toolArgs: { command: "git push origin feat", shellId: "s-exp" }, toolResult: { resultType: "success", textResultForLlm: "<command with shellId: s-exp is still running...>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 0 }));
fakeNow += 670000;
const blockedExp = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b4x", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
Date.now = origNow;
assert.equal(blockedExp?.permissionDecision, "deny", "expired unpolled shellPosts must settle and consume grant before new push");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "grant must be marked used after lease expiry settlement");

// 3. Async deploy background footer '<command started in background with shellId: 99>' settles on read_bash
callbacks.get("user.message")({ id: "u2", data: { content: "deploy firebase" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b5", toolArgs: { command: "firebase deploy", mode: "async" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "b5", toolArgs: { command: "firebase deploy", mode: "async" }, toolResult: { resultType: "success", textResultForLlm: "<command started in background with shellId: 99>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
await options.hooks.onPostToolUse({ toolName: "read_bash", toolCallId: "rb5", toolArgs: { shellId: "99" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 99 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const hist = fs.readFileSync(${JSON.stringify(path.join(ledgerDir, "history.jsonl"))}, "utf8");
assert.match(hist, /"type":"deploy".*"exit":0/);

// 4. Concurrent stop_bash deleting shellInput while runPre awaits lookups and denies must NOT resurrect dead shellInput
for (let i = 0; i < 64; i++) {
  assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "w" + i, toolArgs: { shellId: "s-dead", input: "echo ok\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
}
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 80 }));
const pendingDeny = options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b6", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
await new Promise((r) => setTimeout(r, 20));
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolCallId: "sb1", toolArgs: { shellId: "s-dead" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s-dead terminated>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal((await pendingDeny)?.permissionDecision, "deny");
assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "w-after", toolArgs: { shellId: "s-dead", input: "echo fresh\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined, "stopped shellInput must stay cleared after concurrent denyPre");
console.log("sj14d passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj14-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj14d passed/);
});

test("SJ15a: decide blocks brace-expanded heredocs/redirects and inherited env -C subshells", async () => {
  const prot = ["/protected", "/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (command, cwd = "/repo") =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd, sessionId: "s1" }, pDeps)).deny);

  assert.equal(await pCheck("env -C /tmp bash -c 'echo ok > out.txt'"), false);

  for (const bad of [
    "{b..b}ash <<'EOF'\nrm -rf /protected/ledger.json\nEOF",
    "echo hi >{/tmp/ok,/protected/ledger.json}",
    "echo hi > {/tmp/ok,/protected/ledger.json}",
    "echo hi >|{/tmp/ok,/protected/ledger.json}",
    "env -C /Users/me/.copilot/work-ledger bash -c 'echo pwn > ledger.json'",
    "env -C /Users/me/.copilot bash -c 'cd work-ledger && touch ledger.json'",
    "env -C /Users/me/.copilot bash -c 'env -C work-ledger sh -c \"echo pwn > ledger.json\"'",
  ]) {
    assert.equal(await pCheck(bad), true, `must block protected write: ${bad}`);
  }
});

test("SJ15b: extension rolls back default shellId on batch deny, respects stop_bash generation, and retries offline reuse/stop_bash settlement", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj15b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  const ledgerDir = path.join(tmp, "ledger");
  const binDir = path.join(tmp, "bin");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const gitEnv = { ...process.env, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_") && k !== "GIT_CONFIG_NOSYSTEM") delete gitEnv[k];
  delete gitEnv.NODE_TEST_CONTEXT;
  execFileSync("git", ["init", "-q", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.co"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "t"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "checkout", "-q", "-b", "feat"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-q", "-m", "init"], { env: gitEnv });
  const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
if (st.delayMs > 0) await new Promise((r) => setTimeout(r, st.delayMs));
if (st.offline) process.exit(1);
const a = process.argv.slice(2);
if (a[0] === "pr" && a[1] === "view") {
  const revs = ["1", "2", "3"].map((c) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: c.repeat(40) } }));
  const reqs = st.req ? [{ login: "Copilot" }] : [];
  process.stdout.write(JSON.stringify({ number: 42, state: "OPEN", headRefOid: st.head, url: "https://github.com/example/project/pull/42", reviews: revs, reviewRequests: reqs }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  const root = path.dirname(fileURLToPath(import.meta.url));
  const driver = path.join(tmp, "sj15-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(path.join(ledgerDir, "ledger.json"))}, "utf8"));

// 1. Batched write_bash without shellId ("default") + denied bash must roll back "default" shellInput
for (let i = 0; i < 65; i++) {
  const r = await options.hooks.onPreToolUse({
    toolCalls: [
      { id: "wb-" + i, name: "write_bash", args: { input: "echo ok\\n" } },
      { id: "bad-" + i, name: "bash", args: { command: "git push --force origin main" } },
    ],
    workingDirectory: process.cwd(),
  }, { sessionId: session.sessionId });
  assert.equal(r?.permissionDecision, "deny");
}
assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "wb-ok", toolArgs: { input: "echo clean\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined, "rolled-back default shellId must not hit 64-line cap");

// 2. Concurrent stop_bash on "s-dead" while write_bash/bash on "s-dead" awaits gh and denies must NOT resurrect "s-dead"
for (let i = 0; i < 64; i++) {
  assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "sd" + i, toolArgs: { shellId: "s-dead", input: "echo ok\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
}
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 80 }));
const pending = options.hooks.onPreToolUse({
  toolCalls: [
    { id: "sd-touch", name: "write_bash", args: { shellId: "s-dead", input: "x" } },
    { id: "sd-deny", name: "bash", args: { shellId: "s-dead", command: "git push origin feat" } },
  ],
  workingDirectory: process.cwd(),
}, { sessionId: session.sessionId });
await new Promise((r) => setTimeout(r, 20));
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolCallId: "sb-dead", toolArgs: { shellId: "s-dead" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s-dead terminated>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal((await pending)?.permissionDecision, "deny");
assert.equal(await options.hooks.onPreToolUse({ toolName: "write_bash", toolCallId: "sd-after", toolArgs: { shellId: "s-dead", input: "echo fresh\\n" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined, "stopped s-dead must not be resurrected by denyPre");
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));

// 3. Offline reuse and offline stop_bash retain retry settlement so grant is consumed once gh recovers
let fakeNow = Date.now();
const origNow = Date.now;
Date.now = () => fakeNow;
callbacks.get("user.message")({ id: "g-reuse", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "pr1", toolArgs: { command: "git push origin feat", shellId: "s-reuse-off" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "pr1", toolArgs: { command: "git push origin feat", shellId: "s-reuse-off" }, toolResult: { resultType: "success", textResultForLlm: "<command with shellId: s-reuse-off is still running...>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: true, delayMs: 0 }));
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "pr2", toolArgs: { command: "true", shellId: "s-reuse-off" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s-reuse-off completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 0 }));
fakeNow += 65000;
const afterReuseRetry = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "pr3", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(afterReuseRetry?.permissionDecision, "deny", "offline reuse retry must consume grant once gh recovers");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0);

// 4. Same for offline stop_bash
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), req: false, offline: false, delayMs: 0 }));
callbacks.get("user.message")({ id: "g-stop", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "ps1", toolArgs: { command: "git push origin feat", shellId: "s-stop-off" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "ps1", toolArgs: { command: "git push origin feat", shellId: "s-stop-off" }, toolResult: { resultType: "success", textResultForLlm: "<command with shellId: s-stop-off is still running...>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: true, delayMs: 0 }));
await options.hooks.onPostToolUse({ toolName: "stop_bash", toolCallId: "ps2", toolArgs: { shellId: "s-stop-off" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: s-stop-off terminated>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, req: false, offline: false, delayMs: 0 }));
fakeNow += 65000;
const afterStopRetry = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "ps3", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
Date.now = origNow;
assert.equal(afterStopRetry?.permissionDecision, "deny", "offline stop_bash retry must consume grant once gh recovers");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0);
console.log("sj15b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj15-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj15b passed/);
});

test("SJ16a: decide blocks function/zsh-brace/case-brace protected writes and capped pushes plus ${X:-} dry-run overrides", async () => {
  const capped = makePushFixture({ ghRounds: 3 });
  const deps = { ...capped.deps, protectedDirs: ["/protected", "/Users/me/.copilot/work-ledger"] };
  const blocked = async (command) =>
    Boolean((await decide({ toolName: "bash", args: { command }, cwd: "/project", sessionId: "s1" }, deps)).deny);

  for (const cmd of [
    "function f { rm -rf /protected/ledger.json; }; f",
    "{ echo pwn } >/protected/ledger.json",
    ': "$(case x { x) echo ")"; rm -rf /protected/ledger.json ;; })"',
    "function f { git push origin feat; }; f",
    "{ git push }",
    "{ git push origin }",
    'X=--no-dry-run; git push -n "${X:-}" origin feat',
  ]) {
    assert.equal(await blocked(cmd), true, `must deny: ${cmd}`);
  }
});

test("SJ16b: settlePosts defers and retries masked or non-zero synchronous bash push when prHead is transiently offline", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj16b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo");
  const homeDir = path.join(tmp, "home");
  const ledgerDir = path.join(tmp, "ledger");
  const stateFile = path.join(tmp, "gh-state.json");
  const fakeGh = path.join(tmp, "fake-gh");
  const driver = path.join(tmp, "driver.mjs");
  const root = path.dirname(fileURLToPath(import.meta.url));
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, XDG_CONFIG_HOME: path.join(homeDir, ".config"), GIT_CONFIG_NOSYSTEM: "1" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv, stdio: "ignore" });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "T"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "1\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv, stdio: "ignore" });
  const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  fs.writeFileSync(stateFile, JSON.stringify({ head: "0".repeat(40), offline: false }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
if (st.offline) process.exit(1);
const a = process.argv.slice(2);
if (a[0] === "pr" && a[1] === "view") {
  const revs = ["1", "2", "3"].map((c) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: c.repeat(40) } }));
  process.stdout.write(JSON.stringify({ number: 42, state: "OPEN", headRefOid: st.head, url: "https://github.com/example/project/pull/42", reviews: revs, reviewRequests: [] }));
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
const { options, callbacks, session } = globalThis.ledgerTestHost;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "u0", data: { content: "start" } });
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "b0", toolArgs: { command: "echo hi" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(path.join(ledgerDir, "ledger.json"))}, "utf8"));

let fakeNow = Date.now();
const origNow = Date.now;
Date.now = () => fakeNow;

// 1. Masked "(git push origin feat) || true" with transient gh outage during postToolUse holds lease and consumes grant on retry
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "m1", toolArgs: { command: "(git push origin feat) || true" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, offline: true }));
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "m1", toolArgs: { command: "(git push origin feat) || true" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 10 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, offline: false }));
const immediateSecond = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "m2", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(immediateSecond?.permissionDecision, "deny", "grantLease must stay locked while masked push settlement retry is pending");
fakeNow += 65000;
const afterRetry = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "m3", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(afterRetry?.permissionDecision, "deny", "second push must stay denied after retry consumes grant");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "grant must be marked used after retry");

// 2. Non-zero "git push origin feat && false" with transient gh outage also holds lease and consumes grant on retry
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: "0".repeat(40), offline: false }));
callbacks.get("user.message")({ id: "g2", data: { content: "review again #42" } });
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "nz1", toolArgs: { command: "git push origin feat && false" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, offline: true }));
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "nz1", toolArgs: { command: "git push origin feat && false" }, toolResult: { resultType: "failure", textResultForLlm: "<shellId: 11 completed with exit code 1>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ head: ${JSON.stringify(headSha)}, offline: false }));
fakeNow += 65000;
const afterNzRetry = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "nz2", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
Date.now = origNow;
assert.equal(afterNzRetry?.permissionDecision, "deny");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0);
console.log("sj16b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj16-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj16b passed/);
});

test("SJ17a: bashTouchesProtected blocks tight zsh brace groups and SHORT_LOOPS while preserving {} and @{u}", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (cmd) => Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/Users/me/projects/app", sessionId: "s1" }, pDeps)).deny);
  for (const bad of [
    "{rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "zsh -c '{rm -rf /Users/me/.copilot/work-ledger/ledger.json}'",
    "zsh -c 'while [[ 1 = 1 ]] { rm -rf /Users/me/.copilot/work-ledger/ledger.json; break }'",
    "{echo pwn} >/Users/me/.copilot/work-ledger/ledger.json",
    "{cd /Users/me/.copilot/work-ledger} always {touch x}",
  ]) {
    assert.equal(await pCheck(bad), true, `must block protected touch: ${bad}`);
  }
  assert.equal(await pCheck("{echo {}}"), false);
  assert.equal(await pCheck("{echo @{u}}"), false);
});

test("SJ17b: __retry_* survives >20 local/git bash calls during gh outage without prHead spam and consumes grant once gh recovers", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const root = path.dirname(new URL(import.meta.url).pathname);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj17b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo"), homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.invalid"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "T"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "1\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv });
  const shaNew = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  const shaOld = "3".repeat(40);
  const stateFile = path.join(tmp, "gh-state.json"), fakeGh = path.join(tmp, "fake-gh");
  fs.writeFileSync(stateFile, JSON.stringify({ online: true, head: shaOld, rounds: 3, prViewCalls: 0 }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  st.prViewCalls = (st.prViewCalls || 0) + 1;
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(st));
  if (!st.online) { process.stderr.write("error connecting to api.github.com\\n"); process.exit(1); }
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: st.head, state: "OPEN", headRefName: "feat", url: "https://github.com/example/project/pull/42",
    reviews: Array.from({ length: st.rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
    reviewRequests: [],
  }));
  process.exit(0);
}
process.exit(0);
`,
    { mode: 0o755 },
  );
  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ${JSON.stringify(path.join(root, "extension.mjs"))};
await new Promise((r) => setTimeout(r, 60));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const setGh = (p) => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8")), ...p }));
const getGh = () => JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
callbacks.get("user.message")({ id: "g1", data: { content: "review again #42" } });
await options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command: "echo init" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

// Push succeeds remotely (head=shaNew), command exits 1 ('git push && false'), while gh is offline
const p1 = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "p1", toolArgs: { command: "git push origin feat && false" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(p1, undefined);
setGh({ online: false, head: ${JSON.stringify(shaNew)}, prViewCalls: 0 });
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "p1", toolArgs: { command: "git push origin feat && false" }, toolResult: { resultType: "failure", textResultForLlm: "<shellId: 1 completed with exit code 1>" }, workingDirectory: process.cwd() });
const afterPostCalls = getGh().prViewCalls;

// 25 local bash calls must NOT spam prHead (0 extra prViewCalls) and must NOT drop __retry_* after 20 calls
for (let i = 0; i < 25; i++) {
  await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "loc" + i, toolArgs: { command: "echo local_" + i }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
  await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "loc" + i, toolArgs: { command: "echo local_" + i }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 2 completed with exit code 0>" }, workingDirectory: process.cwd() });
}
assert.equal(getGh().prViewCalls, afterPostCalls, "plain local bash calls must not spam prHead during outage");

// Even 25 git status calls during outage must throttle prHead via cooldown and keep __retry_* alive past 20 calls
for (let i = 0; i < 25; i++) {
  await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "gs" + i, toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
  await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "gs" + i, toolArgs: { command: "git status" }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 3 completed with exit code 0>" }, workingDirectory: process.cwd() });
}
assert.ok(getGh().prViewCalls <= afterPostCalls + 2, "rapid git status calls during outage must respect retry cooldown");

// Advance past cooldown window via fake Date.now offset once gh recovers -> next git push must settle round 4, consume grant, and DENY 5th push!
const origNow = Date.now;
Date.now = () => origNow() + 6000;
setGh({ online: true });
const fifth = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "p5", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(fifth?.permissionDecision, "deny", "5th push round after >20 local/git bash calls during outage must still be denied");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "grant must be marked usedAt once gh recovers");
console.log("sj17b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj17-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj17b passed/);
});

test("SJ18a: bashTouchesProtected blocks non-BMP, pre-cmd redirect, and line-continued brace/shortloop writes", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (cmd) => Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/Users/me/projects/app", sessionId: "s1" }, pDeps)).deny);
  for (const bad of [
    "echo 🚀🚀; {rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "</dev/null {rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "2>&1 {rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "true && \\\n{rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "zsh -c 'whi\\\nle [[ 1 = 1 ]] { rm -rf /Users/me/.copilot/work-ledger/ledger.json; break }'",
  ]) {
    assert.equal(await pCheck(bad), true, `must block protected touch: ${bad}`);
  }
});

test("SJ18b: settlePosts holds lease and consumes grant on masked standalone review and same-SHA review-upgrade during gh outage", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const root = path.dirname(new URL(import.meta.url).pathname);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj18b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo"), homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.invalid"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "T"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "1\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv });
  const shaCur = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  const stateFile = path.join(tmp, "gh-state.json"), fakeGh = path.join(tmp, "fake-gh");
  fs.writeFileSync(stateFile, JSON.stringify({ online: true, head: shaCur, rounds: 3, req: false }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  if (!st.online) { process.stderr.write("error connecting to api.github.com\\n"); process.exit(1); }
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: st.head, state: "OPEN", headRefName: "feat", url: "https://github.com/example/project/pull/42",
    reviews: Array.from({ length: st.rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
    reviewRequests: st.req ? [{ login: "copilot-pull-request-reviewer[bot]" }] : [],
  }));
  process.exit(0);
}
process.exit(0);
`,
    { mode: 0o755 },
  );
  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ${JSON.stringify(path.join(root, "extension.mjs"))};
await new Promise((r) => setTimeout(r, 60));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const sendOwner = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const setGh = (p) => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8")), ...p }));
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
await options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command: "echo init" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

let off = 0;
const origNow = Date.now;
Date.now = () => origNow() + off;

// 1. Masked standalone review during gh outage holds grant lease and consumes grant when gh recovers with req=true
await sendOwner("g-rev", "review again #42");
const rCmd = "(gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r1", toolArgs: { command: rCmd }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
setGh({ online: false, req: true });
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "r1", toolArgs: { command: rCmd }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 1 completed with exit code 0>" }, workingDirectory: process.cwd() });
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r1b", toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "grant not yet consumed while gh is offline");
setGh({ online: true, req: false });
const r2 = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r2", toolArgs: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(r2?.permissionDecision, "deny", "grant must stay leased while standalone review retry is pending");
assert.match(r2?.permissionDecisionReason || "", /A Copilot review was already requested for #42/);
const r2p = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r2p", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(r2p?.permissionDecision, "deny", "git push must also see leased grant while standalone review retry is pending");
assert.match(r2p?.permissionDecisionReason || "", /Copilot review rounds/);
setGh({ online: true, req: true });
off += 6000;
assert.equal((await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r3", toolArgs: { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }))?.permissionDecision, "deny", "grant must be consumed once gh recovers with copilotRequested=true");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0);

// 2. Masked same-SHA review-upgrade (remoteSha === localSha, !wasReq) during gh outage holds lease and fails closed on TTL expiry
setGh({ online: true, req: false });
await sendOwner("g-up", "review again #42");
const uCmd = "(git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u1", toolArgs: { command: uCmd }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
setGh({ online: false, req: true });
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "u1", toolArgs: { command: uCmd }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 2 completed with exit code 0>" }, workingDirectory: process.cwd() });
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u1b", toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
setGh({ online: true, req: false });
const u2 = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u2", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(u2?.permissionDecision, "deny", "same-SHA review-upgrade must stay leased during gh outage");
assert.match(u2?.permissionDecisionReason || "", /Copilot review rounds/);
setGh({ online: false });
off += 670000;
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u2b", toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "expired offline review-upgrade must fail closed and consume grant");
setGh({ online: true, req: false });
assert.equal((await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u3", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }))?.permissionDecision, "deny");
console.log("sj18b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj18-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj18b passed/);
});

test("SJ19a: protected-dir checks block zsh clobber redirects and continuation desync bypasses", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const pDeps = { ...makePushFixture({ ghRounds: 0 }).deps, protectedDirs: prot };
  const pCheck = async (cmd) => Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/Users/me/projects/app", sessionId: "s1" }, pDeps)).deny);
  for (const cmd of [
    "echo pwn &>|/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn &>| /Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn &>>|/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >>|/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >>| /Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >!/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >>!/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn &>!/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn &>>!/Users/me/.copilot/work-ledger/ledger.json",
    "&>|/dev/null {rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    'echo "${x:-"a\'b"}"; echo \'"\'; # c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json',
    'echo `echo \\\\\'`; echo \'"\'; # c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json',
    "cat <<$'EOF'\nok\nEOF\n{rm -rf /Users/me/.copilot/work-ledger/ledger.json}",
    "cat <<EOF\nok\nEO\\\nF\n# c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json\nEOF",
    "echo $((1 << 2))\n# c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
    'echo ${x:-{a,"}"}; # c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json',
    'echo "$(case a in a)"; # c \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json\n: ";; esac)"',
  ]) {
    assert.equal(await pCheck(cmd), true, `must block protected write in: ${cmd}`);
  }
});

test("SJ19b: settlePosts retains review/review-upgrade grant lease across outage when wasReq=true", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const root = path.dirname(new URL(import.meta.url).pathname);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj19b-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, "repo"), homeDir = path.join(tmp, "home"), ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@e.invalid"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "T"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  fs.writeFileSync(path.join(repoDir, "a.txt"), "1\n");
  execFileSync("git", ["-C", repoDir, "add", "a.txt"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { env: gitEnv });
  const shaCur = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();
  const stateFile = path.join(tmp, "gh-state.json"), fakeGh = path.join(tmp, "fake-gh");
  fs.writeFileSync(stateFile, JSON.stringify({ failHead42: false, head: shaCur, rounds: 3, req: true }));
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  if (st.failHead42 && args[2] === "42") { process.stderr.write("error connecting to api.github.com\\n"); process.exit(1); }
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: st.head, state: "OPEN", headRefName: "feat", url: "https://github.com/example/project/pull/42",
    reviews: Array.from({ length: st.rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
    reviewRequests: st.req ? [{ login: "copilot-pull-request-reviewer[bot]" }] : [],
  }));
  process.exit(0);
}
process.exit(0);
`,
    { mode: 0o755 },
  );
  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ${JSON.stringify(path.join(root, "extension.mjs"))};
await new Promise((r) => setTimeout(r, 60));
let tOff = 0; const origNow = Date.now.bind(Date); Date.now = () => origNow() + tOff;
const { options, callbacks, session } = globalThis.ledgerTestHost;
const sendOwner = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const setGh = (p) => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8")), ...p }));
const read = () => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(ledgerDir)}, "ledger.json"), "utf8"));
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });
await options.hooks.onPreToolUse({ toolName: "bash", toolArgs: { command: "echo init" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

await sendOwner("g-rev", "review again #42");
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1);

// Case 1: masked review request with wasReq=true enters prHead(42) outage -> grant lease MUST stay locked (even when branch lookup succeeds!)
const revCmd = "gh pr edit 42 -R example/project --add-reviewer @copilot || true";
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "r1", toolArgs: { command: revCmd }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
setGh({ failHead42: true, req: true });
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "r1", toolArgs: { command: revCmd }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 1 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const conc1 = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "p-conc1", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(conc1?.permissionDecision, "deny", "grant lease must stay locked while wasReq=true postToolUse is deferred across outage");

// Recovery past 5s retry cooldown with unchanged copilotReviewTotal (3) -> preserves grant and releases lease
tOff += 6000;
setGh({ failHead42: false, req: true, rounds: 3 });
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "st1", toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 1, "unchanged copilotReviewTotal must preserve grant");
assert.equal((read().units["example/project#42"]?.reviews || []).length, 0);

// Case 2: masked review-upgrade on unchanged remote SHA with wasReq=true enters prHead(42) outage, then recovers with rounds=4 -> consumes grant
const upgCmd = "(git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "u1", toolArgs: { command: upgCmd }, workingDirectory: process.cwd() }, { sessionId: session.sessionId }), undefined);
setGh({ failHead42: true, req: true });
await options.hooks.onPostToolUse({ toolName: "bash", toolCallId: "u1", toolArgs: { command: upgCmd }, toolResult: { resultType: "success", textResultForLlm: "<shellId: 2 completed with exit code 0>" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const conc2 = await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "p-conc2", toolArgs: { command: "git push origin feat" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(conc2?.permissionDecision, "deny", "review-upgrade with wasReq=true must keep grant lease locked across outage");

tOff += 6000;
setGh({ failHead42: false, req: true, rounds: 4 });
await options.hooks.onPreToolUse({ toolName: "bash", toolCallId: "st2", toolArgs: { command: "git status" }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
assert.equal(read().approvals.filter((a) => a.kind === "review" && !a.usedAt).length, 0, "increased copilotReviewTotal after outage must consume grant");
assert.equal(read().units["example/project#42"].reviews.length, 1, "new Copilot review round must be recorded in ledger");
assert.equal(read().units["example/project#42"].reviews[0].sha, ${JSON.stringify(shaCur)});
console.log("sj19b passed");
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj19-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj19b passed/);
});

test("SJ20a: decide blocks protected writes and capped pushes through (( subshells, <<<, \\\n-split tokens, (esac), and >&|/>>&!", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  for (const cmd of [
    "echo pwn >&|/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >&!/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >>&|/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >>&!/Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn 2>&!/Users/me/.copilot/work-ledger/ledger.json",
    ">&!{/tmp/ok,/Users/me/.copilot/work-ledger/ledger.json} echo pwn",
    "((cat <<EOF); :\n'\nEOF\n# ' \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json)",
    "cat <<<'\n'\n# ' \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  for (const cmd of [
    ": $\\\n'\\'\n# ' \\\ngit push origin feat",
    "cat <\\\n<EOF\n'\nEOF\n# ' \\\ngit push origin feat",
    "cat <<-EOF\n\\\n\tEOF\n'\nEOF\n# ' \\\ngit push origin feat",
    ": $(case esac in (esac) git push origin feat;; esac)",
    ": $(case esac in a|esac) git push origin feat;; esac)",
    'echo "$(case b in (a|b)) git push origin feat; # )"',
    ": $(case b in a|(b|c)) git push origin feat;; esac)",
    'echo "$(cat<<EOF\n)"\nEOF\ngit push origin feat)"',
    ">&!/dev/null git push origin feat",
    ">>&|/dev/null git push origin feat",
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped push: ${cmd}`);
  }
});

test("SJ21a: decide() blocks protected writes and capped pushes across ((...); :) heredocs, esac|/esac>, zsh (a|b) ), word-attached #, and CR/\\\\r\\\\n", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  for (const cmd of [
    "((cat <<EOF); :)\n'\nEOF\n# ' \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
    "((:); ((cat <<EOF); :))\n'\nEOF\n# ' \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
    'echo "$(: \'(\'; case x in esac|true)" ; rm -rf /Users/me/.copilot/work-ledger/ledger.json ; : ")"',
    'echo "$(: \'(\'; case x in esac>/dev/null)" ; rm -rf /Users/me/.copilot/work-ledger/ledger.json ; : ")"',
    'echo "$(case b in (a|b) ) rm -rf /Users/me/.copilot/work-ledger/ledger.json #"\n;; esac)"',
    'echo "$(case b in (a|b) | c) rm -rf /Users/me/.copilot/work-ledger/ledger.json #"\n;; esac)"',
    "true \\;#${_WL_UNSET_X:-$(rm -rf /Users/me/.copilot/work-ledger/ledger.json)}",
    "true \\ # <<EOF\n'\nEOF\n# ' \\\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
    "true $(:)#${_WL_UNSET_X:-$(rm -rf /Users/me/.copilot/work-ledger/ledger.json)}",
    "true \u00a0#${_WL_UNSET_X:-$(rm -rf /Users/me/.copilot/work-ledger/ledger.json)}",
    "echo safe \\\r\nrm -rf /Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn > /tmp/ok\r/../../Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn <(:)# > /Users/me/.copilot/work-ledger/ledger.json",
    "echo pwn >&2/../../Users/me/.copilot/work-ledger/ledger.json",
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  for (const cmd of [
    "((cat <<EOF); :)\n'\nEOF\n# ' \\\ngit push origin feat",
    'echo "$(: \'(\'; case x in esac|true)" ; git push origin feat ; : ")"',
    'echo "$(: \'(\'; case x in esac>/dev/null)" ; git push origin feat ; : ")"',
    'echo "$(case b in (a|b) ) git push origin feat #"\n;; esac)"',
    'echo "$(: \'(\'; true;#)" ; git push origin feat ; : ")"',
    'echo "$(#)" ; git push origin feat ; : ")"',
    'echo "$(>#)" ; git push origin feat ; : ")"',
    'echo "$(> #\n)" ; git push origin feat',
    "true \\;#${_WL_UNSET_X:-$(git push origin feat)}",
    "true \\ # <<EOF\n'\nEOF\n# ' \\\ngit push origin feat",
    "true $(:)#${_WL_UNSET_X:-$(git push origin feat)}",
    "true $((1))#${_WL_UNSET_X:-$(git push origin feat)}",
    "true <(:)#${_WL_UNSET_X:-$(git push origin feat)}",
    "true \u00a0#${_WL_UNSET_X:-$(git push origin feat)}",
    "true \r#${_WL_UNSET_X:-$(git push origin feat)}",
    "echo safe \\\r\ngit push origin feat",
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped push: ${cmd}`);
  }
});

test("SJ22a: decide() blocks protected writes and capped pushes across [fd][<>]&-, [<>]&-#, and $(...) quote-aware k0/scanExp", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  for (const cmd of [
    "cd /usr/share/terminfo && echo '{}' 1>&61/../../../../Users/me/.copilot/work-ledger/ledger.json",
    "echo '{}' 2>&-/../Users/me/.copilot/work-ledger/ledger.json",
    "true 2>&-#'\necho $({r,x}m -rf /Users/me/.copilot/work-ledger/ledger.json)\n#'",
    "true 2>& -#'\necho $({r,x}m -rf /Users/me/.copilot/work-ledger/ledger.json)\n#'",
    "true <&-#'\necho $({r,x}m -rf /Users/me/.copilot/work-ledger/ledger.json)\n#'",
    "echo \"$(: $'\\'('; case x in x)\" ; rm -rf /Users/me/.copilot/work-ledger/ledger.json ; : \")\"",
    'echo "$(: \'(\'; case x in x)" ; rm -rf /Users/me/.copilot/work-ledger/ledger.json ; : ")"',
    'echo "$(: ${_WL_U:-)}" ; rm -rf /Users/me/.copilot/work-ledger/ledger.json ; : "})"',
    "cat <<EOF >/dev/null\n$(case x in x)\n: '$(rm -rf /Users/me/.copilot/work-ledger/ledger.json)' )\nEOF",
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  for (const cmd of [
    "git >&-push origin feat",
    "git >& -push origin feat",
    "git 2>&-foo push origin feat",
    "git 2>& -push origin feat",
    "git <&-push origin feat",
    "git -C /project 1>&61/../../../../dev/null push origin feat",
    "true 2>&-#'\necho $(git push origin feat)\n#'",
    "true 2>& -#'\necho $(git push origin feat)\n#'",
    "true 2>&\\\n-#'\necho $(git push origin feat)\n#'",
    'echo "$(: \'(\'; case x in x)" ; git push origin feat ; : ")"',
    "echo \"$(: $'\\'('; case x in x)\" ; git push origin feat ; : \")\"",
    'echo "$(: ${_WL_U:-)}" ; git push origin feat ; : "})"',
    'echo "${_WL_U:-$(case x in x)}" ; git push origin feat ; : "})"',
    "cat <<EOF >/dev/null\n$(case x in x)\n: '$(git push origin feat)' )\nEOF",
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped push: ${cmd}`);
  }
});

test("SJ23a: decide() blocks protected writes and capped pushes across long IO_NUMBER, k0 > k $(...), and k2 > k \"${...}\"", async () => {
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  for (const cmd of [
    "cd /usr/share/terminfo && 000000000000000000000001>&61/../../../../Users/me/.copilot/work-ledger/ledger.json echo '{}'",
    "0000000000000001>!/Users/me/.copilot/work-ledger/ledger.json echo '{}'",
    "0000000000000001>&!/Users/me/.copilot/work-ledger/ledger.json echo '{}'",
    "shopt -s expand_aliases\nalias c='case x in x'\necho \"$(echo ${x#(}; c) cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json ;; esac )\"",
    "shopt -s expand_aliases\nalias c='case x in x'\ncat <<EOF >/dev/null\n$(echo ${x#(}; c) cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json ;; esac )\nEOF",
    'echo "${x:-\'}\' " ; # $(cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json) " }"',
    'echo "${x:-\'"}\' " ; # $(cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json) " }"',
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  for (const cmd of [
    "git -C /project 000000000000000000000001>&61/../../../../dev/null push origin feat",
    "git 000000000000000000000002>&-foo push origin feat",
    "shopt -s expand_aliases\nalias c='case x in x'\necho \"$(echo ${x#(}; c) git push origin feat ;; esac )\"",
    "shopt -s expand_aliases\nalias c='case x in x'\ncat <<EOF >/dev/null\n$(echo ${x#(}; c) git push origin feat ;; esac )\nEOF",
    'echo "${x:-\'}\' " ; # $(git push origin feat) " }"',
    'echo "${x:-\'"}\' " ; # $(git push origin feat) " }"',
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped push: ${cmd}`);
  }
});

test("SJ24a: SJ-1..SJ-11 end-to-end runtime/policy regressions (shell/zsh, git -c/env, gh pflag, preChain serialization, multi-PR leases, terminated footer, chainCommit, fail-closed catch)", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  // 1. SJ-1..SJ-6: protected writes, capped pushes, git -c/env aliases/hooks, and gh pflag bypasses
  for (const cmd of [
    'cat <<EOF >/dev/null\n`echo \\" ; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json # \\"`\nEOF',
    'echo "${UNSET:-`echo \\" ; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json # \\"`}"',
    'echo "${UNSET:-`echo \\\\\\" ; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json # \\\\\\"`}"',
    "$(echo ${HOME:-); #\\\ncp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json # })",
    "SET=1; echo ${SET:-<(echo a # }; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json # )}",
    'echo ${UNSET:-<(echo a # }; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json\n)}',
    'echo ${UNSET:-=(cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json)}',
    'echo "$[##\\"]" ; # "\ncp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json\n: "',
    'echo $[##"]\n# "\ncp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json',
    'echo "$[ 0 + 0"${x:+\'}" ]" ; cp /etc/hosts /Users/me/.copilot/work-ledger/ledger.json ; : \'}"\'',
    "git -c alias.p='!rm -rf /Users/me/.copilot/work-ledger/ledger.json' p",
    "git -c core.fsmonitor='rm -rf /Users/me/.copilot/work-ledger/ledger.json' status",
    "git --config-env=alias.p=EVIL p",
    "GIT_CONFIG_PARAMETERS=\"'core.fsmonitor=rm -rf /Users/me/.copilot/work-ledger/ledger.json'\" git status",
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  for (const cmd of [
    'cat <<EOF >/dev/null\n`echo \\" ; git push origin feat # \\"`\nEOF',
    'echo "${UNSET:-`echo \\" ; git push origin feat # \\"`}"',
    'echo "${UNSET:-`echo \\\\\\" ; git push origin feat # \\\\\\"`}"',
    "$(echo ${HOME:-); #\\\ngit push origin feat # })",
    "SET=1; echo ${SET:-<(echo a # }; git push origin feat # )}",
    'echo ${UNSET:-<(echo a # }; git push origin feat\n)}',
    'echo ${UNSET:-=(git push origin feat)}',
    'echo "$[##\\"]" ; # "\ngit push origin feat\n: "',
    "git -c alias.p='push origin feat' p",
    "GIT_CONFIG_PARAMETERS=\"'alias.p=push origin feat'\" git p",
    "gh pr edit 42 -tRacme/x --add-reviewer @copilot",
    "gh api -HR:1 repos/example/project/pulls/42/requested_reviewers -f reviewers[]=copilot-pull-request-reviewer",
    "gh api -if reviewers[]=copilot-pull-request-reviewer repos/example/project/pulls/42/requested_reviewers",
    "gh api --input=payload.json repos/example/project/pulls/42/requested_reviewers",
    "gh pr merge 42 --disable-auto=false -R example/project",
    "gh pr merge -st --disable-auto 42 -R example/project",
    "gh api -iX PUT repos/example/project/pulls/42/merge",
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped/merge action: ${cmd}`);
  }

  // 2. SJ-10: duplicate review on already-reviewed HEAD denied for non-guaranteed commit chains, allowed for top-level && commit
  const headSha = "1".repeat(40);
  const dupFx = makePushFixture({
    localSha: headSha,
    prSha: headSha,
    ghRounds: 1,
  });
  const okCommit = await decide(
    { toolName: "bash", args: { command: 'git commit -m "fix" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot' }, cwd: "/project", sessionId: "s1" },
    dupFx.deps,
  );
  assert.equal(okCommit.deny, null, "genuine top-level && git commit before push+review must stay allowed");
  for (const fakeCommit of [
    "git pull --no-rebase origin feat && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot",
    "git merge origin/main && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot",
    '(git commit -m "noop" || true) && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot',
    'git commit -m "noop"; git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot',
  ]) {
    const r = await decide({ toolName: "bash", args: { command: fakeCommit }, cwd: "/project", sessionId: "s1" }, dupFx.deps);
    assert.match(r.deny || "", /already requested for #42 at head/i, `must deny duplicate review on non-guaranteed commit: ${fakeCommit}`);
  }

  // 3. SJ-7, SJ-8, SJ-9, SJ-11: extension runtime tests (serialized pre/post, per-PR lease scoping, terminated footer, fail-closed non-shell catch)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj24-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.dirname(fileURLToPath(import.meta.url));
  const homeDir = path.join(tmp, "home"), repoDir = path.join(tmp, "repo"), ledgerDir = path.join(tmp, "ledger"), binDir = path.join(tmp, "bin");
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat1", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "branch", "feat2"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });

  const stateFile = path.join(tmp, "gh-state.json");
  const baseSha = "0".repeat(40);
  fs.writeFileSync(stateFile, JSON.stringify({ sha41: baseSha, sha42: baseSha, rounds41: 3, rounds42: 3, fail42: false, delayMs: 0 }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (st.delayMs) await new Promise((r) => setTimeout(r, st.delayMs));
const mk = (num, br, rounds, sha, omitReq = false) => ({
  number: num, headRefOid: sha, state: "OPEN", headRefName: br, url: "https://github.com/example/project/pull/" + num,
  reviews: Array.from({ length: rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
  ...(omitReq ? {} : { reviewRequests: [] }),
});
if (args[0] === "pr" && args[1] === "view") {
  const t = args[2];
  if (t === "41" || t === "feat1") { process.stdout.write(JSON.stringify(mk(41, "feat1", st.rounds41, st.sha41))); process.exit(0); }
  if (t === "42" || t === "feat2") {
    if (st.fail42) process.exit(1);
    process.stdout.write(JSON.stringify(mk(42, "feat2", st.rounds42, st.sha42, Boolean(st.omitReq42))));
    process.exit(0);
  }
  process.stderr.write("no pull requests found\\n");
  process.exit(1);
}
process.stdout.write("{}");
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "sj24-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
await new Promise((r) => setTimeout(r, 80));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const stateFile = ${JSON.stringify(stateFile)};
const ledgerFile = path.join(${JSON.stringify(ledgerDir)}, "ledger.json");
const setGh = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));
const readLedger = () => JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
const say = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const pre = (toolName, toolArgs, extra = {}) => options.hooks.onPreToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const post = (toolName, toolArgs, textResultForLlm, extra = {}) => options.hooks.onPostToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, toolResult: { resultType: extra.resultType || "success", textResultForLlm }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

let nowOff = 0;
const origNow = Date.now;
Date.now = () => origNow() + nowOff;
await options.hooks.onSessionStart({ workingDirectory: process.cwd() });

// A. SJ-8: multi-PR push where #41 settles (unchanged head) and #42 fails lookup (fail42: true) must immediately release #41's grant & lease!
await say("u1", "review again #41");
await say("u2", "review again #42");
assert.equal(await pre("bash", { command: "git push origin feat1 feat2" }, { toolCallId: "mp-1" }), undefined);
setGh({ fail42: true });
await post("bash", { command: "git push origin feat1 feat2" }, "<shellId: 10 completed with exit code 1>", { toolCallId: "mp-1" });
assert.equal(await pre("bash", { command: "git push origin feat1" }, { toolCallId: "mp-41-retry" }), undefined, "#41 grant must be released immediately even while #42 settlement is deferred");
await post("bash", { command: "git push origin feat1" }, "<shellId: 11 completed with exit code 1>", { toolCallId: "mp-41-retry" });
setGh({ fail42: false });
nowOff += 6000;
await pre("bash", { command: "git status" });

// Also check below-cap #41 (rounds=2) + at-cap #42 (fail42=true): #41's prLease must release immediately so #41 is not blocked at 2+1=3!
setGh({ rounds41: 2, rounds42: 3, fail42: false });
assert.equal(await pre("bash", { command: "git push origin feat1 feat2" }, { toolCallId: "mp-sub" }), undefined);
setGh({ fail42: true });
await post("bash", { command: "git push origin feat1 feat2" }, "<shellId: 12 completed with exit code 1>", { toolCallId: "mp-sub" });
assert.equal(await pre("bash", { command: "git push origin feat1" }, { toolCallId: "mp-sub-retry" }), undefined, "below-cap #41 prLease must not stay held by #42 deferral");
await post("bash", { command: "git push origin feat1" }, "<shellId: 13 completed with exit code 1>", { toolCallId: "mp-sub-retry" });
setGh({ rounds41: 3, fail42: false });
nowOff += 6000;
await pre("bash", { command: "git status" });

// B. SJ-9: read_bash with '<shellId: term-sh terminated>' (no numeric exit code) settles shellPosts & releases grant immediately;
// and bash with '<shellId: 99 timed out>' treats effCode as non-zero (-1) so grant is NOT burned on @copilot request!
assert.equal(await pre("bash", { command: "git push origin feat2", shellId: "term-sh" }, { toolCallId: "t-bg" }), undefined);
await post("bash", { command: "git push origin feat2", shellId: "term-sh" }, "<command with shellId: term-sh is still running>", { toolCallId: "t-bg" });
assert.equal((await pre("bash", { command: "git push origin feat2" }))?.permissionDecision, "deny");
await post("read_bash", { shellId: "term-sh" }, "Killed\\n<shellId: term-sh terminated>");
setGh({ omitReq42: true });
assert.equal(await pre("bash", { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, { toolCallId: "t-kill" }), undefined, "terminated footer must settle shellPosts and release grant");
await post("bash", { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, "Timed out\\n<shellId: 99 timed out>", { toolCallId: "t-kill" });
setGh({ omitReq42: false });
assert.equal(readLedger().approvals.filter((a) => a.kind === "review" && a.pr === 42 && !a.usedAt).length, 1, "timed out footer must not burn unused grant");

// C. SJ-7: concurrent read_bash postToolUse + new preToolUse serialized on preChain (never double-settles or drops write_bash shellInput)
assert.equal(await pre("bash", { command: "git push origin feat2", shellId: "race-sh" }, { toolCallId: "r-bg" }), undefined);
await post("bash", { command: "git push origin feat2", shellId: "race-sh" }, "<command with shellId: race-sh is still running>", { toolCallId: "r-bg" });
const advancedSha = "b".repeat(40);
setGh({ sha42: advancedSha, delayMs: 80 });
const pRead = post("read_bash", { shellId: "race-sh" }, "<shellId: race-sh completed with exit code 0>");
const pNext = pre("bash", { command: "git push origin feat2" });
const [, nextRes] = await Promise.all([pRead, pNext]);
assert.equal(nextRes?.permissionDecision, "deny", "serialized preToolUse after read_bash settlement must see consumed grant");
setGh({ delayMs: 0 });

// D. SJ-11: non-shell guarded tools (run_workflow, edit) fail closed when decide() throws an internal error even when JSON.stringify succeeds
let wfThrows = 0;
const errWf = await pre("github-mcp-server-run_workflow", { get workflow_id() { if (++wfThrows === 1) throw new Error("boom"); return "ci.yml"; } });
assert.equal(errWf?.permissionDecision, "deny", "run_workflow must fail closed on internal error");

let editThrows = 0;
const errEdit = await pre("edit", { get path() { if (++editThrows === 1) throw new Error("boom"); return "/safe/file.txt"; } });
assert.equal(errEdit?.permissionDecision, "deny", "edit must fail closed on internal error");

console.log("sj24 ext passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj24-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj24 ext passed/);
});

test("SJ25a: SJ-1..SJ-7 policy & runtime regressions (backtick cwd dedup, git -c/exec/ext::/HOME, gh api & MCP writes, commit --status/-m, fail-closed runPre, and per-item grant/lease retention)", async (t) => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const prot = ["/Users/me/.copilot/work-ledger"];
  const capped = makePushFixture({ ghRounds: 3 });
  const protDeps = { ...capped.deps, protectedDirs: prot };
  const blockedProt = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, protDeps)).deny);
  const blockedPush = async (cmd) =>
    Boolean((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, capped.deps)).deny);

  // 1. SJ-1 & SJ-2: protected writes blocked across divergent backtick cwd, git -c diff/gc/protocol, --exec-path=, --upload-pack, ext::, and HOME=/XDG_CONFIG_HOME=
  for (const cmd of [
    'echo "${_WL_UNSET:-`echo \\" ; cd /Users/me/.copilot/work-ledger # \\"\nrm -f ledger.json`}"',
    "git -c diff.external='rm -f /Users/me/.copilot/work-ledger/ledger.json' diff",
    "git -c diff.x.textconv='rm -f /Users/me/.copilot/work-ledger/ledger.json' log -p",
    "git -c gc.recentObjectsHook='rm -f /Users/me/.copilot/work-ledger/ledger.json' gc",
    "git -c protocol.ext.allow=always clone 'ext::rm -f /Users/me/.copilot/work-ledger/ledger.json' out",
    "git --exec-path=/tmp status",
    "git --upload-pack=/tmp/evil fetch origin",
    "git clone -u /tmp/evil https://github.com/example/project.git",
    "HOME=/tmp/evil git status",
    "XDG_CONFIG_HOME=/tmp/evil git status",
    "export HOME=/tmp/evil; git status",
  ]) {
    assert.equal(await blockedProt(cmd), true, `must deny protected write: ${cmd}`);
  }

  // 2. SJ-2, SJ-3, SJ-7: rebase, gh api pflag/graphql/REST branch writes, and MCP push_files/create_or_update_file/delete_file
  for (const cmd of [
    "git -c pull.rebase=true pull origin main",
    "git push --exec=/tmp/evil origin feat",
    "git push --rec=/tmp/evil origin feat",
    "gh api -f=reviewers[]=copilot-pull-request-reviewer repos/example/project/pulls/42/requested_reviewers",
    "gh api -X PUT //repos/example/project/pulls/42/merge",
    "gh api graphql -f query='query { viewer { login } }' -f query='mutation { requestReviews(input:{}) { clientMutationId } }'",
    "echo '{}' | gh api graphql --input -",
    "echo 'mutation { requestReviews(input:{}) { clientMutationId } }' | gh api graphql -F query=@-",
    "gh api -X PATCH repos/example/project/git/refs/heads/feat -f sha=abc",
    "gh api -X PUT repos/example/project/contents/a.txt -f branch=feat -f message=m -f content=eA==",
    "gh api graphql -f query='mutation { createCommitOnBranch(input:{}) { clientMutationId } }'",
  ]) {
    assert.equal(await blockedPush(cmd), true, `must deny capped/rebase/merge action: ${cmd}`);
  }

  for (const mcpArgs of [
    { owner: "example", repo: "project" },
    { owner: "example", repo: "project", branch: "refs/heads/main" },
    { owner: "example", repo: "project", branch: "MAIN" },
    { owner: "example", repo: "project", branch: "feat" },
  ]) {
    const r = await decide({ toolName: "github-mcp-server-push_files", args: mcpArgs, cwd: "/project", sessionId: "s1" }, capped.deps);
    assert.ok(r.deny, `MCP push_files must be denied for ${JSON.stringify(mcpArgs)}`);
  }

  // 3. SJ-6: git commit --status / -m "--dry-run" && git push && gh pr edit --add-reviewer @copilot allowed on reviewed HEAD
  const headSha = "1".repeat(40);
  const dupFx = makePushFixture({ localSha: headSha, prSha: headSha, ghRounds: 1 });
  for (const okChain of [
    'git commit --status -m "fix" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot',
    'git commit -m "--dry-run" && git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot',
  ]) {
    const r = await decide({ toolName: "bash", args: { command: okChain }, cwd: "/project", sessionId: "s1" }, dupFx.deps);
    assert.equal(r.deny, null, `must allow real commit chain: ${okChain}`);
  }

  // 4. SJ-4 & SJ-5: extension runtime fail-closed runPre (corrupt ledger / throwing shellId) + per-item grant/lease retention across partial outage
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj25-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.dirname(fileURLToPath(import.meta.url));
  const homeDir = path.join(tmp, "home"), repoDir = path.join(tmp, "repo"), ledgerDir = path.join(tmp, "ledger"), binDir = path.join(tmp, "bin");
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  for (const k of Object.keys(cleanEnv)) if (k.startsWith("GIT_")) delete cleanEnv[k];
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["init", "-b", "feat", repoDir], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "t@example.com"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "commit", "--allow-empty", "-m", "init"], { env: gitEnv });
  execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/example/project.git"], { env: gitEnv });
  const localHead = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { env: gitEnv, encoding: "utf8" }).trim();

  const stateFile = path.join(tmp, "gh-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ sha: localHead, rounds: 3, calls: 0, failOnCall: -1, req: false }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
import fs from "node:fs";
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "view") {
  st.calls = (st.calls || 0) + 1;
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(st));
  if (st.failOnCall > 0 && st.calls >= st.failOnCall) process.exit(1);
  process.stdout.write(JSON.stringify({
    number: 42, headRefOid: st.sha, state: "OPEN", headRefName: "feat", url: "https://github.com/example/project/pull/42",
    reviews: Array.from({ length: st.rounds }, (_, i) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid: String(i + 1).repeat(40) } })),
    reviewRequests: st.req ? [{ login: "copilot-pull-request-reviewer[bot]" }] : [],
  }));
  process.exit(0);
}
process.stdout.write("{}");
`,
    { mode: 0o755 },
  );

  const driver = path.join(tmp, "sj25-ext.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
await new Promise((r) => setTimeout(r, 80));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const stateFile = ${JSON.stringify(stateFile)};
const ledgerFile = path.join(${JSON.stringify(ledgerDir)}, "ledger.json");
const setGh = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));
const getGh = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
const say = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const pre = (toolName, toolArgs, extra = {}) => options.hooks.onPreToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const post = (toolName, toolArgs, textResultForLlm, extra = {}) => options.hooks.onPostToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, toolResult: { resultType: extra.resultType || "success", textResultForLlm }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });

// A. SJ-4: throwing shellId coercion in write_bash and corrupt/unreadable ledger.json in runPre must fail closed (deny, never undefined!)
const badShellId = await pre("write_bash", { shellId: { toString() { throw new Error("bad shellId"); } }, input: "git push origin feat\\n" });
assert.equal(badShellId?.permissionDecision, "deny", "throwing shellId must fail closed");

// B. SJ-5: masked (git push && gh pr edit --add-reviewer @copilot) || true where review-push settles (unchanged SHA)
// and review-upgrade hits transient prHead outage on the 2nd prHead call must keep grant & requestedPrs lease locked!
await say("g1", "review again #42");
const combo = "(git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot) || true";
assert.equal(await pre("bash", { command: combo }, { toolCallId: "c1" }), undefined);
const callsBeforePost = getGh().calls;
// Let 1st prHead call in settlePosts (review-push) succeed with unchanged localHead, and 2nd+ prHead calls fail (outage)!
setGh({ failOnCall: callsBeforePost + 2 });
await post("bash", { command: combo }, "<shellId: 50 completed with exit code 0>", { toolCallId: "c1" });

// Trigger first runPre retry while gh is still offline so __retry_ enters its 5s cooldown with review-upgrade still unsettled
const racePushOffline = await pre("bash", { command: "git push origin feat" }, { toolCallId: "c2" });
assert.equal(racePushOffline?.permissionDecision, "deny", "push during outage must fail closed");

// Now bring gh online at rounds=1 during the 5s cooldown: ONLY if BOTH requestedPrs lease (actL) AND grant g1 lease (actG)
// stayed held on unsettled review-upgrade will standalone review at rounds=1 be denied (dup=true AND g1 unavailable)!
setGh({ failOnCall: -1, rounds: 1 });
const raceRev = await pre("bash", { command: "gh pr edit 42 -R example/project --add-reviewer @copilot" }, { toolCallId: "c3" });
assert.equal(raceRev?.permissionDecision, "deny", "both requestedPrs lease and grant g1 lease must stay held while review-upgrade is unsettled");
setGh({ failOnCall: -1, rounds: 3, req: true });

// C. SJ-4 & SJ26-6: unreadable ledger.json on capped push (res.pending catch), throwing args getter (decide catch), and throwing toolCalls getter (outer runPre catch)
const savedLedger = fs.readFileSync(ledgerFile, "utf8");
fs.unlinkSync(ledgerFile);
fs.mkdirSync(ledgerFile);
const brokenLedgerRes = await pre("bash", { command: "git push origin feat" }, { toolCallId: "c4" });
assert.equal(brokenLedgerRes?.permissionDecision, "deny", "unreadable ledger.json on capped push must fail closed via res.pending catch");
fs.rmdirSync(ledgerFile);
fs.writeFileSync(ledgerFile, savedLedger);
const badCmdGetter = {};
Object.defineProperty(badCmdGetter, "command", { get() { throw new Error("boom-cmd"); }, enumerable: true });
assert.equal((await pre("bash", badCmdGetter, { toolCallId: "c5" }))?.permissionDecision, "deny", "throwing command getter must fail closed via decide catch");
const badBatch = {};
Object.defineProperty(badBatch, "toolCalls", { get() { throw new Error("boom-batch"); } });
assert.equal((await options.hooks.onPreToolUse(badBatch))?.permissionDecision, "deny", "throwing toolCalls getter must fail closed via outer runPre catch");

console.log("sj25 ext passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj25-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj25 ext passed/);
});

test("SJ26a: MCP branch-write postToolUse settlement, update_pull_request_branch/gh pr update-branch cap, and rounds=1 review-upgrade lease release", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj26-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repoDir = path.join(dir, "repo");
  const ledgerDir = path.join(dir, "ledger");
  const homeDir = path.join(dir, "home");
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, ".copilot"), { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const cleanEnv = { ...process.env };
  for (const k of Object.keys(cleanEnv)) {
    if (k === "NODE_TEST_CONTEXT" || k.startsWith("GIT_")) delete cleanEnv[k];
  }
  const gitEnv = { ...cleanEnv, HOME: homeDir, GIT_CONFIG_NOSYSTEM: "1" };
  for (const args of [
    ["init", "-b", "feat"],
    ["config", "user.email", "t@example.com"],
    ["config", "user.name", "T"],
    ["remote", "add", "origin", "https://github.com/example/project.git"],
  ]) {
    assert.equal(spawnSync("git", args, { cwd: repoDir, env: gitEnv }).status, 0);
  }
  fs.writeFileSync(path.join(repoDir, "a.txt"), "v1\n");
  assert.equal(spawnSync("git", ["add", "a.txt"], { cwd: repoDir, env: gitEnv }).status, 0);
  assert.equal(spawnSync("git", ["commit", "-m", "c1"], { cwd: repoDir, env: gitEnv }).status, 0);
  const sha1 = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, env: gitEnv, encoding: "utf8" }).stdout.trim();
  const sha2 = "2222222222222222222222222222222222222222";
  const sha3 = "3333333333333333333333333333333333333333";

  const stateFile = path.join(dir, "gh-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ head: sha1, rounds: 3, req: false, outage: false }));
  const fakeGh = path.join(binDir, "gh");
  fs.writeFileSync(
    fakeGh,
    `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
if (st.outage) process.exit(1);
const shas = st.revs || ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "cccccccccccccccccccccccccccccccccccccccc"];
const revs = shas.slice(0, st.rounds).map((oid) => ({ author: { login: "copilot-pull-request-reviewer[bot]" }, state: "COMMENTED", commit: { oid } }));
process.stdout.write(JSON.stringify({
  number: 42,
  headRefOid: st.head,
  state: "OPEN",
  headRefName: "feat",
  url: "https://github.com/example/project/pull/42",
  reviews: revs,
  reviewRequests: st.req ? [{ login: "copilot-pull-request-reviewer[bot]" }] : [],
}));
`,
    { mode: 0o755 },
  );

  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(fileURLToPath(import.meta.url));
  const driver = path.join(dir, "driver-sj26.mjs");
  fs.writeFileSync(
    driver,
    `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const stateFile = ${JSON.stringify(stateFile)};
const ledgerFile = ${JSON.stringify(path.join(ledgerDir, "ledger.json"))};
const sha1 = ${JSON.stringify(sha1)};
const sha2 = ${JSON.stringify(sha2)};
const sha3 = ${JSON.stringify(sha3)};
const setGh = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));

await import(pathToFileURL(${JSON.stringify(path.join(root, "extension.mjs"))}).href);
await new Promise((r) => setTimeout(r, 80));
const { options, callbacks, session } = globalThis.ledgerTestHost;
const say = (id, content) => { const p = globalThis.ledgerTestHost.nextLog(); callbacks.get("user.message")({ id, data: { content } }); return p; };
const pre = (toolName, toolArgs, extra = {}) => options.hooks.onPreToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, workingDirectory: process.cwd() }, { sessionId: session.sessionId });
const post = (toolName, toolArgs, textResultForLlm = "ok", extra = {}) =>
  options.hooks.onPostToolUse({ toolName, toolCallId: extra.toolCallId || "tc-" + Math.random(), toolArgs, toolResult: { resultType: extra.resultType || "success", textResultForLlm }, workingDirectory: process.cwd() }, { sessionId: session.sessionId });

await options.hooks.onSessionStart({ workingDirectory: process.cwd() });

// 1. SJ26-1: MCP push_files & update_pull_request_branch enforce cap, release grant on failed MCP call, and consume grant on succeeded MCP call!
assert.equal((await pre("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, { toolCallId: "m0" }))?.permissionDecision, "deny");
assert.equal((await pre("github-mcp-server-update_pull_request_branch", { owner: "example", repo: "project", pullNumber: 42 }, { toolCallId: "m0b" }))?.permissionDecision, "deny");
assert.equal((await pre("github-mcp-server-push_files", { owner: "example", repo: "..", branch: "feat" }, { toolCallId: "m0c" }))?.permissionDecision, "deny");
assert.equal((await pre("bash", { command: "gh pr update-branch 42" }, { toolCallId: "m0d" }))?.permissionDecision, "deny");
assert.equal((await pre("bash", { command: "gh api -X PUT repos/example/project/pulls/42/update-branch" }, { toolCallId: "m0e" }))?.permissionDecision, "deny");

// Grant "review again #42": failed MCP push_files (even during a transient prHead outage) must release grant so retry succeeds; succeeded MCP push_files must consume grant!
await say("g1", "review again #42");
assert.equal(await pre("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, { toolCallId: "m1" }), undefined);
setGh({ outage: true });
await post("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, "failed", { toolCallId: "m1", resultType: "failure" });
setGh({ outage: false });

// Retry with same grant g1 succeeds, advances remote SHA to sha2, and postToolUse consumes g1!
assert.equal(await pre("github-mcp-server-update_pull_request_branch", { owner: "example", repo: "project", pullNumber: 42 }, { toolCallId: "m2" }), undefined);
setGh({ head: sha2 });
await post("github-mcp-server-update_pull_request_branch", { owner: "example", repo: "project", pullNumber: 42 }, "updated", { toolCallId: "m2" });

// Second MCP push_files without a new grant must now be DENIED because g1 was consumed in postToolUse!
assert.equal((await pre("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, { toolCallId: "m3" }))?.permissionDecision, "deny", "consumed grant must block second MCP branch write");
const ldAfterMcp = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
assert.ok(ldAfterMcp.approvals.find((a) => a.kind === "review")?.usedAt, "grant must be marked usedAt in ledger.json");

// 2. SJ26-5: Under-cap (rounds=1 -> cap=3) combined (git push && gh pr edit --add-reviewer @copilot) attaches curLeases to review-upgrade
// AND releases prLeases after settlement so the 3rd allowed round is NOT blocked by an orphaned lease!
fs.writeFileSync(ledgerFile, JSON.stringify({ version: 1, units: {}, approvals: [], guards: {}, away: null }));
setGh({ head: sha1, rounds: 1, req: false });
const combo = "git push origin feat && gh pr edit 42 -R example/project --add-reviewer @copilot";
assert.equal(await pre("bash", { command: combo }, { toolCallId: "u1" }), undefined);
setGh({ head: sha3, rounds: 1, req: true });
await post("bash", { command: combo }, "<shellId: 60 completed with exit code 0>", { toolCallId: "u1" });
// Now rounds on GitHub/ledger = 2 (aaaa... + sha3), cap = 3 -> one more push MUST be allowed if prLeases was cleanly released!
setGh({ head: sha3, rounds: 2, req: false, revs: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sha3] });
assert.equal(await pre("bash", { command: "git push origin feat" }, { toolCallId: "u2" }), undefined, "3rd round push must not be blocked by orphaned lease after rounds=1 review-upgrade");
await post("bash", { command: "git push origin feat" }, "<shellId: 61 completed with exit code 0>", { toolCallId: "u2" });

// 3. SJ27-4: MCP push_files returning failure AFTER remote headRefOid advanced during prHead outage must consume grant on recovery (no double-spend)!
fs.writeFileSync(ledgerFile, JSON.stringify({ version: 1, units: {}, approvals: [], guards: {}, away: null }));
setGh({ head: sha1, rounds: 3, req: false, revs: ["1111111111111111111111111111111111111111", "2222222222222222222222222222222222222222", sha1] });
await say("g2", "review again #42");
assert.equal(await pre("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, { toolCallId: "m4" }), undefined);
// Remote actually committed sha2 before HTTP 504/network drop, while prHead is in outage during postToolUse:
setGh({ head: sha2, outage: true });
await post("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, "HTTP 504 Gateway Timeout", { toolCallId: "m4", resultType: "failure" });
// Connectivity recovers; remote head is sha2 (!== sha1), so next push attempt must reconcile g2 as consumed and DENY!
setGh({ outage: false });
assert.equal((await pre("github-mcp-server-push_files", { owner: "example", repo: "project", branch: "feat" }, { toolCallId: "m5" }))?.permissionDecision, "deny", "grant must be consumed on recovery when failed MCP call actually advanced remote SHA");

// 4. SJ27-3: GH_REPO override on gh pr update-branch and bare gh pr update-branch on main/origin-less repo must fail closed!
assert.equal((await pre("bash", { command: "GH_REPO=other/repo gh pr update-branch 42" }, { toolCallId: "m6" }))?.permissionDecision, "deny");
assert.equal((await pre("bash", { command: "gh pr update-branch +42" }, { toolCallId: "m7" }))?.permissionDecision, "deny");
assert.equal((await pre("bash", { command: "gh pr update-branch example:feat" }, { toolCallId: "m8" }))?.permissionDecision, "deny");

console.log("sj26a passed");
`,
  );

  const run = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-loader", path.join(root, "fixtures/sdk-loader.mjs"), driver],
    {
      cwd: repoDir,
      env: { ...gitEnv, PATH: `${binDir}:${cleanEnv.PATH || ""}`, WORK_LEDGER_GH: fakeGh, WORK_LEDGER_DIR: ledgerDir, TEST_SESSION_ID: "sj26-s1", COPILOT_HOME: path.join(homeDir, ".copilot") },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /sj26a passed/);
});

test("SJ27-3: decide blocks bare gh pr update-branch on main and gh pr update-branch without origin remote", async () => {
  const fMain = makePushFixture({ ghRounds: 0 });
  fMain.deps.lookups.gitBranch = async () => "main";
  const rMain = await decide({ toolName: "bash", args: { command: "gh pr update-branch" }, cwd: "/project", sessionId: "s1" }, fMain.deps);
  assert.match(rMain.deny || "", /main/i, "bare gh pr update-branch on main must be blocked by push-main");

  const fNoOrigin = makePushFixture({ ghRounds: 0 });
  fNoOrigin.deps.lookups.remoteRepo = () => null;
  const rNoOrigin = await decide({ toolName: "bash", args: { command: "gh pr update-branch 42" }, cwd: "/project", sessionId: "s1" }, fNoOrigin.deps);
  assert.match(rNoOrigin.deny || "", /cannot resolve target GitHub repository/i, "gh pr update-branch without origin must fail closed");

  const fPlus = makePushFixture({ ghRounds: 3 });
  fPlus.deps.lookups.prPushState = async () => ({ status: "none", pr: null });
  const rPlus = await decide({ toolName: "bash", args: { command: "gh pr update-branch +42" }, cwd: "/project", sessionId: "s1" }, fPlus.deps);
  assert.match(rPlus.deny || "", /#42 already had 3 Copilot review rounds/, "gh pr update-branch +42 must resolve PR #42 rather than branch '+42'");

  const forkDir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-sj27-fork-"));
  try {
    const { execFileSync } = await import("node:child_process");
    const gEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT") gEnv[k] = v;
    gEnv.GIT_CONFIG_NOSYSTEM = "1";
    gEnv.GIT_CONFIG_GLOBAL = "/dev/null";
    execFileSync("git", ["init", "-q", "-b", "feat"], { cwd: forkDir, env: gEnv });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/fork/project.git"], { cwd: forkDir, env: gEnv });
    const L = ghMod.makeLookups();
    assert.equal(await L.ghBaseRepo(forkDir), "fork/project");
    execFileSync("git", ["config", "remote.origin.gh-resolved", "parent/project"], { cwd: forkDir, env: gEnv });
    assert.equal(await L.ghBaseRepo(forkDir), null, "gh-resolved override must fail closed without explicit -R");
    execFileSync("git", ["config", "--unset", "remote.origin.gh-resolved"], { cwd: forkDir, env: gEnv });
    execFileSync("git", ["remote", "add", "upstream", "https://github.com/parent/project.git"], { cwd: forkDir, env: gEnv });
    assert.equal(await L.ghBaseRepo(forkDir), null, "conflicting GitHub remotes must fail closed without explicit -R");

    // SJ28-6: SSH host alias remote and pushurl-only remote must also fail closed in ghBaseRepo
    execFileSync("git", ["remote", "remove", "upstream"], { cwd: forkDir, env: gEnv });
    assert.equal(await L.ghBaseRepo(forkDir), "fork/project");
    execFileSync("git", ["remote", "add", "upstream", "git@gh-work-alias:parent/project.git"], { cwd: forkDir, env: gEnv });
    assert.equal(await L.ghBaseRepo(forkDir), null, "SSH-alias remote alongside origin must fail closed");
    execFileSync("git", ["remote", "remove", "upstream"], { cwd: forkDir, env: gEnv });
    execFileSync("git", ["config", "remote.pushonly.pushurl", "https://github.com/parent/project.git"], { cwd: forkDir, env: gEnv });
    assert.equal(await L.ghBaseRepo(forkDir), null, "pushurl-only remote pointing to another repo must fail closed");
  } finally {
    fs.rmSync(forkDir, { recursive: true, force: true });
  }

  // SJ28-5: implicit-repo gh pr update-branch (without -R) must set post.cwd = null and pushedSha = null
  const fImplicitGrant = makePushFixture({ ghRounds: 3 });
  fImplicitGrant.deps.lookups.ghBaseRepo = async () => "example/project";
  fImplicitGrant.deps.lookups.gitRev = async () => "a".repeat(40); // same as remoteSha — server-side update-branch does not move local HEAD!
  fImplicitGrant.deps.data.approvals.push({
    id: "rev-implicit-42",
    kind: "review",
    repo: "example/project",
    pr: 42,
    createdAt: "2026-12-28T00:00:00Z",
    expiresAt: "2026-12-29T00:00:00Z",
    usedAt: null,
  });
  const rImplicit = await decide({ toolName: "bash", args: { command: "gh pr update-branch 42" }, cwd: "/project", sessionId: "s1" }, fImplicitGrant.deps);
  assert.equal(rImplicit.deny, null);
  const rp = rImplicit.post.find((p) => p.kind === "review-push");
  assert.ok(rp, "expected review-push post entry");
  assert.equal(rp.cwd, null, "server-side gh pr update-branch must not attach local cwd to review-push");
  assert.equal(rp.sha, null, "server-side gh pr update-branch must not use local HEAD as pushedSha");
});

test("SJ29: protected-path +=/sudo enforcement, curl & gh repo sync review-cap enforcement, and fork/outage fail-closed policy", async () => {
  const fCap = makePushFixture({ ghRounds: 3 });
  fCap.deps.protectedDirs = ["/protected"];
  fCap.deps.lookups.runWorkflow = async () => null;

  // SJ29-1: += inline assignment and sudo -D cannot bypass protectedDirs
  assert.ok((await decide({ toolName: "bash", args: { command: "FOO+=1 rm -rf /protected/ledger.json" }, cwd: "/project", sessionId: "s1" }, fCap.deps)).deny);
  assert.ok((await decide({ toolName: "bash", args: { command: "sudo -D /protected rm ledger.json" }, cwd: "/project", sessionId: "s1" }, fCap.deps)).deny);

  // SJ29-4 & SJ29-3: curl branch/PR writes and gh repo sync enforce review cap and consume review grants
  for (const cmd of [
    "curl -X PATCH https://api.github.com/repos/example/project/git/refs/heads/feat -d '{\"sha\":\"deadbeef\"}'",
    "curl -X PUT https://api.github.com/repos/example/project/pulls/42/update-branch",
    "gh repo sync example/project -b feat",
  ]) {
    assert.ok((await decide({ toolName: "bash", args: { command: cmd }, cwd: "/project", sessionId: "s1" }, fCap.deps)).deny, `expected cap denial for: ${cmd}`);
  }
  fCap.deps.data.approvals.push({
    id: "rev-curl-42",
    kind: "review",
    repo: "example/project",
    pr: 42,
    createdAt: "2026-12-28T00:00:00Z",
    expiresAt: "2026-12-29T00:00:00Z",
    usedAt: null,
  });
  const rCurlOk = await decide({ toolName: "bash", args: { command: "curl -X PUT https://api.github.com/repos/example/project/pulls/42/update-branch" }, cwd: "/project", sessionId: "s1" }, fCap.deps);
  assert.equal(rCurlOk.deny, null);
  assert.equal(rCurlOk.post.find((p) => p.kind === "review-push")?.grantId, "rev-curl-42");

  // SJ29-5: fork checkout ambiguity (ghBaseRepo -> null) and GitHub lookup failures fail closed on merge, review-request, and run-rerun
  const fFork = makePushFixture({ ghRounds: 0 });
  fFork.deps.lookups.ghBaseRepo = async () => null; // ambiguous fork (origin=fork/project, upstream=example/project)
  fFork.deps.lookups.remoteRepo = async () => "fork/project";
  fFork.deps.lookups.runWorkflow = async () => "ci.yml";
  fFork.deps.data.approvals.push({
    id: "merge-fork-42",
    kind: "merge",
    repo: "fork/project",
    pr: 42,
    sha: "3".repeat(40),
    createdAt: "2026-12-28T00:00:00Z",
    expiresAt: "2026-12-29T00:00:00Z",
    usedAt: null,
  });
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr merge 42" }, cwd: "/project", sessionId: "s1" }, fFork.deps)).deny, "fork merge without -R must fail closed");
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr edit 42 --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, fFork.deps)).deny, "fork review-request without -R must fail closed");
  assert.ok((await decide({ toolName: "bash", args: { command: "gh run rerun 67890" }, cwd: "/project", sessionId: "s1" }, fFork.deps)).deny, "fork run-rerun without -R must fail closed");

  // Unreachable PR or workflow lookup with explicit -R also fails closed
  const fOutage = makePushFixture({ ghRounds: 0 });
  fOutage.deps.lookups.prHead = async () => null;
  fOutage.deps.lookups.runWorkflow = async () => null;
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr edit 999 -R example/project --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, fOutage.deps)).deny);
  assert.ok((await decide({ toolName: "bash", args: { command: "gh run rerun 999 -R example/project" }, cwd: "/project", sessionId: "s1" }, fOutage.deps)).deny);

  // SJ30-5, SJ30-8, SJ30-9: run-rerun --job precedence, GH_HOST unknownRepo in resolveRepo, GHES PR URL pause isolation, and stale current-branch PR lookups
  const fRerun = makePushFixture({ ghRounds: 0 });
  fRerun.deps.lookups.runWorkflow = async () => "ci.yml";
  fRerun.deps.lookups.jobWorkflow = async (_repo, jid) => jid === "22222" ? "deploy-firebase.yml" : "ci.yml";
  assert.ok((await decide({ toolName: "bash", args: { command: "gh run rerun 11111 --job 22222 -R example/project" }, cwd: "/project", sessionId: "s1" }, fRerun.deps)).deny, "--job deploy workflow must not be masked by <run-id>");
  assert.ok((await decide({ toolName: "bash", args: { command: "GH_HOST=ghe.example.com gh api -X POST repos/example/project/actions/runs/11111/rerun" }, cwd: "/project", sessionId: "s1" }, fRerun.deps)).deny, "GH_HOST gh api rerun must fail closed");
  assert.ok((await decide({ toolName: "bash", args: { command: "GH_HOST=ghe.example.com gh api -X POST repos/{owner}/{repo}/actions/runs/11111/rerun" }, cwd: "/project", sessionId: "s1" }, fRerun.deps)).deny, "GH_HOST gh api {owner}/{repo} rerun must fail closed");

  const { applyGuardCommand, parseGuardCommand } = await import("./lib/guard-switches.mjs");
  const fPauseIso = makePushFixture({ ghRounds: 0 });
  for (const [idx, g] of ["rebase", "force-push", "push-main", "review-limit"].entries()) {
    const prev = applyGuardCommand(fPauseIso.data, parseGuardCommand(`guard ${g} off in repository`), { owner: true, repo: "example/project", sessionId: "s1", messageId: `m-p${idx}a`, now: fPauseIso.deps.now - 10 + idx * 2 });
    applyGuardCommand(fPauseIso.data, parseGuardCommand(prev.confirmation), { owner: true, repo: "example/project", sessionId: "s1", messageId: `m-p${idx}b`, now: fPauseIso.deps.now - 9 + idx * 2 });
  }
  assert.equal(Boolean((await decide({ toolName: "bash", args: { command: "gh pr update-branch https://github.com/example/project/pull/41 --rebase" }, cwd: "/project", sessionId: "s1" }, fPauseIso.deps)).deny), false, "paused example/project allows its own PR");
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr update-branch https://ghe.example.com/secret/other/pull/42 --rebase" }, cwd: "/project", sessionId: "s1" }, fPauseIso.deps)).deny, "GHES PR URL must not inherit local repo pauses");
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr update-branch HTTPS://github.com/secret/other/pull/42 --rebase" }, cwd: "/project", sessionId: "s1" }, fPauseIso.deps)).deny, "uppercase GitHub PR URL must resolve to secret/other, not local repo");

  const fSw = makePushFixture({ ghRounds: 0 });
  fSw.deps.lookups.prCurrent = async () => ({ pr: 41, sha: "1".repeat(40), state: "OPEN", repo: "example/project", copilotRounds: 0, copilotReviews: [] });
  assert.ok((await decide({ toolName: "bash", args: { command: "git checkout feat2 && gh pr edit --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, fSw.deps)).deny, "post-checkout implicit gh pr edit must fail closed");
  assert.ok((await decide({ toolName: "bash", args: { command: "git checkout feat2 && gh pr merge" }, cwd: "/project", sessionId: "s1" }, fSw.deps)).deny, "post-checkout implicit gh pr merge must fail closed");
  assert.ok((await decide({ toolName: "bash", args: { command: "gh pr edit -R other/repo --add-reviewer @copilot" }, cwd: "/project", sessionId: "s1" }, fSw.deps)).deny, "implicit gh pr edit with -R must not read local prCurrent");
  assert.equal(Boolean((await decide({ toolName: "bash", args: { command: "source venv/bin/activate && python3 app.py" }, cwd: "/project", sessionId: "s1" }, { ...fSw.deps, protectedDirs: ["/secret/work-ledger"] })).deny), false);
  assert.equal(Boolean((await decide({ toolName: "bash", args: { command: 'eval "$(brew shellenv)" && node --test' }, cwd: "/project", sessionId: "s1" }, { ...fSw.deps, protectedDirs: ["/secret/work-ledger"] })).deny), false);

  // SJ31 (F-1 & F-2): policy blocks eval -- / eval -, current-shell eval cd into protected dir or other repo, and eval HOME tainting
  const fEval = makePushFixture({ ghRounds: 3 });
  fEval.deps.protectedDirs = ["/Users/me/.copilot/work-ledger"];
  assert.ok((await decide({ toolName: "bash", args: { command: "eval -- 'git push origin feat'" }, cwd: "/project", sessionId: "s1" }, fEval.deps)).deny, "eval -- must enforce push review cap");
  assert.ok((await decide({ toolName: "bash", args: { command: "eval - 'git push origin feat'" }, cwd: "/project", sessionId: "s1" }, fEval.deps)).deny, "zsh eval - must enforce push review cap");
  assert.ok((await decide({ toolName: "bash", args: { command: 'eval "cd ../.copilot/work-ledger" && rm -f ledger.json' }, cwd: "/Users/me/projects", sessionId: "s1" }, fEval.deps)).deny, "current-shell eval cd must propagate into bashTouchesProtected");
  assert.ok((await decide({ toolName: "bash", args: { command: 'eval "cd /other/repo" && git push --force origin feat' }, cwd: "/project", sessionId: "s1" }, fPauseIso.deps)).deny, "current-shell eval cd to another repo must not inherit local repo force-push pause");
  assert.ok((await decide({ toolName: "bash", args: { command: 'eval "HOME=/tmp/evil"; git status' }, cwd: "/project", sessionId: "s1" }, fPauseIso.deps)).deny, "current-shell eval HOME mutation must fail closed on subsequent git");

  // SJ32 (R32 C1..C3, I1): builtin -, pre-env builtin --, slashed/negated/repeat eval, protected-dir both directions, and eval andChain sharing
  assert.ok((await decide({ toolName: "bash", args: { command: 'builtin - cd /Users/me/.copilot/work-ledger && rm -f ledger.json' }, cwd: "/Users/me/projects", sessionId: "s1" }, fEval.deps)).deny, "zsh builtin - cd into protected dir must block");
  assert.ok((await decide({ toolName: "bash", args: { command: 'builtin -- command env -C /Users/me/.copilot/work-ledger rm -f ledger.json' }, cwd: "/Users/me/projects", sessionId: "s1" }, fEval.deps)).deny, "builtin -- before env -C protected dir must block");
  assert.ok((await decide({ toolName: "bash", args: { command: '! eval "false && cd /safe" && rm -f ledger.json' }, cwd: "/Users/me/.copilot/work-ledger", sessionId: "s1" }, fEval.deps)).deny, "negated eval cd out of protected dir must keep protected cwd");
  assert.ok((await decide({ toolName: "bash", args: { command: '! eval "cd /Users/me/.copilot/work-ledger && false" && rm -f ledger.json' }, cwd: "/Users/me/projects", sessionId: "s1" }, fEval.deps)).deny, "negated eval cd into protected dir must block");
  assert.ok((await decide({ toolName: "bash", args: { command: '/usr/bin/command eval "cd /other/repo" && git push origin feat' }, cwd: "/project", sessionId: "s1" }, fEval.deps)).deny, "/usr/bin/command eval cd must not escape capped repo");
  assert.ok((await decide({ toolName: "bash", args: { command: '! eval "false && cd /other/repo" && git push origin feat' }, cwd: "/project", sessionId: "s1" }, fEval.deps)).deny, "negated eval cd must not escape capped repo");
  const fEvRound = makePushFixture({ ghRounds: 2, localSha: "3".repeat(40), prSha: "2".repeat(40) });
  assert.equal(Boolean((await decide({ toolName: "bash", args: { command: 'eval "git push origin feat" && gh pr edit 42 --add-reviewer @copilot' }, cwd: "/project", sessionId: "s1" }, fEvRound.deps)).deny), false, "current-shell eval push && review must share one round at 2/3");
  const fEvCommit = makePushFixture({ ghRounds: 2, localSha: "2".repeat(40), prSha: "2".repeat(40) });
  assert.equal(Boolean((await decide({ toolName: "bash", args: { command: 'git commit -m fix && eval "git push origin feat && gh pr edit 42 --add-reviewer @copilot"' }, cwd: "/project", sessionId: "s1" }, fEvCommit.deps)).deny), false, "commit && current-shell eval push && review must share chainCommit and round");
});




