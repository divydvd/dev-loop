// Decides what to do with one tool call. Pure except for the injected lookups.
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { classify, deployTargetForWorkflow } from "./classify.mjs";
import { parseGithubRemoteUrl } from "./gh.mjs";
import { commandsOf, basename, shQuote } from "./shell.mjs";
import { activeApprovals, ensureUnit } from "./store.mjs";
import { sameSha, sameRepo, short, findUnit, passingRuns } from "./units.mjs";
import { effectiveGuardState, GLOBAL_PAUSE_GUARDS } from "./guard-switches.mjs";
import { configuredMavenScopes, localScopeId, localScopeProblem, localSourceProblem } from "./local-maven.mjs";

export const TAG = "[work-ledger]";
const LOCKF = "/usr/bin/lockf";
const ASK = "Ask the owner to type it in chat. ask_user answers and agent messages do not count.";
export const RISKY_COMMAND_RE = /\bpr\s+(?:merge|update-branch)\b|\brepo\s+sync\b|\/(?:merge|merges|merge-upstream|update-branch|git\/refs?|contents|releases)\b|\bgh\s+release\b|merge_pull_request|auto_?merge|mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|updatePullRequestBranch|update_pull_request_branch|createCommitOnBranch|updateRefs?|deleteRef|createRef|createLinkedBranch|approveDeployments|send-pack|\bgit\b(?:\\\r?\n|[^\n])*\bpush\b|\bpush\b[^\n]*(\s-f\b|--force|\s\+)|push_files|create_or_update_file|delete_file|--add-reviewer\b|requested_reviewers|requestReviews\w*|request_(?:copilot_)?review|\brebase\b|--amend\b|\bworkflow\s+run\b|run_workflow|\brerun\b|\/dispatches\b|pending_deployments|\b(variable|secret)\s+(set|delete)\b|\bdeploy\b|\bpublish\w*\b/i;

export const DEFAULT_CONFIG = {
  defaultRepo: null,
  deployWorkflows: null,
  reviewCap: 3,
  mergeApprovalHours: 24,
  deployApprovalHours: 2,
  reviewGrantHours: 24,
  gradleLane: true,
  gradleLockTimeoutSec: 1500,
  gradleCache: true,
  localMavenScopes: [],
  readOnlyMonitors: [],
  outageRetryCap: 3,
  outageBackoffSec: [30, 120, 300],
};

// ---------- protected paths ----------
const HOME = os.homedir();
const ALWAYS_WRITE = new Set(["rm", "rmdir", "mv", "cp", "touch", "tee", "chmod", "chown", "chflags", "ln", "truncate", "install", "rsync", "dd", "mkdir", "unlink", "shred", "ditto", "patch", "tar", "unzip", "xattr", "sqlite3", "srm", "trash"]);
const ANCESTOR_DANGER = new Set(["rm", "rmdir", "mv", "rsync", "shred", "unlink", "srm", "trash", "chmod", "chown"]);
const COPY_LIKE = new Set(["cp", "ditto", "install", "ln"]);
const PATH_KEYS = ["path", "file_path", "filePath", "filename", "destination", "dest", "new_path", "old_path", "newPath", "oldPath", "target", "source"];
const INTERPRETERS = new Set(["python", "python3", "node", "perl", "ruby", "osascript", "sh", "bash", "zsh", "deno", "bun", "php", "swift"]);

function expandHome(s) {
  return String(s).replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, HOME);
}
function under(p, dir) {
  const rel = path.relative(dir, p);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}
function physicallyUnder(file, dir) {
  const root = fs.statSync(dir, { bigint: true });
  for (let current = file; ; current = path.dirname(current)) {
    const entry = fs.statSync(current, { bigint: true });
    if (entry.dev === root.dev && entry.ino === root.ino) return true;
    if (path.dirname(current) === current) return false;
  }
}
function argPath(arg, cwd) {
  let a = String(arg);
  const eq = a.match(/^--?[\w-]+=(.+)$/);
  if (eq) a = eq[1];
  a = expandHome(a);
  if (path.isAbsolute(a)) return path.resolve(a);
  if (cwd && !a.startsWith("-") && a !== "") return path.resolve(cwd, a);
  return null;
}
function mentions(text, dirs) {
  const s = String(text);
  return dirs.some((d) => s.includes(d) || s.includes(d.replace(HOME, "~")) || s.includes(d.replace(HOME, "$HOME")) || s.includes(d.replace(HOME, "${HOME}")));
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An owner-listed monitor (exact interpreter prefix and script SHA-256) may
 * receive the exact guard lock envelope as the value of its one configured
 * argument. Everything else must stay free of protected paths, and the
 * command must be one plain invocation.
 */
function verifiedReadOnlyMonitor(cmd, c, count, dirs, opts) {
  const monitors = Array.isArray(opts.monitors) ? opts.monitors.filter((m) =>
    m && /^[a-f0-9]{64}$/.test(String(m.sha256)) && /^--[a-z][a-z0-9-]*$/.test(String(m.argument)) &&
    Array.isArray(m.interpreter) && m.interpreter.length && path.isAbsolute(String(m.interpreter[0])) &&
    m.interpreter.every((w) => typeof w === "string" && /^[A-Za-z0-9_\/.=+,-]+$/.test(w))) : [];
  if (!monitors.length || !opts.lockFile) return false;
  if (count !== 1 || c.nested || c.wrapped || c.heredoc || (c.redirects || []).length) return false;
  const argv = c.argv;
  // Rebuild the call from plain words and single-quoted words. Only then does bash pass exactly these words.
  // Printable ASCII only: the parser drops some characters (such as "\r") that bash keeps in a word.
  if (/[^\x20-\x7e]/.test(cmd)) return false;
  const literal = argv.map((a) => /^[A-Za-z0-9_\/.:=@%+,-]+$/.test(a) ? a : /^[^']+$/.test(a) ? `'${a}'` : null);
  if (literal.includes(null) || cmd !== literal.join(" ") || argv.some((a) => /[`$]/.test(a))) return false;
  return monitors.some((m) => {
    if (m.interpreter.some((w, i) => argv[i] !== w)) return false;
    const script = argv[m.interpreter.length];
    // A normalized path has no "." or ".." part, so the guard and Python open the same file.
    if (!script || !path.isAbsolute(script) || path.normalize(script) !== script) return false;
    try {
      const real = fs.realpathSync.native(script);
      if ([script, real].some((p) => dirs.some((d) => under(p, d))) || !fs.statSync(real).isFile()) return false;
      if (crypto.createHash("sha256").update(fs.readFileSync(real)).digest("hex") !== m.sha256) return false;
    } catch { return false; }
    const flag = m.argument;
    const at = argv.indexOf(flag);
    if (at <= m.interpreter.length || at + 1 >= argv.length || argv.indexOf(flag, at + 1) !== -1 || argv.some((a) => a.startsWith(`${flag}=`))) return false;
    const value = argv[at + 1];
    const envelope = value.match(new RegExp(`^${escapeRe(LOCKF)} -t \\d+ ${escapeRe(opts.lockFile)} /bin/bash -c `));
    if (!envelope || mentions(value.slice(envelope[0].length), dirs)) return false;
    return argv.every((a, i) => i === at + 1 || !mentions(a, dirs));
  });
}

/** Does this shell command write inside a protected dir? */
export function bashTouchesProtected(cmd, cwd, dirs, opts = {}) {
  if (!dirs.length) return false;
  const pathHit = (raw, base, anc = false) => { let a = String(raw ?? ""); const eq = a.match(/^--?[\w-]+=(.+)$/), expB = (s) => { let bs = [s.replace(/\{[^{}]*\.\.[^{}]*\}/g, "*")]; while (bs.some((x) => /\{[^{}]*,[^{}]*\}/.test(x))) { bs = bs.flatMap((x) => { const m = x.match(/\{([^{}]*,[^{}]*)\}/); return m ? m[1].split(",").map((p) => x.slice(0, m.index) + p + x.slice(m.index + m[0].length)) : [x]; }); if (bs.length > 32) return null; } return bs; }; if (eq) a = eq[1]; if (!a || (a.startsWith("-") && !eq)) return false; if (a.includes("{")) { const bs = expB(a); if (!bs) return true; if (bs.length > 1 || bs[0] !== a) return bs.some((x) => pathHit(x, base, anc)); } a = expandHome(a); if (a.startsWith("~") || (!path.isAbsolute(a) && !base)) return true; const full = path.isAbsolute(a) ? a : `${base}/${a}`; if (full.includes("{")) { const bs = expB(full); if (!bs) return true; if (bs.length > 1 || bs[0] !== full) return bs.some((x) => pathHit(x, "/", anc)); } if (!/[*?\[{$\`]/.test(full)) { const p = path.resolve(full); return Boolean(p && dirs.some((d) => under(p, d) || (anc && under(d, p)))); } if (/[{$\`]/.test(full)) return true; const ps = []; for (const seg of full.split("/")) { if (!seg || seg === ".") continue; if (seg === "..") { if (ps.length && /[*?\[{$\`]/.test(ps.at(-1))) return true; ps.pop(); } else ps.push(seg); } return dirs.some((d) => { const ds = d.split("/").filter(Boolean); for (let i = 0; i < ps.length && i < ds.length; i++) { if (/[{$\`]|\*\*/.test(ps[i])) return ds[i].startsWith(ps[i].match(/^[^*?\[{$\`]*/)[0]); const rx = new RegExp("^" + ps[i].replace(/[.+^()|\\]/g, "\\$&").replace(/\[[^\]]*\]|\?/g, "[^/]").replace(/\*/g, "[^/]*") + "$"); if (!rx.test(ds[i])) return false; } return ps.length >= ds.length || anc; }); }, stepCd = (h, rawArg) => { const ea = expandHome(rawArg ?? ""); if (!rawArg || ea.startsWith("~") || ea.startsWith("-")) return null; const nh = argPath(rawArg, h); return nh && /[*?\[{$\`]/.test(nh) && pathHit(nh, "/", false) ? dirs[0] : nh; }, isIn = (h) => Boolean(h && (dirs.some((d) => under(h, d)) || (/[*?\[{$\`]/.test(h) && pathHit(h, "/", false))));
  const cl = classify(cmd), keepPrev = /[({}\`;|\n]|(?<!&)&(?!&)/.test(cmd); if (cl.over) return true;
  for (const all of [commandsOf(cmd), cl.commands]) { const hs = new Map([["0", new Set([cwd])]]); let everIn = isIn(cwd);
  for (const c of all) {
    const argv = c.argv;
    const w0 = argv.length ? basename(argv[0]) : "";
    const sk = String(c.nested || "0"); if (!hs.has(sk)) { let par = sk; while (par.includes(".")) { par = par.slice(0, par.lastIndexOf(".")); if (hs.has(par)) break; } let init = [...(hs.get(par) || hs.get("0"))]; for (const d of c.inhChdir || []) { init = init.map((h) => stepCd(h, d)); if (init.some(isIn)) everIn = true; } hs.set(sk, new Set(init)); } const heres = hs.get(sk); if (w0 === "popd") { heres.add(null); continue; } if (w0 === "cd" || w0 === "pushd") { let ci = 1; while (ci < argv.length && /^-[LPpe@]+$/.test(argv[ci])) ci++; if (argv[ci] === "--") ci++; const rest = argv.slice(ci); if (w0 === "pushd" && (!rest.length || /^\+\d+$/.test(rest[0]))) { heres.add(null); continue; } const nxts = rest.length === 2 ? [...heres].map((h) => (h && !/[*?\[{$\`]/.test(rest[0]) && h.includes(rest[0]) ? stepCd("/", h.replace(rest[0], rest[1])) : (/[*?\[{$\`]/.test(rest[0] + rest[1]) && (pathHit(rest[1], "/") || mentions(rest[1], dirs)) ? dirs[0] : null))) : rest.length > 2 ? [null] : [...heres].map((h) => stepCd(h, rest[0] ?? "~")); if (nxts.some(isIn)) everIn = true; if (!keepPrev && !c.wrapped && w0 === "cd") hs.set(sk, new Set(nxts)); else for (const x of nxts) heres.add(x); continue; } for (const here0 of heres) {
    const in0 = isIn(here0) || (!here0 && everIn); let here = here0; for (const d of c.chdir || []) here = stepCd(here, d); const inside = isIn(here) || (!here && (everIn || Boolean(c.chdir?.length)));
    for (const r of c.redirects || []) {
      if (r.op.includes(">") && !/^(\d+|-)$/.test(r.target)) {
        if (pathHit(r.target, here0) || (in0 && !path.isAbsolute(expandHome(r.target)))) return true;
      }
    }
    if (!w0) continue;
    let targets = argv.slice(1);
    if (COPY_LIKE.has(w0)) {
      const t = argv.findIndex((a) => a === "-t" || a === "--target-directory");
      const te = argv.find((a) => a.startsWith("--target-directory="));
      const pos = argv.slice(1).filter((a) => !a.startsWith("-"));
      targets = te ? [te] : t > 0 ? [argv[t + 1]] : pos.length > 1 ? [pos.at(-1)] : pos.length === 1 && w0 === "ln" ? ["."] : pos;
    }
    const hitDesc = targets.some((a) => pathHit(a, here, false));
    const hitAnc = targets.some((a) => pathHit(a, here, true));
    const write = ALWAYS_WRITE.has(w0) || (w0 === "sed" && argv.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"))) ||
      ((w0 === "curl" || w0 === "wget") && argv.some((a) => /^(-o|-O|--output|--output-document)/.test(a))) ||
      (w0 === "find" && argv.some((a) => a === "-delete" || a === "-exec" || a === "-execdir"));
    if (write && (hitDesc || inside || (!here && (!targets.some((a) => !a.startsWith("-")) || w0 === "curl" || w0 === "wget")) || (ANCESTOR_DANGER.has(w0) && hitAnc))) return true;
    if (INTERPRETERS.has(w0) && (mentions(c.raw, dirs) || argv.slice(1).some((a) => mentions(a, dirs) || (!a.startsWith("-") && (/[*?\[{$\`]/.test(a) || !here) && pathHit(a, here))) || inside)) {
      if (!inside && here && verifiedReadOnlyMonitor(cmd, c, all.length, dirs, opts)) continue;
      return true;
    }
  } } }
  return false;
}

/** File paths a writer tool will change. Only path fields count; file content does not. */
export function writerPaths(args) {
  const out = [];
  for (const k of PATH_KEYS) if (typeof args[k] === "string") out.push(args[k]);
  for (const k of ["paths", "files", "edits"]) {
    if (!Array.isArray(args[k])) continue;
    for (const v of args[k]) {
      if (typeof v === "string") out.push(v);
      else if (v && typeof v === "object") for (const kk of PATH_KEYS) if (typeof v[kk] === "string") out.push(v[kk]);
    }
  }
  const patch = [args.patch, args.input, args.diff].find((x) => typeof x === "string") || "";
  for (const m of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$|^(?:\+\+\+|---) (?:[ab]\/)?(\S.*)$/gm)) {
    const f = (m[1] || m[2] || m[3] || "").trim();
    if (f && f !== "/dev/null") out.push(f);
  }
  return out;
}

// ---------- helpers ----------
const deny = (res, reason, pending) => {
  if (!res.deny) res.deny = `${TAG} ${reason}`;
  if (pending) res.pending.push(pending);
  return res;
};

function approvalsFor(data, now, pred) {
  return activeApprovals(data, now).filter(pred);
}

async function resolveRepo(f, cwd, deps) {
  if (f.ambiguousRepo) return null; if (f.repo) return f.repo; if (f.envRepo) return null; const dir = f.cwd === undefined ? cwd : f.cwd, gb = dir && typeof deps.lookups.ghBaseRepo === "function" ? await deps.lookups.ghBaseRepo(dir) : undefined; return gb !== undefined ? gb : ((dir && await deps.lookups.remoteRepo(dir)) || deps.config.defaultRepo || null);
}

async function resolvePr(f, repo, cwd, deps) {
  const L = deps.lookups;
  if (f.pr) return L.prHead(repo, f.pr);
  if (f.branch) return L.prForBranch(repo, f.branch, f.cwd || cwd);
  if (f.current) return L.prCurrent(f.cwd || cwd);
  return null;
}

// Unlike legacy approval lookup, a pause never falls back to defaultRepo.
async function guardPaused(guard, f, ctx, res, expectedRepo = null) {
  const { deps, sessionId, cwd } = ctx;
  if (deps.globalPause && GLOBAL_PAUSE_GUARDS.includes(guard)) {
    res.notes.push(`${guard} paused by the owner's global pause; this is not action approval.`);
    return true;
  }
  if (f.unknownRepo || (f.remote && (!/^[\w.+-]+$/.test(f.remote) || f.remote.startsWith("-"))) || /[()|]|(?<!&)&(?!&)|\b(?:GIT_\w+|GH_\w+|GITHUB_\w+|HOME|PATH|XDG_\w+|BASH_ENV|ENV|ZDOTDIR)\+?=/.test(ctx.command)) return false;
  const cl = classify(ctx.command), commands = [...commandsOf(ctx.command), ...cl.commands];
  if (cl.over || commands.some((c) => c.nested || c.wrapped || c.redirects.length ||
      !["git", "gh", "gradlew", "gradle", "firebase", "gcloud", "fastlane"].includes(basename(c.argv[0] || "")) ||
      (basename(c.argv[0] || "") === "git" && c.argv.some((a) => ["config", "remote", "worktree", "init", "clone"].includes(a))) ||
      (basename(c.argv[0] || "") === "gh" && c.argv.includes("repo")))) return false;
  const dir = f.cwd === undefined ? cwd : f.cwd;
  const repo = f.repo || (dir && await deps.lookups.scopeRepo(dir, f.remote));
  if (expectedRepo && !sameRepo(repo, expectedRepo)) return false;
  if (effectiveGuardState(deps.data, guard, repo, sessionId, deps.now).enabled) return false;
  res.notes.push(`${guard} enforcement paused for ${repo}; this is not action approval.`);
  return true;
}

/** Insert --match-head-commit after the single "pr merge" in the command. */
export function injectMatchHead(cmd, sha) {
  const hits = [...String(cmd).matchAll(/\bpr\s+merge\b/g)];
  if (hits.length !== 1) return null;
  const at = hits[0].index + hits[0][0].length;
  return `${cmd.slice(0, at)} --match-head-commit ${sha}${cmd.slice(at)}`;
}

const VERIFY_TASK = /(^|:)(test\w*|lint\w*|check|detekt\w*|ktlint\w*|spotless\w*check|validate\w*|verify\w*)$/i;
const NO_CACHE_TASK = /(^|:)(connected\w*|device\w*)/i;

/** Cache key for a Gradle run, or null when the run is not a pure verification run. */
export function gradleKey(f) {
  if (!f.tasks.length) return null;
  if (!f.tasks.every((t) => VERIFY_TASK.test(t) && !NO_CACHE_TASK.test(t))) return null;
  const parts = [...f.tasks].sort();
  for (let k = 0; k < f.flags.length; k++) {
    const a = f.flags[k];
    if (a === "--tests" || a === "-x" || a === "--exclude-task" || a === "-I" || a === "--init-script") parts.push(`${a} ${basename(f.flags[k + 1] || "")}`);
    else if (/^-P/.test(a) || a === "--rerun-tasks" || a === "--offline") parts.push(a);
  }
  return parts.join(" ");
}

export function wrapGradleLane(cmd, lockFile, timeoutSec) {
  return `${LOCKF} -t ${timeoutSec} ${shQuote(lockFile)} /bin/bash -c ${shQuote(cmd)}`;
}

const roundSetSize = (ledgerRevs, ghRevs, ghAtHead, head, ghReq = false) => { const s = new Set(); ghRevs.forEach((x, i) => { const h = x?.sha?.toLowerCase(); s.add(typeof h === "string" && /^[0-9a-f]{40}$/i.test(h) ? h : `gh:${i}`); }); if (ghReq && !ghAtHead) s.add(typeof head === "string" && /^[0-9a-f]{40}$/i.test(head) ? head.toLowerCase() : "gh:req"); ledgerRevs.forEach((x, i) => { const h = x?.sha?.toLowerCase(); if (typeof h === "string" && /^[0-9a-f]{40}$/i.test(h)) s.add(h); else if (!ghAtHead) s.add(typeof head === "string" && /^[0-9a-f]{40}$/i.test(head) ? head.toLowerCase() : `ld:${i}`); }); return s.size; };

// ---------- rules ----------
async function onMerge(f, ctx, res) {
  const { deps, cwd, sessionId } = ctx;
  if (f.via === "graphql" || f.via === "curl" || f.unknownRef || f.unknownRepo || (!f.repo && f.envRepo) || (f.current && (f.repo || f.branchSwitched || f.cwd === null))) {
    return deny(res, `Merge with an explicit PR number: gh pr merge <N> -R <owner/repo>. The guard must check the owner's approval for that PR. ${ASK}`);
  }
  const repo = await resolveRepo(f, cwd, deps);
  const info = repo ? await resolvePr(f, repo, cwd, deps) : null;
  if (!info) return deny(res, `Cannot read the head commit of PR ${f.pr ? "#" + f.pr : f.branch || "(current branch)"} from GitHub, so the merge stays blocked (fail closed). Check the PR number and repo, then try again.`);
  const pr = info.pr || f.pr;
  const head = info.sha;
  const r = info.repo || repo;
  if (info.state && info.state !== "OPEN") return res;
  const mine = approvalsFor(deps.data, deps.now, (a) => a.kind === "merge" && a.pr === pr && sameRepo(a.repo, r));
  const ok = mine.find((a) => sameSha(a.sha, head));
  const pending = { kind: "merge", sessionId, repo: r, pr, sha: head };
  if (!ok) {
    if (mine.length) return deny(res, `The owner approved #${pr} at commit ${short(mine.at(-1).sha)}, but the head is now ${short(head)}. New commits need a new approval: ask the owner to type "merge #${pr}" again. ${ASK}`, pending);
    return deny(res, `Merging ${r}#${pr} (head ${short(head)}) needs the owner's typed approval, for example "merge #${pr}". ${ASK} Do not merge until the owner approves; tell the owner the PR number and what was tested at ${short(head)}.`, pending);
  }
  if (f.admin && !ok.anyway) return deny(res, `Run the merge again without --admin. --admin skips repository rules and is allowed only after the owner types "merge #${pr} anyway".`);
  if (f.matchHead && !sameSha(f.matchHead, head)) return deny(res, `--match-head-commit ${short(f.matchHead)} is not the approved head ${short(head)} of #${pr}.`);
  if (!f.matchHead) {
    if (f.via !== "gh-pr-merge") return deny(res, `Pin the merge to the approved commit: add -f sha=${head} to the gh api call.`);
    const cmd = res.modifiedArgs?.command ?? ctx.command;
    const next = injectMatchHead(cmd, head);
    if (!next) return deny(res, `Put one merge per command and add --match-head-commit ${head} so the merge is pinned to the approved commit.`);
    res.modifiedArgs = { ...ctx.args, command: next };
  }
  res.post.push({ kind: "merge", repo: r, pr, sha: head, approvalId: ok.id });
  return res;
}

async function onReview(f, ctx, res) {
  const { deps, cwd, sessionId } = ctx;
  if (f.unknownRef || f.unknownRepo || (!f.repo && f.envRepo) || (f.current && (f.repo || f.branchSwitched || f.cwd === null))) return deny(res, "Request Copilot reviews with an explicit PR number, for example: gh pr edit <N> -R <owner/repo> --add-reviewer @copilot. The guard counts review rounds per PR.");
  const repo = await resolveRepo(f, cwd, deps);
  const shared0 = repo && f.pr && f.andChain ? ctx.pushRoundGrants.get(`${String(repo).toLowerCase()}#${f.pr}`) : null, info = (repo ? await resolvePr(f, repo, cwd, deps) : null) || (shared0?.andChain === f.andChain ? shared0.prInfo : null);
  if (!info) return (!!ctx.deps.globalPause || !!f.repo) && await guardPaused("review-limit", f, ctx, res, repo) ? res : deny(res, `Cannot read PR ${f.pr ? `#${f.pr}` : f.branch || "(current)"} from GitHub, so the Copilot review request stays blocked (fail closed). Check the PR number and repo, then try again.`);
  const pr = info.pr || f.pr;
  const r = info.repo || repo;
  const head = info.sha;
  const paused = (!!ctx.deps.globalPause || !!f.repo) && await guardPaused("review-limit", f, ctx, res, r);
  const unit = findUnit(deps.data, r, pr);
  const reviews = unit?.reviews || [];
  const prKey = `${String(r).toLowerCase()}#${pr}`, ghReviews = Array.isArray(info.copilotReviews) ? info.copilotReviews : [], ghAtHead = ghReviews.some((x) => x?.sha && sameSha(x.sha, head)), rawShared = ctx.pushRoundGrants.get(prKey), shared = rawShared && f.andChain && rawShared.andChain === f.andChain ? rawShared : null, reqMeta = { ...(f.masked ? { masked: true } : {}), ...(info.copilotRequested !== undefined ? { wasReq: Boolean(info.copilotRequested) } : {}), ...(info.copilotReviewTotal !== undefined ? { prevTotal: info.copilotReviewTotal } : {}) }, ghAtShared = shared ? (shared.sha ? (shared.grantId ? (!(shared.remoteSha && sameSha(shared.sha, shared.remoteSha)) && ghReviews.some((x) => x?.sha && sameSha(x.sha, shared.sha))) : [...ghReviews, ...reviews].some((x) => x?.sha && sameSha(x.sha, shared.sha))) : (!shared.grantId && !shared.chainCommit && (ghAtHead || reviews.some((x) => sameSha(x.sha, head))))) : false;
  if (shared && !shared.reviewShared && !ghAtShared) { shared.reviewShared = true; ctx.requestedPrs.add(prKey); res.post.push({ kind: "review-upgrade", repo: r, pr, sha: shared.sha || null, remoteSha: shared.remoteSha, ...(shared.sha ? {} : { cwd: shared.cwd, srcRef: shared.srcRef }), ...(shared.grantId ? { grantId: shared.grantId } : {}), ...reqMeta }); return res; }
  const upKey = `${prKey}@${String(head).toLowerCase()}`, inflight = ctx.newReviewPrs.count ? ctx.newReviewPrs.count(prKey) : Number(ctx.newReviewPrs.has(prKey)); if (!ghAtHead && !ctx.upgradedReviews.has(upKey) && !ctx.requestedPrs.has(prKey) && reviews.find((x) => sameSha(x.sha, head) && x.via === "push" && !x.requested)) { ctx.upgradedReviews.add(upKey); ctx.requestedPrs.add(prKey); res.post.push({ kind: "review-upgrade", repo: r, pr, sha: head, ...reqMeta }); return res; }
  const atHead = reviews.filter((x) => sameSha(x.sha, head)), totalRounds = Math.max(reviews.length, Number(info.copilotRounds ?? 0), roundSetSize(reviews, ghReviews, ghAtHead, head, Boolean(info.copilotRequested))) + inflight;
  const cap = deps.config.reviewCap ?? 3;
  const pending = { kind: "review", sessionId, repo: r, pr, sha: head };
  const dup = Boolean(atHead.length || ghAtHead || ctx.requestedPrs.has(prKey)), needGrant = !paused && (dup || totalRounds >= cap), grant = needGrant ? approvalsFor(deps.data, deps.now, (a) => a.kind === "review" && a.pr === pr && sameRepo(a.repo, r) && !ctx.claimedGrantIds.has(a.id))[0] : null;
  if (needGrant && !grant) return deny(res, dup ? `A Copilot review was already requested for #${pr} at head ${short(head)}. Wait for it, fix its findings in a new commit, then request again. For an extra review of the same commit, ask the owner to type "review again #${pr}".` : `#${pr} already had ${totalRounds} Copilot review rounds (cap ${cap}). Fix the open findings yourself and report to the owner. For one more round, ask the owner to type "review again #${pr}".`, pending);
  if (grant) ctx.claimedGrantIds.add(grant.id); ctx.requestedPrs.add(prKey); ctx.newReviewPrs.add(prKey); res.post.push({ kind: "review", repo: r, pr, sha: head, grantId: grant?.id || null, ...reqMeta });
  return res;
}

async function onPushBranch(f, ctx, res) { const { deps, cwd, sessionId } = ctx, dir = f.cwd === undefined ? cwd : f.cwd, ghRepo = f.via === "gh" && !f.repo && !f.envRepo && !f.unknownRepo && dir ? ((typeof deps.lookups?.ghBaseRepo === "function" ? await deps.lookups.ghBaseRepo(dir) : await deps.lookups?.remoteRepo?.(dir)) ?? null) : null; let branches = (f.branches || []).filter((b) => b && !/^(main|master)$/i.test(b)), branchSources = { ...f.branchSources }; const curBranch = f.needsCurrentBranch && dir ? await (deps.lookups.gitBranch || deps.lookups.currentBranch)?.(dir) : null, ptBranch = f.branchSwitched ? null : curBranch; if (f.via === "gh" && curBranch && /^(main|master)$/i.test(curBranch) && !(await guardPaused("push-main", f.repo || ghRepo ? { ...f, repo: f.repo || ghRepo } : { ...f, unknownRepo: true }, ctx, res))) return deny(res, "Do not write to main. Push to a feature branch and open a PR."); let unknownBranch = Boolean(f.needsCurrentBranch && (!curBranch || curBranch === "HEAD")); if (curBranch && !unknownBranch && !/^(main|master)$/i.test(curBranch) && !branches.includes(curBranch)) branches.push(curBranch); const rawRemote = f.remote || (!f.via && dir && await deps.lookups.pushRemote?.(dir, ptBranch)), effRemote = rawRemote || "origin", fEff = { ...f, remote: effRemote }, parsedUrl = parseGithubRemoteUrl(effRemote); let ambiguousRef = Boolean(f.ambiguousRef), ambiguousRepo = Boolean(f.ambiguousRepo || (!f.repo && f.envRepo) || (!f.via && !f.remote && f.branchSwitched && dir && typeof deps.lookups?.pushRemote === "function" && !rawRemote));
  if (f.barePush || f.colonless?.length) { if (ambiguousRepo) { if (!(await guardPaused("force-push", fEff, ctx, res))) return deny(res, "Cannot verify push refspec configuration (fail closed). Push without config or directory overrides."); if (!(await guardPaused("push-main", fEff, ctx, res))) return deny(res, "Cannot verify push destination branch (fail closed). Push an explicit refspec without config or directory overrides."); } else if (dir && typeof deps.lookups?.pushTargets === "function") { const pt = await deps.lookups.pushTargets(dir, effRemote, ptBranch, f.colonless); if (pt?.force && !(await guardPaused("force-push", fEff, ctx, res))) return deny(res, "Force push is not allowed. Merge the remote changes (git pull --no-rebase) and push new commits."); if (pt?.main && !(await guardPaused("push-main", fEff, ctx, res))) return deny(res, "Do not push to main (configured push refspec). Push a feature branch and open a PR."); if (pt?.overridesDefault) { branches = (f.colonBranches ?? (f.branches || []).filter((b) => !f.colonless?.includes(b))).filter((b) => b && !/^(main|master)$/i.test(b)); if (f.colonNeedsCur && curBranch && curBranch !== "HEAD" && !/^(main|master)$/i.test(curBranch) && !branches.includes(curBranch)) branches.push(curBranch); branchSources = { ...branchSources, ...pt.branchSources }; if (!pt.ambiguous) { unknownBranch = Boolean(f.colonNeedsCur && (!curBranch || curBranch === "HEAD")); if (f.barePush && !f.unknownRepo) ambiguousRef = false; } } for (const b of pt?.branches || []) if (!/^(main|master)$/i.test(b) && !branches.includes(b)) branches.push(b); if (pt?.ambiguous) ambiguousRef = true; } } if (ambiguousRepo) return (await guardPaused("review-limit", fEff, ctx, res)) ? res : deny(res, "Cannot verify the target GitHub repository for git push, so the Copilot review-round check stays blocked (fail closed). Push through a configured named remote without repository overrides."); if (!branches.length && !unknownBranch && !ambiguousRef && !f.pr) return res;
  let repo = (!f.unknownRepo && f.repo) || parsedUrl.repo; if (!repo && (parsedUrl.mentionsGithub || effRemote.startsWith("-"))) return (await guardPaused("review-limit", fEff, ctx, res)) ? res : deny(res, `Cannot verify the target GitHub repository for "${effRemote}", so git push stays blocked (fail closed).`); if (!f.repo && !f.via && repo && dir && typeof deps.lookups?.pushRepos === "function") { const m = await deps.lookups.pushRepos(dir, effRemote); if (m?.totalUrls === 1 && m.repos.length === 1) repo = m.repos[0]; else if (m?.totalUrls > 0) return m.mentionsGithub || m.repos?.length ? ((await guardPaused("review-limit", fEff, ctx, res)) ? res : deny(res, `Remote "${effRemote}" has multiple or unverified GitHub push destinations, so git push stays blocked (fail closed).`)) : res; } if (!repo) { if (!dir) return (/^[a-z][a-z0-9+.-]*:\/\//i.test(effRemote) && !parsedUrl.mentionsGithub) || (await guardPaused("review-limit", fEff, ctx, res)) ? res : deny(res, "Cannot verify the working directory for git push, so the Copilot review-round check stays blocked (fail closed)."); repo = f.via === "gh" ? ghRepo : (!/[:/\\]|^-/.test(effRemote) ? (typeof deps.lookups?.scopeRepo === "function" ? await deps.lookups.scopeRepo(dir, effRemote) : (!f.remote ? await deps.lookups?.remoteRepo?.(dir) || null : null)) : null); if (!repo) { const m = !f.via ? await deps.lookups?.pushRepos?.(dir, effRemote) : null; if (m?.totalUrls === 1 && m.repos.length === 1) repo = m.repos[0]; else return f.via || m?.mentionsGithub || m?.repos?.length ? ((await guardPaused("review-limit", f.via ? { ...fEff, unknownRepo: true } : fEff, ctx, res)) ? res : deny(res, f.via ? "Cannot resolve target GitHub repository (fail closed)." : `Remote "${effRemote}" has multiple or unverified GitHub push destinations, so git push stays blocked (fail closed).`)) : res; } } if (ambiguousRef) return (await guardPaused("review-limit", fEff, ctx, res, repo)) ? res : deny(res, `Cannot verify exact destination branch for git push to ${repo}, so the Copilot review-round check stays blocked (fail closed). Push an explicit branch name.`); if (unknownBranch) return !deps.lookups?.prPushState && !deps.lookups?.prForBranch ? res : ((await guardPaused("review-limit", fEff, ctx, res, repo)) ? res : deny(res, `Cannot read the current branch for git push to ${repo}, so the Copilot review-round check stays blocked (fail closed). Push an explicit branch refspec, for example git push origin HEAD:<branch>.`));
  const cap = deps.config.reviewCap ?? 3, targets = [...branches.map((b) => ({ branch: b })), ...(f.pr ? [{ pr: f.pr }] : [])]; for (const t of targets) { const state = t.pr ? (typeof deps.lookups?.prPushStateByNumber === "function" ? await deps.lookups.prPushStateByNumber(repo, t.pr, dir) : ((pr) => (pr ? { status: "ok", pr } : { status: "error", pr: null }))(await deps.lookups?.prHead?.(repo, t.pr))) : (typeof deps.lookups?.prPushState === "function" ? await deps.lookups.prPushState(repo, t.branch, dir) : ((pr) => (pr ? { status: "ok", pr } : { status: "none", pr: null }))(await deps.lookups?.prForBranch?.(repo, t.branch, dir))); if (!state || state.status === "none") continue; if (state.status === "error" || !state.pr) { if (await guardPaused("review-limit", fEff, ctx, res, repo)) continue; return deny(res, `Cannot read Copilot review rounds for ${t.pr ? `PR #${t.pr}` : `branch "${t.branch}"`} in ${repo} from GitHub, so git push stays blocked (fail closed). Check gh auth/network and try again.`); } const info = state.pr, branch = t.branch || info.branch || `pr-${t.pr}`; if (/^(main|master)$/i.test(info.branch || "") && !(await guardPaused("push-main", fEff, ctx, res, info.repo || repo))) return deny(res, "Do not write to main. Push to a feature branch and open a PR."); if (info.state && info.state !== "OPEN") continue; const pr = info.pr ?? info.number, r = info.repo || repo, prKey = `${String(r).toLowerCase()}#${pr}`; if (await guardPaused("review-limit", fEff, ctx, res, r)) continue; if (ctx.pushRoundGrants.has(prKey)) return deny(res, `A second git push for #${pr} in the same command is not allowed. Push once per review round.`); const postCwd = f.via ? null : (dir || null), srcRef = branchSources[branch] || branchSources.HEAD || "HEAD", pushedSha = f.via || f.pendingCommit || f.refMoved || (f.branchSwitched && (srcRef === "HEAD" || srcRef === "@")) || !postCwd ? null : ((typeof deps.lookups?.gitRev === "function" ? await deps.lookups.gitRev(postCwd, srcRef) : await deps.lookups?.gitHead?.(postCwd)) || null); const data = deps.data, ghReviews = Array.isArray(info.copilotReviews) ? info.copilotReviews : [], ghRounds = Number.isInteger(info.copilotRounds) ? info.copilotRounds : ghReviews.length, ledgerReviews = findUnit(data, r, pr)?.reviews || [], ghAtHead = ghReviews.some((x) => x?.sha && sameSha(x.sha, info.sha)), inflight = ctx.newReviewPrs.count ? ctx.newReviewPrs.count(prKey) : Number(ctx.newReviewPrs.has(prKey)), rounds = Math.max(ghRounds, ledgerReviews.length, roundSetSize(ledgerReviews, ghReviews, ghAtHead, info.sha, Boolean(info.copilotRequested))) + inflight; if (rounds < cap) { ctx.newReviewPrs.add(prKey); ctx.pushRoundGrants.set(prKey, { grantId: null, sha: pushedSha, remoteSha: info.sha, rounds: rounds + 1, reviewShared: false, pendingCommit: Boolean(f.pendingCommit), chainCommit: Boolean(f.chainCommit), cwd: postCwd, srcRef, andChain: f.andChain, prInfo: info }); continue; } const grant = approvalsFor(data, deps.now, (a) => a.kind === "review" && a.pr === pr && sameRepo(a.repo, r) && !ctx.claimedGrantIds.has(a.id))[0]; if (!grant) return deny(res, `#${pr} already had ${rounds} Copilot review rounds (cap ${cap}). Stop pushing and report open findings to the owner. For one more round, ask the owner to type "review again #${pr}".`, { kind: "review", sessionId, repo: r, pr, sha: info.sha }); ctx.claimedGrantIds.add(grant.id); ctx.newReviewPrs.add(prKey); ctx.pushRoundGrants.set(prKey, { grantId: grant.id, sha: pushedSha, remoteSha: info.sha, rounds, reviewShared: false, pendingCommit: Boolean(f.pendingCommit), chainCommit: Boolean(f.chainCommit), cwd: postCwd, srcRef, andChain: f.andChain, prInfo: info }); res.post.push({ kind: "review-push", repo: r, pr, sha: pushedSha, remoteSha: info.sha, grantId: grant.id, cwd: postCwd, srcRef, ...(f.masked ? { masked: true } : {}) }); } return res; }

function deployAllowed(data, now, target) {
  return approvalsFor(data, now, (a) => a.kind === "deploy" && (a.target === target || (target === "environment" && a.target !== "config"))).at(-1) || null;
}

function onDeploy(target, detail, ctx, res) {
  const { deps, sessionId } = ctx;
  if (target === "maven") {
    return deny(res, `Maven publication (${detail}) is blocked: the build source and publication destination are not verified. A task name does not prove local-only execution. Play or Firebase approval does not authorize Maven publication.`);
  }
  const ok = deployAllowed(deps.data, deps.now, target);
  if (!ok) {
    const say = { play: "push the build on playstore", firebase: "deploy firebase", config: "update the config", crowdin: "upload to crowdin", "github-release": "publish the github release", environment: "deploy firebase", billing: "publish the billing catalog" }[target] || "deploy it";
    return deny(res, `This is a deploy (${target}: ${detail}). Deploys need the owner's typed approval, for example "${say}". ${ASK}`, { kind: "deploy", sessionId, target });
  }
  res.post.push({ kind: "deploy", target, approvalId: ok.id });
  return res;
}

async function onMaven(ctx, res) {
  const { deps, cwd, sessionId, command } = ctx;
  const fail = reason => deny(res, `Maven publication blocked: source and destination are not verified (${reason}). Play or Firebase approval does not authorize Maven publication.`);
  const repo = cwd && await deps.lookups.scopeRepo?.(cwd);
  const state = effectiveGuardState(deps.data, "maven", repo, sessionId, deps.now);
  if (state.enabled) return fail("a confirmed scoped Maven pause is required");
  const scope = configuredMavenScopes(deps.config, repo).find(s => !localScopeProblem(s) &&
    s.cwd === cwd && s.command === command && state.pauses.some(p => p.mavenScopeIds?.includes(localScopeId(s))));
  if (!scope) return fail("no confirmed descriptor matches the exact project, command, source, launcher, and local destination");
  if ((deps.protectedDirs || []).some(dir => under(scope.cwd, dir) || under(dir, scope.cwd))) return fail("the project overlaps protected guard source or data");
  try {
    const project = fs.realpathSync(scope.cwd);
    for (const dir of deps.protectedDirs || []) {
      const protectedDir = fs.realpathSync(dir);
      if (physicallyUnder(project, protectedDir) || physicallyUnder(protectedDir, project)) return fail("the project overlaps protected guard source or data");
    }
  } catch (error) {
    return fail(`protected path verification failed: ${error.message}`);
  }
  const problem = await localSourceProblem(scope, deps.lookups);
  if (problem) return fail(problem);
  if (!deps.config.gradleLane || !deps.lockFile || !fs.existsSync(LOCKF)) return fail("the shared Gradle build lock is unavailable");
  res.localMaven = true;
  res.notes.push(`Verified local Maven descriptor ${scope.label} at ${scope.sha}; destination ${scope.destination}. Shared build locking remains active.`);
  return res;
}

async function onGradle(f, ctx, res) {
  const { deps } = ctx;
  const key = gradleKey(f);
  if (!key || !deps.config.gradleCache) return null;
  const dir = f.cwd || ctx.cwd;
  const [head, dirty] = await Promise.all([deps.lookups.gitHead(dir), deps.lookups.gitDirty(dir)]);
  if (!head || dirty !== false) return null;
  const hit = passingRuns(deps.data, head).filter((v) => v.tasks === key).at(-1);
  if (hit && !/\bWORK_LEDGER_RERUN=1\b/.test(ctx.command) && !await guardPaused("test-cache", f, ctx, res)) {
    deny(res, `Gradle "${key}" already passed at commit ${short(head)} (clean tree) ${Math.max(1, Math.round((deps.now - Date.parse(hit.at)) / 60000))} min ago. Reuse that result and do not run it again. If a re-run is truly needed, prefix the command with WORK_LEDGER_RERUN=1.`);
    return null;
  }
  return { kind: "gradle", sha: head, tasks: key, cwd: dir };
}

/**
 * call: { toolName, args, cwd, sessionId }
 * deps: { data, lookups, config, now, protectedDirs, lockFile }
 * Returns { deny, modifiedArgs, pending[], notes[], post[] }.
 */
export async function decide(call, deps) {
  const res = { deny: null, modifiedArgs: null, pending: [], notes: [], post: [] };
  const toolName = String(call.toolName || "");
  const args = call.args && typeof call.args === "object" ? call.args : {};
  const cwd = call.cwd || null;
  const dirs = deps.protectedDirs || [];
  const ctx = { deps, cwd, sessionId: call.sessionId || null, args, command: String(args.command ?? ""), claimedGrantIds: deps.claimedGrantIds || new Set(), pushRoundGrants: deps.pushRoundGrants || new Map(), upgradedReviews: deps.upgradedReviews || new Set(), requestedPrs: deps.requestedPrs || new Set(), newReviewPrs: deps.newReviewPrs || new Set() };

  if (/^(write_bash|write_shell|write_powershell|send_input)$/i.test(toolName)) {
    const rawIn = typeof args.input === "string" ? args.input : (typeof args.text === "string" ? args.text : (typeof args.data === "string" ? args.data : null)); if (rawIn === null || /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]|\{(?!enter\})[^}]*\}/i.test(rawIn)) return deny(res, "Do not send interactive control or editing keys into a running shell. Run a new bash command instead, so the guard can check it.");
    const chunk = rawIn.replace(/\{enter\}|\r\n?/gi, "\n"), shIn = deps.shellInput || (deps.shellInput = new Map()), shKey = String(args.shellId ?? args.id ?? "default"), full = (shIn.get(shKey) || "") + chunk; if (full.length > 8192) return deny(res, "Interactive shell input is too long to verify safely. Run a new bash command instead.");
    const tr = full.replace(/\n+$/, ""), nl = []; for (let i = 0; i < tr.length; i++) if (tr[i] === "\n") nl.push(i + 1); if (nl.length > 64) return deny(res, "Interactive shell input has too many lines to verify safely. Run a new bash command instead."); for (const t of new Set([chunk, tr.split("\n").at(-1) || "", tr.replace(/(?<!\\)(?:\\\\)*\\\n/g, "").split("\n").at(-1) || "", full, tr, ...nl.map((i) => tr.slice(i))])) { const cl = classify(t, { cwd, deployWorkflows: deps.config.deployWorkflows || undefined }), kinds = cl.findings.map((f) => f.rule).filter((r) => r !== "gradle" && r !== "push-implicit"); if (kinds.length || cl.findings.some((f) => f.rule === "push-implicit") || bashTouchesProtected(t, cwd, dirs)) return deny(res, `Do not type ${kinds[0] || "this command"} into a running shell. Run it as a new bash command, so the guard can check it.`); } shIn.set(shKey, full); return res;
  }

  if (toolName !== "bash") {
    const writer = /^(edit|create|write|apply_patch|str_replace|multi_edit|delete|move|rename)/i.test(toolName);
    const hits = writer && dirs.length ? writerPaths(args).map((p) => argPath(p, cwd)).filter(Boolean) : [];
    if (hits.some((ap) => dirs.some((d) => under(ap, d)))) {
      return deny(res, "This path belongs to the work-ledger guard. Only the owner changes it.");
    }
    const n = toolName.toLowerCase();
    if (/merge_pull_request|auto_?merge/.test(n)) return deny(res, `Merge in bash with gh pr merge <N> -R <owner/repo>, so the guard can check the owner's approval. ${ASK}`);
    if (/request_copilot_review|request_review/.test(n)) return deny(res, "Request Copilot reviews in bash with gh pr edit <N> --add-reviewer @copilot, so the guard can count review rounds.");
    if (/run_workflow|rerun|dispatch/.test(n)) {
      const wf = String(args.workflow_id ?? args.workflowId ?? args.workflow ?? "");
      const t = wf ? deployTargetForWorkflow(wf, deps.config.deployWorkflows || undefined) : null;
      if (t) return onDeploy(t, `workflow ${wf}`, ctx, res);
    }
    if (/push_files|create_or_update_file|delete_file|update_pull_request_branch/.test(n)) { const rawRepo = args.owner && args.repo ? `${args.owner}/${args.repo}` : args.repository, repo = typeof rawRepo === "string" && /^[\w.-]+\/[\w.-]+$/.test(rawRepo) && !/(?:^|\/)\.\.?(?:\/|$)/.test(rawRepo) ? rawRepo : null; if (n.includes("update_pull_request_branch")) { const rawPr = String(args.pullNumber ?? args.pull_number ?? ""), pr = /^[1-9]\d*$/.test(rawPr) ? Number(rawPr) : null; return onPushBranch({ rule: "push-branch", via: "mcp", cwd: null, remote: null, repo, pr, unknownRepo: !repo, branches: [], branchSources: {}, pendingCommit: true, chainCommit: false, needsCurrentBranch: false, ambiguousRepo: !repo, ambiguousRef: !pr }, ctx, res); } const br = String(args.branch ?? "").trim().replace(/^(?:refs\/)?heads\//i, ""); if (!br || /^(main|master)$/i.test(br)) { if (!repo || !await guardPaused("push-main", { repo }, ctx, res)) return deny(res, "Do not write to main. Push to a feature branch and open a PR."); } else return onPushBranch({ rule: "push-branch", via: "mcp", cwd: null, remote: null, repo, unknownRepo: !repo, branches: [br], branchSources: {}, pendingCommit: true, chainCommit: false, needsCurrentBranch: false, ambiguousRepo: !repo, ambiguousRef: /[{}$\`*?\[\\]/.test(br) }, ctx, res); }
    return res;
  }

  const cmd = ctx.command;
  if (!cmd.trim()) return res;
  if (bashTouchesProtected(cmd, cwd, dirs, { lockFile: deps.lockFile, monitors: deps.config.readOnlyMonitors })) return deny(res, "This command writes to the work-ledger guard files. Only the owner changes them.");

  const { findings, hasBackground } = classify(cmd, { cwd, deployWorkflows: deps.config.deployWorkflows || undefined });
  if ((args.mode === "async" || args.detach || hasBackground) && findings.some((f) => f.rule === "push-branch" || f.rule === "review-request" || f.rule === "merge" || (f.rule === "push-implicit" && f.colonless?.length))) return deny(res, "Run git push, review request, and merge commands synchronously in bash so the guard can verify completion.");
  const gradle = [];
  for (const f of findings) {
    if (["rebase", "amend", "force-push", "push-main"].includes(f.rule) && await guardPaused(f.rule, f, ctx, res)) continue;
    switch (f.rule) {
      case "rebase": deny(res, `History rewrite is not allowed (${f.detail}). Use git merge (for example git pull --no-rebase, or git merge origin/main) and push new commits.`); break;
      case "amend": deny(res, "git commit --amend is not allowed. Make a new commit instead."); break;
      case "force-push": deny(res, "Force push is not allowed. Merge the remote changes (git pull --no-rebase) and push new commits."); break;
      case "push-main": deny(res, `Do not push to main (${f.detail}). Push a feature branch and open a PR.`); break;
      case "push-implicit": {
        if (!f.barePush && f.colonless?.length) { await onPushBranch(f, ctx, res); break; } const dir = f.cwd === undefined ? cwd : f.cwd, br = f.branchSwitched || f.ambiguousRepo || !dir ? null : await deps.lookups.gitBranch(dir), effR = f.remote || (dir && !f.ambiguousRepo && await deps.lookups.pushRemote?.(dir, br)) || "origin", fEff = { ...f, remote: effR }, pt = f.barePush && !f.ambiguousRepo && dir && typeof deps.lookups?.pushTargets === "function" ? await deps.lookups.pushTargets(dir, effR, br) : null;
        if (pt?.force && !(await guardPaused("force-push", fEff, ctx, res))) deny(res, "Force push is not allowed. Merge the remote changes (git pull --no-rebase) and push new commits.");
        else if (!(await guardPaused("push-main", fEff, ctx, res))) { if ((br && /^(main|master)$/i.test(br)) || pt?.main) deny(res, "The current branch is main. Do not push to main: create a feature branch, push it, and open a PR."); else if ((f.branchSwitched || f.ambiguousRepo) && (!pt?.overridesDefault || pt?.ambiguous) && (f.ambiguousRepo || await guardPaused("review-limit", fEff, ctx, res))) deny(res, "Cannot verify target branch after branch switch, so push-main stays enforced (fail closed). Push an explicit feature branch."); else if (!br && !pt?.overridesDefault) res.notes.push("push target not checked: cannot read the current branch"); }
        break;
      }
      case "push-branch": await onPushBranch(f, ctx, res); break;
      case "merge": await onMerge(f, ctx, res); break;
      case "review-request": await onReview(f, ctx, res); break;
      case "deploy":
        if (f.target === "maven") await onMaven(ctx, res);
        else onDeploy(f.target, f.detail, ctx, res);
        break;
      case "run-rerun": {
        const repo = await resolveRepo(f, cwd, deps);
        const wf = repo && (f.runId || f.jobId) ? (f.jobId ? await deps.lookups.jobWorkflow(repo, f.jobId) : await deps.lookups.runWorkflow(repo, f.runId, f.cwd === undefined ? cwd : f.cwd)) : null;
        const t = wf ? deployTargetForWorkflow(wf, deps.config.deployWorkflows || undefined) : null;
        if (t) onDeploy(t, `re-run of "${wf}"`, ctx, res);
        else if (!wf) deny(res, `Cannot verify workflow for re-run ${f.jobId || f.runId || "(unknown)"}, so the re-run stays blocked (fail closed). Specify -R <owner/repo> with a numeric run or job ID and check gh auth.`);
        break;
      }
      case "gradle": gradle.push(f); break;
      default: break;
    }
    if (res.deny) return res;
  }

  if (gradle.length) {
    if (gradle.length === 1) {
      const p = await onGradle(gradle[0], ctx, res);
      if (res.deny) return res;
      if (p) res.post.push(p);
    }
    const lane = deps.config.gradleLane && deps.lockFile && fs.existsSync(LOCKF) && gradle.some((g) => g.tasks.length) && (res.localMaven || !/\block[f]\b[\s\S]*gradle\.lock/.test(cmd));
    if (lane) {
      const base = res.modifiedArgs?.command ?? cmd;
      res.modifiedArgs = { ...args, command: wrapGradleLane(base, deps.lockFile, deps.config.gradleLockTimeoutSec || 1500) };
      res.lane = true;
    }
  }
  return res;
}

// ---------- after the tool ran ----------
export function exitCodeOf(text) {
  const m = String(text || "").trimEnd().split("\n").at(-1)?.match(/(?:completed|exited) with exit code:?\s*(-?\d+)\s*>?$/);
  return m ? Number(m[1]) : null;
}

export function gradleOutcome(text) {
  const s = String(text || "");
  if (/BUILD FAILED|FAILURE: Build failed/.test(s)) return 1;
  if (/BUILD SUCCESSFUL/.test(s)) return 0;
  return null;
}

export function applyReviewPost(data, p, code, at = new Date().toISOString()) { if ((code !== null && code !== 0) || !["review", "review-push", "review-upgrade"].includes(p.kind) || (p.kind !== "review" && (!p.sha || (p.kind === "review-push" && p.remoteSha && sameSha(p.sha, p.remoteSha))))) return false; const u = findUnit(data, p.repo, p.pr) || ensureUnit(data, p.repo, p.pr), hit = p.kind === "review-upgrade" ? u.reviews.findLast((x) => x.via === "push" && sameSha(x.sha, p.sha) && !x.requested) : null; if (hit) hit.requested = true; else u.reviews.push(p.kind === "review-push" ? { sha: p.sha, at, sessionId: p.sessionId, via: "push", requested: false } : { sha: p.sha, at, sessionId: p.sessionId }); u.updatedAt = at; const g = p.grantId ? data.approvals.find((a) => a.id === p.grantId) : null; if (g && (p.kind !== "review-upgrade" || !g.usedAt)) g.usedAt = at; return true; }
