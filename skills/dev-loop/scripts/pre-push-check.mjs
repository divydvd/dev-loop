#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { computeDiffMoveStats, GIT_PATH_ARGS, isDirectCli } from "./diff-move-budget.mjs";
import { sanitizeSecretText } from "./pack-loader.mjs";

export const VALID_ROUTES = new Set(["feature", "bug", "refactor", "trivial"]);
export const DEFAULT_REVIEW_CAP = 3;
const COPILOT_REVIEWER_RE = /^copilot-pull-request-reviewer(?:\[bot\])?$/i;
const NO_PR_STDERR_RE = /no pull requests found|could not resolve to a PullRequest/i;
const PLAN_OR_SPEC_RE = /^docs\/superpowers\/(?:plans|specs)\//;
const SHA_EVIDENCE_LINE_RE = /(?:\b(?:passed|failed|tested)\s+at\s+`?[0-9a-f]{7,40}\b|\|\s*passed\s*\|[^\n]*`[0-9a-f]{7,40}`|\bTested identity\b[^\n]*`[0-9a-f]{7,40}`)/i;
const UNSAFE_ENV_RE = /^(?:NODE_|GIT_|LD_|DYLD_|BASH_FUNC_|BASH_ENV$|ENV$|SHELLOPTS$|BASHOPTS$|PS4$|ZDOTDIR$|PYTHON(?:STARTUP|PATH|INSPECT)$|RUBY(?:OPT|LIB)$|PERL(?:5OPT|5LIB|LIB)$)/i;

const badArg = (msg) => Object.assign(new Error(msg), { exitCode: 2 });
const lstatOrNull = (p) => { try { return lstatSync(p); } catch { return null; } };
const cleanSubprocEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "NODE_EXTRA_CA_CERTS" || !UNSAFE_ENV_RE.test(k)));

function runGit(cwd, args, encoding = "utf8") {
  const res = spawnSync("git", args, { cwd, env: cleanSubprocEnv(), shell: false, encoding, maxBuffer: 32 * 1024 * 1024 });
  if (res.error || res.status !== 0) throw res.error ?? new Error(String(res.stderr || `git ${args[0]} exited ${res.status}`).trim());
  return res.stdout;
}

const validateRef = (ref, flag) => {
  const s = typeof ref === "string" ? ref.trim() : "";
  if (!s || s.startsWith("-") || /[\s\0]/.test(s)) throw badArg(`Invalid or missing ${flag}: ${ref}`);
  return s;
};

const resolveCommit = (cwd, ref, flag) => {
  const clean = validateRef(ref, flag);
  try { return runGit(cwd, ["rev-parse", "--verify", "--quiet", `${clean}^{commit}`]).trim(); }
  catch { throw badArg(`Invalid commit for ${flag}: ${ref}`); }
};

export function isTestFilePath(relPath) {
  const p = String(relPath ?? "").replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  if (!p || /^(?:docs|\.dev-loop|\.github)\//.test(p) || /\.(?:md|sha256|lock|json)$/i.test(p)) return false;
  return /\.(?:test|spec)\.[A-Za-z0-9]+$/i.test(p) || /(?:^|\/)(?:test|tests|__tests__|androidTest)\//.test(p) ||
    /(?:Test|Tests)\.(?:kt|java|swift|cs|scala|groovy)$/.test(p) || /_test\.(?:go|py|rs)$/.test(p) || /(?:^|\/)test_[^/]+\.py$/.test(p);
}

function checkShaChase(realRoot, mergeBaseSha, headSha) {
  const commits = runGit(realRoot, ["rev-list", "--first-parent", `${mergeBaseSha}..${headSha}`]).split("\n").map((s) => s.trim()).filter(Boolean);
  if (commits.length < 2) return { ok: true, status: "single_or_zero_commits" };
  const parentSha = commits[1], ancestorShas = commits.slice(1);
  const tipFiles = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-only", "-z", parentSha, headSha]).split("\0").filter(Boolean);
  if (!tipFiles.length || !tipFiles.every((f) => PLAN_OR_SPEC_RE.test(f))) return { ok: true, status: "not_plan_only_tip" };
  const priorFiles = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-only", "-z", mergeBaseSha, parentSha]).split("\0").filter(Boolean);
  if (!priorFiles.some((f) => !PLAN_OR_SPEC_RE.test(f))) return { ok: true, status: "initial_plan_commits" };
  const diffLines = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--no-color", "--unified=0", parentSha, headSha]).split("\n");
  for (const line of diffLines) {
    if (!line.startsWith("+") || line.startsWith("+++ ")) continue;
    const added = line.slice(1);
    if (SHA_EVIDENCE_LINE_RE.test(added)) return { ok: false, status: "sha_chase_commit", commit: headSha };
    for (const tok of added.match(/\b[0-9a-f]{7,40}\b/gi) ?? []) {
      const hex = tok.toLowerCase();
      if (ancestorShas.some((sha) => sha.startsWith(hex))) return { ok: false, status: "sha_chase_commit", commit: headSha, referencedSha: hex };
    }
  }
  return { ok: true, status: "legitimate_plan_prose_edit" };
}

function checkReviewRounds({ realRoot, repo, pr, offline, ownerExtraRound, ghBin }) {
  if (offline) return { ok: true, status: "offline_skipped", copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
  let target = pr !== null && pr !== undefined ? String(pr) : "";
  if (!target) {
    try { target = runGit(realRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim(); } catch { target = ""; }
    if (!target) return { ok: true, status: "detached_head_no_pr", copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
  }
  const args = ["pr", "view", target, ...(repo ? ["-R", repo] : []), "--json", "number,state,headRefOid,reviews"];
  const res = spawnSync(ghBin, args, { cwd: realRoot, env: cleanSubprocEnv(), shell: false, timeout: 15_000, killSignal: "SIGKILL", encoding: "utf8" });
  if (res.error || res.status !== 0) {
    const errText = String(res.stderr || res.error?.message || `gh exited ${res.status}`).trim();
    if (!res.error && NO_PR_STDERR_RE.test(errText)) return { ok: true, status: "no_open_pr", copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
    return { ok: false, code: "review_lookup_failed", status: "lookup_error", message: `Failed to inspect PR reviews via gh: ${sanitizeSecretText(errText, 240)}` };
  }
  let data;
  try { data = JSON.parse(res.stdout || "{}"); }
  catch { return { ok: false, code: "review_lookup_failed", status: "invalid_json", message: "gh pr view returned invalid JSON." }; }
  if (data?.state !== "OPEN") return { ok: true, status: "no_open_pr", prNumber: data?.number ?? null, state: data?.state ?? null, copilotRounds: 0, cap: DEFAULT_REVIEW_CAP };
  const oids = new Set();
  for (const rev of Array.isArray(data.reviews) ? data.reviews : []) {
    if (COPILOT_REVIEWER_RE.test(rev?.author?.login ?? "") && typeof rev?.commit?.oid === "string" && rev.commit.oid.trim()) oids.add(rev.commit.oid.trim());
  }
  const copilotRounds = oids.size;
  if (copilotRounds >= DEFAULT_REVIEW_CAP && !ownerExtraRound) {
    return {
      ok: false, code: "review_round_cap_reached", status: "cap_reached", prNumber: data.number, copilotRounds, cap: DEFAULT_REVIEW_CAP,
      message: `PR #${data.number} already has ${copilotRounds} Copilot review rounds (cap: ${DEFAULT_REVIEW_CAP}). Stop pushing and report open findings to the owner.`,
    };
  }
  return { ok: true, status: copilotRounds >= DEFAULT_REVIEW_CAP ? "owner_extra_round" : "within_cap", prNumber: data.number, copilotRounds, cap: DEFAULT_REVIEW_CAP };
}

function ensureSafeWorktreeTarget(wtRoot, relPath) {
  const parts = relPath.split("/");
  if (!relPath || relPath.startsWith("/") || parts.some((p) => !p || p === "." || p === "..")) return false;
  const prefix = `${wtRoot}${sep}`;
  let cur = wtRoot;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = join(cur, parts[i]);
    const st = lstatOrNull(cur);
    if (!st) break;
    if (st.isSymbolicLink()) return false;
  }
  const target = resolve(wtRoot, relPath);
  return target.startsWith(prefix);
}

function runRevertToRed({ realRoot, mergeBaseSha, headSha, route, testCmd, skipRevertToRed, timeoutMs }) {
  if (skipRevertToRed !== null && skipRevertToRed !== undefined) {
    const reason = String(skipRevertToRed).trim();
    if (!reason) throw badArg("--skip-revert-to-red requires a non-empty reason.");
    return { ok: true, status: "skipped_with_reason", reason };
  }
  if (route !== "bug" && !testCmd) return { ok: true, status: "not_applicable" };
  const rawTokens = runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--name-status", "-z", "--no-renames", mergeBaseSha, headSha]).split("\0");
  const changedTests = [];
  for (let i = 0; i + 1 < rawTokens.length; i += 2) {
    const status = rawTokens[i]?.[0] ?? "", relPath = rawTokens[i + 1] ?? "";
    if (status && relPath && isTestFilePath(relPath)) changedTests.push({ status, path: relPath });
  }
  if (changedTests.length === 0) {
    if (route === "bug") {
      return { ok: false, code: "missing_bug_regression_test", status: "missing_test", message: "Bug route has 0 changed test files and no --skip-revert-to-red reason." };
    }
    return { ok: true, status: "no_test_files_changed" };
  }
  const cmd = typeof testCmd === "string" ? testCmd.trim() : "";
  if (!cmd) return { ok: false, code: "missing_revert_to_red_cmd", status: "missing_cmd", message: "Bug route requires --test-cmd (or --skip-revert-to-red <reason>) to prove Revert-to-Red." };
  const nonDeleted = changedTests.filter((t) => t.status !== "D").map((t) => t.path);
  if (nonDeleted.length > 0) {
    const treeEntries = runGit(realRoot, [...GIT_PATH_ARGS, "ls-tree", "-z", headSha, "--", ...nonDeleted]).split("\0").filter(Boolean);
    for (const entry of treeEntries) {
      const mode = entry.split(" ")[0];
      if (mode === "120000" || mode === "160000") {
        return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Refusing symlink or submodule test entry (${mode}) in Revert-to-Red overlay.` };
      }
    }
  }
  const tmpRaw = mkdtempSync(join(tmpdir(), "dev-loop-rtr-"));
  const wtRoot = join(realpathSync(tmpRaw), "wt");
  try {
    runGit(realRoot, ["worktree", "add", "--detach", "--quiet", wtRoot, mergeBaseSha]);
    for (const item of changedTests) {
      if (!ensureSafeWorktreeTarget(wtRoot, item.path)) {
        return { ok: false, code: "revert_to_red_unsafe_path", status: "unsafe_path", message: `Unsafe test path in Revert-to-Red overlay: ${item.path}` };
      }
      const absTarget = join(wtRoot, item.path);
      const existing = lstatOrNull(absTarget);
      if (item.status === "D") {
        if (existing) rmSync(absTarget, { force: true });
        continue;
      }
      if (existing?.isSymbolicLink() || existing?.isDirectory()) unlinkSync(absTarget);
      const modeLine = runGit(realRoot, [...GIT_PATH_ARGS, "ls-tree", headSha, "--", item.path]).trim();
      const isExec = modeLine.startsWith("100755 ");
      const blob = runGit(realRoot, ["show", `${headSha}:${item.path}`], null);
      mkdirSync(dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, blob);
      if (isExec) chmodSync(absTarget, 0o755);
    }
    for (const depDir of ["node_modules", ".venv", "vendor"]) {
      const srcDep = join(realRoot, depDir), dstDep = join(wtRoot, depDir);
      if (existsSync(srcDep) && !lstatOrNull(dstDep)) symlinkSync(srcDep, dstDep, "dir");
    }
    const shBin = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const shArgs = process.platform === "win32" ? ["/d", "/s", "/c", cmd] : ["-c", cmd];
    const res = spawnSync(shBin, shArgs, { cwd: wtRoot, env: cleanSubprocEnv(), shell: false, timeout: timeoutMs, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const snippet = sanitizeSecretText(`${res.stderr || ""}\n${res.stdout || ""}`, 240);
    if (res.error || res.signal || res.status === null || res.status === 126 || res.status === 127 || res.status > 125 || res.status < 0) {
      return {
        ok: false, code: "revert_to_red_runner_error", status: "runner_error", exitCode: res.status, signal: res.signal ?? null,
        message: `Revert-to-Red test command failed to execute cleanly (exit=${res.status ?? "null"}, signal=${res.signal ?? "none"}): ${snippet || res.error?.message || "runner error"}`,
      };
    }
    if (res.status === 0) {
      return {
        ok: false, code: "revert_to_red_passed_on_base", status: "passed_on_base", exitCode: 0,
        message: `Revert-to-Red failed: "${cmd}" exited 0 on unpatched base ${mergeBaseSha.slice(0, 7)}. Tighten assertions so the test fails without the fix.`,
      };
    }
    return { ok: true, status: "proven_red_on_base", exitCode: res.status, testFiles: changedTests.map((t) => t.path) };
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", wtRoot], { cwd: realRoot, env: cleanSubprocEnv(), shell: false });
    rmSync(tmpRaw, { recursive: true, force: true });
    spawnSync("git", ["worktree", "prune"], { cwd: realRoot, env: cleanSubprocEnv(), shell: false });
  }
}

export function runPrePushCheck({
  repoRoot = process.cwd(), base = null, head = "HEAD", route, testCmd = null, skipRevertToRed = null,
  repo = null, pr = null, offline = false, ownerExtraRound = false, timeoutMs = 60_000, ghBin = "gh",
} = {}) {
  if (!repoRoot || !existsSync(repoRoot)) throw badArg(`Repository root does not exist: ${repoRoot}`);
  if (!VALID_ROUTES.has(route)) throw badArg(`Invalid or missing --route (${route}): expected feature|bug|refactor|trivial.`);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw badArg(`Invalid --timeout-ms: ${timeoutMs}`);
  if (repo !== null && (typeof repo !== "string" || repo.startsWith("-") || !/^[\w.-]+\/[\w.-]+$/.test(repo))) throw badArg(`Invalid --repo: ${repo}`);
  if (pr !== null && !/^[1-9]\d*$/.test(String(pr))) throw badArg(`Invalid --pr: ${pr}`);

  const realRoot = realpathSync(resolve(repoRoot)), cleanHead = validateRef(head, "--head"), headSha = resolveCommit(realRoot, cleanHead, "--head");
  let resolvedBaseRef = base;
  let baseSha = "";
  if (resolvedBaseRef === null || resolvedBaseRef === undefined) {
    try { baseSha = resolveCommit(realRoot, "origin/main", "--base"); resolvedBaseRef = "origin/main"; }
    catch { baseSha = resolveCommit(realRoot, "main", "--base"); resolvedBaseRef = "main"; }
  } else {
    baseSha = resolveCommit(realRoot, resolvedBaseRef, "--base");
  }
  let mergeBaseSha = baseSha;
  try { mergeBaseSha = runGit(realRoot, ["merge-base", baseSha, headSha]).trim() || baseSha; } catch { mergeBaseSha = baseSha; }

  const failures = [];
  let cleanWorktree = { ok: true, dirtyCount: 0 };
  if (cleanHead === "HEAD") {
    const dirtyLines = runGit(realRoot, [...GIT_PATH_ARGS, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]).split("\n").filter(Boolean);
    if (dirtyLines.length > 0) {
      cleanWorktree = { ok: false, dirtyCount: dirtyLines.length, sample: dirtyLines.slice(0, 5) };
      failures.push({ code: "dirty_worktree", message: `Working tree has ${dirtyLines.length} uncommitted or untracked path(s) (${dirtyLines[0]}). Commit or clean before verifying/pushing.` });
    }
  } else {
    cleanWorktree = { ok: true, status: "explicit_head_ref", dirtyCount: 0 };
  }

  const shaChase = checkShaChase(realRoot, mergeBaseSha, headSha);
  if (!shaChase.ok) {
    failures.push({ code: "sha_chase_commit", message: `HEAD (${headSha.slice(0, 7)}) is a standalone plan/spec SHA-chase commit. Record final HEAD SHAs in the PR body and work_ledger_record instead.` });
  }

  const moveStats = computeDiffMoveStats({ repoRoot: realRoot, mergeBaseSha, head: headSha });
  const sizeOk = route === "trivial" ? moveStats.prodLinesChanged === 0 : route === "refactor" ? moveStats.sizeBudget.withinBudget : moveStats.sizeBudget.withinStandardBudget;
  const sizeBudget = {
    ok: sizeOk, prodLinesChanged: moveStats.prodLinesChanged, movedProdLines: moveStats.movedProdLines,
    nonMovedProdLines: moveStats.nonMovedProdLines, withinStandardBudget: moveStats.sizeBudget.withinStandardBudget, withinBudget: moveStats.sizeBudget.withinBudget,
  };
  if (!sizeOk) {
    failures.push({ code: "size_budget_exceeded", message: `Route "${route}" exceeded production line budget (prodLinesChanged=${moveStats.prodLinesChanged}, moved=${moveStats.movedProdLines}, nonMoved=${moveStats.nonMovedProdLines}).` });
  }

  const reviewRounds = checkReviewRounds({ realRoot, repo, pr, offline, ownerExtraRound, ghBin });
  if (!reviewRounds.ok) failures.push({ code: reviewRounds.code, message: reviewRounds.message });

  const revertToRed = runRevertToRed({ realRoot, mergeBaseSha, headSha, route, testCmd, skipRevertToRed, timeoutMs });
  if (!revertToRed.ok) failures.push({ code: revertToRed.code, message: revertToRed.message });

  return {
    ok: failures.length === 0, route, base: resolvedBaseRef, mergeBaseSha, headSha,
    checks: { cleanWorktree, shaChase, sizeBudget, reviewRounds, revertToRed }, failures,
  };
}

const PRE_PUSH_USAGE = [
  "Usage: dev-loop pre-push --route <feature|bug|refactor|trivial> [options]",
  "  --repo-root <path>            Repository root (default: cwd)",
  "  --base <ref>                  Base ref (default: origin/main, fallback main)",
  "  --head <ref>                  Head commit ref (default: HEAD)",
  "  --route <kind>                Route: feature | bug | refactor | trivial",
  "  --test-cmd <cmd>              Targeted test command for Revert-to-Red",
  "  --skip-revert-to-red <reason> Explicit waiver reason when bug has no executable test",
  "  --repo <owner/repo>           GitHub repository override for PR lookup",
  "  --pr <number>                 Pull request number override",
  "  --offline                     Skip live GitHub PR review-round lookup",
  "  --owner-extra-round           Allow push above 3 Copilot review rounds after owner request",
  "  --timeout-ms <ms>             Revert-to-Red command timeout in ms (default: 60000)",
  "  --json                        Emit JSON result",
  "  -h, --help                    Show help",
].join("\n");

export function runPrePushCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(`${s}\n`)), stderr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  if (argv.includes("-h") || argv.includes("--help")) return (stdout(PRE_PUSH_USAGE), 0);
  try {
    const { values, positionals } = parseArgs({
      args: argv, allowPositionals: false,
      options: {
        "repo-root": { type: "string" }, base: { type: "string" }, head: { type: "string" }, route: { type: "string" },
        "test-cmd": { type: "string" }, "skip-revert-to-red": { type: "string" }, repo: { type: "string" }, pr: { type: "string" },
        offline: { type: "boolean" }, "owner-extra-round": { type: "boolean" }, "timeout-ms": { type: "string" }, json: { type: "boolean" },
      },
    });
    if (positionals.length > 0) throw badArg(`Unexpected positional argument: ${positionals[0]}`);
    const timeoutMs = values["timeout-ms"] !== undefined ? Number(values["timeout-ms"]) : 60_000;
    const res = runPrePushCheck({
      repoRoot: resolve(io.cwd ?? process.cwd(), values["repo-root"] ?? "."),
      base: values.base ?? null, head: values.head ?? "HEAD", route: values.route,
      testCmd: values["test-cmd"] ?? null, skipRevertToRed: values["skip-revert-to-red"] ?? null,
      repo: values.repo ?? null, pr: values.pr ?? null, offline: Boolean(values.offline),
      ownerExtraRound: Boolean(values["owner-extra-round"]), timeoutMs,
    });
    if (values.json) stdout(JSON.stringify(res, null, 2));
    else if (res.ok) stdout(`pre-push-check: ok (route=${res.route}, prodLinesChanged=${res.checks.sizeBudget.prodLinesChanged}, revertToRed=${res.checks.revertToRed.status})`);
    else stderr(`pre-push-check failed:\n${res.failures.map((f) => `  - [${f.code}] ${f.message}`).join("\n")}`);
    return res.ok ? 0 : 1;
  } catch (err) {
    stderr(`pre-push-check error: ${sanitizeSecretText(err?.message ?? String(err), 300)}`);
    return err?.exitCode ?? 2;
  }
}

if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runPrePushCli();
