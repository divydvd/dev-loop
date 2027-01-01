#!/usr/bin/env node
// Read-only objective metrics collector for dev-loop weekly infra-review.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { computeDiffMoveStats } from "../skills/dev-loop/scripts/diff-move-budget.mjs";
import { basename, splitCommands, unwrap } from "../tools/work-ledger/lib/shell.mjs";

const DAY_MS = 86_400_000;
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const REPEAT_RULE_RE = /\b(?:device\s+test|small\s+prs?|400\s+lines|do\s+not\s+rebase|no\s+rebase|force[\s-]push|flow\s+docs?|independent\s+review|keep\s+it\s+simple|status\s+update|what(?:'s|\s+is)\s+the\s+status)\b/i;
const NON_STEERING_PREFIX_RE = /^\s*(?:guards?\b|merge\s+#\d+|deploy\b|push\s+the\s+build\b|review\s+again\s+#\d+|away\s+mode\b|i'?m\s+back\b)/i;
const EXPLICIT_FIXUP_RE = /\b(?:fix(?:es|ed|up)?|fix-up|revert(?:s|ed|ing)?(?:\s+of)?|regress(?:ion|ed)\s+(?:in|from|after)|broke\s+in|broken\s+by|introduced\s+(?:by|in)|after\s+regression\s+in)(?:\s+\w+){0,3}\s+(?:PR\s+)?(?:https?:\/\/[^\s/]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)|([\w.-]+\/[\w.-]+)?#(\d+))/gi;
const BUGFIX_TITLE_RE = /^(?:fix|revert|hotfix)(?:\([^)]*\))?:|\b(?:revert|fix-up|fixup|regression|hotfix)\b/i;

export function isProductionPath(filePath) {
  const p = String(filePath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("docs/") || /\.(?:md|mdc|txt|rst|sha256|lock|png|jpg|jpeg|gif|webp|svg|ico|pdf)$/i.test(p)) return false;
  if (/(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|Podfile\.lock|gradle\.lockfile|lint-baseline[^/]*\.xml)$/i.test(p)) return false;
  if (/(?:^|\/)(?:schemas|generated|build|dist|__tests__|tests?|androidTest|fixtures)\//.test(p)) return false;
  if (/(?:\.|_)(?:test|spec)\.[a-z0-9]+$/i.test(p) || /(?:Test|Tests|Spec)\.(?:kt|java|swift|py|go|rs|ts|tsx|js|mjs|cjs)$/.test(p)) return false;
  return !/(?:^|\/)test_[^/]+\.(?:py|rb)$/.test(p);
}

export function productionLinesChanged(pr) {
  if (pr?.filesTruncated || !Array.isArray(pr?.files)) return null;
  return pr.files.reduce((sum, f) => sum + (isProductionPath(f.path) ? Number(f.additions || 0) + Number(f.deletions || 0) : 0), 0);
}

const countPlanTasks = (text) => [...String(text || "").matchAll(/^###\s+(?:Task\s+\d+\b|\d+\.(?=\s|$))/gm)].length;
const uniqueSorted = (items) => [...new Set((items || []).filter(Boolean))].sort();

function sanitizedGitEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

export function isShallowCheckout(checkoutDir) {
  return Boolean(checkoutDir && existsSync(checkoutDir) && runGit(checkoutDir, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true");
}

export function classifyRoute(pr, { checkoutDir = null, unknownOut = null } = {}) {
  const prodLines = productionLinesChanged(pr);
  if (prodLines === null) {
    if (Array.isArray(unknownOut)) unknownOut.push("files_truncated");
    return "multi-task";
  }
  if (prodLines === 0) return "trivial";
  let taskHeadings = countPlanTasks(pr?.body);
  const sha = pr?.mergeCommit?.oid || pr?.headRefOid;
  if (taskHeadings < 4 && checkoutDir && existsSync(checkoutDir) && SHA_RE.test(String(sha || ""))) {
    const shallow = isShallowCheckout(checkoutDir);
    for (const f of pr?.files || []) {
      if (!/^docs\/superpowers\/plans\/.+\.md$/.test(String(f.path || ""))) continue;
      const show = runGit(checkoutDir, ["show", `${sha}:${f.path}`]);
      if (show.ok) taskHeadings = Math.max(taskHeadings, countPlanTasks(show.stdout));
      else if (shallow && Array.isArray(unknownOut)) unknownOut.push("shallow_clone_plan_unreadable");
    }
  }
  return prodLines > 120 || taskHeadings >= 4 ? "multi-task" : "small";
}

function sameSha(a, b) {
  if (!SHA_RE.test(String(a || "")) || !SHA_RE.test(String(b || ""))) return false;
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  return x.startsWith(y) || y.startsWith(x);
}
function runGit(cwd, args) {
  try { return { ok: true, stdout: execFileSync("git", args, { cwd, env: sanitizedGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 }) }; }
  catch { return { ok: false, stdout: "" }; }
}
function median(values) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}
const mean = (values) => {
  const nums = values.filter((v) => Number.isFinite(v));
  return nums.length ? nums.reduce((acc, v) => acc + v, 0) / nums.length : null;
};
function prCommitSet(checkoutDir, mergeSha) {
  if (!SHA_RE.test(String(mergeSha || "")) || !runGit(checkoutDir, ["rev-parse", "--verify", `${mergeSha}^1`]).ok) return null;
  const rev = runGit(checkoutDir, ["rev-list", `${mergeSha}^1..${mergeSha}`]);
  return rev.ok ? new Set(rev.stdout.split(/\s+/).filter(Boolean)) : null;
}
function renameMapToTarget(checkoutDir, fromSha, targetRef) {
  const res = runGit(checkoutDir, ["diff", "--no-ext-diff", "--no-textconv", "-M", "--diff-filter=R", "--name-status", "-z", fromSha, targetRef]);
  if (!res.ok) return null;
  const map = new Map(), parts = res.stdout.split("\0");
  for (let i = 0; i < parts.length - 2; i++) if (parts[i].startsWith("R")) { map.set(parts[i + 1], parts[i + 2]); i += 2; }
  return map;
}
function blameCountsAtRef(checkoutDir, ref, filePath, cache) {
  const key = `${ref}:${filePath}`;
  if (cache.has(key)) return cache.get(key);
  const ls = runGit(checkoutDir, ["--literal-pathspecs", "ls-tree", "-z", ref, "--", filePath]);
  if (!ls.ok) { cache.set(key, null); return null; }
  const counts = new Map();
  if (/^\d+\s+blob\s/.test(ls.stdout)) {
    const blame = runGit(checkoutDir, ["--literal-pathspecs", "blame", "--line-porcelain", ref, "--", filePath]);
    if (!blame.ok) { cache.set(key, null); return null; }
    for (const line of blame.stdout.split(/\r?\n/)) {
      const m = line.match(/^([0-9a-f]{40})\s+\d+\s+\d+/);
      if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    }
  }
  cache.set(key, counts);
  return counts;
}

export function computeCodeSurvival(prs, { checkoutDir, targetRef = "HEAD" } = {}) {
  if (!checkoutDir || !existsSync(checkoutDir)) return { status: "unavailable", coverage: "unavailable", unknownBecause: ["checkout_unavailable"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] };
  if (isShallowCheckout(checkoutDir)) return { status: "shallow_clone", coverage: "unavailable", unknownBecause: ["shallow_clone"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] };
  if (!runGit(checkoutDir, ["rev-parse", "--verify", `${targetRef}^{commit}`]).ok) return { status: "unavailable", coverage: "unavailable", unknownBecause: ["target_ref_unavailable"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] };
  const blameCache = new Map(), perPr = [];
  let totalAdded = 0, totalSurviving = 0;
  for (const pr of prs || []) {
    const mergeSha = pr?.mergeCommit?.oid || pr?.headRefOid, prShas = prCommitSet(checkoutDir, mergeSha);
    const diff = prShas ? runGit(checkoutDir, ["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", `${mergeSha}^1`, mergeSha]) : { ok: false, stdout: "" };
    if (!diff.ok) { perPr.push({ number: pr.number, status: "commit_missing", addedLines: 0, survivingLines: 0, rate: null }); continue; }
    let prAdded = 0, prSurviving = 0, renames, failed = false;
    const tokens = diff.stdout.split("\0");
    for (let ti = 0; ti < tokens.length - 1; ti++) {
      const [addStr, , inlinePath] = tokens[ti].split("\t");
      const path = inlinePath === "" ? ((ti += 2), tokens[ti]) : inlinePath;
      const added = Number(addStr);
      if (!Number.isFinite(added) || added <= 0 || !isProductionPath(path)) continue;
      renames ??= renameMapToTarget(checkoutDir, mergeSha, targetRef);
      const fileBlame = renames ? blameCountsAtRef(checkoutDir, targetRef, renames.get(path) || path, blameCache) : null;
      if (!fileBlame) { failed = true; break; }
      prAdded += added;
      let fileSurvived = 0;
      for (const sha of prShas) fileSurvived += fileBlame.get(sha) || 0;
      prSurviving += Math.min(added, fileSurvived);
    }
    if (failed) { perPr.push({ number: pr.number, status: "commit_missing", addedLines: 0, survivingLines: 0, rate: null }); continue; }
    totalAdded += prAdded;
    totalSurviving += prSurviving;
    perPr.push({ number: pr.number, status: "ok", addedLines: prAdded, survivingLines: prSurviving, rate: prAdded > 0 ? prSurviving / prAdded : null });
  }
  const hasMissing = perPr.some((p) => p.status === "commit_missing");
  const hasOk = perPr.some((p) => p.status === "ok");
  const filesTrunc = (prs || []).some((p) => Boolean(p?.filesTruncated));
  const unknownBecause = uniqueSorted([...(hasMissing ? ["commits_missing"] : []), ...(filesTrunc ? ["files_truncated"] : [])]);
  const coverage = hasMissing ? (hasOk ? "partial" : "unavailable") : unknownBecause.length > 0 ? "partial" : "complete";
  return { status: hasMissing ? "commit_missing" : "ok", coverage, unknownBecause, addedLines: totalAdded, survivingLines: totalSurviving, rate: !hasMissing && totalAdded > 0 ? totalSurviving / totalAdded : null, perPr };
}

const mayTouchProd = (pr) => { const n = productionLinesChanged(pr); return n === null || n > 0; };

export function detectFixups(prs, { repo = "", checkoutDir = null, windowDays = 14 } = {}) {
  const windowMs = windowDays * DAY_MS;
  const sorted = [...(prs || [])].sort((a, b) => Date.parse(a.mergedAt || a.createdAt || 0) - Date.parse(b.mergedAt || b.createdAt || 0));
  const shaOwner = new Map(), hasGit = Boolean(checkoutDir && existsSync(checkoutDir)), shallow = hasGit && isShallowCheckout(checkoutDir);
  let missingCommit = false;
  if (hasGit && !shallow) {
    for (const pr of sorted) {
      const shas = prCommitSet(checkoutDir, pr?.mergeCommit?.oid || pr?.headRefOid);
      if (shas) for (const sha of shas) shaOwner.set(sha, pr);
      else if (mayTouchProd(pr)) missingCommit = true;
    }
  }
  const details = [], fixupSet = new Set(), regressedSet = new Set();
  const recordLink = (laterNum, targetNum, method, matched) => {
    matched.add(targetNum); fixupSet.add(laterNum); regressedSet.add(targetNum);
    details.push({ fixupPr: laterNum, targetPr: targetNum, method });
  };
  for (let i = 0; i < sorted.length; i++) {
    const later = sorted[i], laterMs = Date.parse(later.mergedAt || later.createdAt || "");
    const text = `${later.title || ""}\n${later.body || ""}`, matchedTargets = new Set();
    for (const m of text.matchAll(EXPLICIT_FIXUP_RE)) {
      const refRepo = m[1] || m[3], refNum = Number(m[2] || m[4]);
      if (repo && refRepo && refRepo.toLowerCase() !== repo.toLowerCase()) continue;
      if (refNum === later.number || matchedTargets.has(refNum)) continue;
      const target = sorted.slice(0, i).find((p) => p.number === refNum);
      const targetMs = target ? Date.parse(target.mergedAt || target.createdAt || "") : NaN;
      if (Number.isFinite(laterMs) && Number.isFinite(targetMs) && laterMs >= targetMs && laterMs - targetMs <= windowMs) {
        recordLink(later.number, target.number, "explicit_ref", matchedTargets);
      }
    }
    const isBugfixPr = BUGFIX_TITLE_RE.test(String(later.title || "").trim());
    const mergeSha = later?.mergeCommit?.oid || later?.headRefOid;
    if (!hasGit || shallow || !isBugfixPr || !mayTouchProd(later)) continue;
    if (!SHA_RE.test(String(mergeSha || "")) || !runGit(checkoutDir, ["rev-parse", "--verify", `${mergeSha}^1`]).ok) { missingCommit = true; continue; }
    const diff = runGit(checkoutDir, ["diff", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-U0", `${mergeSha}^1`, mergeSha]);
    if (!diff.ok) { missingCommit = true; continue; }
    let currentFile = null;
    for (const line of diff.stdout.split(/\r?\n/)) {
      if (line.startsWith("--- a/")) currentFile = line.slice(6);
      else if (line.startsWith("--- /dev/null")) currentFile = null;
      else if (currentFile && isProductionPath(currentFile) && line.startsWith("@@ ")) {
        const hm = line.match(/^@@ -(\d+)(?:,(\d+))?\s+\+/);
        const start = Number(hm?.[1] || 0), count = hm?.[2] === undefined ? 1 : Number(hm[2]);
        if (start <= 0 || count <= 0) continue;
        const blame = runGit(checkoutDir, ["--literal-pathspecs", "blame", "-L", `${start},+${count}`, "--line-porcelain", `${mergeSha}^1`, "--", currentFile]);
        if (!blame.ok) { missingCommit = true; continue; }
        for (const bl of blame.stdout.split(/\r?\n/)) {
          const sm = bl.match(/^([0-9a-f]{40})\s+\d+\s+\d+/);
          const owner = sm ? shaOwner.get(sm[1]) : null;
          const ownerMs = owner ? Date.parse(owner.mergedAt || owner.createdAt || "") : NaN;
          if (owner && owner.number !== later.number && !matchedTargets.has(owner.number) && Number.isFinite(laterMs) && Number.isFinite(ownerMs) && laterMs >= ownerMs && laterMs - ownerMs <= windowMs) {
            recordLink(later.number, owner.number, "blame_churn", matchedTargets);
          }
        }
      }
    }
  }
  const status = !hasGit && sorted.some(mayTouchProd) ? "blame_unavailable" : shallow ? "shallow_clone" : missingCommit ? "commit_missing" : "ok";
  const unknownBecause = status === "shallow_clone" ? ["shallow_clone"] : status === "blame_unavailable" ? ["checkout_unavailable"] : status === "commit_missing" ? ["commits_missing"] : [];
  const coverage = status === "ok" ? "complete" : "partial";
  return { status, coverage, unknownBecause, count: fixupSet.size, fixupPrNumbers: [...fixupSet].sort((a, b) => a - b), regressedPrNumbers: [...regressedSet].sort((a, b) => a - b), details };
}

function collectLedgerValidatedShas(ledgerData, repo) {
  const shas = (ledgerData?.validations || []).filter((v) => v.exit === 0 && !v.dirty && v.sha).map((v) => v.sha);
  for (const unit of Object.values(ledgerData?.units || {})) {
    if (repo && unit.repo && String(unit.repo).toLowerCase() !== String(repo).toLowerCase()) continue;
    for (const ev of unit.evidence || []) if (ev.kind === "validated" && ev.sha) shas.push(ev.sha);
  }
  return shas;
}

export function verifyPrEvidence(pr, { repo = "", ledgerData = null, checkoutDir = null } = {}) {
  const hasProd = (pr?.files || []).some((f) => isProductionPath(f.path) && Number(f.additions || 0) + Number(f.deletions || 0) > 0);
  if (!pr?.filesTruncated && Array.isArray(pr?.files) && !hasProd) return { verified: true, status: "exempt_no_prod_code", testedSha: null };
  if (!ledgerData) return { verified: null, status: "unavailable", testedSha: null };
  const head = String(pr?.headRefOid || "");
  if (!SHA_RE.test(head)) return { verified: false, status: "invalid_head_sha", testedSha: null };
  const validatedShas = collectLedgerValidatedShas(ledgerData, repo);
  const direct = validatedShas.find((s) => sameSha(s, head));
  if (direct) return { verified: true, status: "verified_head", testedSha: direct };
  if (checkoutDir && existsSync(checkoutDir)) {
    const shallow = isShallowCheckout(checkoutDir);
    if (!runGit(checkoutDir, ["cat-file", "-e", `${head}^{commit}`]).ok) return shallow ? { verified: null, status: "shallow_clone", testedSha: null } : { verified: false, status: "unverified_head_missing_locally", testedSha: null };
    const ancestors = runGit(checkoutDir, ["rev-list", "--first-parent", "--max-count=30", head]);
    for (const anc of ancestors.ok ? ancestors.stdout.split(/\s+/).filter(Boolean).slice(1) : []) {
      if (!validatedShas.some((s) => sameSha(s, anc))) continue;
      const diff = runGit(checkoutDir, ["diff", "--no-ext-diff", "--name-only", anc, head]);
      if (!diff.ok) break;
      return diff.stdout.split(/\r?\n/).filter(Boolean).every((f) => !isProductionPath(f))
        ? { verified: true, status: "verified_ancestry_docs_only", testedSha: anc }
        : { verified: false, status: "unverified_prod_after_test", testedSha: anc };
    }
    if (shallow && validatedShas.length > 0) return { verified: null, status: "shallow_clone", testedSha: null };
  } else if (validatedShas.length > 0) return { verified: null, status: "checkout_unavailable", testedSha: null };
  return { verified: false, status: "unverified", testedSha: null };
}

function parseWorkspaceYaml(filePath) {
  const out = {};
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

const BUILD_TEST_CMD_RE = /(?:^|[;&|]\s*|\S*\/bin\/)verdict\s+(?:run|baseline|restore|verify|capture|diff|check|--help)\b|\b(?:gradlew|gradle\.lock|node\s+--test|npm\s+(?:test|run\s+(?:test|build|lint|check))|pnpm\s+(?:test|build|lint)|yarn\s+(?:test|build|lint)|pytest|cargo\s+(?:test|build|check|clippy)|go\s+test|mvn\s+(?:test|verify|package)|dotnet\s+(?:test|build)|rspec|jest|vitest|adb\b|scripts\/check\.mjs)\b/i;
const isShell = (word) => /^(?:ba|da|z|k)?sh$/.test(basename(word));
function unwrapMetricsCommand(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (!isShell(argv[i])) continue;
    // Unwrap only the prefix so guard-oriented shell expansion cannot consume literal arguments.
    const prefix = unwrap(argv.slice(0, i + 1));
    if (prefix.argv.length === 1 && prefix.argv[0] === argv[i] && !prefix.inline.length) {
      return { argv: argv.slice(i), inline: [] };
    }
  }
  return unwrap(argv);
}
function shellInput(argv) {
  if (!isShell(argv[0])) return null;
  let scriptFile, explicitStdin = false;
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-" || arg === "--") { scriptFile = argv[i + 1]; break; }
    if (["-o", "+o", "-O", "+O", "--rcfile", "--init-file"].includes(arg)) { i++; continue; }
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg)) return { inline: argv[i + 1], readsStdin: false };
    if (/^-[a-zA-Z]*s[a-zA-Z]*$/.test(arg)) explicitStdin = true;
    if (!/^[-+]/.test(arg)) { scriptFile = arg; break; }
  }
  return { inline: null, readsStdin: explicitStdin || scriptFile === undefined || ["/dev/stdin", "/dev/fd/0"].includes(scriptFile) };
}
function hasPythonCheck(cmd, depth = 0) {
  if (depth > 4) return false;
  // Guard-oriented nested expansion is conservative; script-file stdin is not necessarily executable code.
  return splitCommands(cmd).filter((c) => !c.nested).some((c) => {
    const { argv, inline } = unwrapMetricsCommand(c.argv), shell = shellInput(argv);
    return (/^python3?$/i.test(basename(argv[0])) && argv[1] === "-m" && /^(?:unittest|pytest|build)$/.test(argv[2])) ||
      inline.some((code) => hasPythonCheck(code, depth + 1)) ||
      Boolean(shell?.inline && hasPythonCheck(shell.inline, depth + 1)) ||
      Boolean(c.heredoc && shell?.readsStdin && hasPythonCheck(c.heredoc, depth + 1));
  });
}
const POLL_GUARD_RE = /\b(?:check-runs|pulls\/\d+\/(?:reviews|comments)|reviewThreads|pr\s+checks|run\s+watch)\b/i;
const POLL_CMD_RE = /\b(?:check-runs|pulls\/\d+\/(?:reviews|comments)|reviewThreads|pr\s+checks|run\s+watch|sleep\s+\d+(?:\.\d+)?[smh]?)\b/i;
const HUMAN_WAIT_TOOLS = new Set(["ask_user", "relay_session_input"]);

export function mergeIntervals(intervals = []) {
  const valid = intervals.filter((iv) => Array.isArray(iv) && Number.isFinite(iv[0]) && Number.isFinite(iv[1]) && iv[1] >= iv[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [s, e] of valid) {
    if (!out.length || s > out[out.length - 1][1]) out.push([s, e]);
    else if (e > out[out.length - 1][1]) out[out.length - 1][1] = e;
  }
  return out;
}
const sumMergedSec = (ivs) => mergeIntervals(ivs).reduce((acc, [s, e]) => acc + (e - s), 0) / 1000;
const TIMING_BUCKET_KEYS = ["modelSec", "buildTestSec", "pollSec", "subagentSec", "ioOtherSec"];

export function summarizeTimingWindow(intervals, { fromMs, toMs }) {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
    throw new RangeError("Timing bounds must be finite and ordered");
  }
  const clip = (ivs = []) => ivs.filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e >= s &&
    (s === e ? s >= fromMs && s < toMs : e > fromMs && s < toMs))
    .map(([s, e]) => [Math.max(s, fromMs), Math.min(e, toMs)]);
  const buckets = Object.fromEntries(TIMING_BUCKET_KEYS.map((k) => [k, clip(intervals[k])]));
  const active = mergeIntervals(Object.values(buckets).flat()), waits = clip(intervals.humanWaitSec);
  const toolWork = clip(intervals.toolWorkIntervals), toolClockSec = sumMergedSec(toolWork);
  return {
    status: active.length ? "ok" : "no_observed_intervals",
    activeSec: active.length ? sumMergedSec(active) : null,
    humanWaitSec: active.length || waits.length ? sumMergedSec(waits) : null,
    parallelismFactor: toolClockSec > 0 ? toolWork.reduce((sum, [s, e]) => sum + (e - s), 0) / 1000 / toolClockSec : null,
    timeBuckets: active.length ? Object.fromEntries(TIMING_BUCKET_KEYS.map((k) => [k, sumMergedSec(buckets[k])])) : null,
  };
}
const resolveTurnKey = (turnId, openTurns) => {
  if (turnId !== undefined && turnId !== null && turnId !== "") return String(turnId);
  if (openTurns.has("")) return "";
  return openTurns.size === 1 ? [...openTurns.keys()][0] : null;
};
const isSyntheticAutoDispatchMsg = (d) =>
  (d.turnId === undefined || d.turnId === null || d.turnId === "") &&
  !d.model && !d.interactionId && !d.content && Array.isArray(d.toolRequests) && d.toolRequests.length > 0;
function parseShellFooter(resText) {
  const tag = resText.match(/<([^>\r\n]+)>\s*$/)?.[1] || "";
  const runMatch = tag.match(/^command (?:started in (?:detached )?background )?with shellId:\s*([^\s]+)(?:\s+(?:is (?:still )?running\b|moved to background\b)|$)/i);
  if (runMatch) return { shellId: runMatch[1], state: "running" };
  const doneMatch = tag.match(/^(?:detached command with )?shellId:\s*([^\s]+)\s+(?:completed|stopped|terminated|killed)\b/i);
  if (doneMatch) return { shellId: doneMatch[1], state: "done" };
  return /shell continues in background/i.test(resText) ? { shellId: null, state: "running" } : { shellId: null, state: null };
}

export function parseSessionEvents(eventsPath) {
  const lines = readFileSync(eventsPath, "utf8").split(/\r?\n/);
  let latestNanoAiu = null, modelCalls = 0, compactions = 0, totalReadChars = 0, duplicateReadChars = 0, ownerRepeatMessages = 0, seenKickoff = false;
  let sessionStartMs = null, sessionEndMs = null;
  const toolStarts = new Map(), seenReadsByPath = new Map(), openTurns = new Map(), openCompactions = new Map(), latestShellById = new Map(), allShellRuns = [], subagentBounds = new Map(), callIdByAgentId = new Map();
  const modelIvs = [], buildTestIvs = [], pollIvs = [], subagentIvs = [], ioOtherIvs = [], humanIvs = [], toolClockIvs = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let evt;
    try { evt = JSON.parse(line); } catch { continue; }
    const { type, data = {} } = evt, ts = Date.parse(evt.timestamp || ""), isMain = !evt.agentId;
    if (Number.isFinite(ts)) {
      sessionStartMs = sessionStartMs === null ? ts : Math.min(sessionStartMs, ts);
      sessionEndMs = sessionEndMs === null ? ts : Math.max(sessionEndMs, ts);
    }
    if (type === "assistant.turn_start") {
      modelCalls += 1;
      if (isMain && Number.isFinite(ts)) { openTurns.clear(); openTurns.set(String(data.turnId ?? ""), ts); }
    } else if (type === "assistant.message") {
      if (isMain && !isSyntheticAutoDispatchMsg(data)) {
        const k = resolveTurnKey(data.turnId, openTurns), st = k !== null ? openTurns.get(k) : undefined;
        if (Number.isFinite(st) && Number.isFinite(ts) && ts >= st) { modelIvs.push([st, ts]); openTurns.delete(k); }
      }
    } else if (type === "assistant.turn_end" && isMain) {
      const k = resolveTurnKey(data.turnId, openTurns);
      if (k !== null) openTurns.delete(k);
    } else if ((type === "session.resume" || type === "abort") && isMain) {
      openTurns.clear();
    } else if (type === "session.compaction_start") {
      modelCalls += 1; compactions += 1;
      if (isMain && Number.isFinite(ts)) openCompactions.set(String(data.compactionAttemptId || "default"), ts);
    } else if (type === "session.compaction_complete" && isMain) {
      const k = String(data.compactionAttemptId || "default"), st = openCompactions.get(k);
      if (Number.isFinite(st) && Number.isFinite(ts) && ts >= st) { modelIvs.push([st, ts]); openCompactions.delete(k); }
    } else if (type === "subagent.started" && data.toolCallId && Number.isFinite(ts)) {
      const tStart = toolStarts.get(data.toolCallId);
      if (tStart ? tStart.isMain : !data.parentId) {
        const entry = subagentBounds.get(data.toolCallId) || { subStartMs: null, ivs: [] };
        entry.subStartMs = entry.subStartMs !== null ? Math.min(entry.subStartMs, ts) : ts;
        subagentBounds.set(data.toolCallId, entry);
        if (evt.agentId) callIdByAgentId.set(String(evt.agentId), data.toolCallId);
      }
    } else if ((type === "subagent.completed" || type === "subagent.failed") && data.toolCallId && Number.isFinite(ts)) {
      const entry = subagentBounds.get(data.toolCallId);
      if (entry && entry.subStartMs !== null && ts >= entry.subStartMs) { entry.ivs.push([entry.subStartMs, ts]); entry.subStartMs = null; }
    } else if ((type === "session.usage_checkpoint" || type === "session.shutdown") && data.totalNanoAiu !== null && data.totalNanoAiu !== "" && Number.isFinite(Number(data.totalNanoAiu))) {
      latestNanoAiu = Number(data.totalNanoAiu);
    } else if (type === "tool.execution_start" && data.toolCallId) {
      let args = data.arguments;
      if (typeof args === "string") { try { args = JSON.parse(args); } catch { args = {}; } }
      const startLine = Array.isArray(args?.view_range) && Number.isFinite(Number(args.view_range[0])) ? Math.max(1, Math.trunc(Number(args.view_range[0]))) : 1;
      const shellId = args?.shellId !== undefined && args?.shellId !== null ? String(args.shellId) : null;
      const cmd = String(args?.command || (data.toolName === "read_bash" && shellId ? latestShellById.get(shellId)?.cmd || "" : ""));
      toolStarts.set(data.toolCallId, { toolName: data.toolName, path: args?.path || null, startLine, startMs: ts, cmd, shellId, agentId: args?.agent_id ? String(args.agent_id) : null, isMain });
      if (isMain && data.toolName === "task" && Number.isFinite(ts) && !subagentBounds.has(data.toolCallId)) {
        subagentBounds.set(data.toolCallId, { subStartMs: null, ivs: [] });
      }
    } else if (type === "tool.execution_complete") {
      const start = toolStarts.get(data.toolCallId);
      if (!start) continue;
      const resText = String(typeof data.result === "string" ? data.result : data.result?.content ?? "");
      if (start.isMain && Number.isFinite(start.startMs) && Number.isFinite(ts) && ts >= start.startMs) {
        const iv = [start.startMs, ts];
        if (HUMAN_WAIT_TOOLS.has(start.toolName)) humanIvs.push(iv);
        else if (start.toolName === "task") {
          const entry = subagentBounds.get(data.toolCallId) || { subStartMs: null, ivs: [] };
          entry.ivs.push(iv); subagentBounds.set(data.toolCallId, entry);
          const agMatch = resText.match(/\bagent_id:\s*([^\s.]+)/);
          if (agMatch) callIdByAgentId.set(agMatch[1], data.toolCallId);
        } else if (start.toolName === "read_agent" && start.agentId && callIdByAgentId.has(start.agentId) && subagentBounds.has(callIdByAgentId.get(start.agentId))) {
          subagentBounds.get(callIdByAgentId.get(start.agentId)).ivs.push(iv);
        } else if (start.toolName === "bash") {
          const footer = parseShellFooter(resText), shId = footer.shellId || start.shellId;
          const run = { cmd: start.cmd, runStartMs: footer.state === "running" ? start.startMs : null, ivs: [iv] };
          allShellRuns.push(run);
          if (shId) latestShellById.set(shId, run);
        } else if (start.toolName === "read_bash") {
          const run = start.shellId ? latestShellById.get(start.shellId) : null, footer = parseShellFooter(resText);
          if (run) {
            run.ivs.push(iv);
            if (run.runStartMs !== null && (!footer.shellId || footer.shellId === start.shellId)) {
              if (footer.state === "running") run.ivs.push([run.runStartMs, ts]);
              else if (footer.state === "done") run.runStartMs = null;
            }
          } else allShellRuns.push({ cmd: start.cmd, runStartMs: null, ivs: [iv] });
        } else if (start.toolName === "stop_bash") {
          const run = start.shellId ? latestShellById.get(start.shellId) : null;
          if (run && run.runStartMs !== null && data.success !== false) { run.ivs.push([run.runStartMs, ts]); run.runStartMs = null; }
          else { ioOtherIvs.push(iv); toolClockIvs.push(iv); }
        } else {
          toolClockIvs.push(iv);
          if (start.toolName === "read_agent") subagentIvs.push(iv);
          else ioOtherIvs.push(iv);
        }
      }
      if (data.success && start.path) {
        if (start.toolName === "edit" || start.toolName === "create") seenReadsByPath.delete(start.path);
        else if (start.toolName === "view") {
          const content = String(typeof data.result === "string" ? data.result : data.result?.content ?? "");
          if (!content.length) continue;
          totalReadChars += content.length;
          const seenLines = seenReadsByPath.get(start.path) || new Set(), parts = content.split("\n");
          const lineCount = content.endsWith("\n") ? parts.length - 1 : parts.length;
          for (let i = 0; i < lineCount; i++) {
            const lineNo = start.startLine + i, chars = parts[i].length + (i < parts.length - 1 ? 1 : 0);
            if (seenLines.has(lineNo)) duplicateReadChars += chars;
            else seenLines.add(lineNo);
          }
          seenReadsByPath.set(start.path, seenLines);
        }
      }
    } else if (type === "user.message" && isMain && !data.isAutopilotContinuation) {
      const c = String(data.content ?? "");
      if (!c.trim() || c.includes("<skill-context") || c.includes("<system_notification")) continue;
      if (!seenKickoff) { seenKickoff = true; continue; }
      if (data.source || c.includes("<cross_session_message") || NON_STEERING_PREFIX_RE.test(c)) continue;
      if (REPEAT_RULE_RE.test(c)) ownerRepeatMessages += 1;
    }
  }
  for (const run of allShellRuns) {
    const bucket = !POLL_GUARD_RE.test(run.cmd) && (BUILD_TEST_CMD_RE.test(run.cmd) || hasPythonCheck(run.cmd)) ? buildTestIvs : POLL_CMD_RE.test(run.cmd) ? pollIvs : ioOtherIvs;
    for (const iv of mergeIntervals(run.ivs)) { bucket.push(iv); toolClockIvs.push(iv); }
  }
  for (const b of subagentBounds.values()) {
    for (const iv of mergeIntervals(b.ivs)) { subagentIvs.push(iv); toolClockIvs.push(iv); }
  }
  const timingIntervals = { modelSec: modelIvs, buildTestSec: buildTestIvs, pollSec: pollIvs, subagentSec: subagentIvs, ioOtherSec: ioOtherIvs, humanWaitSec: humanIvs, toolWorkIntervals: toolClockIvs };
  const mergedActive = mergeIntervals(TIMING_BUCKET_KEYS.flatMap((k) => timingIntervals[k])), mergedTools = mergeIntervals(toolClockIvs);
  // Include observed zero-duration calls without inventing an unfinished call's endpoint.
  const lifetime = sessionStartMs === null ? { activeSec: null, humanWaitSec: null, parallelismFactor: null, timeBuckets: null }
    : summarizeTimingWindow(timingIntervals, { fromMs: sessionStartMs, toMs: sessionEndMs + 1 });
  return {
    lines, timingIntervals, sessionStartMs, sessionEndMs,
    activeIntervals: mergedActive, toolIntervals: mergedTools, toolWorkSec: toolClockIvs.reduce((sum, [s, e]) => sum + (e - s), 0) / 1000,
    totalNanoAiu: latestNanoAiu, modelCalls, compactions, totalReadChars, duplicateReadChars,
    duplicateReadRate: totalReadChars > 0 ? duplicateReadChars / totalReadChars : null, ownerRepeatMessages,
    activeSec: lifetime.activeSec, humanWaitSec: lifetime.humanWaitSec,
    parallelismFactor: lifetime.parallelismFactor, timeBuckets: lifetime.timeBuckets,
  };
}

const NULL_SESSION_METRICS = { totalNanoAiu: null, modelCalls: null, duplicateReadRate: null, ownerRepeatMessages: null, activeSec: null, humanWaitSec: null, parallelismFactor: null, timeBuckets: null };
const PHASE_KEYS = ["beforePr", "prOpen", "afterMerge"];
const unavailableTiming = (status) => ({ status, activeSec: null, humanWaitSec: null, parallelismFactor: null, timeBuckets: null });

function summarizePrPhases(pr, session, unavailableStatus = null) {
  const createdMs = Date.parse(pr.createdAt || ""), mergedMs = Date.parse(pr.mergedAt || "");
  const startMs = session?.sessionStartMs, endMs = session?.sessionEndMs;
  const reason = unavailableStatus ||
    (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs ? "session_time_unavailable" : null) ||
    (!Number.isFinite(createdMs) || !Number.isFinite(mergedMs) || createdMs > mergedMs ? "missing_pr_timestamps" : null);
  const bounds = { beforePr: [startMs, createdMs], prOpen: [createdMs, mergedMs], afterMerge: [mergedMs, endMs] };
  return {
    basis: "session_start_and_pr_timestamps",
    ...Object.fromEntries(PHASE_KEYS.map((key) => {
      const [fromMs, toMs] = bounds[key];
      // The terminal tick includes observed zero-duration calls; no complete interval ends beyond it.
      const windowEndMs = key === "afterMerge" ? toMs + 1 : toMs;
      const summary = reason ? unavailableTiming(reason) : fromMs >= windowEndMs ? unavailableTiming("no_observed_intervals")
        : summarizeTimingWindow(session.timingIntervals, { fromMs, toMs: windowEndMs });
      return [key, { fromMs: reason ? null : fromMs, toMs: reason ? null : toMs, ...summary }];
    })),
  };
}

export function analyzeSessions(prs, { sessionsDir = null, repo = "", windowPrNumbers = null } = {}) {
  if (!sessionsDir || !existsSync(sessionsDir)) return { status: "unavailable", mappedCount: 0, totalOwnerRepeatMessages: null, unmatchedPrNumbers: [], sharedPrNumbers: [], sharedSessions: [], perPr: {} };
  const sessions = [];
  for (const entry of readdirSync(sessionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const wsPath = join(sessionsDir, entry.name, "workspace.yaml"), evPath = join(sessionsDir, entry.name, "events.jsonl");
    if (!existsSync(wsPath) || !existsSync(evPath)) continue;
    const ws = parseWorkspaceYaml(wsPath);
    if (repo && (!ws.repository || ws.repository.toLowerCase() !== repo.toLowerCase())) continue;
    sessions.push({ id: ws.id || entry.name, createdAt: ws.created_at || null, ...parseSessionEvents(evPath) });
  }
  const chosenByPr = new Map(), prsBySession = new Map();
  for (const pr of prs || []) {
    const prMergedMs = Date.parse(pr.mergedAt || "");
    const needle = pr.url || (repo ? `https://github.com/${repo}/pull/${pr.number}` : `/pull/${pr.number}`);
    const needleRe = new RegExp(`${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`);
    let best = null, bestHits = 0;
    for (const s of sessions) {
      const createdMs = Date.parse(s.createdAt || "");
      if (Number.isFinite(prMergedMs) && Number.isFinite(createdMs) && createdMs > prMergedMs) continue;
      let hits = 0;
      for (const l of s.lines) if (needleRe.test(l)) hits += 1;
      if (hits > bestHits) { bestHits = hits; best = s; }
    }
    if (best) { chosenByPr.set(pr.number, best); prsBySession.set(best.id, [...(prsBySession.get(best.id) || []), pr.number]); }
  }
  const inWindow = windowPrNumbers ? new Set(windowPrNumbers) : null;
  const perPr = {}, unmatchedPrNumbers = [], sharedPrNumbers = [], distinctSessions = new Map(), sharedSessions = [];
  let mappedCount = 0;
  for (const pr of (prs || []).filter((p) => !inWindow || inWindow.has(p.number))) {
    const s = chosenByPr.get(pr.number);
    if (!s) {
      unmatchedPrNumbers.push(pr.number);
      perPr[pr.number] = { sessionId: null, sharedSession: false, attribution: "unmatched_non_copilot_or_missing_session", ...NULL_SESSION_METRICS,
        phaseTiming: summarizePrPhases(pr, null, "unmatched_non_copilot_or_missing_session") };
      continue;
    }
    mappedCount += 1; distinctSessions.set(s.id, s);
    if ((prsBySession.get(s.id)?.length || 0) > 1) {
      sharedPrNumbers.push(pr.number);
      perPr[pr.number] = { sessionId: s.id, sharedSession: true, attribution: "ambiguous", ...NULL_SESSION_METRICS,
        phaseTiming: summarizePrPhases(pr, s, "shared_session") };
    } else {
      const { lines: _lines, timingIntervals: _ivs, sessionStartMs: _start, sessionEndMs: _end, activeIntervals: _ai, toolIntervals: _ti, toolWorkSec: _tw, createdAt: _c, id, ...metrics } = s;
      perPr[pr.number] = { sessionId: id, sharedSession: false, attribution: "unique", ...metrics, phaseTiming: summarizePrPhases(pr, s) };
    }
  }
  for (const [id, s] of distinctSessions) {
    const allNums = (prsBySession.get(id) || []).sort((a, b) => a - b);
    if (allNums.length > 1) sharedSessions.push({ sessionId: id, prNumbers: allNums, inWindowPrNumbers: allNums.filter((n) => !inWindow || inWindow.has(n)), totalNanoAiu: s.totalNanoAiu, modelCalls: s.modelCalls, activeSec: s.activeSec });
  }
  const totalOwnerRepeatMessages = mappedCount === 0 ? null : [...distinctSessions.values()].reduce((acc, s) => acc + s.ownerRepeatMessages, 0);
  return { status: "ok", mappedCount, totalOwnerRepeatMessages, unmatchedPrNumbers: unmatchedPrNumbers.sort((a, b) => a - b), sharedPrNumbers: sharedPrNumbers.sort((a, b) => a - b), sharedSessions, perPr };
}

const exactMedian = (values) => (!values.length || values.some((v) => !Number.isFinite(v)) ? null : median(values));
const readJsonSafe = (p) => { try { return p && existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null; } catch { return null; } };

export function collectMetrics({ repo = "", prs = [], prsTruncated = false, from = null, to = null, maturityDays = 14, checkoutDir = null, ledgerDir = null, sessionsDir = null, targetRef = "HEAD", nowMs = Date.now() } = {}) {
  const truncated = Boolean(prsTruncated || prs?.truncated), fromMs = from ? Date.parse(from) : -Infinity, toMs = to ? Date.parse(to) : Infinity;
  const prsUpToEnd = prs.filter((pr) => { const m = Date.parse(pr.mergedAt || pr.createdAt || ""); return !Number.isFinite(toMs) || !Number.isFinite(m) || m < toMs; });
  const windowPrs = prsUpToEnd.filter((pr) => { const m = Date.parse(pr.mergedAt || pr.createdAt || ""); return !Number.isFinite(m) || m >= fromMs; });
  const matureLowerMs = Number.isFinite(fromMs) ? fromMs - maturityDays * DAY_MS : -Infinity, matureCutoffMs = (Number.isFinite(toMs) ? toMs : nowMs) - maturityDays * DAY_MS;
  const maturePrs = prsUpToEnd.filter((pr) => { const m = Date.parse(pr.mergedAt || ""); return Number.isFinite(m) && m >= matureLowerMs && m <= matureCutoffMs; });
  const fixupCohort = prsUpToEnd.filter((pr) => { const m = Date.parse(pr.mergedAt || pr.createdAt || ""); return !Number.isFinite(m) || m >= matureLowerMs; });
  const shallowCheckout = isShallowCheckout(checkoutDir);
  const codeSurvival = truncated ? { status: "prs_truncated", coverage: "unavailable", unknownBecause: ["prs_truncated"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] }
    : !checkoutDir || !existsSync(checkoutDir) ? { status: "unavailable", coverage: "unavailable", unknownBecause: ["checkout_unavailable"], addedLines: 0, survivingLines: 0, rate: null, perPr: [] }
    : shallowCheckout ? computeCodeSurvival(maturePrs, { checkoutDir, targetRef })
    : maturePrs.length === 0 ? { status: "no_mature_prs", coverage: "complete", unknownBecause: [], addedLines: 0, survivingLines: 0, rate: null, perPr: [] } : computeCodeSurvival(maturePrs, { checkoutDir, targetRef });
  const fixups = detectFixups(fixupCohort, { repo, checkoutDir, windowDays: maturityDays }), fixupStatus = truncated ? "prs_truncated" : fixups.status;
  const windowFixups = fixups.details.filter((d) => windowPrs.some((p) => p.number === d.fixupPr));
  const ledgerData = readJsonSafe(ledgerDir ? join(ledgerDir, "ledger.json") : null);
  const sessionAnalysis = analyzeSessions(prs, { sessionsDir, repo, windowPrNumbers: windowPrs.map((p) => p.number) });
  let verifiedCount = 0, verifiableCount = 0, firstPushGreenCount = 0, commitInfoCount = 0, durablePassCount = 0, eligibleYieldCount = 0;
  const buckets = { trivial: [], small: [], "multi-task": [] };
  const perPrMoveStats = [], canCheckMoves = !truncated && !shallowCheckout && Boolean(checkoutDir && existsSync(checkoutDir));
  const rev = (ref) => { const r = runGit(checkoutDir, ["rev-parse", "--verify", ref]); return r.ok ? r.stdout.trim() : ""; };
  const sha = (s) => (SHA_RE.test(String(s || "")) ? rev(`${String(s).toLowerCase()}^{commit}`) : "");
  const matchesPrFiles = (pr, baseRef, headRef) => {
    const r = !pr?.filesTruncated && Array.isArray(pr?.files) ? runGit(checkoutDir, ["-c", "core.quotePath=false", "diff", "-M", "--no-ext-diff", "--no-textconv", "--numstat", "-z", baseRef, headRef, "--"]) : { ok: false };
    if (!r.ok) return false;
    const parts = r.stdout.split("\0"), got = new Map();
    for (let i = 0; i < parts.length; i += 1) if (parts[i]) { const [a, d, ...rest] = parts[i].split("\t"), dest = rest.join("\t") === "" ? (parts[(i += 2)] || "") : rest.join("\t"); if (dest) got.set(dest, a === "-" ? "-:-" : `${Number.parseInt(a, 10) || 0}:${Number.parseInt(d, 10) || 0}`); }
    return got.size === pr.files.length && pr.files.every((f) => { const v = got.get(f.path); return v === `${f.additions}:${f.deletions}` || (v === "-:-" && f.additions === 0 && f.deletions === 0); });
  };
  const resolvePrMoveRange = (pr) => {
    const m = String(pr?.mergeCommit?.oid || ""), h = String(pr?.headRefOid || ""), b = String(pr?.baseRefOid || ""), total = Number.isInteger(pr?.commitsTotalCount) && pr.commitsTotalCount >= 1 ? pr.commitsTotalCount : !pr?.commitsTruncated && Array.isArray(pr?.commits) && pr.commits.length >= 1 ? pr.commits.length : 0, hasN = total >= 1 && (!Array.isArray(pr?.commits) || total >= pr.commits.length);
    if (SHA_RE.test(m)) {
      const mc = sha(m), p1 = mc ? rev(`${mc}^1`) : "", bc = sha(b), pn = hasN && total > 1 && mc ? rev(`${mc}~${total}`) : "";
      if (!p1) return { reason: "commits_missing" };
      if (rev(`${mc}^2`) || (hasN && total === 1) || (bc && p1 === bc)) return { mergeBaseSha: p1, head: mc };
      if (!pr?.commitsTruncated && pn && Array.isArray(pr?.commits) && pr.commits.length === total && pr.commits.every((c, i) => { const co = sha(c?.oid); return co && rev(`${mc}~${total - 1 - i}`) === co; })) return { mergeBaseSha: pn, head: mc };
      const hits = [...new Set([p1, pn, bc && runGit(checkoutDir, ["merge-base", "--is-ancestor", bc, mc]).ok ? bc : ""].filter(Boolean))].filter((c) => matchesPrFiles(pr, c, mc));
      return hits.length === 1 ? { mergeBaseSha: hits[0], head: mc } : { reason: "pr_range_unknown" };
    }
    const hc = sha(h), bc = sha(b);
    if (!hc) return { reason: "commits_missing" };
    if (b) return bc ? { base: bc, head: hc } : { reason: "commits_missing" };
    const hp = hasN && total === 1 ? rev(`${hc}^1`) : "";
    return hp ? { mergeBaseSha: hp, head: hc } : { reason: "pr_range_unknown" };
  };
  const NON_RENAME_TYPES = new Set(["ADDED", "DELETED", "MODIFIED", "CHANGED"]);
  for (const pr of windowPrs) {
    const routeNotes = [];
    const route = classifyRoute(pr, { checkoutDir, unknownOut: routeNotes }), prodLines = productionLinesChanged(pr), ev = verifyPrEvidence(pr, { repo, ledgerData, checkoutDir });
    let movedProdLines = null, nonMovedProdLines = null, moveFailureReason = "commits_missing";
    if (!truncated && canCheckMoves) { const range = resolvePrMoveRange(pr); if (range.reason) moveFailureReason = range.reason; else try { ({ movedProdLines, nonMovedProdLines } = computeDiffMoveStats({ repoRoot: checkoutDir, ...range, isProdFile: isProductionPath })); } catch {} }
    if (!truncated && nonMovedProdLines === null && !pr?.filesTruncated && Array.isArray(pr?.files) && pr.files.every((f) => !isProductionPath(f?.path) && NON_RENAME_TYPES.has(f?.changeType))) movedProdLines = nonMovedProdLines = 0;
    if (!truncated && nonMovedProdLines === null) routeNotes.push(!checkoutDir || !existsSync(checkoutDir) ? "checkout_unavailable" : shallowCheckout ? "shallow_clone" : moveFailureReason);
    perPrMoveStats.push({ number: pr.number, prodLines, movedProdLines, nonMovedProdLines });
    if (ev.verified !== null) { verifiableCount += 1; if (ev.verified) verifiedCount += 1; }
    let firstPushGreen = null;
    const createdMs = Date.parse(pr?.createdAt || ""), commitMs = Array.isArray(pr?.commits) ? pr.commits.map((c) => Date.parse(c?.committedDate || c?.authoredDate || "")) : [];
    if (Number.isFinite(createdMs) && commitMs.length > 0 && commitMs.every(Number.isFinite)) {
      commitInfoCount += 1;
      firstPushGreen = commitMs.every((ms) => ms <= createdMs);
      if (firstPushGreen) firstPushGreenCount += 1;
    }
    const sess = sessionAnalysis.perPr[pr.number] || { sessionId: null, sharedSession: false, attribution: sessionAnalysis.status === "ok" ? "unmatched_non_copilot_or_missing_session" : "unavailable", ...NULL_SESSION_METRICS };
    const isFixupOrRegressed = fixups.fixupPrNumbers.includes(pr.number) || fixups.regressedPrNumbers.includes(pr.number);
    if (ev.verified !== null && sessionAnalysis.status === "ok" && sess.attribution === "unique") {
      eligibleYieldCount += 1;
      if (ev.verified === true && !isFixupOrRegressed && sess.ownerRepeatMessages === 0) durablePassCount += 1;
    }
    buckets[route].push({ number: pr.number, prodLines, movedProdLines, nonMovedProdLines, session: sess, evidence: ev, firstPushGreen, routeNotes });
  }
  const BUCKET_KEYS = ["buildTestSec", "pollSec", "modelSec", "subagentSec", "ioOtherSec"];
  const routeBuckets = Object.fromEntries(Object.entries(buckets).map(([route, items]) => {
    const u = truncated ? [] : items.filter((i) => i.session?.attribution === "unique");
    const timed = u.filter((i) => i.session.timeBuckets && Number.isFinite(i.session.activeSec));
    let dominantBottleneck = null, dominantBottleneckShare = null, bucketMediansSec = null;
    if (timed.length > 0) {
      const sums = Object.fromEntries(BUCKET_KEYS.map((k) => [k, timed.reduce((acc, i) => acc + (i.session.timeBuckets[k] || 0), 0)]));
      const totalBucketSec = Object.values(sums).reduce((a, b) => a + b, 0);
      bucketMediansSec = Object.fromEntries(BUCKET_KEYS.map((k) => [k, median(timed.map((i) => i.session.timeBuckets[k]))]));
      if (totalBucketSec > 0) {
        dominantBottleneck = BUCKET_KEYS.reduce((best, k) => (sums[k] > sums[best] ? k : best), BUCKET_KEYS[0]);
        dominantBottleneckShare = sums[dominantBottleneck] / totalBucketSec;
      }
    }
    const bucketUnknown = truncated ? ["prs_truncated"] : uniqueSorted([
      ...items.flatMap((i) => i.routeNotes || []),
      ...(items.length > 0 && sessionAnalysis.status !== "ok" ? ["sessions_unavailable"] : []),
      ...(items.some((i) => i.session?.attribution === "unmatched_non_copilot_or_missing_session") ? ["sessions_unmatched"] : []),
      ...(items.some((i) => i.session?.sharedSession) ? ["sessions_shared"] : []),
      ...(u.some((i) => !Number.isFinite(i.session?.activeSec)) ? ["timing_unavailable"] : []),
      ...(u.some((i) => !Number.isFinite(i.session?.totalNanoAiu)) ? ["usage_unavailable"] : []),
    ]);
    const bucketCoverage = truncated ? "unavailable" : bucketUnknown.length === 0 ? "complete" : "partial";
    return [route, {
      count: items.length, uniqueSessions: u.length, coverage: bucketCoverage, unknownBecause: bucketUnknown,
      medianProdLines: truncated ? null : exactMedian(items.map((i) => i.prodLines)),
      medianNonMovedProdLines: truncated ? null : exactMedian(items.map((i) => i.nonMovedProdLines)),
      medianNanoAiu: median(u.map((i) => i.session.totalNanoAiu)), meanModelCalls: mean(u.map((i) => i.session.modelCalls)),
      medianDuplicateReadRate: median(u.map((i) => i.session.duplicateReadRate)),
      medianActiveSec: median(u.map((i) => i.session.activeSec)), medianParallelism: median(u.map((i) => i.session.parallelismFactor)),
      dominantBottleneck, dominantBottleneckShare, bucketMediansSec,
      phaseTiming: Object.fromEntries(PHASE_KEYS.map((key) => {
        const phases = u.map((i) => i.session.phaseTiming[key]).filter((p) => p.status === "ok");
        return [key, {
          sampleCount: phases.length, medianActiveSec: median(phases.map((p) => p.activeSec)),
          bucketMediansSec: phases.length ? Object.fromEntries(TIMING_BUCKET_KEYS.map((k) => [k, median(phases.map((p) => p.timeBuckets[k]))])) : null,
        }];
      })),
    }];
  }));
  const allItems = Object.values(buckets).flat(), allVerifiable = verifiableCount === windowPrs.length;
  const windowFilesTruncated = windowPrs.some((p) => Boolean(p?.filesTruncated));
  const headMissingLocally = allItems.some((i) => i.evidence?.status === "unverified_head_missing_locally");
  const verifyShallow = allItems.some((i) => i.evidence?.status === "shallow_clone"), verifyNoCheckout = allItems.some((i) => i.evidence?.status === "checkout_unavailable");
  const verificationStatus = truncated ? "prs_truncated" : windowPrs.length === 0 ? "no_prs" : verifyShallow ? "shallow_clone" : verifyNoCheckout ? "checkout_unavailable" : ledgerData ? "ok" : allVerifiable ? "exempt_only" : "unavailable";
  const yieldStatus = truncated ? "prs_truncated" : windowPrs.length === 0 ? "no_prs" : verifyShallow ? "shallow_clone" : verifyNoCheckout ? "checkout_unavailable" : !allVerifiable ? "ledger_unavailable" : fixupStatus !== "ok" ? fixupStatus : sessionAnalysis.status !== "ok" ? "sessions_unavailable" : eligibleYieldCount === 0 ? (sessionAnalysis.mappedCount === 0 ? "unmatched_non_copilot_or_missing_session" : "no_attributed_sessions") : "ok";

  const durabilityUnknown = truncated ? ["prs_truncated"] : uniqueSorted([...(codeSurvival.unknownBecause || []), ...(fixupStatus === "shallow_clone" ? ["shallow_clone"] : fixupStatus === "blame_unavailable" ? ["checkout_unavailable"] : fixupStatus === "commit_missing" ? ["commits_missing"] : []), ...(fixupCohort.some((p) => Boolean(p?.filesTruncated)) ? ["files_truncated"] : [])]);
  const durabilityCoverage = truncated ? "unavailable" : durabilityUnknown.length === 0 ? "complete" : "partial";
  const verificationUnknown = truncated ? ["prs_truncated"] : verificationStatus === "unavailable" ? uniqueSorted(["ledger_unavailable", ...(windowFilesTruncated ? ["files_truncated"] : [])]) : uniqueSorted([...(windowFilesTruncated ? ["files_truncated"] : []), ...(headMissingLocally ? ["commits_missing"] : []), ...(verifyShallow ? ["shallow_clone"] : []), ...(verifyNoCheckout ? ["checkout_unavailable"] : []), ...(!ledgerData && !allVerifiable ? ["ledger_unavailable"] : [])]);
  const verificationCoverage = truncated || verificationStatus === "unavailable" || ((verifyShallow || verifyNoCheckout) && verifiableCount === 0) ? "unavailable" : verificationUnknown.length === 0 ? "complete" : "partial";
  const autonomyUnknown = truncated ? ["prs_truncated"] : uniqueSorted([...(sessionAnalysis.status !== "ok" ? ["sessions_unavailable"] : []), ...(sessionAnalysis.status === "ok" && sessionAnalysis.unmatchedPrNumbers.length > 0 ? ["sessions_unmatched"] : []), ...(sessionAnalysis.status === "ok" && sessionAnalysis.sharedPrNumbers.length > 0 ? ["sessions_shared"] : []), ...(commitInfoCount < windowPrs.length ? ["commits_missing"] : [])]);
  const autonomyCoverage = truncated || (windowPrs.length > 0 && sessionAnalysis.status !== "ok" && commitInfoCount === 0) ? "unavailable" : autonomyUnknown.length === 0 ? "complete" : "partial";
  const yieldReasonMap = { prs_truncated: ["prs_truncated"], ledger_unavailable: ["ledger_unavailable"], shallow_clone: ["shallow_clone"], checkout_unavailable: ["checkout_unavailable"], blame_unavailable: ["checkout_unavailable"], commit_missing: ["commits_missing"], sessions_unavailable: ["sessions_unavailable"], unmatched_non_copilot_or_missing_session: ["sessions_unmatched"], no_attributed_sessions: ["sessions_shared"] };
  const yieldUnknown = truncated ? ["prs_truncated"] : windowPrs.length === 0 ? [] : yieldStatus !== "ok" ? uniqueSorted([...(yieldReasonMap[yieldStatus] || [yieldStatus]), ...verificationUnknown]) : uniqueSorted([...verificationUnknown, ...(eligibleYieldCount < windowPrs.length ? [...(sessionAnalysis.unmatchedPrNumbers.length > 0 ? ["sessions_unmatched"] : []), ...(sessionAnalysis.sharedPrNumbers.length > 0 ? ["sessions_shared"] : [])] : [])]);
  const yieldCoverage = truncated || (windowPrs.length > 0 && yieldStatus !== "ok") ? "unavailable" : yieldUnknown.length === 0 ? "complete" : "partial";
  const summaryUnknown = truncated ? ["prs_truncated"] : uniqueSorted([...durabilityUnknown, ...verificationUnknown, ...autonomyUnknown, ...yieldUnknown, ...Object.values(routeBuckets).flatMap((b) => b.unknownBecause || [])]);
  const summaryCoverage = truncated || [durabilityCoverage, verificationCoverage, autonomyCoverage, yieldCoverage].every((c) => c === "unavailable") ? "unavailable" : summaryUnknown.length === 0 ? "complete" : "partial";

  return {
    repo, prsTruncated: truncated, window: { from, to, maturityDays }, mergedPrCount: windowPrs.length, medianProdLines: truncated ? null : exactMedian(windowPrs.map((p) => productionLinesChanged(p))),
    medianNonMovedProdLines: truncated ? null : exactMedian(perPrMoveStats.map((p) => p.nonMovedProdLines)), perPrMoveStats: truncated ? [] : perPrMoveStats,
    coverageSummary: { coverage: summaryCoverage, unknownBecause: summaryUnknown },
    durability: { coverage: durabilityCoverage, unknownBecause: durabilityUnknown, codeSurvival, fixupStatus, fixupPrCount: new Set(windowFixups.map((d) => d.fixupPr)).size, fixups: windowFixups },
    verification: { coverage: verificationCoverage, unknownBecause: verificationUnknown, status: verificationStatus, verifiedCount, verifiableCount, rate: verificationStatus === "ok" || verificationStatus === "exempt_only" ? verifiedCount / windowPrs.length : null },
    autonomy: { coverage: autonomyCoverage, unknownBecause: autonomyUnknown, status: truncated ? "prs_truncated" : sessionAnalysis.status, firstPushGreenCount, commitInfoCount, firstPushGreenRate: !truncated && commitInfoCount > 0 ? firstPushGreenCount / commitInfoCount : null, ownerRepeatMessages: truncated ? null : sessionAnalysis.totalOwnerRepeatMessages, unmatchedPrNumbers: truncated ? [] : sessionAnalysis.unmatchedPrNumbers, sharedPrNumbers: truncated ? [] : sessionAnalysis.sharedPrNumbers, sharedSessions: truncated ? [] : sessionAnalysis.sharedSessions },
    durableFirstPassYield: { coverage: yieldCoverage, unknownBecause: yieldUnknown, status: yieldStatus, passedCount: yieldStatus === "ok" ? durablePassCount : 0, eligibleCount: yieldStatus === "ok" ? eligibleYieldCount : 0, rate: yieldStatus === "ok" ? durablePassCount / eligibleYieldCount : null },
    routeBuckets,
  };
}

const fmtPct = (num, den, rate) => (rate === null || rate === undefined ? "n/a" : `${num}/${den} (${(rate * 100).toFixed(1)}%)`);
const fmtNum = (n, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : "n/a");
const fmtCoverageTag = (c) => (!c ? "[coverage: complete]" : c.coverage === "complete" || !c.unknownBecause?.length ? `[coverage: ${c.coverage}]` : `[coverage: ${c.coverage} — ${c.unknownBecause.join(", ")}]`);
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function formatHtmlReport(r) {
  const cs = r.durability.codeSurvival;
  const survivalCell = cs.rate !== null ? fmtPct(cs.survivingLines, cs.addedLines, cs.rate) : `n/a (${cs.status === "ok" ? "no_added_prod_lines" : cs.status})`;
  const partialLabel = r.durability.fixupStatus === "blame_unavailable" || r.durability.fixupStatus === "shallow_clone" ? "explicit refs" : "detected";
  const fixupCell = r.durability.fixupStatus === "ok" ? String(r.durability.fixupPrCount) : `n/a (${r.durability.fixupStatus}; ${partialLabel}: ${r.durability.fixupPrCount})`;
  const verifyCell = r.verification.rate !== null ? fmtPct(r.verification.verifiedCount, r.mergedPrCount, r.verification.rate) : `n/a (${r.verification.status})`;
  const greenCell = r.autonomy.firstPushGreenRate !== null ? fmtPct(r.autonomy.firstPushGreenCount, r.autonomy.commitInfoCount, r.autonomy.firstPushGreenRate) : `n/a (${r.prsTruncated ? "prs_truncated" : r.mergedPrCount === 0 ? "no_prs" : "no_commits"})`;
  const yieldCell = r.durableFirstPassYield.rate !== null ? fmtPct(r.durableFirstPassYield.passedCount, r.durableFirstPassYield.eligibleCount, r.durableFirstPassYield.rate) : `n/a (${r.durableFirstPassYield.status})`;
  const repeatReason = r.prsTruncated ? "prs_truncated" : r.autonomy.status && r.autonomy.status !== "ok" ? r.autonomy.status : r.mergedPrCount === 0 ? "no_prs" : "unmatched_non_copilot_or_missing_session";
  const repeatCell = r.autonomy.ownerRepeatMessages ?? `n/a (${repeatReason})`;
  const sharedNote = r.prsTruncated ? "n/a (prs_truncated)" : r.autonomy.sharedSessions?.length
    ? r.autonomy.sharedSessions.map((s) => `ambiguous on #${s.inWindowPrNumbers.join(", #")} (${s.totalNanoAiu !== null ? s.totalNanoAiu.toExponential(2) : "n/a"} nanoAIU, ${s.modelCalls} calls, ${s.activeSec !== null && s.activeSec !== undefined ? `${s.activeSec.toFixed(1)}s active` : "n/a active"})`).join("; ")
    : "none";
  const unmatchedNote = r.prsTruncated ? "n/a (prs_truncated)" : r.autonomy.status !== "ok" ? `n/a (${r.autonomy.status || "unavailable"})` : r.autonomy.unmatchedPrNumbers?.length
    ? `unmatched_non_copilot_or_missing_session on #${r.autonomy.unmatchedPrNumbers.join(", #")}`
    : "none";

  const kpis = [
    { label: "Durable First-Pass Yield", value: yieldCell, target: "Target: 90.0% or higher" },
    { label: `${r.window.maturityDays}d Code Survival`, value: survivalCell, target: "Target: 95.0% or higher" },
    { label: `Fix-up PRs (${r.window.maturityDays}d)`, value: fixupCell, target: "Target: 0" },
    { label: "First-Push Green Rate", value: greenCell, target: "Target: 70.0% or higher" },
    { label: "Verified Merges", value: verifyCell, target: "Target: 100.0%" },
  ];

  const routeRows = ["trivial", "small", "multi-task"].map((route) => {
    const b = r.routeBuckets[route];
    const domCell = b.dominantBottleneck ? `${b.dominantBottleneck} (${(b.dominantBottleneckShare * 100).toFixed(1)}%)` : "n/a";
    const parCell = b.medianParallelism !== null && b.medianParallelism !== undefined ? `${b.medianParallelism.toFixed(2)}x` : "n/a";
    return `<tr><td><code>${escapeHtml(route)}</code></td><td>${b.count}</td><td>${b.uniqueSessions}</td><td>${escapeHtml(fmtNum(b.medianProdLines, 0))}</td><td>${escapeHtml(b.medianNanoAiu !== null ? b.medianNanoAiu.toExponential(2) : "n/a")}</td><td>${escapeHtml(fmtNum(b.meanModelCalls, 1))}</td><td>${escapeHtml(b.medianDuplicateReadRate !== null ? `${(b.medianDuplicateReadRate * 100).toFixed(1)}%` : "n/a")}</td><td>${escapeHtml(fmtNum(b.medianActiveSec, 1))}</td><td>${escapeHtml(domCell)}</td><td>${escapeHtml(parCell)}</td></tr>`;
  }).join("");

  const labels = { beforePr: "Session before PR creation", prOpen: "PR open", afterMerge: "After merge" };
  const bucketLabels = [
    ["modelSec", "Model"],
    ["buildTestSec", "Build/test"],
    ["pollSec", "Poll"],
    ["subagentSec", "Subagent"],
    ["ioOtherSec", "Other I/O"],
  ];
  const phaseRows = ["trivial", "small", "multi-task"].flatMap((route) => PHASE_KEYS.map((key) => {
    const p = r.routeBuckets[route].phaseTiming?.[key];
    const maxSec = Math.max(0.001, ...TIMING_BUCKET_KEYS.map((k) => Number(p?.bucketMediansSec?.[k]) || 0));
    const bars = bucketLabels.map(([k, label]) => {
      const val = p?.bucketMediansSec?.[k];
      const pct = Number.isFinite(val) ? Math.min(100, Math.round((val / maxSec) * 100)) : 0;
      const valText = Number.isFinite(val) ? `${fmtNum(val)}s` : "n/a";
      return `<div class="bar-row"><span class="bar-label">${escapeHtml(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div><span class="bar-val">${escapeHtml(valText)}</span></div>`;
    }).join("");
    return `<tr><td><code>${escapeHtml(route)}</code></td><td>${escapeHtml(labels[key])}</td><td>${p?.sampleCount ?? 0}</td><td>${escapeHtml(fmtNum(p?.medianActiveSec))}</td><td><div class="bars">${bars}</div></td></tr>`;
  })).join("");

  const repoTitle = escapeHtml(r.repo || "repo");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>dev-loop metrics — ${repoTitle}</title>
<style>
:root{--bg:#f8fafc;--card:#ffffff;--text:#0f172a;--muted:#475569;--border:#e2e8f0;--accent:#2563eb;--track:#e2e8f0}
@media (prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--text:#f1f5f9;--muted:#94a3b8;--border:#334155;--accent:#60a5fa;--track:#334155}}
*{box-sizing:border-box}
body{margin:0;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.45}
main{max-width:1120px;margin:0 auto}
h1,h2{margin:0 0 12px}
h1{font-size:1.4rem}
h2{font-size:1.1rem;margin-top:28px}
.meta{color:var(--muted);font-size:.9rem;margin-bottom:20px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.kpi{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:14px}
.kpi-label{font-size:.8rem;color:var(--muted);margin-bottom:6px}
.kpi-val{font-size:1.15rem;font-weight:600}
.kpi-target{font-size:.75rem;color:var(--muted);margin-top:4px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--border);border-radius:8px;overflow:hidden;font-size:.88rem}
th,td{padding:8px 10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
th{font-weight:600;color:var(--muted);font-size:.8rem}
.bars{display:flex;flex-direction:column;gap:4px;min-width:220px}
.bar-row{display:grid;grid-template-columns:72px 1fr 48px;align-items:center;gap:8px;font-size:.78rem}
.bar-track{height:8px;background:var(--track);border-radius:999px;overflow:hidden}
.bar-fill{height:100%;background:var(--accent);border-radius:999px}
.bar-val{text-align:right;color:var(--muted)}
.notes{margin-top:12px;font-size:.85rem;color:var(--muted)}
</style>
</head>
<body>
<main>
<h1>dev-loop metrics — ${repoTitle}</h1>
<p class="meta">Merged PRs: ${r.mergedPrCount} | Owner repeat-rule messages: ${escapeHtml(String(repeatCell))}</p>
<section class="kpis">${kpis.map((k) => `<div class="kpi"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-val">${escapeHtml(k.value)}</div><div class="kpi-target">${escapeHtml(k.target)}</div></div>`).join("")}</section>
<p class="notes">Shared-session PRs: ${escapeHtml(sharedNote)}<br>Unmatched PRs: ${escapeHtml(unmatchedNote)}</p>
<h2>Task-route comparison</h2>
<table><thead><tr><th>Task route</th><th>PRs</th><th>Unique sessions</th><th>Median prod lines</th><th>Median totalNanoAiu</th><th>Mean model calls</th><th>Median dup read</th><th>Median active (s)</th><th>Dominant bottleneck</th><th>Median parallelism</th></tr></thead><tbody>${routeRows}</tbody></table>
<h2>PR-relative phase-bottleneck breakdown</h2>
<table><thead><tr><th>Task route</th><th>Phase</th><th>Samples</th><th>Median active (s)</th><th>Phase buckets</th></tr></thead><tbody>${phaseRows}</tbody></table>
</main>
</body>
</html>`;
}

export function formatMarkdownReport(r) {
  const cs = r.durability.codeSurvival;
  const survivalCell = cs.rate !== null ? fmtPct(cs.survivingLines, cs.addedLines, cs.rate) : `n/a (${cs.status === "ok" ? "no_added_prod_lines" : cs.status})`;
  const partialLabel = r.durability.fixupStatus === "blame_unavailable" || r.durability.fixupStatus === "shallow_clone" ? "explicit refs" : "detected";
  const fixupCell = r.durability.fixupStatus === "ok" ? String(r.durability.fixupPrCount) : `n/a (${r.durability.fixupStatus}; ${partialLabel}: ${r.durability.fixupPrCount})`;
  const verifyCell = r.verification.rate !== null ? fmtPct(r.verification.verifiedCount, r.mergedPrCount, r.verification.rate) : `n/a (${r.verification.status})`;
  const greenCell = r.autonomy.firstPushGreenRate !== null ? fmtPct(r.autonomy.firstPushGreenCount, r.autonomy.commitInfoCount, r.autonomy.firstPushGreenRate) : `n/a (${r.prsTruncated ? "prs_truncated" : r.mergedPrCount === 0 ? "no_prs" : "no_commits"})`;
  const yieldCell = r.durableFirstPassYield.rate !== null ? fmtPct(r.durableFirstPassYield.passedCount, r.durableFirstPassYield.eligibleCount, r.durableFirstPassYield.rate) : `n/a (${r.durableFirstPassYield.status})`;
  const repeatReason = r.prsTruncated ? "prs_truncated" : r.autonomy.status && r.autonomy.status !== "ok" ? r.autonomy.status : r.mergedPrCount === 0 ? "no_prs" : "unmatched_non_copilot_or_missing_session";
  const repeatCell = r.autonomy.ownerRepeatMessages ?? `n/a (${repeatReason})`;
  const sharedNote = r.prsTruncated ? "n/a (prs_truncated)" : r.autonomy.sharedSessions?.length
    ? r.autonomy.sharedSessions.map((s) => `ambiguous on #${s.inWindowPrNumbers.join(", #")} (${s.totalNanoAiu !== null ? s.totalNanoAiu.toExponential(2) : "n/a"} nanoAIU, ${s.modelCalls} calls, ${s.activeSec !== null && s.activeSec !== undefined ? `${s.activeSec.toFixed(1)}s active` : "n/a active"})`).join("; ")
    : "none";
  const unmatchedNote = r.prsTruncated ? "n/a (prs_truncated)" : r.autonomy.status !== "ok" ? `n/a (${r.autonomy.status || "unavailable"})` : r.autonomy.unmatchedPrNumbers?.length
    ? `unmatched_non_copilot_or_missing_session on #${r.autonomy.unmatchedPrNumbers.join(", #")}`
    : "none";
  const routeRows = ["trivial", "small", "multi-task"].map((route) => {
    const b = r.routeBuckets[route];
    const domCell = b.dominantBottleneck ? `${b.dominantBottleneck} (${(b.dominantBottleneckShare * 100).toFixed(1)}%)` : "n/a";
    const parCell = b.medianParallelism !== null && b.medianParallelism !== undefined ? `${b.medianParallelism.toFixed(2)}x` : "n/a";
    return `| ${route} | ${b.count} | ${b.uniqueSessions} | ${fmtNum(b.medianProdLines, 0)} | ${b.medianNanoAiu !== null ? b.medianNanoAiu.toExponential(2) : "n/a"} | ${fmtNum(b.meanModelCalls, 1)} | ${b.medianDuplicateReadRate !== null ? `${(b.medianDuplicateReadRate * 100).toFixed(1)}%` : "n/a"} | ${fmtNum(b.medianActiveSec, 1)} | ${domCell} | ${parCell} |`;
  });
  const labels = { beforePr: "Session before PR creation", prOpen: "PR open", afterMerge: "After merge" };
  const phaseRows = ["trivial", "small", "multi-task"].flatMap((route) => PHASE_KEYS.map((key) => {
    const p = r.routeBuckets[route].phaseTiming?.[key];
    const cells = [p?.sampleCount ?? 0, fmtNum(p?.medianActiveSec), ...TIMING_BUCKET_KEYS.map((k) => fmtNum(p?.bucketMediansSec?.[k]))];
    return `| ${route} | ${labels[key]} | ${cells.join(" | ")} |`;
  }));
  return [`### Shadow-mode objective telemetry (${r.repo || "repo"})`, `- **Telemetry coverage:** ${fmtCoverageTag(r.coverageSummary)}`, "", "| Objective measure | Value | Target |", "| --- | --- | --- |", `| Durable first-pass yield | ${yieldCell} | 90.0% or higher |`, `| Code survival rate (${r.window.maturityDays}d) | ${survivalCell} | 95.0% or higher |`, `| Fix-up PRs (${r.window.maturityDays}d, ref + blame) | ${fixupCell} | 0 |`, `| Ledger + ancestry verified merges | ${verifyCell} | 100.0% |`, `| First-push green rate | ${greenCell} | 70.0% or higher |`, `| Owner repeat-rule messages (matched sessions) | ${repeatCell} | 0 |`, `| Shared-session PRs (excluded from per-PR cost/speed) | ${sharedNote} | observe |`, `| Unmatched PRs (non-Copilot or missing session) | ${unmatchedNote} | observe |`, "", "| Task route | PRs | Unique sessions | Median prod lines | Median `totalNanoAiu` | Mean model calls | Median duplicate read | Median active (s) | Dominant bottleneck | Median parallelism |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...routeRows,
    "", "### PR-relative session timing", "",
    "These are session phases, not task-only time. Sessions can be reused.",
    "Bucket intervals can overlap. Independent bucket medians do not add to median active time.",
    "", "| Task route | Phase | Valid samples | Median active (s) | Model (s) | Build/test (s) | Poll (s) | Subagent (s) | Other I/O (s) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...phaseRows].join("\n");
}

const PR_GRAPHQL_QUERY = "query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){pullRequests(states:MERGED,first:50,after:$cursor,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title url body createdAt mergedAt updatedAt baseRefOid headRefOid mergeCommit{oid} files(first:100){pageInfo{hasNextPage} nodes{path additions deletions changeType}} commits(last:50){totalCount nodes{commit{oid committedDate}}}}}}}";

export function fetchMergedPrs(repo, { execFn = execFileSync, maxPages = 4, cutoffMs = -Infinity } = {}) {
  const [owner, name] = String(repo || "").split("/");
  if (!owner || !name) return [];
  const out = [];
  let truncated = false;
  for (let page = 0, cursor = null; page < maxPages; page++) {
    const args = ["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-f", `query=${PR_GRAPHQL_QUERY}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])];
    const conn = JSON.parse(execFn("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }))?.data?.repository?.pullRequests;
    const nodes = conn?.nodes || [];
    for (const n of nodes) out.push({ ...n, filesTruncated: Boolean(n.files?.pageInfo?.hasNextPage), files: n.files?.nodes || [], commitsTotalCount: n.commits?.totalCount ?? null, commitsTruncated: (n.commits?.totalCount ?? 0) > (n.commits?.nodes?.length ?? 0), commits: (n.commits?.nodes || []).map((c) => c.commit).filter(Boolean) });
    const oldestUpdatedMs = nodes.length ? Date.parse(nodes[nodes.length - 1].updatedAt || "") : NaN;
    if (!conn?.pageInfo?.hasNextPage || !conn?.pageInfo?.endCursor || (Number.isFinite(cutoffMs) && Number.isFinite(oldestUpdatedMs) && oldestUpdatedMs < cutoffMs)) break;
    if (page === maxPages - 1) truncated = true;
    cursor = conn.pageInfo.endCursor;
  }
  Object.defineProperty(out, "truncated", { value: truncated, enumerable: false });
  return out;
}

const SECRET_DIAG_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{16,})\b|(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|:\/\/[^/\s:@]+:[^/\s@]+@/gi;
const redactDiag = (s) => String(s || "").replace(SECRET_DIAG_RE, (m) => (m.startsWith("://") ? "://[REDACTED]@" : /^(?:Bearer|Basic)\s/i.test(m) ? `${m.split(/\s+/)[0]} [REDACTED]` : "[REDACTED]")).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ").trim().slice(0, 400);

export function invokeForgeProvider(providerPath, { repo = "", fromIso = null, toIso = null, cutoffMs = -Infinity, cwd = process.cwd() } = {}) {
  const raw = String(providerPath || "").trim();
  if (!raw || raw.startsWith("-")) throw new Error(`Invalid --forge-provider "${providerPath}". Expected an existing regular file path.`);
  const resolved = resolve(cwd, raw);
  if (!existsSync(resolved)) throw new Error(`Forge provider not found at "${resolved}".`);
  const realTarget = realpathSync(resolved);
  if (!statSync(realTarget).isFile()) throw new Error(`Forge provider "${resolved}" must be an existing regular file.`);
  const args = ["--op", "merged-prs", "--repo", String(repo || ""), ...(fromIso ? ["--from", fromIso] : []), ...(toIso ? ["--to", toIso] : []), ...(Number.isFinite(cutoffMs) ? ["--cutoff", new Date(cutoffMs).toISOString()] : [])];
  const isNodeScript = /\.(?:mjs|cjs|js)$/i.test(realTarget);
  let stdout = "";
  try {
    stdout = execFileSync(isNodeScript ? process.execPath : realTarget, isNodeScript ? [realTarget, ...args] : args, { cwd, env: sanitizedGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    const detail = redactDiag(err?.stderr ? String(err.stderr) : err instanceof Error ? err.message : "");
    throw new Error(`Forge provider "${resolved}" failed${detail ? `: ${detail}` : "."}`);
  }
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { throw new Error(`Forge provider "${resolved}" returned invalid JSON.`); }
  const list = Array.isArray(parsed) ? parsed : parsed?.prs;
  if (!Array.isArray(list)) throw new Error(`Forge provider "${resolved}" output must be a JSON array or an object with a "prs" array.`);
  const out = [...list];
  Object.defineProperty(out, "truncated", { value: Boolean(!Array.isArray(parsed) && (parsed?.truncated || parsed?.prsTruncated)), enumerable: false });
  return out;
}

export function runMetricsCli(argv = process.argv.slice(2), { cwd = process.cwd(), stdout = (s) => console.log(s), stderr = (s) => console.error(s), nowMs = Date.now() } = {}) {
  const args = argv[0] === "metrics" ? argv.slice(1) : argv;
  if (args.includes("-h") || args.includes("--help")) {
    stdout("Usage: dev-loop metrics [--repo <owner/repo>] [--days <n>] [--prs-file <path>] [--forge-provider <path>] [--checkout <dir>] [--ledger-dir <dir>] [--sessions-dir <dir>] [--from <iso>] [--to <iso>] [--maturity-days <n>] [--target-ref <ref>] [--format markdown|json|html]");
    return 0;
  }
  try {
    const { values: v } = parseArgs({ args, options: {
      repo: { type: "string", default: "" }, days: { type: "string" }, "prs-file": { type: "string" }, "forge-provider": { type: "string" }, checkout: { type: "string" },
      "ledger-dir": { type: "string", default: join(homedir(), ".copilot", "work-ledger") }, "sessions-dir": { type: "string", default: join(homedir(), ".copilot", "session-state") },
      from: { type: "string" }, to: { type: "string" }, "maturity-days": { type: "string", default: "14" }, "target-ref": { type: "string", default: "HEAD" }, format: { type: "string", default: "markdown" },
    } });
    if (v["prs-file"] !== undefined && v["forge-provider"] !== undefined) throw new Error("Cannot combine --prs-file with --forge-provider; pass one PR source.");
    if (v.format !== "markdown" && v.format !== "json" && v.format !== "html") throw new Error(`Invalid --format "${v.format}". Expected markdown, json, or html.`);
    const maturityDays = v["maturity-days"] === "" ? Number.NaN : Number(v["maturity-days"]);
    if (!Number.isFinite(maturityDays) || maturityDays < 0) throw new Error(`Invalid --maturity-days "${v["maturity-days"]}". Expected a number >= 0.`);
    if (v.from !== undefined && (v.from === "" || !Number.isFinite(Date.parse(v.from)))) throw new Error(`Invalid --from "${v.from}". Expected an ISO-8601 timestamp.`);
    if (v.to !== undefined && (v.to === "" || !Number.isFinite(Date.parse(v.to)))) throw new Error(`Invalid --to "${v.to}". Expected an ISO-8601 timestamp.`);
    let fromIso = v.from || null, toIso = v.to || null;
    if (v.days !== undefined) {
      if (v.from !== undefined) throw new Error("Cannot combine --days with --from; pass one window start.");
      const days = v.days === "" ? Number.NaN : Number(v.days);
      if (!Number.isFinite(days) || days <= 0) throw new Error(`Invalid --days "${v.days}". Expected a number > 0.`);
      const anchorMs = v.to !== undefined ? Date.parse(v.to) : nowMs;
      if (!Number.isFinite(anchorMs)) throw new Error(`Invalid nowMs "${nowMs}". Expected a finite epoch timestamp.`);
      fromIso = new Date(anchorMs - days * DAY_MS).toISOString();
      if (v.to === undefined) toIso = new Date(anchorMs).toISOString();
    }
    if (fromIso && toIso && Date.parse(fromIso) > Date.parse(toIso)) throw new Error("--from must be <= --to.");
    const cutoffMs = fromIso ? Date.parse(fromIso) - maturityDays * DAY_MS * 2 : -Infinity;
    let prs = [];
    if (v["prs-file"] !== undefined) {
      if (!v["prs-file"].trim()) throw new Error(`Invalid --prs-file "${v["prs-file"]}". Expected a JSON file path.`);
      const parsedPrs = JSON.parse(readFileSync(resolve(cwd, v["prs-file"]), "utf8"));
      if (Array.isArray(parsedPrs)) prs = parsedPrs;
      else if (Array.isArray(parsedPrs?.prs)) { prs = [...parsedPrs.prs]; Object.defineProperty(prs, "truncated", { value: Boolean(parsedPrs.truncated || parsedPrs.prsTruncated), enumerable: false }); }
      else throw new Error(`Invalid --prs-file "${v["prs-file"]}". Expected a JSON array or { prs: [...] }.`);
    } else if (v["forge-provider"] !== undefined) {
      prs = invokeForgeProvider(v["forge-provider"], { repo: v.repo, fromIso, toIso, cutoffMs, cwd });
    } else if (v.repo) {
      prs = fetchMergedPrs(v.repo, { cutoffMs });
    }
    const report = collectMetrics({ repo: v.repo, prs, prsTruncated: Boolean(prs.truncated), from: fromIso, to: toIso, maturityDays, checkoutDir: v.checkout ? resolve(cwd, v.checkout) : null, ledgerDir: v["ledger-dir"] ? resolve(cwd, v["ledger-dir"]) : null, sessionsDir: v["sessions-dir"] ? resolve(cwd, v["sessions-dir"]) : null, targetRef: v["target-ref"] || "HEAD", nowMs });
    stdout(v.format === "json" ? JSON.stringify(report, null, 2) : v.format === "html" ? formatHtmlReport(report) : formatMarkdownReport(report));
    return 0;
  } catch (err) {
    stderr(`dev-loop metrics error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

function isDirectMain(metaUrl, argv1) {
  try { return Boolean(argv1) && realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(metaUrl)); } catch { return false; }
}

if (isDirectMain(import.meta.url, process.argv[1])) process.exitCode = runMetricsCli();
