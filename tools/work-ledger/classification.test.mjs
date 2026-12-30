import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { classify } from "./lib/classify.mjs";
import { decide, DEFAULT_CONFIG } from "./lib/policy.mjs";
import { emptyLedger } from "./lib/store.mjs";

const cwd = "/synthetic/project";
const now = new Date("2026-10-30T00:00:00Z");
const mavenTasks = [
  ":auth:core:publishMavenPublicationToMavenLocal",
  ":auth:core:publishMavenPublicationToKitTestRepository",
  ":auth:core:publishAllPublicationsToKitTestRepository",
  "publishToMavenLocal",
  "publishLibraryPublicationToRemoteRepository",
  "publishAllPublicationsToLocalRepository",
  "publishMavenPublicationToKit-TestRepository",
  "publishAllPublicationsToKit-TestRepository",
  "publishMaven-javaPublicationToMavenLocal",
  "publishMaven.javaPublicationToKit.TestRepository",
];

function deployments(command) {
  return classify(command, { cwd }).findings.filter((f) => f.rule === "deploy");
}

test("GitHub repository extraction respects option values and the end-of-options marker", () => {
  for (const command of [
    "gh pr edit 1 --add-reviewer @copilot --title '--repo=example/other'",
    "gh pr edit 1 --add-reviewer @copilot --body '-Rexample/other'",
    "gh pr edit 1 --add-reviewer @copilot --attach '--repo=example/other'",
    "gh pr edit 1 --add-reviewer @copilot -- --repo=example/other",
  ]) {
    const finding = classify(command, { cwd }).findings.find(f => f.rule === "review-request");
    assert.ok(finding, command);
    assert.equal(finding.repo, null, command);
  }
  for (const command of [
    "gh pr edit 1 -- --add-reviewer @copilot -R example/other",
    "gh pr edit 1 --title '--add-reviewer' @copilot",
  ]) assert.equal(classify(command, { cwd }).findings.some(f => f.rule === "review-request"), false, command);
  const merge = classify("gh pr merge 1 --subject '--repo=example/other'", { cwd }).findings.find(f => f.rule === "merge");
  assert.equal(merge.repo, null);
});

async function decision(command, targets = []) {
  const data = emptyLedger();
  data.approvals = targets.map((target) => ({
    id: `synthetic-${target}`, kind: "deploy", target,
    expiresAt: "2026-10-30T01:00:00Z",
  }));
  return decide({ toolName: "bash", args: { command }, cwd, sessionId: "synthetic" }, {
    data, now, config: { ...DEFAULT_CONFIG, gradleCache: false },
    protectedDirs: [], lockFile: "/synthetic/gradle.lock", lookups: {},
  });
}

for (const task of mavenTasks) {
  test(`Maven publication is not Play: ${task}`, () => {
    assert.deepEqual(deployments(`./gradlew ${task}`).map((f) => f.target), ["maven"]);
  });

  test(`unverified Maven publication stays blocked: ${task}`, async () => {
    const result = await decision(`./gradlew ${task}`, ["play", "firebase", "maven"]);
    assert.match(result.deny, /Maven publication/i);
    assert.match(result.deny, /source.*destination.*verif/i);
    assert.doesNotMatch(result.deny, /playstore/i);
    assert.deepEqual(result.post, []);
  });
}

test("Firebase App Distribution uses Firebase approval, not Play approval", async () => {
  const command = "./gradlew :app:appDistributionUploadDebug";
  assert.deepEqual(deployments(command).map((f) => f.target), ["firebase"]);
  assert.match((await decision(command, ["play"])).deny, /deploy firebase/);
  const result = await decision(command, ["firebase"]);
  assert.equal(result.deny, null);
  assert.equal(result.post[0].target, "firebase");
});

test("Firebase upload variants with non-word names retain approval enforcement", async () => {
  const command = "./gradlew :app:appDistributionUploadDemo-debug";
  assert.deepEqual(deployments(command).map((f) => f.target), ["firebase"]);
  assert.match((await decision(command, ["play"])).deny, /deploy firebase/);
  assert.equal((await decision(command, ["firebase"])).deny, null);
});

test("Play publishing and promotion still require Play approval", async () => {
  for (const task of ["publishReleaseBundle", "publishReleaseApk", "promoteReleaseArtifact", "publish"]) {
    const command = `./gradlew :app:${task}`;
    assert.deepEqual(deployments(command).map((f) => f.target), ["play"]);
    assert.match((await decision(command, ["firebase"])).deny, /playstore/);
    assert.equal((await decision(command, ["play"])).deny, null);
  }
});

test("mixed Gradle tasks retain each destination in task order", async () => {
  const command = "./gradlew publishToMavenLocal appDistributionUploadDebug publishReleaseBundle";
  assert.deepEqual(deployments(command).map((f) => f.target), ["maven", "firebase", "play"]);
  assert.match((await decision(command, ["firebase", "play"])).deny, /Maven publication/i);
  assert.match((await decision("./gradlew appDistributionUploadDebug publishReleaseBundle", ["firebase"])).deny, /playstore/);
});

test("MavenLocal substrings do not exempt unrelated publish tasks", async () => {
  const command = "./gradlew :app:publishToMavenLocalAndDeploy";
  assert.deepEqual(deployments(command).map((f) => f.target), ["play"]);
  assert.ok((await decision(command)).deny);
});

test("ordinary Gradle builds retain the shared lane", async () => {
  const command = "./gradlew :app:assembleDebug";
  const findings = classify(command, { cwd }).findings;
  assert.deepEqual(findings.map((f) => f.rule), ["gradle"]);
  assert.deepEqual(findings[0].tasks, [":app:assembleDebug"]);
  const result = await decision(command);
  assert.equal(result.deny, null);
  if (fs.existsSync("/usr/bin/lockf")) {
    assert.equal(result.lane, true);
    assert.match(result.modifiedArgs.command, /lockf.*gradle\.lock/);
  }
});

test("Firebase CLI and configuration changes remain protected", async () => {
  assert.match((await decision("firebase deploy")).deny, /deploy firebase/);
  assert.match((await decision("firebase functions:config:set example=value")).deny, /approval/);
});

test("branch push classification covers bare, refspec, multi-branch, and skips dry-run, delete, and tags", () => {
  const pushBranch = (cmd) => classify(cmd, { cwd }).findings.filter((f) => f.rule === "push-branch");

  const bare = classify("git push", { cwd }).findings;
  assert.deepEqual(bare.map((f) => f.rule), ["push-implicit", "push-branch"]);
  assert.equal(bare[1].remote, null);
  assert.deepEqual(bare[1].branches, []);
  assert.equal(bare[1].needsCurrentBranch, true);
  assert.equal(bare[1].ambiguousRepo, false);

  const explicit = pushBranch("git push -u origin feat");
  assert.equal(explicit.length, 1);
  assert.equal(explicit[0].remote, "origin");
  assert.deepEqual(explicit[0].branches, ["feat"]);
  assert.equal(explicit[0].needsCurrentBranch, false);
  assert.equal(explicit[0].ambiguousRepo, false);

  const refspec = pushBranch("git push origin HEAD:refs/heads/feat");
  assert.equal(refspec.length, 1);
  assert.deepEqual(refspec[0].branches, ["feat"]);
  assert.equal(refspec[0].needsCurrentBranch, false);

  const headRef = pushBranch("git push origin HEAD");
  assert.equal(headRef.length, 1);
  assert.deepEqual(headRef[0].branches, []);
  assert.equal(headRef[0].needsCurrentBranch, true);

  const multi = pushBranch("git push origin feat-a refs/heads/feat-b");
  assert.equal(multi.length, 1);
  assert.deepEqual(multi[0].branches, ["feat-a", "feat-b"]);
  assert.equal(multi[0].needsCurrentBranch, false);

  const followTags = pushBranch("git push --follow-tags");
  assert.equal(followTags.length, 1);
  assert.equal(followTags[0].needsCurrentBranch, true);

  assert.equal(pushBranch("git -c remote.origin.url=https://github.com/example/other.git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git push --repo elsewhere origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git push origin :")[0]?.ambiguousRepo, true, "matching ':' refspec must be flagged ambiguousRepo");
  assert.equal(pushBranch("git commit -n -m fix && git push origin feat")[0].pendingCommit, true, "commit -n (--no-verify) creates a commit");
  assert.equal(pushBranch("git merge -n main && git push origin feat")[0].pendingCommit, true, "merge -n (--no-stat) creates a commit");
  assert.equal(pushBranch("git pull --no-rebase origin main && git push origin feat")[0].pendingCommit, true, "pull advances HEAD");
  assert.equal(pushBranch("git cherry-pick -n abc1234 && git push origin feat")[0].pendingCommit, false, "cherry-pick -n (--no-commit) does not commit");
  const tagToHead = pushBranch("git push origin v1.2.3:HEAD");
  assert.equal(tagToHead[0].needsCurrentBranch, true);
  assert.equal(tagToHead[0].branchSources.HEAD, "v1.2.3");

  // SJ-1: attached -o<val>, negated flags, --recurse-submodules <mode>, heads/ shorthand, and ambiguousRef
  assert.deepEqual(pushBranch("git push -onotify=false origin feat")[0]?.branches, ["feat"], "-onotify must not trigger -n dry-run");
  assert.deepEqual(pushBranch("git push -odraft origin feat")[0]?.branches, ["feat"], "-odraft must not trigger -d delete");
  assert.equal(pushBranch("git push -oo origin feat")[0]?.remote, "origin", "-oo must not consume remote arg");
  assert.deepEqual(pushBranch("git push -n --no-dry-run origin feat")[0]?.branches, ["feat"], "--no-dry-run clears -n");
  assert.deepEqual(pushBranch("git push -d --no-delete origin feat")[0]?.branches, ["feat"], "--no-delete clears -d");
  assert.equal(pushBranch("git push --tags --no-tags origin")[0]?.needsCurrentBranch, true, "--no-tags clears --tags");
  assert.equal(pushBranch("git push --recurse-submodules check origin feat")[0]?.remote, "origin", "--recurse-submodules <mode> takes value");
  assert.deepEqual(pushBranch("git push origin HEAD:heads/feat")[0]?.branches, ["feat"], "heads/ shorthand normalized");
  assert.equal(classify("git push origin HEAD:heads/main", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"), true, "heads/main hits push-main");
  assert.equal(pushBranch('git push origin "$BR"')[0]?.ambiguousRef, true, "shell-expanded dst sets ambiguousRef");
  assert.equal(pushBranch("git push origin 'refs/heads/fea*:refs/heads/fea*'")[0]?.ambiguousRef, true, "glob dst sets ambiguousRef");
  assert.equal(pushBranch("git push --all origin")[0]?.ambiguousRef, true, "--all sets ambiguousRef");

  for (const skipped of [
    "git push --dry-run origin feat",
    "git push -n origin feat",
    "git push origin --delete feat",
    "git push origin -d feat",
    "git push origin :feat",
    "git push origin :refs/heads/feat",
    "git push origin --tags",
    "git push --tags",
    "git push origin refs/tags/v1.0.0",
    "git push origin v1.0.0:refs/tags/v1.0.0",
  ]) {
    assert.deepEqual(pushBranch(skipped), [], skipped);
  }

  // SJ2-1: abbreviated long options match Git parse-options
  const abbrForceMain = classify("git push -n --no-dry --force origin main", { cwd: "/repo" }).findings.map((f) => f.rule);
  assert.deepEqual(abbrForceMain, ["push-main", "force-push", "push-branch"]);
  const pushOptSub = pushBranch("git push --push-opt ci.skip --recurse-sub check origin feat");
  assert.equal(pushOptSub.length, 1);
  assert.equal(pushOptSub[0].remote, "origin");
  assert.deepEqual(pushOptSub[0].branches, ["feat"]);
  assert.equal(pushOptSub[0].ambiguousRepo, false);
  assert.equal(pushOptSub[0].ambiguousRef, false);
  assert.equal(pushBranch("git push --rep=https://github.com/o/r.git feat")[0].ambiguousRepo, true);

  // SJ2-2: dash-prefixed branch after stripping refs/heads/ or heads/ marks ambiguousRef; parsePrRef("-w") is unknown
  assert.equal(pushBranch("git push origin 'HEAD:refs/heads/--jq=.'")[0].ambiguousRef, true);
  assert.deepEqual(pushBranch("git push origin HEAD:heads/-w")[0].branches, []);

  // SJ2-4: commit-search refspec ':/.:refs/heads/feat' is classified as push-branch
  const searchSpec = classify("git push origin ':/.:refs/heads/feat'", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.deepEqual(searchSpec?.branches, ["feat"]);
  assert.equal(searchSpec?.branchSources?.feat, ":/.");

  // SJ2-5: subshell cd, GIT_DIR=, and env -C mark unknownRepo/ambiguousRepo while $(git rev-parse HEAD) stays false
  assert.equal(pushBranch("(cd /non-github && true) && git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("GIT_DIR=/other/.git git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("env -C /other git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git push origin $(git rev-parse HEAD):feat")[0].ambiguousRepo, false);

  // SJ3-1: independent push option booleans and --follow-tags implicit check
  assert.equal(classify("git push --force --no-force-if-includes origin feat", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"), true);
  assert.equal(classify("git push --force-with-lease --no-force origin feat", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"), true);
  assert.equal(classify("git push --all --no-mirror origin", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"), true);
  assert.equal(classify("git push --mirror --no-all origin", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"), true);
  assert.equal(classify("git push --follow-tags", { cwd: "/repo" }).findings.some((f) => f.rule === "push-implicit"), true);

  // SJ3-3..SJ3-5: git reset pendingCommit, cd -P / pushd cwd, and quoted GIT_*/HOME/env -iC/git remote|config unknownRepo
  assert.equal(pushBranch("git reset HEAD && git push origin feat")[0].pendingCommit, false);
  assert.equal(pushBranch("cd -P sub && git push origin feat")[0].cwd, "/synthetic/project/sub");
  assert.equal(pushBranch("pushd && git push origin feat")[0].cwd, null);
  assert.equal(pushBranch('GIT_DIR="/other/.git" git push origin feat')[0].ambiguousRepo, true);
  assert.equal(pushBranch("HOME=/tmp/h git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("env -iC /other git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("env -C/other git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("env --chdir /other git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git remote set-url --push origin https://github.com/o/r.git && git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git config remote.origin.pushurl https://github.com/o/r.git && git push origin feat")[0].ambiguousRepo, true);
  assert.equal(pushBranch("git push origin config")[0].ambiguousRepo, false);

  // SJ4-1..SJ4-4: env -iC/--chdir wrappers, --end-of-options, \\\n continuations, read-only git remote/config, quoted strings, and conditional cd/pushd
  assert.equal(pushBranch("env -iC /tmp FOO=1 git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("env --chdir /tmp bash -c 'git push origin feat'")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("env --chdir /tmp command git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(classify("env --chdir /tmp firebase deploy", { cwd: "/repo" }).findings.some((f) => f.rule === "deploy"), true);
  assert.equal(pushBranch("env -iC /tmp/git git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(classify("env -C /tmp true && echo git push origin feat", { cwd: "/repo" }).findings.length, 0);

  const eooMain = classify("git push --end-of-options origin +HEAD:main --dry-run", { cwd: "/repo" }).findings;
  assert.equal(eooMain.some((f) => f.rule === "push-main"), true);
  assert.equal(eooMain.some((f) => f.rule === "force-push"), true);
  const eooFeat = pushBranch("git push --end-of-options origin feat");
  assert.equal(eooFeat[0]?.ambiguousRepo, false);
  assert.equal(eooFeat[0]?.ambiguousRef, false);
  assert.deepEqual(eooFeat[0]?.branches, ["feat"]);

  assert.equal(pushBranch("GIT_\\\nDIR=/other/.git git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("GIT_SSH_COMMAND='ssh -o HostName=github.com' git push ssh://git@example.invalid/o/r.git feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("true $(git remote set-url --push origin https://github.com/o/r.git) && git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch('git commit -m "Fix HOME=/tmp and env -C dir" && git push origin feat')[0]?.ambiguousRepo, false);
  assert.equal(pushBranch("git remote -v && git config --get user.name && git push origin feat")[0]?.ambiguousRepo, false);

  assert.equal(pushBranch("pushd -P /tmp; git push origin feat")[0]?.cwd, null);
  assert.equal(pushBranch("pushd -P /tmp; git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("cd /tmp | true && git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("if false; then cd /tmp; fi; git push origin feat")[0]?.ambiguousRepo, true);

  // SJ5: branch/ref mutations, background &, negation/line-continuation/echo/nested masking, and env -P/-S/-i
  assert.equal(pushBranch("git checkout feat-capped && git push")[0]?.ambiguousRef, true);
  assert.equal(pushBranch("git switch feat-capped && git push origin HEAD")[0]?.ambiguousRef, true);
  assert.equal(pushBranch("git checkout -- a.txt && git push origin feat")[0]?.ambiguousRef, false);
  assert.equal(pushBranch("git checkout -- a.txt && git push origin feat")[0]?.refMoved, false);
  assert.equal(pushBranch("git reset --hard HEAD~1 && git push origin feat")[0]?.refMoved, true);
  assert.equal(pushBranch("git reset --hard HEAD~1 && git push origin feat")[0]?.pendingCommit, false);
  assert.equal(pushBranch("git branch -f feat HEAD~1 && git push origin feat")[0]?.refMoved, true);
  assert.equal(pushBranch("git reset HEAD && git push origin feat")[0]?.refMoved, false);

  assert.equal(classify("git push origin feat &", { cwd: "/repo" }).hasBackground, true);
  assert.equal(classify("nohup git push origin feat >/dev/null 2>&1 &", { cwd: "/repo" }).hasBackground, true);
  assert.equal(classify("bash -c 'git push origin feat &'", { cwd: "/repo" }).hasBackground, true);
  assert.equal(classify("echo $(git push origin feat &)", { cwd: "/repo" }).hasBackground, true);
  assert.equal(classify("git push origin feat 2>&1 && echo ok", { cwd: "/repo" }).hasBackground, false);
  assert.equal(classify("cat <<'EOF'\nfix A & B\nEOF\ngit push origin feat", { cwd: "/repo" }).hasBackground, false);

  const negChain = classify("! git push origin feat && gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings;
  assert.notEqual(negChain[0]?.andChain, negChain[1]?.andChain);
  assert.equal(negChain[0]?.masked, true);
  assert.equal(classify("! gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings[0]?.masked, true);

  const contChain = classify('echo "git push origin feat" || true; git push origin feat \\\n && gh pr edit 42 --add-reviewer @copilot', { cwd: "/repo" }).findings;
  assert.ok(contChain[0]?.andChain && contChain[0]?.andChain === contChain[1]?.andChain);
  assert.equal(contChain[1]?.masked, false);
  assert.equal(classify('(git push origin feat && gh pr edit 42 --add-reviewer @copilot) 2>&1', { cwd: "/repo" }).findings[1]?.masked, false);
  assert.equal(classify('bash -c "gh pr edit 42 --add-reviewer \\"@copilot\\" || true"', { cwd: "/repo" }).findings[0]?.masked, true);
  assert.equal(classify('bash -c "gh pr edit 42 --add-reviewer @copilot" || true', { cwd: "/repo" }).findings[0]?.masked, true);

  assert.equal(pushBranch("env -P /usr/bin -C /other git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("env --altpath /usr/bin -C /other git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch('env -S "-C /other git push origin feat"')[0]?.ambiguousRepo, true);
  assert.equal(classify('env -S "-i git push origin main --force"', { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"), true);
  assert.deepEqual(pushBranch("env -S 'git\\_push\\_origin\\_feat'")[0]?.branches, ["feat"]);
  assert.equal(pushBranch("env -i git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("env - git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("env --ignore-environment git push origin feat")[0]?.ambiguousRepo, true);

  // SJ6: comment/heredoc c.raw collisions, unquoted-heredoc / ${...} / $((...)) / $((cmd); ...) substitutions, and --attr-source / --exec-path / GIT_EXEC_PATH
  const cmtChain = classify("# git push origin feat && gh pr edit 42 --add-reviewer @copilot\ngit push origin feat && gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings;
  assert.ok(cmtChain[0]?.andChain && cmtChain[0]?.andChain === cmtChain[1]?.andChain);
  assert.equal(cmtChain[0]?.masked, false);
  const cmtSplit = classify("# git push origin feat && gh pr edit 42 --add-reviewer @copilot\ngit push origin feat ; gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings;
  assert.notEqual(cmtSplit[0]?.andChain, cmtSplit[1]?.andChain);
  assert.equal(cmtSplit[0]?.masked, true);
  const hdocSplit = classify("cat <<'EOF'\ngit push origin feat && gh pr edit 42 --add-reviewer @copilot\nEOF\ngit push origin feat ; gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings;
  assert.notEqual(hdocSplit[0]?.andChain, hdocSplit[1]?.andChain);
  const hdocChain = classify("git commit -F - <<'EOF'\nfix\n\ngit push origin feat\nEOF\ngit push origin feat && gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings;
  assert.ok(hdocChain[0]?.andChain && hdocChain[0]?.andChain === hdocChain[1]?.andChain);
  assert.equal(hdocChain[0]?.masked, false);

  assert.equal(pushBranch("cat <<EOF >/dev/null\n$(git push origin feat)\nEOF").length, 1);
  assert.equal(pushBranch(': "${x:-$(git push origin feat)}"').length, 1);
  assert.equal(pushBranch(': "${x:-\'$(git push origin feat)\'}"').length, 1);
  assert.equal(pushBranch(": $(( $(git push origin feat; echo 0) ))").length, 1);
  assert.equal(pushBranch(": $((git push origin feat); echo ok)").length, 1);
  assert.equal(classify(': "${x:-$(git push origin feat &)}"', { cwd: "/repo" }).hasBackground, true);

  assert.equal(classify("git --attr-source HEAD push --force origin main", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"), true);
  assert.equal(pushBranch("git --exec-path=/tmp push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("GIT_EXEC_PATH=/tmp git push origin feat")[0]?.ambiguousRepo, true);
  assert.equal(pushBranch("git --exec-path status").length, 0);

  // SJ7-1 & SJ7-3: bg + nested xSubs without short-circuit or 2^k duplication, quote/comment/${...} parity, <(...), $'...', and CLI ':' push-main
  const bgNested = classify('true & echo $(echo "${x:-$(git push --force origin main)}")', { cwd: "/repo" });
  assert.equal(bgNested.hasBackground, true);
  assert.equal(bgNested.findings.some((f) => f.rule === "force-push"), true);
  assert.equal(classify('echo "${a:-$(echo "${b:-$(gh pr edit 42 -R example/project --add-reviewer @copilot)}")}"', { cwd: "/repo" }).findings.filter((f) => f.rule === "review-request").length, 1);
  assert.equal(classify(': "${x:-$(echo \'}"\' >/dev/null && git push --force origin main)}"', { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"), true);
  assert.equal(pushBranch("cat <<EOF >/dev/null\n${x:-$(echo '}' >/dev/null && git push origin feat)}\nEOF").length, 1);
  assert.equal(pushBranch(": ${x:-$'\\'}'$(git push origin feat)}").length, 1);
  assert.equal(pushBranch(': "${x:-$( # }\ngit push origin feat)}"').length, 1);
  assert.equal(pushBranch(': "${x:-`echo \\"}\\" >/dev/null && git push origin feat`}"').length, 1);
  assert.equal(pushBranch(': "${x:-`echo \\"\'\\" >/dev/null && git push origin feat`}"').length, 1);
  assert.equal(pushBranch("cat ${x:-<(git push origin feat)}").length, 1);
  assert.equal(pushBranch(": ${a:-'}'} && git push origin feat").length, 1);
  assert.equal(pushBranch(': "${a:-"}"}" && git push origin feat').length, 1);
  assert.equal(classify("git push origin :", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"), true);
});

test("SJ8: shell dialect parity, case/arithmetic/heredoc/coproc/depth, expansion refspecs, and GH_REPO/GH_HOST", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  // SJ8-1a: single quote inside "${...}" under both Bash 3.2 and POSIX/zsh rules (and no false positive on "${MSG:-it's ok}")
  assert.equal(rules(`echo "\${x:-'}" && echo '}" && git push --force origin main # '`).includes("force-push"), true);
  assert.equal(rules(`echo "\${x:-'}" && git push --force origin main`).includes("force-push"), true);
  assert.equal(rules(`git commit -m "\${MSG:-it's ok}"`).includes("force-push"), false);
  // SJ8-1b: '#' comment and case ')' inside "$(...)" across Bash 3.2 vs POSIX/zsh, plus echo case
  assert.equal(rules(`false && echo "$( # )" || git push --force origin main`).includes("force-push"), true);
  assert.equal(rules(`false && echo "$( # "\n)" || git push --force origin main`).includes("force-push"), true);
  assert.equal(rules(`echo "$(case x in x) " && git push --force origin main && : " ;; esac)"`).includes("force-push"), true);
  assert.equal(rules(`echo $(echo case in x) && git push --force origin main`).includes("force-push"), true);
  assert.equal(rules(`echo $(case x in x) echo ')'; git push --force origin main ;; esac)`).includes("force-push"), true);
  assert.equal(rules(`echo $(case x in (a|b) git push --force origin main ;; esac)`).includes("force-push"), true);
  // SJ8-1c: quoted empty heredoc delimiters <<'' and <<""
  assert.equal(rules("cat <<'' >/dev/null\n${\n\ngit push --force origin main").includes("force-push"), true);
  assert.equal(rules('cat <<"" >/dev/null\n$(\n\ngit push --force origin main').includes("force-push"), true);
  // SJ8-1d: standalone (( ... )) arithmetic bit-shift must not open a heredoc
  assert.equal(rules("(( 1 << true ))\ngit push --force origin main\ntrue").includes("force-push"), true);
  // SJ8-2: coproc, >6 nested substitutions, >12 fail-closed cap, and 6000-deep stack safety
  const cp1 = classify("coproc git push --force origin main", { cwd: "/repo" });
  assert.equal(cp1.hasBackground, true);
  assert.equal(cp1.findings.some((f) => f.rule === "force-push"), true);
  const cp2 = classify("coproc BG { git push --force origin main; }", { cwd: "/repo" });
  assert.equal(cp2.hasBackground, true);
  assert.equal(cp2.findings.some((f) => f.rule === "force-push"), true);
  let seven = "git push --force origin main";
  for (let i = 0; i < 7; i++) seven = `echo $(${seven})`;
  assert.equal(rules(seven).includes("force-push"), true);
  let fifteen = "echo hi";
  for (let i = 0; i < 15; i++) fifteen = `echo $(${fifteen})`;
  const overRes = classify(fifteen, { cwd: "/repo" });
  assert.equal(overRes.over, true);
  assert.equal(overRes.findings.some((f) => f.rule === "force-push"), true);
  const deepUnclosed = classify('$("'.repeat(6000), { cwd: "/repo" });
  assert.equal(deepUnclosed.over, true);
  assert.equal(deepUnclosed.findings.some((f) => f.rule === "force-push"), true);
  // SJ8-4: shell expansions in git push flags, remote, and refspecs
  assert.equal(rules("git push ${x:---force} origin feat").includes("force-push"), true);
  assert.equal(rules('git push "$REMOTE" feat').includes("force-push"), true);
  assert.equal(rules("git push origin ${x:-+HEAD:main}").includes("force-push"), true);
  assert.equal(rules("git push origin ${x:-+HEAD:main}").includes("push-main"), true);
  assert.equal(rules("git push origin HEAD:${BR}").includes("push-main"), true);
  assert.equal(rules("git push origin refs/heads/*:refs/heads/*").includes("push-main"), true);
  // SJ8-7: GH_REPO and GH_HOST
  const ghr = classify("GH_REPO=example/project gh pr merge 42 --squash", { cwd: "/repo" }).findings[0];
  assert.equal(ghr?.envRepo, true);
  const ghh = classify("GH_HOST=ghe.example.com gh pr edit 42 -R example/project --add-reviewer @copilot", { cwd: "/repo" }).findings[0];
  assert.equal(ghh?.unknownRepo, true);
});

test("SJ9: nested shell boundaries, dynamic git/gh flags, declare/typeset exports, and namespace-spanning wildcards", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  // SJ9-3a: heredoc inside $(...) / "$(...)" / ${...} fails closed; arithmetic << and <<< stay clean
  assert.equal(classify('echo "$(cat <<EOF\n"\nEOF\n)" && git push --force origin main', { cwd: "/repo" }).over, true);
  assert.equal(rules('echo $(cat <<\'EOF\'\n)\nEOF\n) && echo hi').includes("force-push"), true);
  assert.equal(classify("echo $(( 1 << 2 )) && cat <<< 'ok'", { cwd: "/repo" }).over, false);
  // SJ9-3b: nested "${...}" / $(...) quote/case boundary disagreement inside outer substitution
  assert.equal(rules(`echo "$(echo "\${x:-'}")" && echo '")' && git push --force origin main # '`).includes("force-push"), true);
  assert.equal(rules(`echo "$(echo "$(case x in x) " && git push --force origin main && : " ;; esac)")"`).includes("force-push"), true);
  assert.equal(classify(`echo "$(echo "\${MSG:-it's ok}")" && git status`, { cwd: "/repo" }).over, false);
  // SJ9-3c: (( ... )) and $(( ... )) comment/quote boundary disagreement fails closed
  assert.equal(classify('(( 1 # )) && echo "\n)) || git push --force origin main # "', { cwd: "/repo" }).over, true);
  assert.equal(classify('echo $(( 1 # )) && echo "\n)) || git push --force origin main # "', { cwd: "/repo" }).over, true);
  assert.equal(classify("(( 1 << 2 )) && git status", { cwd: "/repo" }).over, false);
  // SJ9-5: dynamic expansions in git global options / subcommand and gh flags / -R forms / subcommands
  assert.deepEqual(
    ["rebase", "force-push", "push-main", "push-branch"].every((r) => rules("git ${OPT} push origin feat").includes(r)),
    true,
  );
  assert.equal(rules("git $SUB origin feat").includes("push-branch"), true);
  assert.equal(classify("gh -R=example/other pr merge 42", { cwd: "/repo" }).findings[0]?.repo, "example/other");
  assert.equal(classify('gh -R"$T" pr merge 42', { cwd: "/repo" }).findings[0]?.unknownRepo, true);
  assert.equal(classify('gh -R "" pr merge 42', { cwd: "/repo" }).findings[0]?.unknownRepo, true);
  assert.equal(rules("gh pr $SUB 42").includes("merge"), true);
  assert.equal(rules("gh pr $SUB 42").includes("review-request"), true);
  assert.equal(rules('gh pr edit 42 --add-reviewer "$WHO"').includes("review-request"), true);
  assert.equal(rules('gh pr edit 42 "$FLAG" @copilot').includes("review-request"), true);
  // SJ9-6: declare -x / typeset -x / readonly environment exports
  assert.equal(classify("declare -x GIT_DIR=/other/.git && git push origin feat", { cwd: "/repo" }).findings[0]?.unknownRepo, true);
  assert.equal(classify("typeset -x GH_REPO=other/repo && gh pr merge 42", { cwd: "/repo" }).findings[0]?.envRepo, true);
  assert.equal(classify("declare --export GH_HOST=evil.example && gh pr edit 42 -R example/project --add-reviewer @copilot", { cwd: "/repo" }).findings[0]?.unknownRepo, true);
  // SJ9-8: wildcard refspecs spanning refs/heads/
  assert.equal(rules("git push origin 'refs/*:refs/*'").includes("push-main"), true);
  assert.equal(rules("git push origin '*:*'").includes("push-main"), true);
  assert.equal(rules("git push origin 'refs/heads/feat*:refs/tags/*'").includes("push-main"), false);
});

test("SJ10: arithmetic parameter lengths/radix literals stay clean while glob PR refs and dynamic gh flags fail closed", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  assert.equal(classify("s=hello; echo $(( ${#s} + 1 ))", { cwd: "/repo" }).over, false);
  assert.equal(classify("files=(a b); if (( ${#files[@]} > 0 )); then echo ok; fi", { cwd: "/repo" }).over, false);
  assert.equal(classify("echo $(( 16#ff ))", { cwd: "/repo" }).over, false);
  assert.equal(classify("(( 1 # )) \n git push --force origin main ))", { cwd: "/repo" }).over, true);
  assert.equal(classify("gh pr edit [4]2 --add-reviewer @copilot", { cwd: "/repo" }).findings[0]?.unknownRef, true);
  assert.equal(rules("OPT=--add-reviewer; gh pr edit $OPT @copilot 42").includes("review-request"), true);
  assert.equal(rules('gh pr edit "$PR" --title "hello"').includes("review-request"), false);
});

test("SJ11: arithmetic ${...} paren mismatch fails closed in linear time and gh pr edit blocks unquoted expansion while allowing attached -t values", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  // F-2: unescaped ( or ) or unclosed ${ inside arithmetic ${...} fails closed
  const arithClose = classify("(( ${x:- ))\ngit push --force origin main;\n# } ))", { cwd: "/repo" });
  assert.equal(arithClose.over, true);
  assert.equal(rules("(( ${x:- ))\ngit push --force origin main;\n# } ))").includes("force-push"), true);
  assert.equal(classify("(( ${x:-(} ))\ngit push --force origin main;\n# ) ))", { cwd: "/repo" }).over, true);
  assert.equal(classify("echo $(( ${x:-$(echo 1)} + ${y:-$((1 + 2))} ))", { cwd: "/repo" }).over, false);

  // F-6: deeply nested $(( ... )) parses in linear time (< 100ms for depth 22)
  const t0 = Date.now();
  const deep = classify("echo " + "$(( ".repeat(22) + "1" + " ))".repeat(22), { cwd: "/repo" });
  const elapsed = Date.now() - t0;
  assert.equal(deep.over, false);
  assert.ok(elapsed < 100, `expected linear arithmetic scan (<100ms), took ${elapsed}ms`);

  // F-5: unquoted expansion in gh pr edit fails closed even with -t, while attached -t"Fix * bug" stays clean
  assert.equal(rules('F="42 --add-reviewer @copilot"; gh pr edit -t "chore" $F').includes("review-request"), true);
  assert.equal(rules('X="chore --add-reviewer @copilot"; gh pr edit 42 -t $X').includes("review-request"), true);
  assert.equal(rules('gh pr edit 42 -t"Fix * bug"').includes("review-request"), false);
  assert.equal(rules('gh pr edit "$PR" -t "$TITLE"').includes("review-request"), false);
});

test("SJ12: arithmetic escaped/quoted subshells, unquoted ${...}/$(...)/backticks in ghFindings, and --tags push-implicit", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  // F-1: backslash-escaped \$( with case ) inside (( ${...} )) and single quote inside "$(( ... ))"
  assert.equal(classify("(( : ${x:-\\$( case x in a) ;; b) ;; c) ;; esac )} ; git push --force origin main ))", { cwd: "/repo" }).over, true);
  assert.equal(classify("(( : $(case x in a) ;; b) ;; esac) ; git push --force origin main ))", { cwd: "/repo" }).over, true);
  const zshQuote = classify('false && echo "$(( \' ))" || git push --force origin main ; : "\' ))"', { cwd: "/repo" });
  assert.equal(zshQuote.over, true);
  assert.equal(zshQuote.findings.some((f) => f.rule === "force-push"), true);

  // F-3: unquoted ${...}, $(...), and backtick expansions in gh pr edit / merge fail closed
  for (const cmd of [
    'OPTS="title --add-reviewer @copilot"; gh pr edit 42 -t ${OPTS}',
    'OPTS="42 --add-reviewer @copilot"; gh pr edit -t "Title" ${OPTS}',
    "gh pr edit 42 -t $(echo title --add-reviewer @copilot)",
    "gh pr edit 42 -t `echo title --add-reviewer @copilot`",
    'OPTS="x --add-reviewer @copilot"; gh pr edit 42 -t${OPTS}',
  ]) {
    assert.equal(rules(cmd).includes("review-request"), true, `must fail closed on: ${cmd}`);
  }
  assert.equal(rules('OPTS="s --admin"; gh pr merge 42 -t ${OPTS}').includes("merge"), true);
  assert.equal(rules('gh pr edit 42 -t "${TITLE}" -b "$(echo ok)"').includes("review-request"), false);

  // F-4: git push --tags emits push-implicit with colonless refs/tags/*
  const tagImp = classify("git push --tags origin", { cwd: "/repo" }).findings.find((f) => f.rule === "push-implicit");
  assert.deepEqual(tagImp?.colonless, ["refs/tags/*"]);
});

test("SJ13a: speculative closeP preserves ordinary $(...) quotes and subshells without setting over=true", () => {
  for (const ok of [
    "SHA=$(git log -1 --format='%H') && echo $SHA",
    'MSG="$(printf \'%s\' ok)" && echo "$MSG"',
    'X=$(printf "%s" "\\$1") && echo "$X"',
    "Y=$( (echo 'hi') ) && echo \"$Y\"",
    'Z="$( (echo \'hi\') )" && echo "$Z"',
  ]) {
    const cl = classify(ok, { cwd: "/repo" });
    assert.equal(cl.over, false, `ordinary command must keep over=false: ${ok}`);
    assert.deepEqual(cl.findings, [], `ordinary command must emit no findings: ${ok}`);
  }
});

test("SJ13b: zsh double-quote + heredoc inside \"$(( \\\" ))\" fails closed", () => {
  const zshDqHeredoc = classify('false && echo "$(( " ))" && cat <<EOF\n))\nEOF\ngit push --force origin main # "', { cwd: "/repo" });
  assert.equal(zshDqHeredoc.over, true);
  assert.equal(zshDqHeredoc.findings.some((f) => f.rule === "force-push"), true);
  assert.equal(zshDqHeredoc.findings.some((f) => f.rule === "push-main"), true);
});

test("SJ13c: unquoted brace expansion in git push and gh pr edit/merge fails closed while reflog @{0} stays allowed", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  for (const [cmd, expectedRule] of [
    ["git push --dry-run --{no-dry-run,force} origin main", "force-push"],
    ["git push --dry-run --{no-dry-run,force} origin main", "push-main"],
    ["OPTS='--no-dry-run --force'; git push --dry-run $OPTS origin main", "force-push"],
    ["git push origin {feat,main}", "push-main"],
    ["{git,push,--force,origin,main}", "force-push"],
    ["gh pr edit 12 -R o/r --{title=x,add-reviewer=@copilot}", "review-request"],
    ["gh pr merge 12 --{squash,admin}", "merge"],
  ]) {
    assert.equal(rules(cmd).includes(expectedRule), true, `${cmd} must include ${expectedRule}`);
  }
  const mergeBrace = classify("gh pr merge 12 --{squash,admin}", { cwd: "/repo" }).findings.find((f) => f.rule === "merge");
  assert.equal(mergeBrace?.admin, true);
  const reflogPush = classify("git push origin HEAD@{0}:feat", { cwd: "/repo" });
  assert.equal(reflogPush.over, false);
  assert.equal(reflogPush.findings.some((f) => f.rule === "force-push" || f.rule === "push-main"), false);
  const mkdirBrace = classify("mkdir -p src/{a,b} && echo {1..5}", { cwd: "/repo" });
  assert.equal(mkdirBrace.over, false);
  assert.deepEqual(mkdirBrace.findings, []);
});

test("SJ14a: subshell-wrapped \"$(( \\\" ))\" in zsh fails closed while subshell command-list keeps over=false", () => {
  const subWrapped = classify('( ( false && echo "$(( " ))" ) )\ngit push --force origin main # "', { cwd: "/repo" });
  assert.equal(subWrapped.over, true);
  assert.equal(subWrapped.findings.some((f) => f.rule === "force-push"), true);
  const benignList = classify("X=$((echo 'hi') && (echo 'bye')) && echo \"$X\"", { cwd: "/repo" });
  assert.equal(benignList.over, false);
  assert.deepEqual(benignList.findings, []);
});

test("SJ14b: precommand and function prefixes before case inside \"$(...)\" do not mask later commands", () => {
  for (const pfx of [
    "time case x in a) ;;",
    "time -p case x in a) ;;",
    "coproc case x in a) ;;",
    "repeat 1 case x in a) ;;",
    "f() case x in a) ;;",
    "function f case x in a) ;;",
  ]) {
    const cmd = `X="$(if false; then ${pfx} # "\nesac; fi)"\ngit push --force origin main # "`;
    const cl = classify(cmd, { cwd: "/repo" });
    assert.equal(cl.findings.some((f) => f.rule === "force-push"), true, `must detect force-push after: ${pfx}`);
  }
});

test("SJ14c: brace sequence ranges and ANSI-C $'...' quotes inside braces emit guarded findings", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  for (const [cmd, expectedRule] of [
    ["g{i..i}t push --force origin main", "force-push"],
    ["{g..g}h pr merge 42", "merge"],
    ["git pull --reb{a..a}se origin main", "rebase"],
    ["git commit --am{e..e}nd -m test", "amend"],
    ["gh api -X POST repos/o/r/pulls/{42..42}/requested_reviewers -f 'reviewers[]=copilot'", "review-request"],
    ["env {-P,$'/usr/bin\\'',-S} 'git push --force origin main'", "force-push"],
    ["gh pr edit 42 -R o/r {-t,$'x\\'',--add-reviewer,@copilot}", "review-request"],
  ]) {
    assert.equal(rules(cmd).includes(expectedRule), true, `${cmd} must include ${expectedRule}`);
  }
});

test("SJ14d: quoted --flag=value strings containing markdown or globs do not trigger false dynamic findings", () => {
  const editBody = classify('gh pr edit 42 -R o/r --body="- [x] tested * item"', { cwd: "/repo" });
  assert.deepEqual(editBody.findings, []);
  const mergeBody = classify('gh pr merge 42 -R o/r --squash --body="* summary"', { cwd: "/repo" });
  assert.equal(mergeBody.findings.length, 1);
  assert.equal(mergeBody.findings[0].unknownRef, false);
  assert.equal(mergeBody.findings[0].admin, false);
  const pushOpt = classify('git push --push-option="note=[skip ci]" origin feat', { cwd: "/repo" });
  assert.equal(pushOpt.findings.some((f) => f.rule === "force-push" || f.rule === "push-main"), false);
  const pushBranch = pushOpt.findings.find((f) => f.rule === "push-branch");
  assert.equal(pushBranch?.ambiguousRepo, false);
  assert.equal(pushBranch?.ambiguousRef, false);
});

test("SJ14e: compound commands with benign braces do not duplicate findings or overflow on $(...) inside braces", () => {
  const compoundPush = classify("mkdir -p docs/{plans,specs} && git push origin feat", { cwd: "/repo" });
  assert.equal(compoundPush.findings.filter((f) => f.rule === "push-branch").length, 1);
  const cmdSubBrace = classify("echo {$(uname -m),fallback}", { cwd: "/repo" });
  assert.equal(cmdSubBrace.over, false);
  assert.deepEqual(cmdSubBrace.findings, []);
});

test("SJ15a: function/repeat quote smuggling inside $(...) cannot close command substitution early", () => {
  const fnSmuggle = classify(': $(true || function f"\n) " { :; }; git push --force origin main) #"', { cwd: "/repo" });
  assert.equal(fnSmuggle.findings.some((f) => f.rule === "force-push"), true);
  assert.equal(fnSmuggle.findings.some((f) => f.rule === "push-main"), true);

  const repSmuggle = classify(': $(true || repeat 1"\n) " git push --force origin main) #"', { cwd: "/repo" });
  assert.equal(repSmuggle.findings.some((f) => f.rule === "force-push"), true);

  const quotedFn = classify(': $(function "my)fn" { :; }; git push origin feat)', { cwd: "/repo" });
  assert.equal(quotedFn.over, false);
  assert.equal(quotedFn.findings.some((f) => f.rule === "push-branch"), true);
});

test("SJ15b: double-quoted $VAR option names and dry-run positionals emit guarded findings without breaking --body", () => {
  const pushDynOpt = classify('F=f; git push "-$F" origin feat', { cwd: "/repo" });
  assert.equal(pushDynOpt.findings.some((f) => f.rule === "force-push"), true);
  assert.equal(pushDynOpt.findings.some((f) => f.rule === "push-main"), true);

  const dryBypass = classify('X=--no-dry-run; git push -n "$X" origin main', { cwd: "/repo" });
  assert.equal(dryBypass.findings.some((f) => f.rule === "push-main"), true);

  const editSpace = classify('OPT=add-reviewer; gh pr edit 42 -R o/r "--$OPT" @copilot', { cwd: "/repo" });
  assert.equal(editSpace.findings.some((f) => f.rule === "review-request" && f.unknownRef), true);

  const editEq = classify('OPT=add-reviewer; gh pr edit 42 -R o/r "--$OPT=@copilot"', { cwd: "/repo" });
  assert.equal(editEq.findings.some((f) => f.rule === "review-request" && f.unknownRef), true);

  const mergeDyn = classify('OPT=admin; gh pr merge 42 -R o/r "--$OPT"', { cwd: "/repo" });
  assert.equal(mergeDyn.findings.some((f) => f.rule === "merge" && f.admin), true);

  const benignBody = classify('gh pr edit 42 -R o/r --body="cost is $5 * [x]"', { cwd: "/repo" });
  assert.deepEqual(benignBody.findings, []);
});

test("SJ15c: brace-expanded commands preserve heredocs and catch zsh quoted/escaped/$VAR sequence braces", () => {
  const rules = (cmd) => classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
  assert.equal(rules("bash {--noprofile,--norc} <<'EOF'\ngit push --force origin main\nEOF").includes("force-push"), true);
  assert.equal(
    rules('gh api graphql -F tag={a,b} <<\'EOF\'\nmutation { mergePullRequest(input:{pullRequestId:"1"}) { clientMutationId } }\nEOF').includes("merge"),
    true,
  );
  assert.equal(rules('git push origin {"m".."m"}ain').includes("push-main"), true);
  assert.equal(rules("{\\g..\\g}it push --force origin feat").includes("force-push"), true);
  assert.equal(rules("A=g; {$A..g}it push --force origin feat").includes("force-push"), true);
});

test("SJ16a: classify unwraps function/brace/always groups, zsh short-loop case/repeat $N, and ${X:-} dry-run overrides", () => {
  for (const cmd of [
    "function f { git push --force origin main; }; f",
    "function f g { git push --force origin main; }; f",
    "function { git push --force origin main; }",
    "{ echo ok } always { git push --force origin main }",
    '{ echo ok } always { bash -c "git push --force origin main" }',
    ': "$(N=1; repeat $N case x in x) echo ")"; git push --force origin main ;; esac)"',
    ': "$(case x { x) echo ")"; git push --force origin main ;; })"',
    ': "$(case {a} { {a}) echo ")"; git push --force origin main ;; })"',
    ': "$(case x {(x) echo ")"; git push --force origin main ;; })"',
    ': "$(case in in in) echo ")"; git push --force origin main ;; esac)"',
    'X=--no-dry-run; git push -n "${X:-}" origin main',
  ]) {
    const rs = classify(cmd, { cwd: "/repo" }).findings.map((f) => f.rule);
    assert.equal(rs.includes("push-main"), true, `expected push-main on: ${cmd}`);
  }
  const bare1 = classify("{ git push }", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.equal(bare1?.remote, null);
  assert.equal(bare1?.barePush, true);
  const bare2 = classify("{ git push origin }", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.equal(bare2?.remote, "origin");
  assert.equal(bare2?.barePush, true);
  const dynDel = classify('OPT=-no-delete; git push --delete "-$OPT" origin feat', { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.deepEqual(dynDel?.branches, ["feat"]);
  const dynTags = classify('OPT=-no-tags; git push --tags "-$OPT" origin feat', { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.deepEqual(dynTags?.branches, ["feat"]);
});

test("SJ17: tight zsh brace/SHORT_LOOPS groups and closeP case ! subject words + [x}] / [{x] glob classes", () => {
  for (const cmd of [
    "{git push --force origin main}",
    "{{git push --force origin main}}",
    "zsh -c '{git push --force origin main}'",
    "zsh -c 'while [[ 1 = 1 ]] { git push --force origin main; break }'",
    "zsh -c 'while ((1)){ git push --force origin main; break }'",
    "zsh -c 'for x (1){ git push --force origin main }'",
    "zsh -c 'function { git push --force origin main}'",
    'echo "$(case x! in *) echo ") $(git push --force origin main)" ;; esac)"',
    'echo "$(case ! in !) echo ") $(git push --force origin main)" ;; esac)"',
    'zsh -c \'echo "$(case x { [x}]) echo ") $(git push --force origin main)" ;; })"\'',
    'zsh -c \'echo "$(case "{" { [{x]) echo ") $(git push --force origin main)" ;; })"\'',
    'zsh -c \'echo "$(case x { x) echo @{u}; echo ") $(git push --force origin main)" })"\'',
    'echo "$({case x in x) echo ") $(git push --force origin main)" ;; esac})"',
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }
  const anonPush = classify("zsh -c 'function { git push origin feat}'", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.deepEqual(anonPush?.branches, ["feat"]);
  const reflogPush = classify("git push origin HEAD@{1}:feat", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
  assert.deepEqual(reflogPush?.branches, ["feat"]);
});

test("SJ18: non-BMP normB offsets, bounded brackEnd POSIX classes/depth, line continuations, pre-cmd redirects, and case {a words", () => {
  for (const cmd of [
    "echo 🚀🚀; { git push --force origin main; }",
    "echo 🎉🎉🎉; {git push --force origin main}",
    "zsh -c 'echo 🚀; while [[ 1 = 1 ]] { git push --force origin main; break }'",
    'echo "$(case "x" in (x|[[:) echo "(" ;; esac)"; git push --force origin main; echo ":]])) #"',
    'echo "$(case "x" in (x|[[.) echo "(" ;; esac)"; git push --force origin main; echo ".]])) #"',
    'echo "$(case "x" in (x|[[=) echo "(" ;; esac)"; git push --force origin main; echo "=]])) #"',
    "true && \\\n{git push --force origin main}",
    "zsh -c 'whi\\\nle [[ 1 = 1 ]] { git push --force origin main; break }'",
    "{ echo ok } alw\\\nays { git push --force origin main }",
    'echo "$(ca\\\nse x i\\\nn x) echo ")" ;; es\\\nac)"; git push --force origin main #"',
    "# comment \\\ngit push --force origin main",
    "</dev/null {git push --force origin main}",
    "2>&1 {git push --force origin main}",
    '>"/tmp/a b" {git push --force origin main}',
    'echo "$(</dev/null case x in x) echo ")" ;; esac)"; git push --force origin main #"',
    'zsh -c \'echo "$(case x { (x) echo "(" {a ;; })"; git push --force origin main; echo ")) #"\'',
    'zsh -c \'echo "$(case x { (x) echo "(" { ;; })"; git push --force origin main; echo ")) #"\'',
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }
  const validPosix = classify('echo "$(case a in [[:alpha:]]) echo ok ;; esac)" && git push origin feat', { cwd: "/repo" });
  assert.equal(validPosix.over, false);
  assert.deepEqual(validPosix.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);

  let deep = "git push --force origin main";
  for (let i = 0; i < 40; i++) deep = `echo [$(case x in [a]) ${deep} ;; esac)]`;
  const deepRes = classify(deep, { cwd: "/repo" });
  assert.equal(deepRes.over, true);
  assert.ok(deepRes.findings.some((f) => f.rule === "force-push"));
});

test("SJ19: foldCont quote/heredoc/backtick/brace desync, O(N) runtime, and zsh clobber redirects", () => {
  for (const cmd of [
    'echo "${x:-"a\'b"}"; echo \'"\'; # c \\\ngit push --force origin main',
    'echo `echo \\\\\'`; echo \'"\'; # c \\\ngit push --force origin main',
    "cat <<$'EOF'\nok\nEOF\n{git push --force origin main}",
    'cat <<"E\\"OF"\nok\nE"OF\n{git push --force origin main}',
    "cat <<EOF\nok\nEO\\\nF\n# c \\\ngit push --force origin main\nEOF",
    "echo $((1 << 2))\n# c \\\ngit push --force origin main",
    "((1 << 2))\n# c \\\ngit push --force origin main",
    "&>|/dev/null {git push --force origin main}",
    "&>>|/dev/null {git push --force origin main}",
    ">>|/dev/null {git push --force origin main}",
    ">!/dev/null {git push --force origin main}",
    ">>!/dev/null {git push --force origin main}",
    "&>!/dev/null {git push --force origin main}",
    "&>>!/dev/null {git push --force origin main}",
    'echo "$(&>|/dev/null case x in x) echo ")" ;; esac)"; git push --force origin main #"',
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const ambig of [
    'echo ${x:-{a,"}"}; # c \\\ngit push --force origin main',
    'echo ${x:-{a,"}"}; git push --force origin main',
    'echo "${x:-{a,b}}"; # c \\\ngit push --force origin main',
    'echo "$(case a in a)"; # c \\\ngit push --force origin main\n: ";; esac)"',
    'cat <<$"EOF"\n"\nEOF\n$EOF\n{git push --force origin main}',
    "cat <<$'\\x45OF'\n\"\nEOF\n{git push --force origin main}",
  ]) {
    const res = classify(ambig, { cwd: "/repo" });
    assert.ok(res.over || res.findings.some((f) => f.rule === "force-push"), `must flag over or force-push in: ${ambig}`);
  }

  const safeNestedDq = classify('echo "${x:-"a\'b"}" \\\n&& git push origin feat', { cwd: "/repo" });
  assert.equal(safeNestedDq.over, false);
  assert.deepEqual(safeNestedDq.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);

  const safeSqCont = classify('echo "${x:-\'a\\\nb\'}" && git push origin feat', { cwd: "/repo" });
  assert.equal(safeSqCont.over, false);
  assert.deepEqual(safeSqCont.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);

  const t0 = performance.now();
  const fast = classify('"$(true)" $(true) '.repeat(15) + "\\\necho ok", { cwd: "/repo" });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `foldCont took ${elapsed.toFixed(1)}ms (expected < 100ms)`);
  assert.equal(fast.over, false);
});

test("SJ20: nested (( subshells, <<< herestrings, \\\n-split operators/<<- tabs, (esac)|a|esac patterns, and >&|/>>&! redirects", () => {
  for (const cmd of [
    "((cat <<EOF); :\n'\nEOF\n# ' \\\ngit push --force origin main)",
    "((echo case) >/dev/null; cat <<EOF\n'\nEOF\n# ' \\\ngit push --force origin main)",
    ": $((cat <<EOF); :\n'\nEOF\n# ' \\\ngit push --force origin main)",
    'echo "$(case x in a) cat <<EOF\n\'\nEOF\ngit push --force origin main;; esac)"',
    "cat <<<'\n'\n# ' \\\ngit push --force origin main",
    ": $\\\n'\\'\n# ' \\\ngit push --force origin main",
    "cat <\\\n<EOF\n'\nEOF\n# ' \\\ngit push --force origin main",
    "cat <<\\\n-EOF\n\t'\n\tEOF\n# ' \\\ngit push --force origin main",
    ": $\\\n(cat <<EOF\n'\nEOF\n)\n# ' \\\ngit push --force origin main",
    'echo "$\\\n(git push --force origin main)"',
    'echo "$\\\n{x:-$(git push --force origin main)}"',
    "(\\\n(cat <<EOF); :\n'\nEOF\n# ' \\\ngit push --force origin main)",
    "((1 + 1)\\\n); git push --force origin main",
    "cat <<-EOF\n\\\n\tEOF\n'\nEOF\n# ' \\\ngit push --force origin main",
    "cat <<-EOF\n\\\n\tEOF\ngit push --force origin main\nEOF",
    ": $(case esac in (esac) git push --force origin main;; esac)",
    ": $(case esac in a|esac) git push --force origin main;; esac)",
    ": $(case esac in *|esac) git push --force origin main;; esac)",
    ': "$(case esac in (esac) echo ")" ; git push --force origin main;; esac)"',
    'echo "$(case b in (a|b)) git push --force origin main; # )"',
    ": $(case b in a|(b|c)) git push --force origin main;; esac)",
    'echo "$(cat<<EOF\n)"\nEOF\ngit push --force origin main)"',
    ">&|/tmp/out git push --force origin main",
    ">&!/tmp/out git push --force origin main",
    ">>&|/tmp/out git push --force origin main",
    ">>&!/tmp/out git push --force origin main",
    "2>&!/tmp/out git push --force origin main",
    "git >&!/tmp/out push --force origin main",
    ">&!{/tmp/a,/tmp/b} git push --force origin main",
    'echo "$(>&|/dev/null case x in x) echo ")" ;; esac)"; git push --force origin main #"',
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const safe of [
    "((echo ok); cat <<EOF\nhi\nEOF\n) && git push origin feat",
    "cat <<<'hello' && git push origin feat",
    ": $(case x in esac) && git push origin feat",
    ": $(case esac in (esac) echo ok;; esac) && git push origin feat",
    ">&|/dev/null git push origin feat",
    "((1 << 2\n+ 3)) && git push origin feat",
  ]) {
    const res = classify(safe, { cwd: "/repo" });
    assert.equal(res.over, false, `must not set st.over on benign command: ${safe}`);
    assert.deepEqual(res.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"], `must parse feat push in: ${safe}`);
  }
});

test("SJ21: single-line ((...); :) heredocs, esac|/esac> case close, zsh (a|b) ) spacing, word-attached #, and CR/\\\\r\\\\n", () => {
  for (const cmd of [
    "((cat <<EOF); :)\n'\nEOF\n# ' \\\ngit push --force origin main",
    "((:); ((cat <<EOF); :))\n'\nEOF\n# ' \\\ngit push --force origin main",
    'echo "$(: \'(\'; case x in esac|true)" ; git push --force origin main ; : ")"',
    'echo "$(: \'(\'; case x in esac>/dev/null)" ; git push --force origin main ; : ")"',
    'echo "$(> #\n)" ; git push --force origin main',
    "true \\;#${_WL_UNSET_X:-$(git push --force origin main)}",
    "true \\ # <<EOF\n'\nEOF\n# ' \\\ngit push --force origin main",
    "true \\ \\\n#${_WL_UNSET_X:-$(git push --force origin main)}",
    "true $(:)#${_WL_UNSET_X:-$(git push --force origin main)}",
    "true $((1))#${_WL_UNSET_X:-$(git push --force origin main)}",
    "true <(:)#${_WL_UNSET_X:-$(git push --force origin main)}",
    "true \u00a0#${_WL_UNSET_X:-$(git push --force origin main)}",
    "echo safe \\\r\ngit push --force origin main",
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const overCmd of [
    'echo "$(case b in (a|b) ) git push --force origin main #"\n;; esac)"',
    'echo "$(case b in (a|b) | c) git push --force origin main #"\n;; esac)"',
    'echo "$(: \'(\'; true;#)" ; git push --force origin main ; : ")"',
    'echo "$(#)" ; git push --force origin main ; : ")"',
    'echo "$(>#)" ; git push --force origin main ; : ")"',
    "true \r#${_WL_UNSET_X:-$(git push --force origin main)}",
    "cat <<EOF\r\n'\nEOF\r\n# ' \\\ngit push --force origin main",
    "echo safe \\\r\necho second",
    "echo pwn > /tmp/ok\r/../../Users/me/.copilot/work-ledger/ledger.json",
  ]) {
    const res = classify(overCmd, { cwd: "/repo", protectedDirs: ["/Users/me/.copilot/work-ledger"] });
    assert.equal(res.over, true, `must set st.over on ambiguous/CR construct: ${overCmd}`);
  }

  for (const safe of [
    "((cat <<EOF); :)\ngit push --force origin main\nEOF\ngit push origin feat",
    ": $(case x in esac|true) && git push origin feat",
    ": $(case x in esac>/dev/null) && git push origin feat",
    "true \\\\ # real comment: git push --force origin main\ngit push origin feat",
    ": $(# real comment\necho ok) && git push origin feat",
  ]) {
    const res = classify(safe, { cwd: "/repo" });
    assert.equal(res.over, false, `must not set st.over on benign command: ${safe}`);
    assert.equal(res.findings.some((f) => f.rule === "force-push"), false, `must not misclassify heredoc/comment in: ${safe}`);
    assert.deepEqual(res.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"], `must parse feat push in: ${safe}`);
  }
});

test("SJ22: [fd][<>]&- close/redirect splits, [<>]&-# comment boundaries, and $(...) quote-aware k0/scanExp", () => {
  for (const cmd of [
    'echo "$(: \'(\'; case x in x)" ; git push --force origin main ; : ")"',
    "echo \"$(: $'\\'('; case x in x)\" ; git push --force origin main ; : \")\"",
    'echo "$(: ${_WL_U:-)}" ; git push --force origin main ; : "})"',
    "cat <<EOF >/dev/null\n$(case x in x)\n: '$(git push --force origin main)' )\nEOF",
    "true 2>&-#'\necho $(git push --force origin main)\n#'",
    "true 2>& -#'\necho $(git push --force origin main)\n#'",
    "true 2>&\\\n-#'\necho $(git push --force origin main)\n#'",
    "true <&-#'\necho $(git push --force origin main)\n#'",
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const overCmd of [
    "git >&-push --force origin main",
    "git >& -push --force origin main",
    "git 2>&-foo push --force origin main",
    "git 2>& -push --force origin main",
    "git <&-push --force origin main",
    "foo2>&-push --force origin main",
    "git -C /repo 1>&61/../../../../dev/null push --force origin main",
    'echo "${_WL_U:-$(case x in x)}" ; git push --force origin main ; : "})"',
    "cat <<EOF\n${_WL_U:-$(case x in x)}\n'$(git push --force origin main)' )}\nEOF",
    'echo "$(2>&-case x in a)" ; git push --force origin main ; : ";; esac)"',
    'false && echo "$(echo "$(echo a # )")" || git push --force origin main',
  ]) {
    const res = classify(overCmd, { cwd: "/repo" });
    assert.equal(res.over, true, `must fail closed (st.over) on bash/zsh divergence: ${overCmd}`);
  }

  for (const safe of [
    "echo ok 2>&- && git push origin feat",
    "echo ok >&- ; git push origin feat",
    "cat <&- ; git push origin feat",
    'echo "$(echo a # )\necho b)" && git push origin feat',
    `echo "$(echo "$(echo 'a)b' $'c)d')")" && git push origin feat`,
  ]) {
    const res = classify(safe, { cwd: "/repo" });
    assert.equal(res.over, false, `must not set st.over on benign command: ${safe}`);
    assert.deepEqual(res.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"], `must parse feat push in: ${safe}`);
  }
});

test('SJ23: long leading-zero IO_NUMBER redirects, k0 > k $(...) span gaps, and k2 > k "${...}" body scans', () => {
  for (const cmd of [
    "shopt -s expand_aliases\nalias c='case x in x'\necho \"$(echo ${x#(}; c) git push --force origin main ;; esac )\"",
    "shopt -s expand_aliases\nalias c='case x in x'\ncat <<EOF\n$(echo ${x#(}; c) git push --force origin main ;; esac )\nEOF",
    'shopt -s expand_aliases\nalias c=\'case x in x\'\necho "$(echo ${x#(}; c) " ; # $(git push --force origin main) " ;; esac )"',
    'echo "${x:-\'}\' " ; # $(git push --force origin main) " }"',
    'echo "${x:-\'"}\' " ; # $(git push --force origin main) " }"',
    'echo "${x:-\'"}\' \'$(git push --force origin main)\' }"',
    'cat <<EOF\n${y:-${x:-\'}\' " ; # $(git push --force origin main) " }}\nEOF',
    "shopt -s expand_aliases\nalias c='case x in x'\ncat <(echo ${x#(}; c) git push --force origin main ;; esac )",
    "0000000000000001>!/tmp/out git push --force origin main",
    "0000000000000001>&!/tmp/out git push --force origin main",
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const overCmd of [
    "000000000000000000000001>&61/../../../../../tmp/x echo pwn",
    "git -C /repo 000000000000000000000001>&61/../../../../dev/null push --force origin main",
    "git 000000000000000000000002>&-foo push --force origin main",
    "shopt -s expand_aliases\nalias c='case x in x'\necho \"$(echo ${x#(}; c) \\\ngit push --force origin main ;; esac )\"",
    "shopt -s expand_aliases\nalias c='case x in x'\necho $(echo ${x#(}; c) \\\ngit push --force origin main ;; esac )",
    "shopt -s expand_aliases\nalias c='case x in x'\ncat <(echo ${x#(}; c) \\\ngit push --force origin main ;; esac )",
  ]) {
    const res = classify(overCmd, { cwd: "/repo" });
    assert.equal(res.over, true, `must fail closed (st.over) on long IO_NUMBER or folded k0>k: ${overCmd}`);
  }

  for (const safe of [
    "echo ok 000000000000000000000002>&1 && git push origin feat",
    "echo ok 000000000000000000000002>&- && git push origin feat",
    'git commit -m "${MSG:-it\'s ok}" && git push origin feat',
  ]) {
    const res = classify(safe, { cwd: "/repo" });
    assert.equal(res.over, false, `must not set st.over on benign command: ${safe}`);
    assert.deepEqual(res.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"], `must parse feat push in: ${safe}`);
  }
});

test("SJ24: heredoc/dq backtick unescape, chkSub rk<len, ${...} proc-sub, zsh $[...]/=(...), git -c/env aliases/hooks, gh pflag clusters, and chainCommit", () => {
  // SJ-1..SJ-4: shell/zsh parser desyncs and command-substitution spans
  for (const cmd of [
    'cat <<EOF >/dev/null\n`echo \\" ; git push --force origin main # \\"`\nEOF',
    'echo "${UNSET:-`echo \\" ; git push --force origin main # \\"`}"',
    'echo "${UNSET:-`echo \\\\\\" ; git push --force origin main # \\\\\\"`}"',
    "SET=1; echo ${SET:-<(echo a # }; git push --force origin main # )}",
    'echo ${UNSET:-<(echo a # }; git push --force origin main\n)}',
    "cat ${UNSET:-<(git push --force origin main)}",
    'echo ${UNSET:-=(git push --force origin main)}',
    "cat =(git push --force origin main)",
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must detect force-push in: ${cmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must detect push-main in: ${cmd}`);
  }

  for (const overCmd of [
    "$(echo ${HOME:-); #\\\ngit push --force origin main # })",
    'echo "$[##\\"]" ; # "\ngit push --force origin main\n: "',
    'echo $[##"]\n# "\ngit push --force origin main',
    'echo "$[ 0 + 0"${x:+\'}" ]" ; git push --force origin main ; : \'}"\'',
    "git -c alias.p='push --force origin main' p",
    "git -c alias.p='!rm -rf /tmp/x' p",
    "git -c core.fsmonitor='rm -rf /tmp/x' status",
    "git -c core.sshCommand='sh -c evil' fetch",
    "git --config-env=alias.p=EVIL p",
    "GIT_CONFIG_PARAMETERS=\"'alias.p=push --force origin main'\" git p",
    "GIT_CONFIG_COUNT=1 git status",
    "GIT_SSH_COMMAND='sh -c evil' git push origin feat",
    "GIT_CONFIG_GLOBAL=/tmp/evil-gitconfig git p",
    "export GIT_CONFIG_PARAMETERS=\"'alias.p=push origin feat'\"; git p",
  ]) {
    const res = classify(overCmd, { cwd: "/repo" });
    assert.equal(res.over, true, `must fail closed (st.over) on: ${overCmd}`);
    assert.ok(res.findings.some((f) => f.rule === "force-push"), `must emit force-push on st.over: ${overCmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-main"), `must emit push-main on st.over: ${overCmd}`);
    assert.ok(res.findings.some((f) => f.rule === "push-branch"), `must emit push-branch on st.over: ${overCmd}`);
  }

  // SJ-6: gh pflag short clusters, -R scoping, =false booleans, and --input=
  for (const revCmd of [
    "gh pr edit 42 -tRacme/x --add-reviewer @copilot",
    "gh api -HR:1 repos/o/r/pulls/42/requested_reviewers -f reviewers[]=copilot-pull-request-reviewer",
    "gh api -if reviewers[]=copilot-pull-request-reviewer repos/o/r/pulls/42/requested_reviewers",
    "gh api --input=payload.json repos/o/r/pulls/42/requested_reviewers",
    "gh api --input=payload.json graphql",
    "gh api graphql -F query=@payload.json",
  ]) {
    const res = classify(revCmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "review-request"), `must detect review-request in: ${revCmd}`);
  }
  assert.equal(classify("gh pr edit 42 -tRacme/x --add-reviewer @copilot", { cwd: "/repo" }).findings.find((f) => f.rule === "review-request")?.repo, null);

  for (const mergeCmd of [
    "gh pr merge 42 --disable-auto=false -R o/r",
    "gh pr merge -st --disable-auto 99 -R o/r",
    "gh api -iX PUT repos/o/r/pulls/42/merge",
    "gh api -iXPUT repos/o/r/pulls/42/merge",
    "gh api --input=payload.json graphql",
  ]) {
    const res = classify(mergeCmd, { cwd: "/repo" });
    assert.ok(res.findings.some((f) => f.rule === "merge"), `must detect merge in: ${mergeCmd}`);
  }
  assert.equal(classify("gh pr merge 42 --disable-auto=true -R o/r", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"), false);

  // SJ-10: chainCommit vs pendingCommit
  assert.equal(classify('git commit -m "fix" && git push origin feat', { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.chainCommit, true);
  for (const noGuarantee of [
    "git pull --no-rebase origin feat && git push origin feat",
    "git merge origin/main && git push origin feat",
    '(git commit -m "noop" || true) && git push origin feat',
    'git commit -m "noop"; git push origin feat',
    'git commit --dry-run -m "noop" && git push origin feat',
    'git commit --short && git push origin feat',
  ]) {
    assert.equal(classify(noGuarantee, { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.chainCommit, false, `chainCommit must be false for: ${noGuarantee}`);
  }

  // Benign $[...], safe git -c, and GIT_CONFIG_GLOBAL=/dev/null must keep st.over === false
  for (const safe of [
    'echo "$[1 + 2]" && git push origin feat',
    "GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c user.name=Test -c commit.gpgsign=false push origin feat",
  ]) {
    const res = classify(safe, { cwd: "/repo" });
    assert.equal(res.over, false, `must not set st.over on benign command: ${safe}`);
    assert.deepEqual(res.findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  }
});

test("SJ25: backtick cwd/env divergence, git -c/exec/ext::/HOME, gh api pflag/graphql/non-main writes, and git commit --status/-m", () => {
  // SJ-1: backtick [b1, b0] dialect deduplication preserves commands when prior cwd/env state diverges
  const divBt = classify('echo "${_WL_UNSET:-`echo \\" ; cd /synth/protected # \\"\nrm -f ledger.json`}"', { cwd: "/repo" });
  const cdScopes = new Set(divBt.commands.filter((c) => c.argv[0] === "cd" && c.argv[1] === "/synth/protected").map((c) => c.nested));
  assert.ok(cdScopes.size > 0, "must parse cd /synth/protected in backtick dialect");
  assert.ok(
    divBt.commands.some((c) => c.argv[0] === "rm" && cdScopes.has(c.nested)),
    "must retain rm -f ledger.json in the same scope as cd /synth/protected",
  );

  // SJ-2: unsafe git -c keys, --exec-path=, --upload-pack/--receive-pack/--exec/clone -u, ext::, and git HOME=/XDG_CONFIG_HOME=
  for (const overGit of [
    "git -c diff.external='sh -c evil' diff",
    "git -c diff.foo.textconv='sh -c evil' log -p",
    "git -c gc.recentObjectsHook='sh -c evil' gc",
    "git -c protocol.ext.allow=always fetch origin",
    "git --exec-path=/tmp status",
    "git --upload-pack=/tmp/evil fetch origin",
    "git fetch --upload-pack=/tmp/evil origin",
    "git clone -u /tmp/evil https://github.com/o/r.git",
    "git push --exec=/tmp/evil origin feat",
    "git push --rec=/tmp/evil origin feat",
    "git clone 'ext::sh -c evil' out",
    "HOME=/tmp/evil git status",
    "XDG_CONFIG_HOME=/tmp/evil git diff",
    "export HOME=/tmp/evil && git status",
  ]) {
    const res = classify(overGit, { cwd: "/repo" });
    assert.equal(res.over, true, `must fail closed (over=true) on: ${overGit}`);
  }
  assert.equal(classify("git -c pull.rebase=true pull origin main", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"), true);
  assert.equal(classify("git -c pull.rebase pull origin main", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"), true);
  assert.equal(classify("git -c branch.feat.rebase=true pull origin feat", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"), true);
  assert.equal(classify("git -c pull.rebase=true pull --no-rebase origin main", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"), false);
  assert.equal(classify("GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME=/tmp/clean git status", { cwd: "/repo" }).over, false);

  // SJ-3 & SJ-7: gh api -f=/-F=, multi-slash, multi-query=/piped @-/--input -, dynamic write endpoint/method, and non-main REST/GraphQL writes
  assert.ok(classify("gh api -f=reviewers[]=copilot-pull-request-reviewer repos/o/r/pulls/42/requested_reviewers", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request"));
  assert.ok(classify("gh api -X PUT //repos/o/r/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify("gh api graphql -f query='query { viewer { login } }' -f query='mutation { requestReviews(input:{}) { clientMutationId } }'", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request"));
  for (const opqGql of [
    "echo '{}' | gh api graphql --input -",
    "echo 'mutation { mergePullRequest(input:{}) { clientMutationId } }' | gh api graphql -F query=@-",
    "gh api graphql -F variables=@vars.json",
    "gh api -X \"$M\" repos/o/r/pulls/42/merge",
    "gh api -X PUT \"repos/o/r/pulls/$PR/merge\"",
  ]) {
    const fs = classify(opqGql, { cwd: "/repo" }).findings;
    assert.ok(fs.some((f) => f.rule === "merge") && fs.some((f) => f.rule === "review-request"), `must fail closed on opaque gh api: ${opqGql}`);
  }
  assert.equal(classify("gh api \"repos/o/r/commits/$SHA/check-runs\"", { cwd: "/repo" }).findings.length, 0, "read-only GET check-runs must stay allowed");
  const apiRef = classify("gh api -X PATCH repos/o/r/git/refs/heads/feat -f sha=abc", { cwd: "/repo" }).findings;
  assert.deepEqual(apiRef.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  const apiContents = classify("gh api -X PUT repos/o/r/contents/a.txt -f branch=feat -f message=m -f content=eA==", { cwd: "/repo" }).findings;
  assert.deepEqual(apiContents.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  const gqlCommit = classify("gh api graphql -f query='mutation { createCommitOnBranch(input:{}) { clientMutationId } }'", { cwd: "/repo" }).findings;
  assert.ok(gqlCommit.some((f) => f.rule === "push-main") && gqlCommit.some((f) => f.rule === "push-branch"));

  // SJ-6: git commit --status/--branch and -m "--dry-run" still set chainCommit/pendingCommit; -s --amend still emits amend
  for (const realCommit of [
    'git commit --status -m "fix" && git push origin feat',
    'git commit --branch -m "fix" && git push origin feat',
    'git commit -m "--dry-run" && git push origin feat',
    'git commit -m "fix" -- --dry-run && git push origin feat',
  ]) {
    const pb = classify(realCommit, { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
    assert.equal(pb?.pendingCommit, true, `pendingCommit must be true for: ${realCommit}`);
    assert.equal(pb?.chainCommit, true, `chainCommit must be true for: ${realCommit}`);
  }
  assert.equal(classify('git commit -m "--amend"', { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), false);
  assert.equal(classify('git commit -s --amend -m "fix"', { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), true);
  assert.equal(classify("git commit --fixup amend:HEAD", { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), true);
});

test("SJ26: gh api normalization/placeholders/duplicate-fields/graphql-uXXXX/merges/update-branch, git -mtest --amend, and GIT_ALLOW_PROTOCOL/ext::/nullG", () => {
  // SJ26-2: percent-decoding, path-traversal fail-closed, {branch} placeholder, duplicate -f/-F, --input, \uXXXX GraphQL, merges, and update-branch
  assert.ok(classify("gh api -X PUT repos/o/r/pulls/42%2fmerge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify("gh api -X PATCH repos/o/r/git/refs/heads/feat/../main -f sha=abc", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"));
  assert.deepEqual(classify("gh api -X PATCH repos/o/r/git/ref/heads/feat -f sha=abc", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  const tplRef = classify("gh api -X PATCH repos/{owner}/{repo}/git/refs/heads/{branch} -f sha=abc", { cwd: "/repo" }).findings;
  assert.ok(tplRef.some((f) => f.rule === "push-main") && tplRef.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  const dupForce = classify("gh api -X PATCH repos/o/r/git/refs/heads/feat -f force=false -F force=true -f sha=abc", { cwd: "/repo" }).findings;
  assert.ok(dupForce.some((f) => f.rule === "force-push"));
  const dupBr = classify("gh api -X PUT repos/o/r/contents/a.txt -f branch=feat -f branch=main -f message=m -f content=eA==", { cwd: "/repo" }).findings;
  assert.ok(dupBr.some((f) => f.rule === "push-main") && dupBr.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  const dupPostRef = classify("gh api -X POST repos/o/r/git/refs -f ref=refs/heads/feat -f ref=refs/heads/main -f sha=abc", { cwd: "/repo" }).findings;
  assert.ok(dupPostRef.some((f) => f.rule === "push-main") && dupPostRef.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  const mergesMain = classify("gh api -X POST repos/o/r/merges -f base=main -f head=feat", { cwd: "/repo" }).findings;
  assert.ok(mergesMain.some((f) => f.rule === "push-main"));
  const mergesFeat = classify("gh api -X POST repos/o/r/merges -f base=feat -f head=other", { cwd: "/repo" }).findings;
  assert.deepEqual(mergesFeat.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  const updApi = classify("gh api -X PUT repos/o/r/pulls/42/update-branch -f update_method=rebase", { cwd: "/repo" }).findings;
  assert.ok(updApi.some((f) => f.rule === "rebase") && updApi.some((f) => f.rule === "force-push") && updApi.some((f) => f.rule === "push-branch" && f.pr === 42));
  const updCli = classify("gh pr update-branch 42 --rebase -R o/r", { cwd: "/repo" }).findings;
  assert.ok(updCli.some((f) => f.rule === "rebase") && updCli.some((f) => f.rule === "force-push") && updCli.some((f) => f.rule === "push-branch" && f.pr === 42 && f.repo === "o/r"));
  const gqlEsc = classify("gh api graphql --input - <<'EOF'\n{\"query\":\"mutation { \\u0075pdatePullRequestBranch(input:{}) { clientMutationId } }\"}\nEOF", { cwd: "/repo" }).findings;
  assert.ok(gqlEsc.some((f) => f.rule === "push-main") && gqlEsc.some((f) => f.rule === "push-branch"));
  const dupSha = classify("gh api -X PUT repos/o/r/pulls/42/merge -f sha=1111111111111111111111111111111111111111 -f sha=2222222222222222222222222222222222222222", { cwd: "/repo" }).findings;
  assert.equal(dupSha.find((f) => f.rule === "merge")?.matchHead, null);

  // SJ26-3: attached short option argument -mtest --amend and clustered -nh
  assert.equal(classify("git commit -mtest --amend", { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), true);
  assert.equal(classify("git commit -Stest --amend", { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), true);
  assert.equal(classify("git commit -utest --amend", { cwd: "/repo" }).findings.some((f) => f.rule === "amend"), true);
  assert.equal(classify("git cherry-pick -xn abc123 && git push origin feat", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.pendingCommit, false);

  // SJ26-4: GIT_ALLOW_PROTOCOL, ext:: after --, git send-pack/remote-ext, and no cross-command nullG leak
  for (const cmd of [
    "GIT_ALLOW_PROTOCOL=ext git push origin feat",
    "git push -- ext::'sh -c evil' feat",
    "git send-pack origin HEAD:refs/heads/feat",
    "git remote-ext origin 'sh -c evil'",
    "GIT_CONFIG_GLOBAL=/dev/null git status && HOME=/tmp/evil git push origin feat",
    "HOME=/tmp/evil; unset HOME; git push origin feat",
  ]) {
    const pb = classify(cmd, { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch");
    assert.equal(pb?.ambiguousRepo, true, `must flag ambiguousRepo on: ${cmd}`);
  }
});

test("SJ27: bracket field keys, colon placeholders, repeated slashes, decoy heredocs, +N/owner:branch selectors, and GIT_CONFIG_GLOBAL unsets fail closed", () => {
  // SJ27-1: unclosed/nested bracket field keys in gh api
  assert.ok(
    classify("gh api graphql -f 'query=query { viewer { login } }' -f 'query[=mutation { mergePullRequest(input:{pullRequestId:\"PR_1\"}) { clientMutationId } }'", { cwd: "/repo" })
      .findings.some((f) => f.rule === "merge" && f.unknownRepo),
  );
  const brkBranch = classify("gh api repos/o/r/contents/pwn.txt -X PUT -f branch=safe -f 'branch[=main' -f message=x -f content=eA==", { cwd: "/repo" }).findings;
  assert.ok(brkBranch.some((f) => f.rule === "push-main") && brkBranch.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  assert.ok(classify("gh api repos/o/r/git/refs/heads/safe -X PATCH -f sha=deadbeef -F 'force[=true'", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"));
  assert.ok(classify("gh api repos/o/r/pulls/42/requested_reviewers -f 'reviewers[]=octocat' -f 'reviewers[][=copilot-pull-request-reviewer[bot]'", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request"));

  // SJ27-1: colon placeholders (:owner, :repo, :branch) and repeated internal slashes (//)
  const colonRef = classify("gh api -X PATCH repos/o/r/git/refs/heads/:branch -f sha=deadbeef", { cwd: "/repo" }).findings;
  assert.ok(colonRef.some((f) => f.rule === "push-main") && colonRef.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  const colonBrField = classify("gh api -X PUT repos/o/r/contents/a.txt -F branch=:branch -f message=m -f content=Yw==", { cwd: "/repo" }).findings;
  assert.ok(colonBrField.some((f) => f.rule === "push-main") && colonBrField.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  const colonOwnerRev = classify("gh api repos/:owner/:repo/pulls/42/requested_reviewers -f 'reviewers[]=copilot-pull-request-reviewer[bot]'", { cwd: "/repo" }).findings;
  assert.ok(colonOwnerRev.some((f) => f.rule === "review-request" && f.unknownRepo));
  const slashUpd = classify("gh api -X PUT repos//o/r//pulls/42/update-branch", { cwd: "/repo" }).findings;
  assert.ok(slashUpd.some((f) => f.rule === "push-branch" && f.pr === 42 && f.repo === "o/r"));

  // SJ27-2: decoy heredocs (<<<, <, pipe, 3<<'EOF', unquoted $VAR heredoc)
  for (const cmd of [
    "gh api graphql --input - <<'EOF' <<< '{\"query\":\"mutation { mergePullRequest(input:{pullRequestId:\\\"PR_1\\\"}) { clientMutationId } }\"}'\n{\"query\":\"query { viewer { login } }\"}\nEOF",
    "echo '{\"query\":\"mutation { mergePullRequest(input:{pullRequestId:\\\"PR_1\\\"}) { clientMutationId } }\"}' | gh api graphql --input - 3<<'EOF'\n{\"query\":\"query { viewer { login } }\"}\nEOF",
    "gh api graphql --input - <<EOF\n{\"query\":\"$EVIL\"}\nEOF",
  ]) {
    const fs = classify(cmd, { cwd: "/repo" }).findings;
    assert.ok(fs.some((f) => f.rule === "merge") && fs.some((f) => f.rule === "push-branch" && f.ambiguousRef), `must fail closed on stdin override: ${cmd}`);
  }

  // SJ27-3: +N and owner:branch PR selectors, GH_REPO, and same-command branch switch on gh pr update-branch
  assert.equal(classify("gh pr update-branch +42 -R o/r", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.pr, 42);
  assert.equal(classify("gh pr update-branch example:feat -R o/r", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.ambiguousRef, true);
  assert.equal(classify("gh pr edit +42 -R o/r --add-reviewer @copilot", { cwd: "/repo" }).findings.find((f) => f.rule === "review-request")?.pr, 42);
  assert.equal(classify("gh pr edit example:feat -R o/r --add-reviewer @copilot", { cwd: "/repo" }).findings.find((f) => f.rule === "review-request")?.unknownRef, true);
  assert.equal(classify("GH_REPO=target/repo gh pr update-branch 42", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.ambiguousRepo, true);
  assert.equal(classify("git checkout capped && gh pr update-branch", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.ambiguousRef, true);

  // SJ27-5: GIT_CONFIG_GLOBAL=/dev/null unset via env -u or child shell unset
  for (const cmd of [
    "HOME=/tmp/evil GIT_CONFIG_GLOBAL=/dev/null env -u GIT_CONFIG_GLOBAL git fetch origin",
    "HOME=/tmp/evil GIT_CONFIG_GLOBAL=/dev/null bash -c 'unset GIT_CONFIG_GLOBAL; git status'",
    "export HOME=/tmp/evil; GIT_CONFIG_GLOBAL=/dev/null; git push origin feat",
  ]) {
    const res = classify(cmd, { cwd: "/repo" });
    assert.equal(res.over, true, `must flag st.over on: ${cmd}`);
  }
});

test("SJ28: {fd}<< heredocs, cross-statement/dynamic env spoofing, /repositories/<id>, GraphQL mutations, +042, and update-branch escapes", () => {
  // SJ28-1: {fd}<< allocated-fd heredoc + extra positional args in gh api
  for (const cmd of [
    "{ gh api graphql --input - {fd}<<'EOF'\n{\"query\":\"query { viewer { login } }\"}\nEOF\n} <<< '{\"query\":\"mutation { mergePullRequest(input:{pullRequestId:\\\"PR_1\\\"}) { clientMutationId } }\"}'",
    "echo '{\"query\":\"mutation { mergePullRequest(input:{pullRequestId:\\\"PR_1\\\"}) { clientMutationId } }\"}' | { true; gh api graphql --input - {fd}<<'EOF'\n{\"query\":\"query { viewer { login } }\"}\nEOF\n}",
    "gh api graphql extra-arg -f 'query=query { viewer { login } }'",
    "gh api -- graphql extra-arg",
  ]) {
    const fs = classify(cmd, { cwd: "/repo" }).findings;
    assert.ok(fs.some((f) => f.rule === "merge") && fs.some((f) => f.rule === "push-branch" && f.ambiguousRef), `SJ28-1 must fail closed: ${cmd}`);
  }

  // SJ28-2: cross-statement GIT_CONFIG_GLOBAL spoofing and dynamic env/sudo/export operands
  for (const cmd of [
    "(export GIT_CONFIG_GLOBAL=/dev/null); export HOME=/tmp/evil; git status",
    "false && export GIT_CONFIG_GLOBAL=/dev/null; export HOME=/tmp/evil; git status",
    "export GIT_CONFIG_GLOBAL=/dev/null; export -n GIT_CONFIG_GLOBAL; HOME=/tmp/evil git status",
    "readonly GIT_CONFIG_GLOBAL=/dev/null; export HOME=/tmp/evil; git status",
    "f=uGIT_CONFIG_GLOBAL; HOME=/tmp/evil GIT_CONFIG_GLOBAL=/dev/null env -$f git status",
    'kv=HOME=/tmp/evil; env "$kv" git status',
    'kv=HOME=/tmp/evil; sudo "$kv" git status',
    'kv=HOME=/tmp/evil; export "$kv"; git status',
  ]) {
    assert.equal(classify(cmd, { cwd: "/repo" }).over, true, `SJ28-2 must flag st.over on: ${cmd}`);
  }
  const dynEnvPush = classify('kv=FOO=1; env "$kv" git push --force origin main', { cwd: "/repo" }).findings;
  assert.ok(dynEnvPush.some((f) => f.rule === "force-push") && dynEnvPush.some((f) => f.rule === "push-main"), "SJ28-2 dynamic env must still classify git push");
  assert.deepEqual(classify('env "$PYTHON" script.py', { cwd: "/repo" }).findings, []);
  assert.equal(classify('env "$PYTHON" script.py', { cwd: "/repo" }).over, false);

  // SJ28-3: GitHub REST /repositories/<id>/... in gh api and curl
  assert.ok(classify("gh api -R decoy/repo -X PUT repositories/12345/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo && f.repo === null));
  assert.ok(classify("gh api -X PUT repositories/12345/pulls/42/update-branch", { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch" && f.unknownRepo && f.ambiguousRepo));
  assert.ok(classify("gh api -X PATCH repositories/12345/git/refs/heads/feat -f sha=deadbeef", { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch" && f.unknownRepo && f.ambiguousRepo));
  assert.ok(classify("gh api -R decoy/repo -X POST repositories/12345/pulls/42/requested_reviewers -f 'reviewers[]=copilot'", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request" && f.unknownRepo && f.repo === null));
  assert.ok(classify("gh api -X POST repositories/12345/actions/workflows/firebase-deploy.yml/dispatches -f ref=main", { cwd: "/repo" }).findings.some((f) => f.rule === "deploy" && f.target === "firebase" && f.unknownRepo));
  assert.ok(classify("curl -X PUT https://api.github.com/repositories/12345/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.via === "curl"));
  assert.ok(classify("curl -X POST https://api.github.com/repositories/12345/actions/workflows/firebase-deploy.yml/dispatches", { cwd: "/repo" }).findings.some((f) => f.rule === "deploy"));

  // SJ28-4: GraphQL enqueuePullRequest, mergeBranch, requestReviewsByLogin, approveDeployments, and updateRef force
  assert.ok(classify("gh api -R decoy/repo graphql -f query='mutation { enqueuePullRequest(input:{pullRequestId:\"PR_1\"}) { clientMutationId } }'", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo));
  const mbFs = classify("gh api graphql -f query='mutation { mergeBranch(input:{repositoryId:\"R_1\",base:\"main\",head:\"feat\"}) { clientMutationId } }'", { cwd: "/repo" }).findings;
  assert.ok(mbFs.some((f) => f.rule === "merge") && mbFs.some((f) => f.rule === "push-main") && mbFs.some((f) => f.rule === "push-branch" && f.ambiguousRef));
  assert.ok(classify("gh api graphql -f query='mutation { requestReviewsByLogin(input:{pullRequestId:\"PR_1\",botLogins:[\"copilot-pull-request-reviewer\"]}) { clientMutationId } }'", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request" && f.unknownRepo));
  assert.ok(classify("gh api graphql -f query='mutation { approveDeployments(input:{environmentIds:[\"E_1\"]}) { clientMutationId } }'", { cwd: "/repo" }).findings.some((f) => f.rule === "deploy" && f.target === "environment"));
  assert.ok(classify("gh api graphql -f query='mutation($i:UpdateRefInput!){ updateRef(input:$i){ clientMutationId } }' -F 'i[force]=true'", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"));
  // Benign GraphQL thread resolution mutation must remain unblocked
  assert.deepEqual(classify("gh api graphql -f query='mutation { resolveReviewThread(input:{threadId:\"PRRT_1\"}) { thread { isResolved } } }'", { cwd: "/repo" }).findings, []);

  // SJ28-7: parsePrRef +042 / #+042 and update-branch \uXXXX / query-string rebase
  assert.equal(classify("gh pr update-branch +042 -R o/r", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.pr, 42);
  assert.equal(classify("gh pr edit '#+042' -R o/r --add-reviewer @copilot", { cwd: "/repo" }).findings.find((f) => f.rule === "review-request")?.pr, 42);
  assert.ok(classify("gh api repos/o/r/pulls/42/update-branch -X PUT --input - <<'EOF'\n{\"update_method\":\"r\\u0065base\"}\nEOF", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"));
  assert.ok(classify("gh api 'repos/o/r/pulls/42/update-branch?update_method=rebase' -X PUT", { cwd: "/repo" }).findings.some((f) => f.rule === "rebase"));
});

test("SJ29: +=/bare-export/sudo env wrappers, multi-heredoc/pipe-newline/0>&3, GraphQL \\n/$q/GHES/releases/merge-upstream/repo-sync, and curl parity", () => {
  // SJ29-1: += env append, bare export, read HOME, GIT_TEMPLATE_DIR, sudo flags, unknown env flag
  assert.equal(classify("GIT_CONFIG_GLOBAL+=/dev/null git push origin feat", { cwd: "/repo" }).over, true);
  const plusAssign = classify("FOO+=1 git push --force origin main", { cwd: "/repo" });
  assert.ok(plusAssign.findings.some((f) => f.rule === "force-push") && plusAssign.findings.some((f) => f.rule === "push-main"));
  assert.equal(plusAssign.commands[0]?.wrapped, true);
  assert.equal(classify("export GIT_CONFIG_GLOBAL; git push origin feat", { cwd: "/repo" }).over, true);
  assert.equal(classify("export GIT_TEMPLATE_DIR=/tmp/t; git push origin feat", { cwd: "/repo" }).over, true);
  assert.equal(classify("read HOME <<< /tmp/evil; git push origin feat", { cwd: "/repo" }).over, true);
  const sudoChdir = classify("sudo -D /tmp/other git push --force origin main", { cwd: "/repo" });
  assert.ok(sudoChdir.findings.some((f) => f.rule === "force-push" && f.unknownRepo));
  assert.equal(classify("sudo --user=root git push origin feat", { cwd: "/repo" }).over, true);
  assert.ok(classify("sudo -i 'git push --force origin main'", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"));
  assert.equal(classify("env --unknown-flag git push origin feat", { cwd: "/repo" }).over, true);

  // SJ29-2: pipe-newline heredoc, 0>&3 stdin dup, null-command decoy heredoc, double heredoc, unquoted shell heredoc
  assert.ok(classify("echo '{\"query\":\"mutation { mergePullRequest(input:{pullRequestId:\\\"PR_1\\\"}) { clientMutationId } }\"}' |\ngh api graphql --input - <<'EOF'\n{\"query\":\"query { viewer { login } }\"}\nEOF", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify("gh api graphql --input - <<'EOF' 0>&3\n{\"query\":\"query { viewer { login } }\"}\nEOF", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.equal(classify("<<'DEC'; bash <<'REAL'\n'\nDEC\ngit push --force origin main\nREAL", { cwd: "/repo" }).over, true);
  assert.equal(classify("bash <<'DEC' <<'REAL'\n'\nDEC\ngit push --force origin main\nREAL", { cwd: "/repo" }).over, true);
  assert.equal(classify("x='git push --force origin main'; bash <<EOF\n$x\nEOF", { cwd: "/repo" }).over, true);
  assert.deepEqual(classify("gh api graphql --input - <<'EOF' 2>&1\n{\"query\":\"query { viewer { login } }\"}\nEOF", { cwd: "/repo" }).findings, []);

  // SJ29-3: GraphQL \n JSON escape + rebase finding, multi-op "$q", GHES /api/v3 & /api/graphql, /RELEASES, merge-upstream, gh repo sync
  const gqlNl = classify("gh api graphql --input - <<'EOF'\n{\"query\":\"mutation {\\nupdatePullRequestBranch(input:{pullRequestId:\\\"PR_1\\\",updateMethod:REBASE}) { clientMutationId } }\"}\nEOF", { cwd: "/repo" }).findings;
  assert.ok(gqlNl.some((f) => f.rule === "rebase") && gqlNl.some((f) => f.rule === "force-push") && gqlNl.some((f) => f.rule === "push-branch"));
  assert.ok(classify('q=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; gh api graphql -f query="query { viewer { login } } $q"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.deepEqual(classify('gh api graphql -f owner="$OWNER" -f query=\'query($owner:String!){ repository(owner:$owner, name:"r") { id } }\'', { cwd: "/repo" }).findings, []);
  assert.ok(classify("gh api -X PUT https://ghe.example.com/api/v3/repos/o/r/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo));
  assert.ok(classify("gh api https://ghe.example.com/api/graphql -f query='mutation { mergePullRequest(input:{pullRequestId:\"PR_1\"}) { clientMutationId } }'", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify("gh api -X POST repos/o/r/RELEASES -f tag_name=v1.0.0", { cwd: "/repo" }).findings.some((f) => f.rule === "deploy" && f.target === "github-release"));
  assert.deepEqual(classify("gh api -X POST repos/o/r/merge-upstream -f branch=feat", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.branches, ["feat"]);
  const syncFs = classify("gh repo sync owner/fork -b feat --force", { cwd: "/repo" }).findings;
  assert.ok(syncFs.some((f) => f.rule === "force-push") && syncFs.some((f) => f.rule === "push-branch" && f.repo === "owner/fork" && f.branches[0] === "feat"));
  assert.ok(classify("gh repo sync", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"));

  // SJ29-4: curl parity across GitHub REST & GraphQL
  assert.ok(classify("curl -sX PUT https://api.github.com/repos/example/project/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.via === "curl" && f.pr === 42));
  assert.ok(classify("curl --request=PUT https://api.github.com/repos/example/project/pulls/[42-42]/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo));
  const curlRef = classify("curl -X PATCH https://api.github.com/repos/example/project/git/refs/heads/feat -d '{\"sha\":\"deadbeef\",\"force\":true}'", { cwd: "/repo" }).findings;
  assert.ok(curlRef.some((f) => f.rule === "force-push") && curlRef.some((f) => f.rule === "push-branch" && f.branches[0] === "feat"));
  const curlUpd = classify("curl -X PUT https://api.github.com/repos/example/project/pulls/42/update-branch -d '{\"update_method\":\"rebase\"}'", { cwd: "/repo" }).findings;
  assert.ok(curlUpd.some((f) => f.rule === "rebase") && curlUpd.some((f) => f.rule === "push-branch" && f.pr === 42));
  assert.ok(classify("curl -X POST https://api.github.com/graphql -d '{\"query\":\"mutation { createCommitOnBranch(input:{}) { clientMutationId } }\"}'", { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch"));
  assert.ok(classify("curl -X POST https://ghe.example.com/api/v3/repos/o/r/merges -d '{\"base\":\"main\",\"head\":\"feat\"}'", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"));
  assert.ok(classify("curl -K /tmp/curlrc https://api.github.com/repos/o/r/pulls", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.deepEqual(classify("curl -sX POST https://example.com/api/v1/items -d '{\"a\":1}'", { cwd: "/repo" }).findings, []);

  // SJ30-1..SJ30-7 & SJ30-10: curl arity, -K/--expand-*, schemeless URLs, shWords quote-aware GraphQL exp, GHES #% & //, read-only/local UX, eval/source tainting
  assert.ok(classify("curl -B -X PUT https://api.github.com/repos/example/project/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42));
  assert.ok(classify("curl -B -X PUT https://api.github.com/repos/example/project/pulls/42/update-branch", { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch" && f.pr === 42));
  assert.ok(classify("curl --quote -- --get -d '{\"ref\":\"refs/heads/main\"}' -X POST https://api.github.com/repos/example/project/git/refs", { cwd: "/repo" }).findings.some((f) => f.rule === "push-main"));
  assert.deepEqual(classify("curl -b cookies.txt -c jar.txt https://api.github.com/repos/example/project/pulls/42", { cwd: "/repo" }).findings, []);
  assert.ok(classify("curl -K - https://example.com <<'EOF'\nnext\nurl = \"https://api.github.com/repos/example/project/pulls/42/merge\"\nrequest = \"PUT\"\nEOF", { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('curl --variable a=api.github --variable b=.com --expand-url "https://{{a}}{{b}}/repos/example/project/pulls/42/update-branch" -X PUT https://example.com', { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch"));
  assert.deepEqual(classify("curl -K ~/.curlrc https://example.com/health", { cwd: "/repo" }).findings, []);
  assert.ok(classify("curl --proto-default https -X PUT api.github.com/repos/example/project/pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42));
  assert.ok(classify("curl --proto-default https -X PUT //api.github.com/repos/example/project/pulls/42/update-branch", { cwd: "/repo" }).findings.some((f) => f.rule === "push-branch" && f.pr === 42));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl "-d" "{\\"query\\":\\"query { viewer { login } } $EVIL\\"}" https://api.github.com/graphql', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; gh api graphql -f \'query=\'"query { viewer { login } } $EVIL"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.deepEqual(classify('gh api graphql -f query=\'query($pr:Int!){ node(id:"1") { id } }\' -F pr="$PR"', { cwd: "/repo" }).findings, []);
  assert.ok(classify("curl -X PUT 'https://ghe.example.com/%61pi/v3/%72epos/o/r/pulls/42/merge#%zz'", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo));
  assert.ok(classify("curl -X PUT https://ghe.example.com//repos//o//r//pulls/42/merge", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.unknownRepo));
  assert.deepEqual(classify('curl -s "https://api.github.com/repos/divydvd/dev-loop/pulls/$PR"', { cwd: "/repo" }).findings, []);
  assert.deepEqual(classify("curl -s http://localhost:4000/graphql -d @query.json", { cwd: "/repo" }).findings, []);
  assert.equal(classify("HOME=/tmp/evil eval :; git push origin feat", { cwd: "/repo" }).over, true);
  assert.ok(classify("source ./set-env.sh && gh pr edit 42 --add-reviewer @copilot", { cwd: "/repo" }).findings.some((f) => f.rule === "review-request" && f.envRepo && f.unknownRepo));
  assert.deepEqual(classify('eval "$(brew shellenv)" && source ~/.zshrc && git status', { cwd: "/repo" }).findings, []);

  // SJ31 (F-1..F-4): eval -- / eval -, current-shell eval cwd/HOME/env, -f=query= / brace / redirect GraphQL exp, and -u"admin:$TOK" UX
  assert.ok(classify("eval -- 'gh pr merge 42 -R example/project'", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42 && f.repo === "example/project"));
  assert.ok(classify("eval - 'gh pr merge 42 -R example/project'", { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42 && f.repo === "example/project"));
  assert.ok(classify("builtin -- eval -- 'git push --force origin main'", { cwd: "/repo" }).findings.some((f) => f.rule === "force-push"));
  assert.equal(classify('eval "cd /other/repo" && gh pr merge 42', { cwd: "/repo" }).findings.find((f) => f.rule === "merge")?.cwd, "/other/repo");
  assert.equal(classify('eval "cd /other/repo; gh pr merge 42"', { cwd: "/repo" }).findings.find((f) => f.rule === "merge")?.envRepo, true);
  assert.equal(classify('eval "cd /other/repo; git push origin feat"', { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  assert.equal(classify('eval "HOME=/tmp/evil"; git status', { cwd: "/repo" }).over, true);
  assert.equal(classify('eval "HOME=/tmp/evil"; git push origin feat', { cwd: "/repo" }).over, true);
  assert.equal(classify("HOME=/tmp/evil builtin eval :; git status", { cwd: "/repo" }).over, true);
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; gh api graphql -f=\'query={ viewer { login } } \'"$EVIL"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; gh api graphql {-f,\'query={ viewer { login } } \'"$EVIL"}', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl https://api.github.com/graphql {--silent,--json} \'{"query":"{ viewer { login } } \'"$EVIL"\'"}\'', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl https://api.github.com/graphql --json </dev/null \'{"query":"{ viewer { login } } \'"$EVIL"\'"}\'', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('EVIL=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl https://api.github.com/graphql --json 2>/dev/null \'{"query":"{ viewer { login } } \'"$EVIL"\'"}\'', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.deepEqual(classify('curl -u"admin:$GH_TOKEN" https://api.github.com/graphql -d \'{"query":"{ viewer { login } }"}\'', { cwd: "/repo" }).findings, []);
  assert.deepEqual(classify('curl -H "Authorization: Bearer $GH_TOKEN" https://api.github.com/graphql -d \'{"query":"{ viewer { login } }"}\'', { cwd: "/repo" }).findings, []);

  // SJ32 (R32 C1..C3, I1): builtin - / pre-env builtin --, wrapper -- & curl --variable/--next GraphQL exp, slashed/negated/repeat eval cwd, and eval andChain
  assert.ok(classify('builtin - eval "gh pr merge 42 -R example/project"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42 && f.repo === "example/project"));
  assert.ok(classify('builtin -- command env -S "gh pr merge 42 -R example/project"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge" && f.pr === 42 && f.repo === "example/project"));
  assert.equal(classify("builtin -- command env -C /capped-repo git push origin feat", { cwd: "/repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  assert.ok(classify('MUT=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; command -- gh api graphql -f="query={ viewer { login } } $MUT"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('MUT=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; env -- gh api graphql --raw-field="query={ viewer { login } } $MUT"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('MUT=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl --variable -- https://api.github.com/graphql --json "{\\"query\\":\\"{ viewer { login } } $MUT\\"}"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('MUT=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; exec -a curl -- curl https://api.github.com/graphql --json "{\\"query\\":\\"{ viewer { login } } $MUT\\"}"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.ok(classify('MUT=\'mutation { mergePullRequest(input:{pullRequestId:"PR_1"}) { clientMutationId } }\'; curl -- https://example.com --next https://api.github.com/graphql --json "{\\"query\\":\\"{ viewer { login } } $MUT\\"}"', { cwd: "/repo" }).findings.some((f) => f.rule === "merge"));
  assert.equal(classify('/usr/bin/command eval "cd /safe-repo" && git push origin feat', { cwd: "/capped-repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  assert.equal(classify('./eval "cd /safe-repo" && git push origin feat', { cwd: "/capped-repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  assert.equal(classify('! eval "false && cd /safe-repo" && git push origin feat', { cwd: "/capped-repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  assert.equal(classify('repeat 0 eval "cd /safe-repo" && git push origin feat', { cwd: "/capped-repo" }).findings.find((f) => f.rule === "push-branch")?.unknownRepo, true);
  const evChain1 = classify('eval "git push origin feat" && gh pr edit 42 --add-reviewer @copilot', { cwd: "/repo" }).findings;
  assert.equal(evChain1.find((f) => f.rule === "push-branch")?.andChain, evChain1.find((f) => f.rule === "review-request")?.andChain);
  const evChain2 = classify('git commit -m fix && eval "git push origin feat && gh pr edit 42 --add-reviewer @copilot"', { cwd: "/repo" }).findings;
  assert.equal(evChain2.find((f) => f.rule === "push-branch")?.chainCommit, true);
  assert.equal(evChain2.find((f) => f.rule === "push-branch")?.andChain, evChain2.find((f) => f.rule === "review-request")?.andChain);
});




