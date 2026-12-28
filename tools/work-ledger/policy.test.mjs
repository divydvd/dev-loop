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
  assert.deepEqual(seenArgs, ["pr", "view", "open-feat", "-R", "example/project", "--json", "number,headRefOid,state,headRefName,url,reviews"]);

  // prHead also populates copilotRounds and copilotReviews from reviews JSON
  const headInfo = await lookups.prHead("example/project", "open-feat");
  assert.equal(headInfo?.copilotRounds, 2);
  assert.equal(headInfo?.copilotReviews?.length, 2);

  // Numeric branch name "42" must not collide with PR #42 whose headRefName is "open-feat"
  assert.deepEqual(await lookups.prPushState("example/project", "42", dir), { status: "none", pr: null });
  assert.equal(await lookups.prForBranch("example/project", "42", dir), null);

  assert.deepEqual(await lookups.prPushState("example/project", "no-pr", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "graphql-miss", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "outage-branch", dir), { status: "error", pr: null });
});

import { emptyLedger } from "./lib/store.mjs";
import { decide, DEFAULT_CONFIG } from "./lib/policy.mjs";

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
    { kind: "review-push", repo: "example/project", pr: 42, sha: "4".repeat(40), grantId: "g1" },
    { kind: "review-upgrade", repo: "example/project", pr: 42, sha: "4".repeat(40) },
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


