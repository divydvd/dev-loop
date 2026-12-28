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
if (branch === "open-feat") {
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

  assert.deepEqual(await lookups.prPushState("example/project", "no-pr", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "graphql-miss", dir), { status: "none", pr: null });
  assert.deepEqual(await lookups.prPushState("example/project", "outage-branch", dir), { status: "error", pr: null });
});
