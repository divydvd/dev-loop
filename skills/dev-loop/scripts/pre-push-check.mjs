#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { computeDiffMoveStats, GIT_PATH_ARGS, isDirectCli } from "./diff-move-budget.mjs";
import { sanitizeSecretText } from "./pack-loader.mjs";

export const VALID_ROUTES = new Set(["feature", "bug", "refactor", "trivial"]), DEFAULT_REVIEW_CAP = 3;
export const dirSymlinkType = (platform = process.platform) => (platform === "win32" ? "junction" : "dir");
const COPILOT_REVIEWER_RE = /^copilot-pull-request-reviewer(?:\[bot\])?$/i, NO_PR_STDERR_RE = /no pull requests found|could not resolve to a PullRequest/i;
const PLAN_OR_SPEC_RE = /^docs\/superpowers\/(?:plans|specs)\//;
const SHA_EVIDENCE_RE = /(?:\b(?:passed|failed|tested)\s+at\s+(?:`?[0-9a-f]{7,40}\b|`?head\b)|\|\s*(?:passed|failed)\s*\||\btested identity\b[^\n]*`[0-9a-f]{7,40}`)/gi;
const SETUP_OR_LOAD_ERR_RE = new RegExp([
  "Error \\[(?:ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_LOAD_ESMODULE|ERR_UNKNOWN_FILE_EXTENSION)\\]",
  "\\bcode:[ \\t]*['\"](?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)['\"]",
  "^[ \\t]*(?:Error:[ \\t]+)?Cannot find (?:module|package) ['\"]",
  "^[ \\t]*(?:E[ \\t]+)?SyntaxError:",
  "Failed to (?:resolve import|load url) ['\"]?|^Could not find ['\"]",
  "^[ \\t]*at TestHook\\.run\\b|^[ \\t]*(?:error:[ \\t]*)?'test failed'[ \\t]*$",
  "^[ \\t]*TypeError(?:[ \\t]*\\[Error\\])?: [^\\n]*is not a function[ \\t]*\\n[ \\t]*at [^\\n]*(?:\\.(?:test|spec)\\.[A-Za-z0-9]+|[/\\\\](?:test|tests|__tests__)[/\\\\])",
  "^[ \\t]*(?:E[ \\t]+)?(?:ImportError|ModuleNotFoundError):|^[ \\t]*(?:E[ \\t]+)?AttributeError: module ['\"][^\\n]+['\"] has no attribute ['\"]",
  "^(?:ERROR collecting |collected 0 items\\b|(?:ℹ|#) tests 0\\b)|^[ \\t]*(?:(?:●[ \\t]+)?Test suite failed to run[ \\t]*$|Tests:?[ \\t]+(?:0 total|no tests)\\b|(?:Error:[ \\t]*)?(?:No tests? (?:suite )?found|no test files)\\b)",
  "^npm (?:ERR!|error) Missing script:|\\[(?:build|setup) failed\\][ \\t]*$",
  "^error(?:\\[E\\d+\\])?: could not compile\\b|^> Task :(?=[^\\s]*compile)[^\\s]+ FAILED\\b|\\bCOMPILATION ERROR\\b",
  ":\\d+:(?:\\d+:)?[ \\t]*error:[ \\t]*(?:cannot find symbol|Unresolved reference:)|: error CS\\d+:|\\berror TS(?:2304|2305|2307|2339):",
].join("|"), "m");
const TEST_ASSERTION_FAIL_RE = new RegExp([
  "\\b(?:AssertionError|ERR_ASSERTION|AssertionFailedError|ComparisonFailure|ASSERTION_FAILED|Assertion failed|panicked at|XCTAssert)\\b",
  "^(?:ℹ|#) fail [1-9]\\d*\\b|failureType:[ \\t]*['\"]testCodeFailure['\"]",
  "^=+ FAILURES =+$|^FAILED [^\\s]+::[^\\s]+|^FAILED \\((?:failures=\\d+,[ \\t]*)?(?:failures|errors)=[1-9]\\d*",
  "^[ \\t]*FAIL[ \\t]+[^\\s]+|\\bTests[ \\t]+[1-9]\\d*[ \\t]+failed\\b|^--- FAIL:[ \\t]+[^\\s]+|^test [^\\s]+ \\.\\.\\. FAILED$",
  "^[ \\t]*[^\\s]+(?:[ \\t]+>[ \\t]+[^\\s]+)+[ \\t]+FAILED$|\\bFailures:[ \\t]*[1-9]\\d*",
  "^Failed![ \\t]+-[ \\t]+Failed:[ \\t]*[1-9]\\d*|\\bTests run: [1-9]\\d*, Failures: \\d+, Errors: [1-9]\\d*",
  "(?:✘ )?Test run with [1-9]\\d* tests? failed|\\bExecuted [1-9]\\d* tests?, with [1-9]\\d* failures?",
].join("|"), "m");
export const classifyRedOutput = (cmd, status, raw) => { const out = String(raw || "").replace(/\r\n?/g, "\n"); return Number.isInteger(status) && status >= 1 && status <= 125 && !(status >= 2 && status <= 5 && /\bpytest\b/.test(String(cmd || ""))) && !SETUP_OR_LOAD_ERR_RE.test(out) && TEST_ASSERTION_FAIL_RE.test(out); };
const UNSAFE_ENV_RE = /^(?:NODE_|GIT_|LD_|DYLD_|BASH_FUNC_|BASH_ENV$|ENV$|SHELLOPTS$|BASHOPTS$|PS4$|ZDOTDIR$|PYTHON(?:STARTUP|PATH|INSPECT)$|RUBY(?:OPT|LIB)$|PERL(?:5OPT|5LIB|LIB)$)/i;
const badArg = (msg) => Object.assign(new Error(msg), { exitCode: 2 }), lstatOrNull = (p) => { try { return lstatSync(p); } catch { return null; } };
const cleanSubprocEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "NODE_EXTRA_CA_CERTS" || !UNSAFE_ENV_RE.test(k))), PYTHONDONTWRITEBYTECODE: "1" });
const isSafeRelPath = (s) => typeof s === "string" && s.length > 0 && !s.includes("\\") && !s.includes("\0") && !s.startsWith("/") && !/^[A-Za-z]:/.test(s) && s.split("/").every((seg) => seg && seg !== "." && seg !== ".." && seg.toLowerCase() !== ".git");

function runGit(cwd, args, encoding = "utf8") {
  const res = spawnSync("git", args, { cwd, env: cleanSubprocEnv(), shell: false, encoding, maxBuffer: 32 * 1024 * 1024 });
  if (res.error || res.status !== 0) {
    const errStr = sanitizeSecretText((Buffer.isBuffer(res.stderr) ? res.stderr.toString("utf8") : String(res.stderr ?? "")).trim(), 240);
    throw res.error ? new Error(sanitizeSecretText(res.error.message, 240)) : new Error(errStr || `git ${args[0]} exited ${res.status}`);
  }
  return res.stdout;
}
const validateRef = (ref, flag) => { const s = typeof ref === "string" ? ref.trim() : ""; if (!s || s.startsWith("-") || /[\s\0]/.test(s)) throw badArg(`Invalid or missing ${flag}: ${ref}`); return s; };
const resolveCommit = (cwd, ref, flag) => { const clean = validateRef(ref, flag); try { return runGit(cwd, ["rev-parse", "--verify", "--quiet", `${clean}^{commit}`]).trim(); } catch { throw badArg(`Invalid commit for ${flag}: ${ref}`); } };

export function isTestFilePath(relPath) {
  const p = String(relPath ?? "").replace(/^(?:\.\/)+/, "");
  if (!isSafeRelPath(p) || /^(?:docs|\.dev-loop|\.github)\//.test(p) || /\.md$/i.test(p)) return false;
  if (/(?:^|\/)(?:test|tests|__tests__|androidTest)\//.test(p)) return true;
  if (/\.(?:sha256|lock|json)$/i.test(p)) return false;
  return /\.(?:test|spec)\.[A-Za-z0-9]+$/i.test(p) || /(?:Test|Tests)\.(?:kt|java|swift|cs|scala|groovy)$/.test(p) || /_test\.(?:go|py|rs)$/.test(p) || /(?:^|\/)test_[^/]+\.py$/.test(p);
}

function checkShaChase(realRoot, mergeBaseSha, headSha) {
  const commits = runGit(realRoot, ["rev-list", "--first-parent", `${mergeBaseSha}..${headSha}`]).split("\n").map((s) => s.trim()).filter(Boolean);
  if (commits.length < 2) return { ok: true, status: "single_or_zero_commits" };
  const parentSha = commits[1], ancestorShas = commits.slice(1);
  const tipFiles = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-only", "-z", parentSha, headSha]).split("\0").filter(Boolean);
  if (!tipFiles.length || !tipFiles.every((f) => PLAN_OR_SPEC_RE.test(f))) return { ok: true, status: "not_plan_only_tip" };
  const priorFiles = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-only", "-z", mergeBaseSha, parentSha]).split("\0").filter(Boolean);
  if (!priorFiles.some((f) => !PLAN_OR_SPEC_RE.test(f))) return { ok: true, status: "initial_plan_commits" };
  const diffLines = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--no-color", "--unified=0", "--no-ext-diff", "--no-textconv", parentSha, headSha]).split("\n");
  const removedHex = new Set(), removedEv = new Map(), normEv = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
  for (const line of diffLines) {
    if (!line.startsWith("-") || line.startsWith("--- ")) continue;
    for (const m of line.slice(1).match(SHA_EVIDENCE_RE) ?? []) removedEv.set(normEv(m), (removedEv.get(normEv(m)) ?? 0) + 1);
    for (const tok of line.slice(1).match(/\b[0-9a-f]{7,40}\b/gi) ?? []) removedHex.add(tok.toLowerCase());
  }
  for (const line of diffLines) {
    if (!line.startsWith("+") || line.startsWith("+++ ")) continue;
    for (const m of line.slice(1).match(SHA_EVIDENCE_RE) ?? []) {
      const key = normEv(m), prev = removedEv.get(key) ?? 0;
      if (prev <= 0) return { ok: false, status: "sha_chase_commit", commit: headSha };
      removedEv.set(key, prev - 1);
    }
    for (const tok of line.slice(1).match(/\b[0-9a-f]{7,40}\b/gi) ?? []) {
      const hex = tok.toLowerCase();
      if (!removedHex.has(hex) && ancestorShas.some((sha) => sha.startsWith(hex))) return { ok: false, status: "sha_chase_commit", commit: headSha, referencedSha: hex };
    }
  }
  return { ok: true, status: "legitimate_plan_prose_edit" };
}

function resolveBranchName(realRoot, cleanHead, headSha) {
  try {
    if (cleanHead === "HEAD") return runGit(realRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
    const full = runGit(realRoot, ["rev-parse", "--symbolic-full-name", cleanHead]).trim();
    if (full.startsWith("refs/heads/")) return full.slice("refs/heads/".length);
    if (!full && runGit(realRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).trim() === headSha) return runGit(realRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
    return "";
  } catch { return ""; }
}

function checkReviewRounds({ realRoot, mergeBaseSha, cleanHead, headSha, repo, pr, offline, ownerExtraRound, ghBin }) {
  if (offline) return { ok: true, status: "offline_skipped", copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
  const explicitPr = pr !== null && pr !== undefined, branchName = resolveBranchName(realRoot, cleanHead, headSha), target = explicitPr ? String(pr) : branchName;
  if (!target) return { ok: false, code: "review_lookup_failed", status: "detached_head_requires_pr", message: "Cannot resolve local branch for PR review lookup; pass --pr <number> or --offline." };
  if (target.startsWith("-")) return { ok: false, code: "review_lookup_failed", status: "unsafe_branch", message: "Refusing leading-dash branch target for gh pr view." };
  const res = spawnSync(ghBin, ["pr", "view", target, ...(repo ? ["-R", repo] : []), "--json", "number,state,headRefName,headRefOid,reviews"], { cwd: realRoot, env: cleanSubprocEnv(), shell: false, timeout: 15_000, killSignal: "SIGKILL", encoding: "utf8" });
  if (res.error || res.status !== 0) {
    const errText = String(res.stderr || res.error?.message || `gh exited ${res.status}`).trim();
    if (!explicitPr && !res.error && NO_PR_STDERR_RE.test(errText)) return { ok: true, status: "no_open_pr", copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
    return { ok: false, code: "review_lookup_failed", status: "lookup_error", message: `Failed to inspect PR reviews via gh: ${sanitizeSecretText(errText, 240)}` };
  }
  let data; try { data = JSON.parse(res.stdout || "{}"); } catch { return { ok: false, code: "review_lookup_failed", status: "invalid_json", message: "gh pr view returned invalid JSON." }; }
  if (data?.state !== "OPEN") return explicitPr ? { ok: false, code: "review_lookup_failed", status: "pr_not_open", message: `Explicit --pr #${pr} is ${sanitizeSecretText(String(data?.state ?? "not OPEN"), 40)} (expected OPEN).` } : { ok: true, status: "no_open_pr", prNumber: data?.number ?? null, state: data?.state ?? null, copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
  const prBranch = typeof data?.headRefName === "string" ? data.headRefName.trim() : "", prOid = typeof data?.headRefOid === "string" ? data.headRefOid.trim() : "";
  const isAnc = (a, b) => spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: realRoot, env: cleanSubprocEnv(), shell: false }).status === 0;
  const oidOk = /^[0-9a-f]{7,40}$/i.test(prOid) && isAnc(prOid, headSha) && (headSha === mergeBaseSha || !isAnc(prOid, mergeBaseSha));
  if (explicitPr && (!prBranch || !oidOk || (branchName && prBranch !== branchName))) return { ok: false, code: "review_lookup_failed", status: "pr_branch_mismatch", message: `Explicit --pr #${pr} head ("${sanitizeSecretText(prBranch || prOid, 120)}" @ ${sanitizeSecretText(prOid || "unknown", 40)}) does not match local head ("${sanitizeSecretText(branchName || headSha.slice(0, 7), 120)}").` };
  const oids = new Set(); let missingOids = 0;
  for (const rev of Array.isArray(data.reviews) ? data.reviews : []) {
    if (!COPILOT_REVIEWER_RE.test(rev?.author?.login ?? "")) continue;
    const oid = typeof rev?.commit?.oid === "string" ? rev.commit.oid.trim() : "";
    if (oid) oids.add(oid); else missingOids += 1;
  }
  const copilotRounds = oids.size + missingOids;
  if (copilotRounds >= DEFAULT_REVIEW_CAP && !ownerExtraRound) return { ok: false, code: "review_round_cap_reached", status: "cap_reached", prNumber: data.number, copilotRounds, cap: DEFAULT_REVIEW_CAP, message: `PR #${data.number} already has ${copilotRounds} Copilot review rounds (cap: ${DEFAULT_REVIEW_CAP}). Stop pushing and report open findings to the owner.` };
  return { ok: true, status: copilotRounds >= DEFAULT_REVIEW_CAP ? "owner_extra_round" : "within_cap", prNumber: data.number, copilotRounds, cap: DEFAULT_REVIEW_CAP };
}

function prepareSafeSnapshotTarget(wtRoot, relPath, isDelete = false) {
  if (!isSafeRelPath(relPath) || lstatOrNull(wtRoot)?.isSymbolicLink()) return false;
  const parts = relPath.split("/");
  for (let i = 0, cur = wtRoot; i < parts.length - 1; i += 1) {
    const st = lstatOrNull((cur = join(cur, parts[i])));
    if (!st) break;
    if (st.isSymbolicLink()) return false;
    if (!st.isDirectory()) { if (isDelete) return true; rmSync(cur, { force: true }); }
  }
  return resolve(wtRoot, relPath).startsWith(`${wtRoot}${sep}`);
}

function linkIgnoredDeps(realRoot, absRoot, wtRoot, maxDepFiles = 10_000) {
  const isInside = (p, dir) => p === dir || p.startsWith(`${dir}${sep}`);
  const normEd = (s) => { let d = s; try { d = decodeURIComponent(s); } catch {} const u = d.replace(/\\+/g, "/"); return process.platform === "win32" ? u.toLowerCase() : u; };
  const rootNeedles = [...new Set([realRoot, absRoot].filter(Boolean).map(normEd))];
  const linkFail = (msg) => ({ ok: false, code: "revert_to_red_workspace_link", status: "workspace_link", message: `${msg}; pass --skip-revert-to-red <reason>.` });
  for (const depDir of ["node_modules", ".venv", "vendor"]) {
    const srcDep = join(realRoot, depDir), dstDep = join(wtRoot, depDir);
    if (!lstatOrNull(srcDep)?.isDirectory() || lstatOrNull(dstDep)) continue;
    if (spawnSync("git", ["check-ignore", "-q", "--", depDir], { cwd: realRoot, env: cleanSubprocEnv(), shell: false }).status !== 0) continue;
    const repoLinks = new Map(), internalLinks = new Map(), externalLinks = new Map(), dirs = [], files = [], stack = [""];
    while (stack.length) {
      const relDir = stack.pop(), absDir = relDir ? join(srcDep, relDir) : srcDep;
      for (const ent of readdirSync(absDir, { withFileTypes: true })) {
        const rel = relDir ? `${relDir}/${ent.name}` : ent.name, full = join(absDir, ent.name);
        if (ent.isSymbolicLink()) {
          let target = "", exists = true;
          try { target = realpathSync(full); } catch { exists = false; try { target = resolve(dirname(full), readlinkSync(full)); } catch {} }
          if (!target) continue;
          if (isInside(target, srcDep)) { if (exists) internalLinks.set(rel, target); }
          else if (isInside(target, realRoot)) repoLinks.set(rel, target);
          else if (exists) externalLinks.set(rel, target);
        } else if (ent.isDirectory()) { dirs.push(rel); stack.push(rel); }
        else if (ent.isFile()) {
          files.push(rel);
          if (/\.(?:pth|egg-link)$/i.test(ent.name) || /^(?:__editable__|_editable_impl_).*\.py$/i.test(ent.name) || /^direct_url\.json$/i.test(ent.name)) {
            const txt = readFileSync(full, "utf8");
            if (/^direct_url\.json$/i.test(ent.name) && !/"editable"\s*:\s*true/.test(txt)) continue;
            if (rootNeedles.some((n) => normEd(txt).includes(n))) return linkFail(`Ignored ${depDir} contains editable path link (${sanitizeSecretText(rel, 120)}) into live checkout`);
          }
        } else return linkFail(`Unsupported special entry (${sanitizeSecretText(rel, 120)}) in ${depDir}`);
      }
    }
    if (!repoLinks.size) { symlinkSync(srcDep, dstDep, dirSymlinkType()); continue; }
    if (depDir !== "node_modules") return linkFail(`Ignored ${depDir} contains workspace link into live checkout`);
    if (files.length > maxDepFiles) return linkFail(`Ignored ${depDir} has workspace links and exceeds snapshot copy cap (${files.length} > ${maxDepFiles} files)`);
    mkdirSync(dstDep, { recursive: true });
    for (const d of dirs) mkdirSync(join(dstDep, d), { recursive: true });
    for (const f of files) {
      const srcFile = join(srcDep, f), dstFile = join(dstDep, f), mode = lstatSync(srcFile).mode & 0o777;
      copyFileSync(srcFile, dstFile);
      if (mode & 0o111) chmodSync(dstFile, mode);
    }
    const writeLink = (rel, resolvedTarget) => {
      const dstLink = join(dstDep, rel), isDir = statSync(resolvedTarget).isDirectory();
      mkdirSync(dirname(dstLink), { recursive: true });
      if (isDir) { symlinkSync(resolvedTarget, dstLink, dirSymlinkType()); return true; }
      try { symlinkSync(resolvedTarget, dstLink, "file"); return true; } catch { return false; }
    };
    for (const [rel, repoTarget] of repoLinks) {
      const snapTarget = join(wtRoot, relative(realRoot, repoTarget));
      if (!lstatOrNull(snapTarget)) continue;
      let realSnap = "";
      try { realSnap = realpathSync(snapTarget); } catch { continue; }
      if (!isInside(realSnap, wtRoot) || !writeLink(rel, realSnap)) return linkFail(`Cannot isolate workspace link (${sanitizeSecretText(rel, 120)}) in ${depDir}`);
    }
    for (const [rel, intTarget] of internalLinks) {
      const snapInt = join(dstDep, relative(srcDep, intTarget));
      if (!lstatOrNull(snapInt)) continue;
      if (!writeLink(rel, snapInt)) return linkFail(`Cannot rebind internal link (${sanitizeSecretText(rel, 120)}) in ${depDir}`);
    }
    for (const [rel, extTarget] of externalLinks) {
      if (statSync(extTarget).isDirectory() || !writeLink(rel, extTarget)) return linkFail(`Cannot isolate external link (${sanitizeSecretText(rel, 120)}) in ${depDir}`);
    }
  }
  return { ok: true };
}

function runRevertToRed({ realRoot, absRoot, mergeBaseSha, headSha, route, testCmd, skipRevertToRed, timeoutMs, maxDepFiles }) {
  if (skipRevertToRed !== null && skipRevertToRed !== undefined) {
    const reason = String(skipRevertToRed).trim(); if (!reason) throw badArg("--skip-revert-to-red requires a non-empty reason.");
    return { ok: true, status: "skipped_with_reason", reason: sanitizeSecretText(reason, 240) };
  }
  if (route === "refactor" || route === "trivial" || (route !== "bug" && !testCmd)) return { ok: true, status: "not_applicable" };
  const rawTokens = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-status", "-z", "--no-renames", mergeBaseSha, headSha]).split("\0"), changedTests = [];
  for (let i = 0; i + 1 < rawTokens.length; i += 2) {
    const st = rawTokens[i]?.[0], rawPath = rawTokens[i + 1];
    if (!st || !rawPath) continue;
    if (isTestFilePath(rawPath)) changedTests.push({ status: st, path: rawPath });
    else if (!isSafeRelPath(rawPath) && isTestFilePath(rawPath.replace(/^[A-Za-z]:/, "").replaceAll("\\", "/").split("/").filter((seg) => seg && seg !== "." && seg !== ".." && seg.toLowerCase() !== ".git").join("/"))) return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Unsafe test path in Revert-to-Red overlay: ${sanitizeSecretText(rawPath, 160)}` };
  }
  const nonDeleted = changedTests.filter((t) => t.status !== "D").map((t) => t.path);
  if (!nonDeleted.length) return route === "bug" ? { ok: false, code: "missing_bug_regression_test", status: "missing_test", message: "Bug route has 0 non-deleted changed test files and no --skip-revert-to-red reason." } : { ok: true, status: "no_test_files_changed" };
  const cmd = typeof testCmd === "string" ? testCmd.trim() : "";
  if (!cmd) return { ok: false, code: "missing_revert_to_red_cmd", status: "missing_cmd", message: "Bug route requires --test-cmd (or --skip-revert-to-red <reason>) to prove Revert-to-Red." };
  const treeInfo = new Map();
  for (const entry of runGit(realRoot, [...GIT_PATH_ARGS, "ls-tree", "-z", headSha, "--", ...nonDeleted]).split("\0").filter(Boolean)) {
    const tabIdx = entry.indexOf("\t"), meta = entry.slice(0, tabIdx).split(" ");
    if (meta[0] === "120000" || meta[0] === "160000") return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Refusing symlink or submodule test entry (${meta[0]}) in Revert-to-Red overlay.` };
    treeInfo.set(entry.slice(tabIdx + 1), { mode: meta[0], oid: meta[2] });
  }
  const orderedTests = [...changedTests.filter((t) => t.status === "D"), ...changedTests.filter((t) => t.status !== "D")];
  const gitDir = resolve(realRoot, runGit(realRoot, ["rev-parse", "--git-dir"]).trim());
  const tmpRaw = mkdtempSync(join(tmpdir(), "dev-loop-rtr-")), tmpDir = realpathSync(tmpRaw), wtRoot = join(tmpDir, `snap-${process.pid}`);
  try {
    mkdirSync(wtRoot, { recursive: true });
    const snapEnv = { ...cleanSubprocEnv(), GIT_INDEX_FILE: join(tmpDir, "base.index") };
    for (const gArgs of [["--git-dir", gitDir, "read-tree", mergeBaseSha], ["--git-dir", gitDir, "checkout-index", "-a", "-f", `--prefix=${wtRoot}${sep}`]]) {
      const gr = spawnSync("git", gArgs, { cwd: wtRoot, env: snapEnv, shell: false, encoding: "utf8" });
      if (gr.error || gr.status !== 0) return { ok: false, code: "revert_to_red_runner_error", status: "snapshot_error", message: `Failed to materialize base snapshot: ${sanitizeSecretText(String(gr.stderr || gr.error?.message || gr.status).trim(), 240)}` };
    }
    for (const item of orderedTests) {
      if (!prepareSafeSnapshotTarget(wtRoot, item.path, item.status === "D")) return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Unsafe test path in Revert-to-Red overlay: ${sanitizeSecretText(item.path, 160)}` };
      const absTarget = join(wtRoot, item.path); rmSync(absTarget, { recursive: true, force: true });
      if (item.status === "D") continue;
      const info = treeInfo.get(item.path); if (!info?.oid) return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Missing git blob for test path: ${sanitizeSecretText(item.path, 160)}` };
      mkdirSync(dirname(absTarget), { recursive: true }); writeFileSync(absTarget, runGit(realRoot, ["cat-file", "blob", info.oid], null)); chmodSync(absTarget, info.mode === "100755" ? 0o755 : 0o644);
    }
    const depRes = linkIgnoredDeps(realRoot, absRoot, wtRoot, maxDepFiles);
    if (!depRes.ok) return depRes;
    const [shBin, shArgs] = process.platform === "win32" ? ["cmd.exe", ["/d", "/s", "/c", cmd]] : ["/bin/sh", ["-c", cmd]];
    const res = spawnSync(shBin, shArgs, { cwd: wtRoot, env: cleanSubprocEnv(), shell: false, detached: process.platform !== "win32", timeout: timeoutMs, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (res.pid) { if (process.platform === "win32") { if (res.signal || res.error) spawnSync("taskkill", ["/T", "/F", "/PID", String(res.pid)], { stdio: "ignore", windowsHide: true }); } else try { process.kill(-res.pid, "SIGKILL"); } catch {} }
    const combinedOut = `${res.stderr || ""}\n${res.stdout || ""}`.replace(/\r\n?/g, "\n"), snippet = sanitizeSecretText(combinedOut, 240), errDetail = snippet || sanitizeSecretText(res.error?.message || "runner error", 240), safeCmd = sanitizeSecretText(cmd, 160);
    if (res.error || res.signal || res.status === null || res.status === 126 || res.status === 127 || res.status > 125 || res.status < 0) return { ok: false, code: "revert_to_red_runner_error", status: "runner_error", exitCode: res.status, signal: res.signal ?? null, message: `Revert-to-Red test command failed to execute cleanly (exit=${res.status ?? "null"}, signal=${res.signal ?? "none"}): ${errDetail}` };
    if (res.status === 0) return { ok: false, code: "revert_to_red_passed_on_base", status: "passed_on_base", exitCode: 0, message: `Revert-to-Red failed: "${safeCmd}" exited 0 on unpatched base ${mergeBaseSha.slice(0, 7)}. Tighten assertions so the test fails without the fix.` };
    if (!classifyRedOutput(cmd, res.status, combinedOut)) return { ok: false, code: "revert_to_red_setup_or_load_error", status: "setup_or_load_error", exitCode: res.status, message: `Revert-to-Red "${safeCmd}" failed during setup/module load or without an assertion/test failure report: ${errDetail}. Test via an interface present on base, emit ASSERTION_FAILED, or pass --skip-revert-to-red <reason>.` };
    return { ok: true, status: "proven_red_on_base", exitCode: res.status, testFiles: changedTests.map((t) => t.path) };
  } finally {
    rmSync(tmpRaw, { recursive: true, force: true });
  }
}

export function runPrePushCheck({ repoRoot = process.cwd(), base = null, head = "HEAD", route, testCmd = null, skipRevertToRed = null, repo = null, pr = null, offline = false, ownerExtraRound = false, timeoutMs = 60_000, maxDepFiles = 10_000, ghBin = "gh" } = {}) {
  if (!repoRoot || !existsSync(repoRoot)) throw badArg(`Repository root does not exist: ${repoRoot}`);
  if (!VALID_ROUTES.has(route)) throw badArg(`Invalid or missing --route (${route}): expected feature|bug|refactor|trivial.`);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw badArg(`Invalid --timeout-ms: ${timeoutMs}`);
  if (!Number.isSafeInteger(maxDepFiles) || maxDepFiles <= 0) throw badArg(`Invalid maxDepFiles: ${maxDepFiles}`);
  if (repo !== null && (typeof repo !== "string" || repo.startsWith("-") || !/^[\w.-]+\/[\w.-]+$/.test(repo))) throw badArg(`Invalid --repo: ${repo}`);
  if (pr !== null && !/^[1-9]\d*$/.test(String(pr))) throw badArg(`Invalid --pr: ${pr}`);
  const absRoot = resolve(repoRoot), realRoot = realpathSync(absRoot), cleanHead = validateRef(head, "--head"), headSha = resolveCommit(realRoot, cleanHead, "--head");
  let resolvedBaseRef = base, baseSha = "";
  if (resolvedBaseRef === null || resolvedBaseRef === undefined) { try { baseSha = resolveCommit(realRoot, "origin/main", "--base"); resolvedBaseRef = "origin/main"; } catch { baseSha = resolveCommit(realRoot, "main", "--base"); resolvedBaseRef = "main"; } }
  else baseSha = resolveCommit(realRoot, resolvedBaseRef, "--base");
  let mergeBaseSha = baseSha; try { mergeBaseSha = runGit(realRoot, ["merge-base", baseSha, headSha]).trim() || baseSha; } catch { mergeBaseSha = baseSha; }
  const failures = [];
  let cleanWorktree = { ok: true, status: "explicit_head_ref", dirtyCount: 0 };
  if (cleanHead === "HEAD") {
    const dirty = runGit(realRoot, [...GIT_PATH_ARGS, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]).split("\n").filter(Boolean);
    cleanWorktree = dirty.length ? { ok: false, dirtyCount: dirty.length, sample: dirty.slice(0, 5) } : { ok: true, dirtyCount: 0 };
    if (dirty.length) failures.push({ code: "dirty_worktree", message: `Working tree has ${dirty.length} uncommitted or untracked path(s) (${dirty[0]}). Commit or clean before verifying/pushing.` });
  }
  const shaChase = checkShaChase(realRoot, mergeBaseSha, headSha);
  if (!shaChase.ok) failures.push({ code: "sha_chase_commit", message: `HEAD (${headSha.slice(0, 7)}) is a standalone plan/spec SHA-chase commit. Record final HEAD SHAs in the PR body and work_ledger_record instead.` });
  const ms = computeDiffMoveStats({ repoRoot: realRoot, mergeBaseSha, head: headSha });
  const sizeOk = route === "trivial" ? ms.prodLinesChanged === 0 : route === "refactor" ? ms.sizeBudget.withinBudget : ms.sizeBudget.withinStandardBudget;
  const sizeBudget = { ok: sizeOk, prodLinesChanged: ms.prodLinesChanged, movedProdLines: ms.movedProdLines, nonMovedProdLines: ms.nonMovedProdLines, withinStandardBudget: ms.sizeBudget.withinStandardBudget, withinBudget: ms.sizeBudget.withinBudget };
  if (!sizeOk) failures.push({ code: "size_budget_exceeded", message: `Route "${route}" exceeded production line budget (prodLinesChanged=${ms.prodLinesChanged}, moved=${ms.movedProdLines}, nonMoved=${ms.nonMovedProdLines}).` });
  const reviewRounds = checkReviewRounds({ realRoot, mergeBaseSha, cleanHead, headSha, repo, pr, offline, ownerExtraRound, ghBin });
  if (!reviewRounds.ok) failures.push({ code: reviewRounds.code, message: reviewRounds.message });
  const revertToRed = runRevertToRed({ realRoot, absRoot, mergeBaseSha, headSha, route, testCmd, skipRevertToRed, timeoutMs, maxDepFiles });
  if (!revertToRed.ok) failures.push({ code: revertToRed.code, message: revertToRed.message });
  return { ok: failures.length === 0, route, base: resolvedBaseRef, mergeBaseSha, headSha, checks: { cleanWorktree, shaChase, sizeBudget, reviewRounds, revertToRed }, failures };
}

const PRE_PUSH_USAGE = "Usage: dev-loop pre-push --route <feature|bug|refactor|trivial> [--repo-root <path>] [--base <ref>] [--head <ref>] [--test-cmd <cmd>] [--skip-revert-to-red <reason>] [--repo <owner/repo>] [--pr <number>] [--offline] [--owner-extra-round] [--timeout-ms <ms>] [--json] [-h|--help]";

export function runPrePushCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(`${s}\n`)), stderr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  if (argv.includes("-h") || argv.includes("--help")) return (stdout(PRE_PUSH_USAGE), 0);
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: false, options: { "repo-root": { type: "string" }, base: { type: "string" }, head: { type: "string" }, route: { type: "string" }, "test-cmd": { type: "string" }, "skip-revert-to-red": { type: "string" }, repo: { type: "string" }, pr: { type: "string" }, offline: { type: "boolean" }, "owner-extra-round": { type: "boolean" }, "timeout-ms": { type: "string" }, json: { type: "boolean" } } });
    if (positionals.length) throw badArg(`Unexpected positional argument: ${positionals[0]}`);
    const timeoutMs = values["timeout-ms"] !== undefined ? Number(values["timeout-ms"]) : 60_000;
    const res = runPrePushCheck({ repoRoot: resolve(io.cwd ?? process.cwd(), values["repo-root"] ?? "."), base: values.base ?? null, head: values.head ?? "HEAD", route: values.route, testCmd: values["test-cmd"] ?? null, skipRevertToRed: values["skip-revert-to-red"] ?? null, repo: values.repo ?? null, pr: values.pr ?? null, offline: Boolean(values.offline), ownerExtraRound: Boolean(values["owner-extra-round"]), timeoutMs });
    if (values.json) stdout(JSON.stringify(res, null, 2));
    else if (res.ok) stdout(`pre-push-check: ok (route=${res.route}, prodLinesChanged=${res.checks.sizeBudget.prodLinesChanged}, revertToRed=${res.checks.revertToRed.status})`);
    else stderr(`pre-push-check failed:\n${res.failures.map((f) => `  - [${f.code}] ${f.message}`).join("\n")}`);
    return res.ok ? 0 : 1;
  } catch (err) { stderr(`pre-push-check error: ${sanitizeSecretText(err?.message ?? String(err), 300)}`); return err?.exitCode ?? 2; }
}

if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runPrePushCli();
