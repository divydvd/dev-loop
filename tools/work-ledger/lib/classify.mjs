import os from "node:os";
import path from "node:path";
import { splitCommands, unwrap, basename } from "./shell.mjs";

const COPILOT_RE = /copilot/i;
const DEPLOY_WORD_RE = /deploy|release|publish|upload|rollout|promote/i;
const parentPath = (arg) => typeof arg === "string" && arg.split(/[\\/]/).includes("..");

export const DEFAULT_DEPLOY_WORKFLOWS = {
  "firebase-deploy.yml": "firebase",
  "release-play-internal.yml": "play",
  "crowdin-upload.yml": "crowdin",
  "firebase-production-approve.yml": "firebase",
  "billing-catalog-publish.yml": "billing",
  "billing-catalog-production-approve.yml": "billing",
  "deploy firebase backend": "firebase",
  "release to play console (internal testing)": "play",
  "crowdin upload sources": "crowdin",
  "approve firebase production deployment": "firebase",
  "publish trusted billing catalog": "billing",
  "approve billing catalog production publication": "billing",
};

export function resolveCd(cwd, arg) {
  if (arg === undefined || arg === "") return os.homedir();
  // The splitter removes quoting, so tilde expansion cannot be verified.
  if (/[$`…*?]/.test(arg) || arg === "-" || arg.startsWith("~")) return null;
  if (path.isAbsolute(arg)) return path.resolve(arg);
  return cwd ? path.resolve(cwd, arg) : null;
}

export function normRepo(r) {
  if (!r || typeof r !== "string") return null;
  let s = r.trim().replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "").replace(/\/$/, "");
  const parts = s.split("/").filter(Boolean);
  if (parts.length >= 3) s = parts.slice(-2).join("/");
  return /^[\w.-]+\/[\w.-]+$/.test(s) ? s : null;
}

export function parsePrRef(ref) {
  if (ref === null || ref === undefined) return { current: true };
  const s = String(ref);
  if (/^#?\d+$/.test(s)) return { pr: Number(s.replace("#", "")) };
  const u = s.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/);
  if (u) return { repo: `${u[1]}/${u[2]}`, pr: Number(u[3]) };
  if (/[$\`…*?\[\\]|:\/\//.test(s) || s.startsWith("-")) return { unknown: true };
  return { branch: s };
}

export function deployTargetForWorkflow(wf, map = DEFAULT_DEPLOY_WORKFLOWS) {
  if (!wf) return null;
  const s = String(wf).trim();
  if (/^\d+$/.test(s)) return "unknown-workflow";
  const lower = s.toLowerCase();
  const file = basename(lower);
  for (const [k, v] of Object.entries(map)) {
    const kl = k.toLowerCase();
    if (kl === lower || kl === file || kl.replace(/\.ya?ml$/, "") === file.replace(/\.ya?ml$/, "")) return v;
  }
  return DEPLOY_WORD_RE.test(s) ? "other" : null;
}

function splitOnce(a) {
  const i = a.indexOf("=");
  return i < 0 ? [a, ""] : [a.slice(0, i), a.slice(i + 1)];
}

function gitFindings(argv, ctx, out) {
  let i = 1;
  let cwd = ctx.cwd;
  let unknownRepo = Boolean(ctx.unknownRepo);
  while (i < argv.length && argv[i].startsWith("-")) {
    const a = argv[i];
    if (isDyn(a)) { const b = { cwd: null, raw: ctx.raw, unknownRepo: true, ...(ctx.andChain ? { andChain: ctx.andChain } : {}), masked: Boolean(ctx.masked) }; out.push({ rule: "rebase", ...b, detail: "unverified git option" }, { rule: "force-push", ...b, detail: "unverified git option" }, { rule: "push-main", ...b, detail: "unverified git option" }, { rule: "push-branch", ...b, ambiguousRepo: true, ambiguousRef: true, detail: "unverified git option" }); return; }
    if (a === "-C") {
      if (argv[i + 1] !== "") cwd = resolveCd(cwd, argv[i + 1]);
      unknownRepo ||= parentPath(argv[i + 1]);
      i += 2; continue;
    }
    if (a.startsWith("-C")) {
      cwd = resolveCd(cwd, a.slice(2)); unknownRepo ||= parentPath(a.slice(2));
      i++; continue;
    }
    if (a === "--attr-source") { i += 2; continue; } if (a === "--exec-path") return;
    if (/^(-c|--git-dir|--work-tree|--namespace|--config-env)(=|$)|^--exec-path=/.test(a) || /^-c./.test(a)) {
      unknownRepo = true; i += a.includes("=") || /^-c./.test(a) ? 1 : 2; continue;
    }
    i++;
  }
  const sub = argv[i];
  const args = argv.slice(i + 1);
  const base = { cwd, raw: ctx.raw, unknownRepo, ...(ctx.andChain ? { andChain: ctx.andChain } : {}), masked: Boolean(ctx.masked) }; if (sub && isDyn(sub)) { out.push({ rule: "rebase", ...base, detail: "unverified git subcommand" }, { rule: "force-push", ...base, detail: "unverified git subcommand" }, { rule: "push-main", ...base, detail: "unverified git subcommand" }, { rule: "push-branch", ...base, unknownRepo: true, ambiguousRepo: true, ambiguousRef: true, detail: "unverified git subcommand" }); return; } if (sub === "push") return pushFindings(args, base, out, ctx);
  if (sub === "switch" || sub === "checkout") { const dd = args.indexOf("--"); if (!(sub === "checkout" && dd >= 0 && !args.slice(0, dd).some((a) => /^-(b|B|-orphan|-detach|d)$/.test(a))) && !args.some((a) => a === "-h" || a === "--help")) { ctx.onBranchSwitch?.(); ctx.onRefMove?.(); } return; } if (sub === "reset") { if ((args.includes("--") ? args.slice(0, args.indexOf("--")) : args).some((a) => /^--(hard|soft|keep|merge)$/.test(a) || (!a.startsWith("-") && a !== "HEAD" && a !== "@"))) ctx.onRefMove?.(); return; } if (sub === "branch") { if (args.some((a) => /^-(m|M|-move)$/.test(a))) { ctx.onBranchSwitch?.(); ctx.onRefMove?.(); } else if (args.some((a) => /^-(f|-force|c|C|-copy|d|D|-delete)$/.test(a)) || args.filter((a) => !a.startsWith("-")).length >= 2) ctx.onRefMove?.(); return; }
  if (sub === "rebase") {
    if (!args.some((a) => a === "--abort" || a === "--quit" || a === "--show-current-patch")) out.push({ rule: "rebase", ...base, detail: "git rebase" });
    return;
  }
  if (sub === "pull") {
    let rebase = false;
    for (const a of args) {
      if (a === "--rebase" || a === "-r" || /^--rebase=(true|merges|interactive|i|m|preserve|p)$/.test(a)) rebase = true;
      else if (a === "--no-rebase" || a === "--rebase=false" || a === "--ff-only") rebase = false;
    }
    if (rebase) out.push({ rule: "rebase", ...base, detail: "git pull --rebase" });
    ctx.onCommit?.(); return;
  }
  if (/^(config|remote|init|clone)$/.test(sub)) { const r = args.filter((a) => a !== "-v" && a !== "--verbose"); if (!((sub === "remote" && (!r.length || r[0] === "get-url" || r[0] === "show")) || (sub === "config" && (args[0] === "list" || args[0] === "get" || (args.some((a) => /^(-l|--list|--get(?:-(?:all|regexp|urlmatch))?)$/.test(a)) && !args.some((a) => /^(-e|--edit|--add|--replace-all|--unset(?:-all)?|--(?:rename|remove)-section)$/.test(a))))))) ctx.onRepoMutate?.(); return; }
  if (sub === "commit" || sub === "cherry-pick" || sub === "merge" || sub === "revert" || sub === "am") {
    const noMut = args.some((a) => /^--(dry-run|no-commit|abort|quit|status|short|porcelain|branch|help)$|^-[nh]$/.test(a) && !(a === "-n" && (sub === "commit" || sub === "merge" || sub === "am"))); if (!noMut) { ctx.onCommit?.(); if (sub !== "merge") ctx.onChainCommit?.(); } if (sub === "commit" && args.some((a) => a === "--amend" || /^--fixup=(amend|reword):/.test(a))) out.push({ rule: "amend", ...base, detail: "git commit --amend" }); return;
  }
  if (sub === "filter-branch" || sub === "filter-repo") out.push({ rule: "rebase", ...base, detail: `history rewrite (git ${sub})` });
}

const PUSH_OPTS = ["verbose", "quiet", "repo", "all", "branches", "mirror", "delete", "tags", "dry-run", "porcelain", "force", "force-with-lease", "force-if-includes", "recurse-submodules", "thin", "receive-pack", "exec", "upload-pack", "set-upstream", "progress", "prune", "verify", "follow-tags", "signed", "atomic", "push-option", "ipv4", "ipv6"], PUSH_VAL_OPTS = new Set(["repo", "receive-pack", "exec", "upload-pack", "push-option", "recurse-submodules"]), SAFE_REV_RAW = /\$\(\s*git\s+rev-parse(?:\s+--verify)?\s+(?:HEAD|@)\s*\)/g, colonIdx = (s) => { let h = -1; for (let i = 0; i < s.length; i++) { if (s[i] === "$" && s[i + 1] === "(") i = closeP(s, i + 2); else if (s[i] === "$" && s[i + 1] === "{") i = closeP(s, i + 2, "{", "}"); else if (s[i] === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; } else if (s[i] === ":") h = i; } return h; }, globMain = (b) => { if (!/[*?\[]/.test(b)) return false; try { const re = new RegExp("^" + b.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!([^\]]*)\]/g, "[^$1]") + "$", "i"); return ["main", "master", "heads/main", "heads/master", "refs/heads/main", "refs/heads/master"].some((m) => re.test(m)); } catch { return true; } };
function pushFindings(args, base, out, ctx) {
  let fOpt = false, fLease = false, fInc = false, rForce = false, allOpt = false, mirOpt = false, del = false, onlyTags = false, dry = false, hasRepoFlag = false, unknownOpt = false, expForce = false, expMain = false, dd = false; const pos = [], rawStr = String(base.raw || "").replace(SAFE_REV_RAW, ""), rawDyn = hasUnqDyn(rawStr), rawSafeRev = !/[$\`]/.test(rawStr) && !rawDyn;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]; if (a === "--" || a === "--end-of-options") { dd = true; pos.push(...args.slice(k + 1)); break; }
    if (a.startsWith("-") && !/^-o.+/.test(a) && (/[$\`]/.test(splitOnce(a)[0]) || (rawDyn && isDyn(splitOnce(a)[0], true)))) { dry = del = onlyTags = false; unknownOpt = expForce = expMain = true; continue; }
    if (a.startsWith("--")) {
      const [name] = splitOnce(a), neg = name.startsWith("--no-"), stem = name.slice(neg ? 5 : 2), ms = PUSH_OPTS.includes(stem) ? [stem] : (stem ? PUSH_OPTS.filter((o) => o.startsWith(stem)) : []), opt = ms.length === 1 ? ms[0] : null;
      if (!opt) { unknownOpt = true; if (neg) dry = del = onlyTags = false; continue; }
      if (opt === "repo") hasRepoFlag = !neg; else if (opt === "force") fOpt = !neg; else if (opt === "force-with-lease") fLease = !neg; else if (opt === "force-if-includes") fInc = !neg; else if (opt === "all" || opt === "branches") allOpt = !neg; else if (opt === "mirror") mirOpt = !neg; else if (opt === "delete") del = !neg; else if (opt === "tags") onlyTags = !neg; else if (opt === "dry-run") dry = !neg;
      if (!neg && !a.includes("=") && PUSH_VAL_OPTS.has(opt)) k++; continue;
    }
    if (a.startsWith("-") && a.length > 1) { for (let j = 1; j < a.length; j++) { const ch = a[j]; if (ch === "o") { if (j === a.length - 1) k++; break; } if (ch === "f") fOpt = true; else if (ch === "d") del = true; else if (ch === "n") dry = true; } continue; }
    pos.push(a);
  }
  const dynPosOpt = !dd && pos.some((x) => /^[$\`*?\[]/.test(x) && colonIdx(x) < 0); if (dynPosOpt) { dry = del = onlyTags = false; expForce = expMain = true; }
  if (dry && !unknownOpt && !rawDyn) return; if (rawDyn) unknownOpt = expForce = expMain = true; if (pos[0] && isDyn(pos[0], rawDyn)) expForce = expMain = true;
  const all = allOpt || mirOpt, refs = pos.slice(1), branches = [], colonBranches = [], branchSources = {}, colonless = onlyTags && !del && !all ? ["refs/tags/*"] : [], barePush = refs.length === 0 && !all && !onlyTags && !del;
  let ambiguousRepo = Boolean(base.unknownRepo || hasRepoFlag || unknownOpt || (pos[0] && (isDyn(pos[0], rawDyn) || pos[0].startsWith("-")))), implicit = refs.length === 0 && !all && !onlyTags, ambiguousRef = all || unknownOpt || dynPosOpt, needsCurrentBranch = refs.length === 0 && !onlyTags && !del, colonNeedsCur = false;
  base = { ...base, remote: pos[0] || null, unknownRepo: base.unknownRepo || !pos[0] || hasRepoFlag || unknownOpt };
  for (const r of refs) {
    if (r.startsWith("+")) rForce = true;
    const spec = r.replace(/^\+/, ""), idx = colonIdx(spec), src = idx >= 0 ? spec.slice(0, idx) : spec, dst = idx >= 0 ? spec.slice(idx + 1) : spec, dstBr = dst.replace(/^(?:refs\/)?heads\//, ""), safeRev = rawSafeRev && /^\$\(…\):[\w./-]+$/.test(spec);
    if (!safeRev && (/[$\`]/.test(r) || (rawDyn && hasBrace(r)))) { if (idx < 0 || /[$\`]/.test(src) || (rawDyn && hasBrace(src))) expForce = true; if (/[$\`]/.test(dst) || (rawDyn && hasBrace(dst))) expMain = true; }
    if (spec === ":") { out.push({ rule: "push-main", ...base, detail: "matching refspec ':' also pushes main" }); ambiguousRepo = ambiguousRef = needsCurrentBranch = implicit = true; continue; }
    if (/^(?:(?:refs\/)?heads\/)?(main|master)$/i.test(dst) || (!dst.startsWith("refs/tags/") && globMain(dst))) out.push({ rule: "push-main", ...base, detail: del ? `delete ${dst}` : `push to ${dst}` });
    else if (dst === "HEAD" || dst === "@") implicit = true;
    if (!del && src !== "" && idx < 0 && !r.startsWith("+")) colonless.push(spec);
    if (!del && src !== "" && !dst.startsWith("refs/tags/")) {
      if (isDyn(dst, rawDyn) || dst.startsWith("-") || dstBr.startsWith("-")) ambiguousRef = true;
      else if (dstBr === "HEAD" || dstBr === "@" || dstBr === "") { needsCurrentBranch = true; if (idx >= 0 || r.startsWith("+")) colonNeedsCur = true; if (src) branchSources.HEAD = src; }
      else { if (!branches.includes(dstBr)) branches.push(dstBr); if ((idx >= 0 || r.startsWith("+")) && !colonBranches.includes(dstBr)) colonBranches.push(dstBr); branchSources[dstBr] = safeRev ? "HEAD" : (src || "HEAD"); }
    }
  }
  if (fOpt || fLease || fInc || rForce) out.push({ rule: "force-push", ...base, detail: "force push" }); if (all) out.push({ rule: "push-main", ...base, detail: "--all/--mirror also pushes main" });
  if (ctx?.branchSwitched && needsCurrentBranch) ambiguousRef = true; const tagCl = !del && !branches.length && !needsCurrentBranch && !ambiguousRef && colonless.length > 0; if (implicit || tagCl) out.push({ rule: "push-implicit", ...base, remote: pos[0] || null, branchSwitched: Boolean(ctx?.branchSwitched), barePush, ambiguousRepo, ...(tagCl ? { colonless, pendingCommit: Boolean(ctx?.pendingCommit), refMoved: Boolean(ctx?.refMoved) } : {}) });
  if (!del && (branches.length > 0 || needsCurrentBranch || ambiguousRef)) out.push({ rule: "push-branch", ...base, remote: pos[0] || null, branches, colonBranches, colonNeedsCur, branchSources, colonless, pendingCommit: Boolean(ctx?.pendingCommit), chainCommit: Boolean(ctx?.chainCommit), refMoved: Boolean(ctx?.refMoved), branchSwitched: Boolean(ctx?.branchSwitched), needsCurrentBranch, ambiguousRepo, ambiguousRef, barePush });
  if (expForce && !(fOpt || fLease || fInc || rForce)) out.push({ rule: "force-push", ...base, detail: "unverified shell expansion in git push" }); if (expMain) out.push({ rule: "push-main", ...base, detail: "unverified shell expansion in git push" });
}

const PR_EDIT_VALUE = new Set(["--add-reviewer", "--remove-reviewer", "--add-label", "--remove-label", "--add-assignee", "--remove-assignee", "--add-project", "--remove-project", "--attach", "-t", "--title", "-b", "--body", "-F", "--body-file", "-B", "--base", "-m", "--milestone"]);
const PR_MERGE_VALUE = new Set(["-t", "--subject", "-b", "--body", "-F", "--body-file", "-A", "--author-email", "--match-head-commit"]);

function ghFindings(argv, ctx, out, opts) {
  let repo = null, hasR = false, dynOpt = false, dynPr = false, posCnt = 0, dynPos = false, hasEditOpt = false; const rest = [], unqDyn = hasUnqDyn(String(ctx.raw || ""));
  for (let k = 1; k < argv.length; k++) {
    const a = argv[k];
    if (a === "--") { rest.push(...argv.slice(k)); break; }
    const values = rest[0] === "pr" && (rest[1] === "edit" ? PR_EDIT_VALUE : rest[1] === "merge" ? PR_MERGE_VALUE : null);
    if (values && values.has(a)) {
      const vNext = String(argv[k + 1] ?? ""); hasEditOpt = true; if (a === "--add-reviewer" || a === "--match-head-commit" ? isDyn(vNext, unqDyn) : (unqDyn && /[$\`]/.test(vNext))) dynPr = true;
      rest.push(a);
      if (k + 1 < argv.length) rest.push(argv[++k]);
      continue;
    }
    if (a === "-R" || a === "--repo") { hasR = true; repo = argv[++k] ?? ""; continue; }
    if (a.startsWith("--repo=")) { hasR = true; repo = a.slice(7); continue; }
    if (rest[0] !== "api" && !a.startsWith("--") && a.startsWith("-") && a.length > 1 && a !== "-") { if (/[$\`]/.test(a) || (unqDyn && isDyn(a, true))) { if (values) { hasEditOpt = true; dynPr = true; } else dynOpt = true; } const sVal = rest[0] === "pr" ? (rest[1] === "edit" ? "tbFBmR" : rest[1] === "merge" ? "tbFAR" : "R") : rest[0] === "workflow" && rest[1] === "run" ? "FfrR" : "R"; for (let p = 1; p < a.length; p++) { const ch = a[p]; if (sVal.includes(ch)) { const tl = a[p + 1] === "=" && ch === "R" ? a.slice(p + 2) : a.slice(p + 1), val = tl || (k + 1 < argv.length ? argv[++k] : ""); if (ch === "R") { hasR = true; repo = val; } else { hasEditOpt ||= Boolean(values); if (unqDyn && /[$\`]/.test(val)) dynPr = true; rest.push("-" + ch, val); } break; } hasEditOpt ||= Boolean(values); rest.push("-" + ch); } continue; }
    if (values) { if (a.startsWith("--") && a.includes("=")) { hasEditOpt = true; const [nm, v] = splitOnce(a); if (/[$\`]/.test(nm) || (unqDyn && isDyn(nm, true)) || (nm === "--add-reviewer" || nm === "--match-head-commit" ? isDyn(v, unqDyn) : (!values.has(nm) ? (/[$\`]/.test(a) || (unqDyn && isDyn(a, true))) : (unqDyn && /[$\`]/.test(v))))) dynPr = true; } else if (a.startsWith("-")) { hasEditOpt = true; if (/[$\`]/.test(a) || (unqDyn && isDyn(a, true))) dynPr = true; } else { posCnt++; if (isDyn(a, unqDyn)) dynPos = true; } } else if (a.startsWith("-") && (/[$\`]/.test(a) || (unqDyn && isDyn(a, true)))) dynOpt = true;
    rest.push(a);
  }
  if ((posCnt > 1 && dynPos) || (dynPos && unqDyn) || (rest[0] === "pr" && rest[1] === "edit" && posCnt === 1 && dynPos && !hasEditOpt)) dynPr = true;
  const base = { cwd: ctx.cwd, raw: ctx.raw, repo: normRepo(repo), envRepo: Boolean(ctx.ghRepo || ctx.unknownRepo), unknownRepo: Boolean(ctx.ghHost || dynOpt || (hasR && (!repo || !/^(?:[\w.-]+\/[\w.-]+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?)$/.test(repo)))), ...(ctx.andChain ? { andChain: ctx.andChain } : {}), masked: Boolean(ctx.masked) };
  const [group, sub, ...args] = rest;
  if ((group && isDyn(group, unqDyn)) || (group === "pr" && sub && isDyn(sub, unqDyn)) || (dynOpt && (!group || group === "pr"))) { out.push({ rule: "merge", via: "gh-pr-merge", ...base, unknownRepo: true, unknownRef: true }, { rule: "review-request", via: "gh-pr-edit", ...base, unknownRepo: true, unknownRef: true }); return; } if (dynPr && group === "pr" && (sub === "merge" || sub === "edit")) { out.push(sub === "merge" ? { rule: "merge", via: "gh-pr-merge", ...base, unknownRef: true, admin: true } : { rule: "review-request", via: "gh-pr-edit", ...base, unknownRef: true }); return; } if (group === "api") { const na = prepGhApi([sub, ...args].filter((x) => x !== undefined), base, ctx, out); if (na) ghApi(na, base, ctx, out, opts); return; }
  if (group === "pr" && sub === "merge") {
    let prRef = null, matchHead = null;
    const flags = {};
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === "--") { if (prRef === null && args[k + 1] !== undefined) prRef = args[k + 1]; break; }
      if (a.startsWith("--") && a.includes("=")) { const [nm, v] = splitOnce(a); if (nm === "--match-head-commit") matchHead = v; flags[nm] = nm === "--disable-auto" ? /^(?:1|t|true)$/i.test(v) : !/^(?:0|f|false)$/i.test(v); continue; }
      if (PR_MERGE_VALUE.has(a)) { if (a === "--match-head-commit") matchHead = args[k + 1] ?? null; k++; continue; }
      if (a.startsWith("-")) { flags[a] = true; continue; }
      if (prRef === null) prRef = a;
    }
    if (flags["--disable-auto"]) return;
    const ref = parsePrRef(prRef);
    out.push({ rule: "merge", via: "gh-pr-merge", ...base, repo: ref.repo || base.repo, pr: ref.pr ?? null, branch: ref.branch ?? null, current: !!ref.current, unknownRef: !!ref.unknown, matchHead, auto: !!flags["--auto"], admin: !!flags["--admin"] });
    return;
  }
  if (group === "pr" && sub === "edit") {
    let prRef = null;
    const reviewers = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === "--") { if (prRef === null && args[k + 1] !== undefined) prRef = args[k + 1]; break; }
      if (a.startsWith("--") && a.includes("=")) { const [nm, v] = splitOnce(a); if (nm === "--add-reviewer") reviewers.push(...v.split(",")); continue; }
      if (PR_EDIT_VALUE.has(a)) { if (a === "--add-reviewer") reviewers.push(...String(args[k + 1] ?? "").split(",")); k++; continue; }
      if (a.startsWith("-")) continue;
      if (prRef === null) prRef = a;
    }
    if (reviewers.some((r) => COPILOT_RE.test(r))) {
      const ref = parsePrRef(prRef);
      out.push({ rule: "review-request", via: "gh-pr-edit", ...base, repo: ref.repo || base.repo, pr: ref.pr ?? null, branch: ref.branch ?? null, current: !!ref.current, unknownRef: !!ref.unknown });
    }
    return;
  }
  if (group === "api") return ghApi([sub, ...args].filter((x) => x !== undefined), base, ctx, out, opts);
  if (group === "workflow" && sub === "run") {
    let wf = null;
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (["-f", "-F", "--field", "--raw-field", "-r", "--ref"].includes(a)) { k++; continue; }
      if (a.startsWith("-")) continue;
      wf = a; break;
    }
    const target = deployTargetForWorkflow(wf, opts.deployWorkflows);
    if (target) out.push({ rule: "deploy", target, ...base, detail: `gh workflow run ${wf}` });
    return;
  }
  if (group === "run" && sub === "rerun") {
    const id = args.find((a) => /^\d+$/.test(a));
    if (id) out.push({ rule: "run-rerun", ...base, runId: id });
    return;
  }
  if ((group === "variable" || group === "secret") && ["set", "delete", "remove"].includes(sub)) {
    out.push({ rule: "deploy", target: "config", ...base, detail: `gh ${group} ${sub}` });
    return;
  }
  if (group === "release" && ["create", "edit", "delete", "upload", "delete-asset"].includes(sub)) {
    out.push({ rule: "deploy", target: "github-release", ...base, detail: `gh release ${sub}` });
  }
}

function ghApi(args, base, ctx, out, opts) {
  let method = null, endpoint = null, input = false;
  const fields = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "-X" || a === "--method") { method = String(args[k + 1] || "").toUpperCase(); k++; continue; }
    if (/^-X[A-Za-z]+$/.test(a)) { method = a.slice(2).toUpperCase(); continue; }
    if (a.startsWith("--method=")) { method = a.slice(9).toUpperCase(); continue; }
    if (a === "-f" || a === "-F" || a === "--field" || a === "--raw-field") { fields.push(String(args[k + 1] ?? "")); k++; continue; }
    if (/^--(raw-)?field=/.test(a)) { fields.push(splitOnce(a)[1]); continue; }
    if (/^-[fF].+/.test(a)) { fields.push(a.slice(2)); continue; }
    if (a === "--input") { input = true; k++; continue; }
    if (/^--hostname(=|$)/.test(a)) {
      const host = a.includes("=") ? splitOnce(a)[1] : args[++k];
      if (host !== "github.com") base = { ...base, unknownRepo: true };
      continue;
    }
    if (["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "-p", "--preview"].includes(a)) { k++; continue; }
    if (a.startsWith("-")) continue;
    if (endpoint === null) endpoint = a;
  }
  if (!endpoint) return;
  if (!method) method = fields.length || input ? "POST" : "GET";
  const field = (name) => { const f = fields.find((x) => x.startsWith(name + "=")); return f === undefined ? null : f.slice(name.length + 1); };
  if (/^https?:\/\//.test(endpoint) && !endpoint.startsWith("https://api.github.com/")) base = { ...base, unknownRepo: true };
  const ep = endpoint.replace(/^https?:\/\/[^/]+\//, "").replace(/^\//, "").split("?")[0];
  const actionRepo = ep.match(/^repos\/([^/]+)\/([^/]+)\//);
  if (actionRepo) base = { ...base, repo: /[{}]/.test(actionRepo[0]) ? null : `${actionRepo[1]}/${actionRepo[2]}`, unknownRepo: base.unknownRepo || /[{}]/.test(actionRepo[0]) };
  const repoOf = (o, r) => (o.startsWith("{") || r.startsWith("{") ? base.repo : `${o}/${r}`);
  const write = method !== "GET" && method !== "HEAD";
  let m;
  if ((m = ep.match(/^repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/merge$/)) && method === "PUT") {
    out.push({ rule: "merge", via: "gh-api", ...base, repo: repoOf(m[1], m[2]), pr: Number(m[3]), matchHead: field("sha") });
    return;
  }
  if ((m = ep.match(/^repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/requested_reviewers$/)) && method === "POST") {
    const listed = fields.filter((f) => /^(team_)?reviewers(\[\])?=/.test(f)).map((f) => splitOnce(f)[1]);
    const text = listed.join(" ") + " " + (ctx.heredoc || "") + " " + (input ? ctx.full : "");
    if (listed.length && !listed.some((r) => COPILOT_RE.test(r)) && !COPILOT_RE.test(text)) return;
    out.push({ rule: "review-request", via: "gh-api", ...base, repo: repoOf(m[1], m[2]), pr: Number(m[3]) });
    return;
  }
  if ((m = ep.match(/^repos\/([^/]+)\/([^/]+)\/actions\/workflows\/([^/]+)\/dispatches$/)) && method === "POST") {
    const target = deployTargetForWorkflow(decodeURIComponent(m[3]), opts.deployWorkflows);
    if (target) out.push({ rule: "deploy", target, ...base, repo: repoOf(m[1], m[2]), detail: `workflow dispatch ${m[3]}` });
    return;
  }
  if ((m = ep.match(/actions\/runs\/(\d+)\/pending_deployments$/)) && method === "POST") {
    out.push({ rule: "deploy", target: "environment", ...base, detail: "approve pending deployment" });
    return;
  }
  if ((m = ep.match(/^repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)\/(rerun|rerun-failed-jobs)$/)) && method === "POST") {
    out.push({ rule: "run-rerun", ...base, repo: repoOf(m[1], m[2]), runId: m[3] });
    return;
  }
  if ((m = ep.match(/^repos\/([^/]+)\/([^/]+)\/actions\/jobs\/(\d+)\/rerun$/)) && method === "POST") {
    out.push({ rule: "run-rerun", ...base, repo: repoOf(m[1], m[2]), jobId: m[3] });
    return;
  }
  if (/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/(main|master)$/.test(ep) && write) {
    out.push({ rule: "push-main", ...base, detail: "update refs/heads/main through the API" });
    return;
  }
  if (/^repos\/[^/]+\/[^/]+\/contents\//.test(ep) && (method === "PUT" || method === "DELETE")) {
    const br = field("branch");
    if (!br || /^(main|master)$/.test(br)) out.push({ rule: "push-main", ...base, detail: "contents API writes to the default branch" });
    return;
  }
  if (/(^|\/)(variables|secrets)(\/|$)/.test(ep) && write && /^(repos|orgs)\//.test(ep)) {
    out.push({ rule: "deploy", target: "config", ...base, detail: `${method} ${ep}` });
    return;
  }
  if (/^repos\/[^/]+\/[^/]+\/releases(\/|$)/.test(ep) && write) {
    out.push({ rule: "deploy", target: "github-release", ...base, detail: `${method} ${ep}` });
    return;
  }
  if (ep === "graphql") {
    const q = (field("query") || "") + " " + (ctx.heredoc || "") + " " + (input ? ctx.full : "");
    if (/\b(mergePullRequest|enablePullRequestAutoMerge)\b/.test(q)) out.push({ rule: "merge", via: "graphql", ...base, pr: null, unknownRef: true });
    else if (/\brequestReviews\b/.test(q)) out.push({ rule: "review-request", via: "graphql", ...base, pr: null, unknownRef: true });
  }
}

const GRADLE_VALUE = new Set(["--tests", "-I", "--init-script", "-x", "--exclude-task", "-c", "--settings-file", "-g", "--gradle-user-home", "--console", "--max-workers", "--warning-mode", "--priority", "-b", "--build-file"]);

function gradleFindings(argv, ctx, out) {
  const tasks = [];
  const flags = [];
  let projectDir = null;
  for (let k = 1; k < argv.length; k++) {
    const a = argv[k];
    if (a === "-p" || a === "--project-dir") { projectDir = argv[k + 1] ?? ""; k++; continue; }
    if (a.startsWith("--project-dir=")) { projectDir = a.slice(14); continue; }
    if (a.startsWith("-p")) { projectDir = a.slice(2).replace(/^=/, ""); continue; }
    if (GRADLE_VALUE.has(a)) { flags.push(a, String(argv[k + 1] ?? "")); k++; continue; }
    if (a.startsWith("-")) { flags.push(a); continue; }
    tasks.push(a);
  }
  const cwd = projectDir === null ? ctx.cwd : projectDir ? resolveCd(ctx.cwd, projectDir) : null;
  out.push({ rule: "gradle", cwd, raw: ctx.raw, tasks, flags, unknownRepo: parentPath(projectDir) });
  for (const task of tasks) {
    const name = task.slice(task.lastIndexOf(":") + 1);
    let target;
    if (/^appDistributionUpload/i.test(name)) target = "firebase";
    else if (/^(publishToMavenLocal|publish.+PublicationToMavenLocal|publish.+PublicationTo.+Repository|publishAllPublicationsTo.+Repository)$/i.test(name)) target = "maven";
    else if (/^(publish|promote)\w*/i.test(name)) target = "play";
    if (target) out.push({ rule: "deploy", target, cwd, raw: ctx.raw, detail: `Gradle task ${task}` });
  }
}

function firstPositional(argv, from, valueFlags = new Set()) {
  for (let k = from; k < argv.length; k++) {
    const a = argv[k];
    if (valueFlags.has(a)) { k++; continue; }
    if (a.startsWith("-")) continue;
    return { word: a, index: k };
  }
  return null;
}

function otherFindings(w0, argv, ctx, out) {
  const base = { cwd: ctx.cwd, raw: ctx.raw };
  if (w0 === "firebase") {
    const p = firstPositional(argv, 1, new Set(["--project", "-P", "--config", "-c", "--token", "--account"]));
    const cmd = p ? p.word : "";
    if (cmd === "deploy" || /:(set|unset|delete|destroy|distribute|deploy|clone)$/.test(cmd)) out.push({ rule: "deploy", target: "firebase", ...base, detail: `firebase ${cmd}` });
    return;
  }
  if (w0 === "gcloud") {
    if (argv.includes("deploy")) out.push({ rule: "deploy", target: "gcloud", ...base, detail: "gcloud deploy" });
    return;
  }
  if (w0 === "fastlane") {
    const p = firstPositional(argv, 1);
    const lane = p ? p.word : null;
    const safe = new Set(["lanes", "list", "env", "init", "help", "actions", "action", "docs", "search_plugins", "version", "enable_auto_complete"]);
    if (lane && !safe.has(lane)) out.push({ rule: "deploy", target: "play", ...base, detail: `fastlane ${lane}` });
    return;
  }
  if (w0 === "npm" || w0 === "pnpm" || w0 === "yarn") {
    const vf = new Set(["--prefix", "-C", "--dir", "--workspace", "-w", "--cwd", "--filter"]);
    const p = firstPositional(argv, 1, vf);
    if (!p) return;
    let script = null;
    if (p.word === "run" || p.word === "run-script") { const q = firstPositional(argv, p.index + 1, vf); script = q ? q.word : null; }
    else if (p.word === "publish") { out.push({ rule: "deploy", target: "npm", ...base, detail: `${w0} publish` }); return; }
    else if (w0 === "yarn") script = p.word;
    if (script && /^(deploy|release|publish)(:|$)/i.test(script)) out.push({ rule: "deploy", target: "script", ...base, detail: `${w0} run ${script}` });
    return;
  }
  if (w0 === "curl") {
    const joined = argv.join(" ");
    const put = /(^|\s)(-X\s*PUT|--request\s+PUT|-XPUT)(\s|$)/i.test(joined);
    const m = joined.match(/api\.github\.com\/repos\/([\w.-]+)\/([\w.-]+)\/pulls\/(\d+)\/merge/);
    if (m && put) out.push({ rule: "merge", via: "curl", ...base, repo: `${m[1]}/${m[2]}`, pr: Number(m[3]) });
    if (/api\.github\.com\/repos\/[\w.-]+\/[\w.-]+\/actions\/workflows\/[^/\s]+\/dispatches/.test(joined)) out.push({ rule: "deploy", target: "unknown-workflow", ...base, detail: "workflow dispatch through curl" });
  }
}

const prepGhApi = (rawArgs, base, ctx, out) => { const args = [], fields = []; let endpoint = null, input = false, inputFile = null, unkHost = false; for (let k = 0; k < rawArgs.length; k++) { const a = rawArgs[k]; if (a === "--") { if (rawArgs[k + 1] !== undefined) args.push(rawArgs[k + 1]); break; } if (a.startsWith("--input=")) { args.push("--input", splitOnce(a)[1]); continue; } if (!a.startsWith("--") && a.startsWith("-") && a.length > 1 && a !== "-") { for (let p = 1; p < a.length; p++) { const ch = a[p]; if ("FfHqXpt".includes(ch)) { const v = a.slice(p + 1); args.push("-" + ch, v ? (ch === "X" ? v.replace(/^=/, "") : v) : String(rawArgs[++k] ?? "")); break; } args.push("-" + ch); } continue; } args.push(a); } for (let k = 0; k < args.length; k++) { const a = args[k]; if (a === "-X" || a === "--method") { k++; continue; } if (a === "-f" || a === "-F" || a === "--field" || a === "--raw-field") { fields.push(String(args[++k] ?? "")); continue; } if (/^--(raw-)?field=/.test(a)) { fields.push(splitOnce(a)[1]); continue; } if (a === "--input") { input = true; inputFile = args[++k] ?? ""; continue; } if (/^--hostname(=|$)/.test(a)) { const h = a.includes("=") ? splitOnce(a)[1] : args[++k]; if (h !== "github.com") unkHost = true; continue; } if (["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "-p", "--preview"].includes(a)) { k++; continue; } if (!a.startsWith("-") && endpoint === null) endpoint = a; } if (endpoint) { const ep = endpoint.replace(/^https?:\/\/[^/]+\//, "").replace(/^\//, "").split("?")[0], b2 = unkHost || (/^https?:\/\//.test(endpoint) && !endpoint.startsWith("https://api.github.com/")) ? { ...base, unknownRepo: true } : base, qf = fields.find((x) => x.startsWith("query=")), qVal = qf === undefined ? "" : qf.slice(6); if (ep === "graphql" && (/^@(?!-$)/.test(qVal) || (input && !(inputFile === "-" && ctx.heredoc) && !/\b(?:query|mutation)\b/.test(qVal + " " + (ctx.heredoc || ""))))) { out.push({ rule: "merge", via: "graphql", ...b2, pr: null, unknownRef: true }, { rule: "review-request", via: "graphql", ...b2, pr: null, unknownRef: true }); return null; } if (/^repos\/[^/]+\/[^/]+\/pulls\/\d+\/requested_reviewers$/.test(ep) && fields.some((f) => /^(team_)?reviewers(\[\])?=/.test(f) && (splitOnce(f)[1].startsWith("@") || isDyn(splitOnce(f)[1])))) args.push("-f", "reviewers[]=copilot"); } return args; }, ENV_NAME_RE = /^(?:GIT_(?:EXEC_PATH|DIR|WORK_TREE|COMMON_DIR|NAMESPACE|SSH|SSH_COMMAND|PROXY_COMMAND|CONFIG\w*)|HOME|XDG_CONFIG_HOME)(?:=|$)/, BAD_GIT_ENV_RE = /^(?:GIT_(?:EXEC_PATH|SSH|SSH_COMMAND|PROXY_COMMAND|EXTERNAL_DIFF|ASKPASS|EDITOR|PAGER|SEQUENCE_EDITOR|CONFIG_PARAMETERS|CONFIG_COUNT)(?:=|$)|GIT_CONFIG_(?:GLOBAL|SYSTEM)=(?!$|\/dev\/null$))/, SAFE_GIT_CFG_RE = /^(?:(?:user|author|committer|advice|color|status|log|gc|diff|grep|blame|versionsort)\.[a-z0-9._-]+|(?:commit|tag)\.gpgsign|remote\.[^.\s]+\.(?:url|pushurl|push|fetch|mirror|tagopt|prune)|branch\.[^.\s]+\.(?:remote|pushremote|merge)|push\.(?:default|autosetupremote|followtags|recursesubmodules)|(?:pull|rebase|merge)\.[a-z0-9]+|init\.defaultbranch|fetch\.prune|rerere\.enabled|safe\.directory|protocol(?:\.[a-z0-9+.-]+)?\.allow|http\.(?:extraheader|sslverify|postbuffer|version)|core\.(?:autocrlf|eol|filemode|safecrlf|symlinks|longpaths|ignorecase|quotepath|abbrev|bare|logallrefupdates|repositoryformatversion|excludesfile|attributesfile|whitespace))$/i, GIT_BUILTINS_RE = /^(?:push|pull|fetch|status|log|diff|show|rev-parse|branch|checkout|switch|commit|reset|rebase|merge|cherry-pick|revert|am|tag|remote|config|init|clone|stash|clean|add|rm|mv|restore|ls-files|ls-tree|ls-remote|symbolic-ref|for-each-ref|check-ignore|worktree|submodule|describe|shortlog|blame|grep|reflog|rev-list|cat-file|update-index|hash-object|var|version|help)$/, badGitOpts = (av) => { let i = 1, ep = false; while (i < av.length && av[i].startsWith("-")) { const a = av[i]; if (isDyn(a)) return true; if (a === "--") { i++; break; } if (a === "-C" || a === "--git-dir" || a === "--work-tree" || a === "--namespace" || a === "--attr-source") { i += 2; continue; } if (a === "--exec-path") return false; if (a.startsWith("--exec-path=")) { ep = true; i++; continue; } if (/^--config-env(=|$)/.test(a)) return true; if (a === "-c" || a.startsWith("-c")) { const kv = a === "-c" ? String(av[i + 1] ?? "") : a.slice(2), [ck, cv] = splitOnce(kv); if (!ck || !(kv.includes("=") ? SAFE_GIT_CFG_RE.test(ck) && !/^[a-z0-9+.-]*::/i.test(cv) : SAFE_GIT_CFG_RE.test(ck))) return true; i += a === "-c" ? 2 : 1; continue; } i++; } const sub = av[i]; return Boolean(ep && sub && !GIT_BUILTINS_RE.test(sub)); }, endBrk = (s, i, st = null) => { let d = 1, j = i + 2; for (; j < s.length && d; j++) { if (/['"\\$\`#;\n(){}]/.test(s[j])) { if (st) st.over = true; return -1; } if (s[j] === "[") d++; else if (s[j] === "]") d--; } if (d) { if (st) st.over = true; return -1; } return j - 1; }, GH_REPO_RE = /^GH_REPO(?:=|$)/, GH_HOST_RE = /^(?:GH_(?:HOST|CONFIG_DIR)|GITHUB_HOST|HOME|XDG_CONFIG_HOME)(?:=|$)/, BG_RE = /(?<![&><;|])&(?!&|>)/, MASK_OP_RE = /[|;\n]|\balways\b|(?<![&><;|])&(?!&|>)/, RANGE_RE = /^(?:([+-]?\d+)\.\.([+-]?\d+)|([a-zA-Z])\.\.([a-zA-Z]))(?:\.\.([+-]?\d+))?$/, PRE_REDIR_RE = /^(?:\d*(?:<<<|<<-?|>>?&[|!]|<&|<>|>&|>>[|!]?|>[|!]|<(?![<(])|>(?![(]))|&>>?[|!]?)/, skipC = (s, p) => { while (s[p] === "\\" && s[p + 1] === "\n") p += 2; return p; }, opJoin = (a, b) => (a === "$" && /['"({\[`]/.test(b)) || (a === "<" && /[<(\-&>]/.test(b)) || (a === ">" && /[>(|!&]/.test(b)) || (a === "(" && b === "(") || (a === ")" && b === ")") || (a === "&" && /[&>]/.test(b)) || (a === "|" && /[|&]/.test(b)) || (a === ";" && /[;&|]/.test(b)), unescEnvS = (x) => String(x || "").replace(/\\([_stn])/g, (_, ch) => (ch === "n" ? "\n" : " ")), san = (t) => t.replace(/[^\w@./:-]/g, "_"), bt = (u, dq) => u.replace(/\\\n/g, "").replace(dq ? /\\([\\$`"])/g : /\\([\\$`])/g, "$1"), unqBrBody = (b) => b.replace(/\$'((?:\\.|[^'])*)'|'([^']*)'|"((?:\\.|[^"])*)"|\\(.)/gs, (_, ac, sq, dq, es) => ac ?? sq ?? (dq !== undefined ? dq.replace(/\\([\\$`"])/g, "$1") : (es ?? ""))), skipAtom = (s, p, lim = s.length, st = null, dp = 0) => { if (dp > 32) { if (st) st.over = true; return lim; } const c = s[p]; if (c === "\\") return p + 1; if (c === "$" && s[p + 1] === "'") { for (p += 2; p < lim && s[p] !== "'"; p++) if (s[p] === "\\") p++; return p; } if (c === "'") { const q = s.indexOf("'", p + 1); return q < 0 || q >= lim ? lim : q; } if (c === '"') { const q = closeD(s, p + 1, st, dp + 1); return q >= lim ? lim : q; } if ((c === "$" || c === "<" || c === ">") && s[p + 1] === "(") return Math.min(lim, closeP(s, p + 2, "(", ")", false, false, st, dp + 1)); if (c === "$" && s[p + 1] === "{") return Math.min(lim, closeP(s, p + 2, "{", "}", false, false, st, dp + 1)); if (c === "$" && s[p + 1] === "[") { const kb = endBrk(s, p, st); return kb >= 0 ? Math.min(lim, kb) : lim; } if (c === "`") { for (p++; p < lim && s[p] !== "`"; p++) if (s[p] === "\\") p++; return p; } return -1; }, brackEnd = (s, i, st = null, dp = 0) => { if (dp > 32) { if (st) st.over = true; return -1; } let p = i + 1; if (s[p] === "!" || s[p] === "^") p++; if (s[p] === "]") p++; for (; p < s.length; p++) { const nx = skipAtom(s, p, s.length, st, dp); if (nx >= 0) { if (nx >= s.length) return -1; p = nx; continue; } if (/[ \t\n;&|()<>]/.test(s[p])) return -1; if (s[p] === "[") { const pm = s.slice(p).match(/^\[([:.=])[^ \t\n;&|()<>'"`$\\\]]+\1\]/); if (pm) { p += pm[0].length - 1; continue; } } if (s[p] === "]") return p; } return -1; }, expSeq = (b) => { const m = b.match(RANGE_RE); if (!m) return null; const stp = Math.max(1, Math.abs(Number(m[5] || 1) || 1)); if (m[1] !== undefined) { const a = Number(m[1]), z = Number(m[2]); if (!Number.isSafeInteger(a) || !Number.isSafeInteger(z)) return ["*"]; const cnt = Math.floor(Math.abs(z - a) / stp) + 1, pad = /^[+-]?0\d/.test(m[1]) || /^[+-]?0\d/.test(m[2]) ? Math.max(m[1].replace(/^[+-]/, "").length, m[2].replace(/^[+-]/, "").length) : 0, fmt = (v) => (v < 0 ? "-" : "") + String(Math.abs(v)).padStart(pad, "0"); if (cnt > 64) return [fmt(a), fmt(z), "*"]; const d = a <= z ? stp : -stp, r = []; for (let k = 0; k < cnt; k++) r.push(fmt(a + k * d)); return r; } const a = m[3].charCodeAt(0), z = m[4].charCodeAt(0), cnt = Math.floor(Math.abs(z - a) / stp) + 1, d = a <= z ? stp : -stp, r = []; for (let k = 0; k < cnt; k++) r.push(String.fromCharCode(a + k * d)); return r; }, unqBraceEnd = (s, i, st = null, dp = 0) => { let d = 1, comma = false, dots = false, dyn = false; for (let p = i + 1; p < s.length; p++) { if (d === 1 && (s[p] === "$" || s[p] === "`") && s[p + 1] !== "'") dyn = true; const nx = skipAtom(s, p, s.length, st, dp); if (nx >= 0) { if (nx >= s.length) return -1; p = nx; continue; } const c = s[p]; if (/[ \t\n;&|()<>]/.test(c)) return -1; if (c === "{") d++; else if (c === "}") { if (!--d) { const ub = unqBrBody(s.slice(i + 1, p)); return comma || RANGE_RE.test(ub) || (dots && dyn) ? p : -1; } } else if (d === 1 && c === ",") comma = true; else if (d === 1 && c === "." && s[p + 1] === ".") dots = true; } return -1; }, normB = (s, m, skip = null, st = null) => { const cs = s.split(""), unq = (p) => !skip?.[p] && s[p] === m[p], fixClob = (p) => { let d0 = p; while (d0 < m.length && unq(d0) && /\d/.test(m[d0])) d0++; let b = p; while (b > 0 && unq(b - 1) && /\d/.test(m[b - 1])) b--; const hasIo = d0 > p ? (!p || (unq(p - 1) && /[ \t\n;&|(){<>]/.test(m[p - 1]))) : (b < p && (!b || (unq(b - 1) && /[ \t\n;&|(){<>]/.test(m[b - 1])))); if ((d0 === p || hasIo) && unq(d0) && unq(d0 + 1) && (m[d0] === "<" || m[d0] === ">") && m[d0 + 1] === "&") { const q0 = d0 + 2; let qt = q0; while (qt < m.length && unq(qt) && (m[qt] === " " || m[qt] === "\t")) qt++; if (unq(qt) && m[qt] === "-") { if (qt + 1 < m.length && !(unq(qt + 1) && /[ \t\n;&|()<>]/.test(m[qt + 1]))) { if (st) st.over = true; return qt + 1 - p; } } else { let q = q0; while (q < m.length && /[0-9-]/.test(s[q])) q++; if (q > q0) { const hasDash = s.slice(q0, q).includes("-"), tail = q < m.length && !(unq(q) && /[ \t\n;&|()<>]/.test(m[q])); if (hasDash || tail) { if (!hasIo && m[d0] === ">" && !hasDash && !(unq(q) && m[q] === "#")) { cs[d0] = "&"; cs[d0 + 1] = ">"; return 2; } if (st) st.over = true; return q - p; } } } } const cm = (d0 === p || hasIo) ? m.slice(d0, d0 + 6).match(d0 > p ? /^(?:(>>?&)[|!]|>>[|!]|>!)/ : /^(?:(>>?&)[|!]|>>[|!]|>!|&>>?[|!])/) : null; if (!cm || ![...cm[0]].every((_, d) => unq(d0 + d))) return 0; if (cm[1]) { const r = cm[1].startsWith(">>") ? ">>  " : ">| "; for (let d = 0; d < r.length; d++) cs[d0 + d] = r[d]; } else cs[d0 + cm[0].length - 1] = cm[0].endsWith("!") && !cm[0].includes(">>") && !cm[0].startsWith("&") ? "|" : " "; return d0 - p + cm[0].length; }; let gd = 0, wb = 0, atCmd = true, cmd0 = "", waitP = false; for (let k = 0; k < m.length; ) { const ch = m[k]; if (/[ \t\n]/.test(ch)) { if (!unq(k)) { if (atCmd && !cmd0 && s.slice(k, k + 2) !== "((") { cmd0 = "_"; atCmd = false; waitP = false; } } else { wb = 0; if (ch === "\n") { atCmd = true; cmd0 = ""; waitP = false; } } k++; continue; } const rm = atCmd && !cmd0 && (!k || (unq(k - 1) && /[ \t\n;&|(){<>]/.test(m[k - 1]))) ? m.slice(k).match(PRE_REDIR_RE) : null; if (rm && [...rm[0]].every((_, d) => unq(k + d))) { fixClob(k); wb = 0; k += rm[0].length; while (k < m.length && unq(k) && (m[k] === " " || m[k] === "\t")) k++; while (k < m.length && !(unq(k) && /[ \t\n;&|()<>]/.test(m[k]))) { if (unq(k) && m[k] === "[") { const be = brackEnd(s, k, st); k = be > k ? be + 1 : k + 1; } else k++; } continue; } const clLen = unq(k) && (ch === "<" || ch === ">" || ch === "&" || (/\d/.test(ch) && (!k || (unq(k - 1) && /[ \t\n;&|(){<>]/.test(m[k - 1]))))) ? fixClob(k) : 0; if (clLen) { wb = 0; k += clLen; continue; } if (/[;&|()]/.test(ch)) { wb = 0; atCmd = true; cmd0 = ""; waitP = false; k++; continue; } if (ch === "<" || ch === ">") { wb = 0; k++; continue; } if (ch === "[") { const be = brackEnd(s, k, st); if (atCmd && !cmd0) { cmd0 = "_"; atCmd = false; waitP = false; } k = be > k ? be + 1 : k + 1; continue; } if (ch === "{") { const eb = unqBraceEnd(s, k, st); if (eb >= 0) { if (atCmd && !cmd0) { cmd0 = "_"; atCmd = false; } k = eb + 1; continue; } const ws0 = !k || (unq(k - 1) && /[ \t\n;&|(){]/.test(m[k - 1])) || s.slice(k - 2, k) === "))", emptyB = m[k + 1] === "}" && (k + 2 >= m.length || (unq(k + 2) && /[ \t\n;&|()<>}]/.test(m[k + 2]))); if (ws0 && !emptyB && (atCmd || /^(function|case|repeat|coproc|for|select|while|until)$/.test(cmd0))) { cs[k] = atCmd ? " " : ";"; gd++; if (!atCmd) { atCmd = true; cmd0 = ""; waitP = false; } k++; continue; } wb++; if (atCmd && !cmd0) { cmd0 = "_"; atCmd = false; } k++; continue; } if (ch === "}") { const ws1 = k + 1 >= m.length || (unq(k + 1) && /[ \t\n;&|()<>}]/.test(m[k + 1])), ws0 = !k || (unq(k - 1) && /[ \t\n;&|(){]/.test(m[k - 1])); if (wb > 0) wb--; else if (ws1 && (gd > 0 || ws0)) { if (gd > 0) gd--; cs[k] = ";"; atCmd = true; cmd0 = ""; waitP = false; k++; continue; } if (atCmd && !cmd0) { cmd0 = "_"; atCmd = false; } k++; continue; } let e = k; while (e < m.length && !/[ \t\n;&|()<>\{\}\[]/.test(m[e])) e++; const wd = m.slice(k, e), fullW = (!k || (unq(k - 1) && /[ \t\n;&|(){]/.test(m[k - 1]))) && (e >= m.length || (unq(e) && /[ \t\n;&|()<>}]/.test(m[e]))); if (waitP && fullW && wd === "-p") waitP = false; else if (atCmd && fullW) { if (wd === "time") waitP = true; else if (!/^(then|do|else|elif|if|always|nocorrect|noglob|!)$/.test(wd)) { cmd0 = wd; atCmd = false; waitP = false; } } else if (atCmd) { cmd0 = "_"; atCmd = false; waitP = false; } k = e; } return cs.join(""); }, hasBrace = (s, st = null) => { for (let p = 0; p < s.length; p++) { const nx = skipAtom(s, p, s.length, st); if (nx >= 0) { p = nx; continue; } if (s[p] === "{" && unqBraceEnd(s, p, st) >= 0) return true; } return false; }, isDyn = (s, br = true) => /[$\`*?\[\\]/.test(s) || (br && hasBrace(s)), expBraceCmd = (s, st) => { const step = (t) => { for (let p = 0; p < t.length; p++) { const nx = skipAtom(t, p, t.length, st); if (nx >= 0) { p = nx; continue; } if (t[p] === "{") { const e = unqBraceEnd(t, p, st); if (e < 0) continue; const parts = []; let d = 0, last = p + 1; for (let q = p + 1; q < e; q++) { const nq = skipAtom(t, q, e, st); if (nq >= 0) { q = nq; continue; } const ch = t[q]; if (ch === "{") d++; else if (ch === "}") d--; else if (!d && ch === ",") { parts.push(t.slice(last, q)); last = q + 1; } } const ub = parts.length ? "" : unqBrBody(t.slice(p + 1, e)); if (!parts.length && /[$\`]/.test(ub) && st) st.over = true; const items = parts.length ? [...parts, t.slice(last, e)] : (expSeq(ub) || ["*"]); return items.map((x) => t.slice(0, p) + x + t.slice(e + 1)); } } return null; }; let out = "", i = 0; while (i < s.length) { const rm = (!i || /[ \t\n;&|()<>]/.test(s[i - 1])) ? s.slice(i).match(/^(\d*(?:>>?&[|!]|>>[|!]?|>[|!]|>>?(?!\()|[<>]&|<>|<<<|<(?![<(]))|&>>?[|!]?)[ \t]*/) : null; if (rm && i + rm[0].length < s.length && !/[ \t\n;&|()<>#]/.test(s[i + rm[0].length])) i += rm[0].length; else if (/[ \t\n;&|()<>]/.test(s[i])) { out += s[i++]; continue; } if (s[i] === "#" && (!i || /[ \t\n;&|()<>]/.test(s[i - 1]))) { const j = s.indexOf("\n", i); out += (rm ? rm[0] : "") + s.slice(i, j < 0 ? s.length : j); i = j < 0 ? s.length : j; continue; } let j = i; while (j < s.length && !/[ \t\n;&|()<>]/.test(s[j])) { const nj = skipAtom(s, j, s.length, st); j = nj >= 0 ? Math.min(s.length, nj + 1) : j + 1; } let ws = [s.slice(i, j)]; while (true) { let chg = false; const nx = []; for (const w of ws) { const r = step(w); if (r) { chg = true; nx.push(...r); } else nx.push(w); if (nx.length > 64) { if (st) st.over = true; return ""; } } ws = nx; if (!chg) break; } out += (rm ? ws.map((w) => rm[1] + w) : ws).join(" "); i = j; } return out; }, hasUnqDyn = (s) => { let inW = false, dup = 0; for (let p = 0; p < s.length; p++) { const ch = s[p]; if (ch === "\\") { if (s[p + 1] !== "\n") { inW = true; dup = 0; } p++; } else if (ch === "$" && s[p + 1] === "'") { for (p += 2; p < s.length && s[p] !== "'"; p++) if (s[p] === "\\") p++; inW = true; dup = 0; } else if (ch === "'") { const q = s.indexOf("'", p + 1); p = q < 0 ? s.length : q; inW = true; dup = 0; } else if (ch === '"') { const q = closeD(s, p + 1); if (/\$@|\$\{[^}]*\[@\]/.test(s.slice(p + 1, q))) return true; p = q; inW = true; dup = 0; } else if (ch === "#" && !inW) { const q = s.indexOf("\n", p); p = q < 0 ? s.length : q; inW = false; dup = 0; } else if (/[$\`*?\[]/.test(ch) || (ch === "{" && unqBraceEnd(s, p) >= 0)) return true; else if (dup === 2 && ch === "-") { if (p + 1 < s.length && !/[ \t\n;&|()<>]/.test(s[p + 1])) return true; inW = false; dup = 0; } else { dup = (ch === "<" || ch === ">") && !dup ? 1 : dup === 1 && ch === "&" ? 2 : dup === 2 && (ch === " " || ch === "\t") ? 2 : 0; inW = !/[ \t\n;&|()<>]/.test(ch); } } return false; }, hasCmt = (u) => { for (let p = 0; p < u.length; p++) { const ch = u[p]; if (ch === "\\") p++; else if (ch === "$" && u[p + 1] === "'") { for (p += 2; p < u.length && u[p] !== "'"; p++) if (u[p] === "\\") p++; } else if (ch === "'") { const q = u.indexOf("'", p + 1); p = q < 0 ? u.length : q; } else if (ch === '"') p = closeD(u, p + 1); else if (ch === "$" && u[p + 1] === "{") p = closeP(u, p + 2, "{", "}"); else if (ch === "$" && u[p + 1] === "(" && u[p + 2] !== "(") p = closeP(u, p + 2, "(", ")"); else if (ch === "`") { for (p++; p < u.length && u[p] !== "`"; p++) if (u[p] === "\\") p++; } else if (ch === "#" && !(u[p - 1] === "$" || (p > 0 && /\w/.test(u[p - 1]) && /\w/.test(u[p + 1] || "")))) return true; } return false; }, zshArith = (s, i, dp = 0) => { if (dp > 32) return s.length; for (let d = 1; i < s.length; i++) { const c = s[i]; if (c === "\\") i++; else if (c === "$" && s[i + 1] === "(") i = s[i + 2] === "(" ? zshArith(s, i + 3, dp + 1) + 1 : closeP(s, i + 2, "(", ")", false, false, null, dp + 1); else if (c === "$" && s[i + 1] === "{") i = closeP(s, i + 2, "{", "}", false, false, null, dp + 1); else if (c === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; } else if (c === "(") d++; else if (c === ")" && !--d) return i; } return s.length; }, endArith = (s, i, st, dp = 0, lim = s.length) => { const ast = {}, k1 = closeP(s, i, "(", ")", false, true, ast, dp), kz = zshArith(s, i, dp), ok1 = k1 + 1 < lim && s[k1 + 1] === ")", okz = kz + 1 < lim && s[kz + 1] === ")"; if (okz !== ok1 || (okz && kz !== k1)) { if (st) st.over = true; } if (!ok1) return -1; if ((ast.over || hasCmt(s.slice(i, k1))) && st) st.over = true; return k1; }, hdDelim = (s, i, st = null, fold = false) => { const n = s.length, k1 = fold ? skipC(s, i + 1) : i + 1, k2 = fold ? skipC(s, k1 + 1) : k1 + 1, strip = s[k2] === "-"; let j = k2 + (strip ? 1 : 0), raw = strip ? "<<-" : "<<", d = "", qd = false; while (j < n) { if (s[j] === " " || s[j] === "\t") raw += s[j++]; else if (fold && s[j] === "\\" && s[j + 1] === "\n") j += 2; else break; } const w0 = raw.length; while (j < n && !/[ \t\n;|&()<>]/.test(s[j])) { if (fold && s[j] === "\\" && s[j + 1] === "\n") { j += 2; continue; } if (s[j] === "\\") { qd = true; d += s[j + 1] ?? ""; raw += s.slice(j, Math.min(n, j + 2)); j = Math.min(n, j + 2); continue; } const kj = s[j] === "$" ? (fold ? skipC(s, j + 1) : j + 1) : -1; if (kj > j + 1 && /['"({\`]/.test(s[kj] || "") && st) st.over = true; if (kj >= 0 && s[kj] === "'") { if ((d || qd) && st) st.over = true; qd = true; raw += "$'"; j = kj + 1; while (j < n && s[j] !== "'") { if (s[j] === "\\") { if (st) st.over = true; d += s[j + 1] ?? ""; raw += s.slice(j, Math.min(n, j + 2)); j = Math.min(n, j + 2); } else { d += s[j]; raw += s[j++]; } } if (j < n) { raw += "'"; j++; } if (j < n && !/[ \t\n;|&()<>]/.test(s[j]) && st) st.over = true; continue; } if (kj >= 0 && s[kj] === '"') { if (st) st.over = true; raw += "$"; j = kj; } if (s[j] === "'") { qd = true; const k = s.indexOf("'", j + 1); if (k < 0) { d += s.slice(j + 1); raw += s.slice(j); j = n; } else { d += s.slice(j + 1, k); raw += s.slice(j, k + 1); j = k + 1; } continue; } if (s[j] === '"') { qd = true; raw += '"'; j++; while (j < n && s[j] !== '"') { if (fold && s[j] === "\\" && s[j + 1] === "\n") j += 2; else if (s[j] === "\\" && j + 1 < n) { if (!/["\\]/.test(s[j + 1]) && st) st.over = true; d += /["\\$`]/.test(s[j + 1]) ? s[j + 1] : s.slice(j, j + 2); raw += s.slice(j, j + 2); j += 2; } else { d += s[j]; raw += s[j++]; } } if (j < n) { raw += '"'; j++; } continue; } if ((s[j] === "$" || s[j] === "`") && st) st.over = true; d += s[j]; raw += s[j++]; } if ((d.includes("\r") || (j < n && d.includes("\n"))) && st) st.over = true; return { raw, w0, delim: d, strip, qd, end: j }; }, foldSpan = (s, i0, mode, st = null, dp = 0, pHds = null) => { let i = i0; const n = s.length; if (dp > 32) { if (st) st.over = true; return [s.slice(i), n]; } const scanBt = (p) => { let b = "`", j = p + 1; while (j < n && s[j] !== "`") { if (s[j] === "\\" && s[j + 1] === "\n") j += 2; else if (s[j] === "\\" && j + 1 < n) { b += s.slice(j, j + 2); j += 2; } else b += s[j++]; } if (j < n) { b += "`"; j++; } return [b, j]; }, chkSub = (sub) => { if (st && sub.endsWith(")") && /[()'"\\]/.test(sub.slice(0, -1))) { const rk = closeP(sub, 0, "(", ")", false, 2); if (rk !== sub.length - 1) st.over = true; } }, scanSub = (pP, inDq) => { const k2 = skipC(s, pP + 1); if (k2 > pP + 1 && s[k2] === "(" && st) st.over = true; if (s[k2] === "(") { const [sub, ni] = foldSpan(s, k2 + 1, "((", st, dp + 1); return ["$((" + sub, ni]; } const [sub, ni] = foldSpan(s, pP + 1, "(", st, dp + 1); chkSub(sub, inDq); return ["$(" + sub, ni]; }; if (mode === '"' || mode === "{q") { let out = ""; while (i < n) { const c = s[i]; if (c === "\\") { if (s[i + 1] === "\n") { i += 2; continue; } out += s.slice(i, Math.min(n, i + 2)); i = Math.min(n, i + 2); continue; } if (mode === '"' && c === '"') return [out + '"', i + 1]; if (mode === "{q" && c === "}") return [out + "}", i + 1]; if (mode === "{q" && c === '"') { const [sub, ni] = foldSpan(s, i + 1, '"', st, dp + 1); out += '"' + sub; i = ni; continue; } if (mode === "{q" && c === "'") { const k = s.indexOf("'", i + 1), ek = k < 0 ? n : k; if (/["}]/.test(s.slice(i + 1, ek))) { if (st) st.over = true; out += "'"; i++; continue; } if (k < 0) return [out + s.slice(i), n]; const body = s.slice(i + 1, k); if (/[\$`]|\\(?!\n)/.test(body) && st) st.over = true; out += "'" + body.replace(/\\(\n|.)/gs, (m, x) => (x === "\n" ? "" : m)) + "'"; i = k + 1; continue; } if (c === "$") { const k1 = skipC(s, i + 1); if (k1 > i + 1 && /['"({\[`]/.test(s[k1] || "") && st) st.over = true; if (s[k1] === "(") { const [sub, ni] = scanSub(k1, true); out += sub; i = ni; continue; } if (s[k1] === "{") { const [sub, ni] = foldSpan(s, k1 + 1, "{q", st, dp + 1); out += "${" + sub; i = ni; continue; } if (s[k1] === "[") { endBrk(s, k1 - 1, st); } } if (c === "`") { const [sub, ni] = scanBt(i); out += sub; i = ni; continue; } if (mode === "{q" && c === "{" && st) st.over = true; out += c; i++; } return [out, n]; } if (mode === "{u") { let out = ""; while (i < n) { const c = s[i]; if (c === "\\") { if (s[i + 1] === "\n") { const k = skipC(s, i); if (out.length && k < n && opJoin(out.at(-1), s[k]) && st) st.over = true; i = k; continue; } out += s.slice(i, Math.min(n, i + 2)); i = Math.min(n, i + 2); continue; } if (c === "}") return [out + "}", i + 1]; if (c === "'") { const k = s.indexOf("'", i + 1); if (k < 0) return [out + s.slice(i), n]; out += s.slice(i, k + 1); i = k + 1; continue; } if (c === "$") { const k1 = skipC(s, i + 1); if (k1 > i + 1 && /['"({\[`]/.test(s[k1] || "") && st) st.over = true; if (s[k1] === "'") { let j = k1 + 1; while (j < n && s[j] !== "'") j += s[j] === "\\" ? 2 : 1; const e = Math.min(n, j + 1); out += "$'" + s.slice(k1 + 1, e); i = e; continue; } if (s[k1] === '"') { const [sub, ni] = foldSpan(s, k1 + 1, '"', st, dp + 1); out += '$"' + sub; i = ni; continue; } if (s[k1] === "(") { const [sub, ni] = scanSub(k1, false); out += sub; i = ni; continue; } if (s[k1] === "{") { const [sub, ni] = foldSpan(s, k1 + 1, "{u", st, dp + 1); out += "${" + sub; i = ni; continue; } if (s[k1] === "[") { endBrk(s, k1 - 1, st); } } if (c === '"') { const [sub, ni] = foldSpan(s, i + 1, '"', st, dp + 1); out += '"' + sub; i = ni; continue; } if (c === "`") { const [sub, ni] = scanBt(i); out += sub; i = ni; continue; } if (c === "{" && st) st.over = true; out += c; i++; } return [out, n]; } let out = "", cOut = "", d = mode === "((" ? 2 : 1, arith = mode === "((", hasCase = false, chk = 0, cp = 0, inW = false, ws = false, dup = 0; const pfx = mode === "((" ? "(" : "", hds = [], add = (x) => { out += x; cOut += x; }, ret = (r, p) => { if (!arith && pHds) for (const h of hds) pHds.push({ ...h, ar: false }); return [r, p]; }; while (i < n) { if (s[i] === "\n" && hds.length) { if (hds.some((h) => h.ar)) { if (endArith(s, i0, st, dp) >= 0) hds.splice(0, hds.length, ...hds.filter((h) => !h.ar)); else { arith = false; for (const h of hds) h.ar = false; if (st) st.over = true; } } if (!hds.length) { add("\n"); inW = false; ws = true; dup = 0; i++; continue; } out += "\n"; cOut += "\n"; i++; for (const h of hds) { if (h.qd) { while (i < n) { const e = s.indexOf("\n", i), end = e < 0 ? n : e, ln = s.slice(i, end); out += s.slice(i, e < 0 ? n : e + 1); i = e < 0 ? n : e + 1; if ((h.strip ? ln.replace(/^\t+/, "") : ln) === h.delim) break; } } else { while (i < n) { let ln = "", zLn = "", nl = "", leadT = true; while (i < n) { if (s[i] === "\\" && s[i + 1] === "\n") { leadT = false; i += 2; } else if (s[i] === "\\" && i + 1 < n) { leadT = false; const esc = s.slice(i, i + 2); ln += esc; zLn += esc; i += 2; } else if (s[i] === "\n") { nl = "\n"; i++; break; } else if (leadT && s[i] === "\t") { ln += "\t"; i++; } else { leadT = false; ln += s[i]; zLn += s[i++]; } } out += ln + nl; const bM = (h.strip ? ln.replace(/^\t+/, "") : ln) === h.delim; if (h.strip && bM !== (zLn === h.delim) && st) st.over = true; if (bM || !nl) break; } } } hds.length = 0; inW = false; ws = true; dup = 0; continue; } const c = s[i]; if (c === "\\") { if (s[i + 1] === "\n") { const k = skipC(s, i); if (out.length && k < n && opJoin(out.at(-1), s[k]) && st) st.over = true; i = k; continue; } const esc = s.slice(i, Math.min(n, i + 2)); add(esc); inW = true; ws = false; dup = 0; i = Math.min(n, i + 2); continue; } if (c === "'") { const k = s.indexOf("'", i + 1); if (k < 0) { add(s.slice(i)); i = n; break; } add(s.slice(i, k + 1)); inW = true; ws = false; dup = 0; i = k + 1; continue; } if (c === "$") { const k1 = skipC(s, i + 1); if (k1 > i + 1 && /['"({\[`]/.test(s[k1] || "") && st) st.over = true; if (s[k1] === "'") { let j = k1 + 1; while (j < n && s[j] !== "'") j += s[j] === "\\" ? 2 : 1; const e = Math.min(n, j + 1); add("$'" + s.slice(k1 + 1, e)); inW = true; ws = false; dup = 0; i = e; continue; } if (s[k1] === '"') { const [sub, ni] = foldSpan(s, k1 + 1, '"', st, dp + 1); add('$"' + sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (s[k1] === "(") { const [sub, ni] = scanSub(k1, false); add(sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (s[k1] === "{") { const [sub, ni] = foldSpan(s, k1 + 1, "{u", st, dp + 1); add("${" + sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (s[k1] === "[") { endBrk(s, k1 - 1, st); } } if (c === '"') { const [sub, ni] = foldSpan(s, i + 1, '"', st, dp + 1); add('"' + sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (c === "<" || c === ">" || (!inW && c === "=")) { const k1 = skipC(s, i + 1); if (s[k1] === "(") { if (k1 > i + 1 && st) st.over = true; const [sub, ni] = foldSpan(s, k1 + 1, "(", st, dp + 1); chkSub(sub, false); add(c + "(" + sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (c === "<" && s[k1] === "<") { const k2 = skipC(s, k1 + 1); if ((k1 > i + 1 || (k2 > k1 + 1 && /[<(\-&>]/.test(s[k2] || ""))) && st) st.over = true; if (s[k2] === "<") { add("<<<"); inW = false; ws = false; dup = 0; i = k2 + 1; continue; } const hd = hdDelim(s, i, st, true); add(hd.raw); if (hd.delim || hd.qd) hds.push({ delim: hd.delim, strip: hd.strip, qd: hd.qd, ar: arith }); inW = false; ws = false; dup = 0; i = hd.end; continue; } } if (c === "`") { const [sub, ni] = scanBt(i); add(sub); inW = true; ws = false; dup = 0; i = ni; continue; } if (c === "#" && !inW) { const k = s.indexOf("\n", i), e = k < 0 ? n : k; if (mode !== "top" && !ws && (k < 0 || /[()'"\`$\\;&|<]/.test(s.slice(i, e))) && st) st.over = true; add(s.slice(i, e)); inW = false; ws = false; dup = 0; i = e; continue; } if (!arith && c === "(") { const k1 = skipC(s, i + 1); if (s[k1] === "(") { if (k1 > i + 1 && st) st.over = true; const [sub, ni] = foldSpan(s, k1 + 1, "((", st, dp + 1, hds); add("((" + sub); inW = false; ws = false; dup = 0; i = ni; continue; } } if (mode !== "top" && (c === "(" || c === ")")) { if (!hasCase && cOut.length > chk) { if (/\bcase\b/.test(cOut.slice(Math.max(0, chk - 4)))) hasCase = true; chk = cOut.length; } const k1 = c === ")" ? skipC(s, i + 1) : -1; if (k1 > i + 1 && s[k1] === ")" && st) st.over = true; if (hasCase) { if (c === "(") { add("("); inW = false; ws = false; dup = 0; i++; continue; } if (++cp > 32) { if (st) st.over = true; return ret(out + ")", i + 1); } if (arith && closeP(cOut + ")", 0, "(", ")", false, false, st) === cOut.length) { if (s[i + 1] === ")") return [out + "))", i + 2]; arith = false; for (const h of hds) h.ar = false; add(")"); inW = false; ws = false; dup = 0; i++; continue; } if (!arith && closeP(pfx + cOut + ")", 0, "(", ")", false, false, st) === pfx.length + cOut.length) return ret(out + ")", i + 1); add(")"); inW = false; ws = false; dup = 0; i++; continue; } if (c === "(") { d++; add("("); inW = false; ws = false; dup = 0; i++; continue; } if (arith && d === 2 && s[i + 1] === ")") return [out + "))", i + 2]; if (arith && d === 2) { arith = false; for (const h of hds) h.ar = false; } if (!--d) return ret(out + ")", i + 1); add(")"); inW = false; ws = false; dup = 0; i++; continue; } if (dup === 2 && c === "-") { add("-"); const nk = skipC(s, i + 1); if (nk < n && !/[ \t\n;&|()<>]/.test(s[nk]) && st) st.over = true; inW = false; ws = false; dup = 0; i++; continue; } add(c); dup = (c === "<" || c === ">") && !dup ? 1 : dup === 1 && c === "&" ? 2 : dup === 2 && (c === " " || c === "\t") ? 2 : 0; inW = !/[ \t\n;&|()<>]/.test(c); ws = /[ \t\n]/.test(c); i++; } return ret(out, n); }, foldCont = (s0, st = null) => { if (s0.includes("\\\r\n") && st) st.over = true; return s0.includes("\\\n") ? foldSpan(s0, 0, "top", st, 0)[0] : s0; }; let chainSeq = 0;
function closeD(s, i, st = null, dp = 0) { if (dp > 32) { if (st) st.over = true; return s.length; } for (; i < s.length; i++) { const c = s[i]; if (c === "\\") i++; else if (c === '"') return i; else if (c === "$" && s[i + 1] === "(") { if (s[i + 2] === "(") { const k1 = endArith(s, i + 3, st, dp + 1); if (k1 >= 0) { i = k1 + 1; continue; } } const k = closeP(s, i + 2, "(", ")", false, 0, st, dp + 1); if (closeP(s, i + 2, "(", ")", false, 2, null, dp + 1) !== k && st) st.over = true; i = k; } else if (c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}", true, 0, st, dp + 1), k2 = closeP(s, i + 2, "{", "}", false, 0, null, dp + 1); if (k2 !== k && (k2 < s.length || s.indexOf("'", k + 1) >= 0) && st) st.over = true; i = k; } else if (c === "$" && s[i + 1] === "[") { const kb = endBrk(s, i, st); if (kb >= 0) i = kb; else return s.length; } else if (c === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; } } return s.length; }
function closeP(s, i, o = "(", cl = ")", dq = false, raw = 0, st = null, dp = 0) {
  if (dp > 32) { if (st) st.over = true; return s.length; } const ar = raw === 1 || raw === true, cs = []; let d = 1, cmdStart = true, shortKw = false, waitW = 0, wb = 0, inW = false, ws = false, dup = 0; const advW = () => { const ew = i + 1 >= s.length || /[ \t\n;&|()<>]/.test(s[i + 1]), t0 = cs.at(-1); if (ew) wb = 0; if (t0?.d === d) { if (t0.st === 0 && ew) t0.st = 1; else if (t0.st === 2) t0.pat = true; } cmdStart = waitW === 1 && ew; waitW = waitW === 1 && !ew ? 1 : 0; inW = true; ws = false; dup = 0; }; for (; i < s.length; i++) {
    const c = s[i], top = cs.at(-1), act = top && top.d === d ? top : null; if (c === "\\") { if (s[i + 1] === "\n") { i++; } else { if (ar && st && /[()'"\`$]/.test(s[i + 1] || "")) st.over = true; i++; advW(); } } else if (!dq && !ar && c === "$" && s[i + 1] === "'") { for (i += 2; i < s.length && s[i] !== "'"; i++) if (s[i] === "\\") i++; advW(); } else if (!dq && !ar && c === "'") { const j = s.indexOf("'", i + 1); i = j < 0 ? s.length : j; advW(); } else if (ar && c === "'") { if (st) st.over = true; cmdStart = false; waitW = 0; inW = true; ws = false; dup = 0; } else if (c === '"') { if (ar && st) st.over = true; i = closeD(s, i + 1, st, dp + 1); advW(); } else if ((c === "$" || (o !== "{" && !dq && !ar && (c === "<" || c === ">"))) && s[i + 1] === "(") { if (c === "$" && s[i + 2] === "(") { const k1 = endArith(s, i + 3, st, dp + 1); if (k1 >= 0) { i = k1 + 1; advW(); continue; } } const k = closeP(s, i + 2, "(", ")", false, raw === 2 ? 2 : 0, st, dp + 1); if ((dp > 0 || o === "{" || ar) && raw !== 2 && closeP(s, i + 2, "(", ")", false, 2, null, dp + 1) !== k && st) st.over = true; i = k; advW(); } else if (raw !== 2 && c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}", dq, 0, st, dp + 1); if (ar && st) { if (k >= s.length) st.over = true; else for (let p = i + 2; p < k; p++) if (s[p] === "\\") { if (/[()'"\`$]/.test(s[p + 1] || "")) { st.over = true; break; } p++; } else if (s[p] === "$" && s[p + 1] === "(") { if (s[p + 2] === "(") { const k1 = endArith(s, p + 3, st, dp + 1, k); if (k1 >= 0) { p = k1 + 1; continue; } } const kp = closeP(s, p + 2, "(", ")", false, 0, st, dp + 1); if (closeP(s, p + 2, "(", ")", false, 2, null, dp + 1) !== kp) st.over = true; p = kp; } else if (/[()'"\`]/.test(s[p])) { st.over = true; break; } } if (dq) { const k2 = closeP(s, i + 2, "{", "}", false, 0, null, dp + 1); if (k2 !== k && (k2 < s.length || s.indexOf("'", k + 1) >= 0) && st) st.over = true; } i = k; advW(); } else if (raw !== 2 && c === "$" && s[i + 1] === "[") { const kb = endBrk(s, i, st); if (kb >= 0) { i = kb; advW(); } else return s.length; } else if (!ar && c === "$") { if (/[#*@?$!-]/.test(s[i + 1] || "")) i++; else while (/\w/.test(s[i + 1] || "")) i++; advW(); } else if (c === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; advW(); }
    else if (!ar && (/^<<(?![<])/.test(s.slice(i)) || (!inW && /^\d+<<(?![<])/.test(s.slice(i))))) { if (st) st.over = true; cmdStart = false; shortKw = false; waitW = 0; inW = false; ws = false; dup = 0; } else if (o === "(" && !raw && cmdStart && (!act || act.st === 3) && (!/\d/.test(c) || !inW) && PRE_REDIR_RE.test(s.slice(i))) { const rm = s.slice(i).match(PRE_REDIR_RE), isDup = /[<>]&$/.test(rm[0]); i += rm[0].length; ws = false; while (i < s.length) { if (s[i] === "\\" && s[i + 1] === "\n") i += 2; else if (s[i] === " " || s[i] === "\t") { ws = true; i++; } else break; } if (isDup && s[i] === "-") { i++; const nk = skipC(s, i); if (nk < s.length && !/[ \t\n;&|()<>]/.test(s[nk]) && st) st.over = true; ws = false; } else if (s[i] !== "#") { while (i < s.length && !/[ \t\n;&|()<>]/.test(s[i])) { const nx = skipAtom(s, i, s.length, st, dp); i = nx >= 0 ? nx + 1 : i + 1; } ws = false; } i--; wb = 0; inW = false; dup = 0; } else if (o === "(" && !raw && c === "#" && !inW) { const j = s.indexOf("\n", i); if (!raw && !ws && (j < 0 || /[()'"\`$\\;&|<]/.test(s.slice(i, j))) && st) st.over = true; if (j < 0) return s.length; i = j; wb = 0; inW = false; ws = true; dup = 0; cmdStart = true; shortKw = false; waitW = 0; } else if (o === "(" && !raw && act?.st === 2 && c === "[") { const be = brackEnd(s, i, st, dp); if (be > i) i = be; advW(); } else if (o === "(" && !raw && waitW === 1 && !/[ \t\n;&|()<>'"\`$\\{]/.test(c)) { while (i + 1 < s.length && !/[ \t\n;&|()<>'"\`$\\{}]/.test(s[i + 1])) i++; advW(); } else if (o === "(" && !raw && /[a-z]/.test(c) && !inW) { let wEnd = i; while (wEnd < s.length && /\w/.test(s[wEnd])) wEnd++; const wd = s.slice(i, wEnd); if (act?.st === 0) { if (wEnd >= s.length || /[ \t\n;&|()<>]/.test(s[wEnd])) { act.st = 1; wb = 0; } cmdStart = false; waitW = 0; } else if (wEnd >= s.length || /[ \t\n;&|(){}<>]/.test(s[wEnd])) { if (wd === "case" && cmdStart && (!act || act.st === 3)) { cs.push({ d, st: 0, bd: 0, pat: false, lp: false }); cmdStart = false; shortKw = false; waitW = 0; } else if (wd === "in" && act?.st === 1) { act.st = 2; act.pat = false; act.lp = false; cmdStart = false; shortKw = false; waitW = 0; } else if (wd === "esac" && !act?.bd && ((!act?.pat && act?.st === 2 && s[wEnd] !== "(") || (act?.st === 3 && cmdStart))) { cs.pop(); cmdStart = false; shortKw = false; waitW = 0; } else if (cmdStart && wd === "time") { if (act?.st === 2) act.pat = true; cmdStart = true; waitW = 2; } else if (cmdStart && (wd === "function" || wd === "repeat")) { if (act?.st === 2) act.pat = true; cmdStart = false; shortKw = true; waitW = 1; } else { if (act?.st === 2) act.pat = true; if (cmdStart && /^(for|select|while|until|coproc)$/.test(wd)) shortKw = true; else if (cmdStart && wd === "do") shortKw = false; cmdStart = cmdStart && /^(then|do|else|elif|if|while|until|always|coproc|nocorrect|noglob)$/.test(wd); waitW = 0; } } else { if (act?.st === 2) act.pat = true; cmdStart = false; waitW = 0; } inW = true; ws = false; dup = 0; i = wEnd - 1; } else if (o === "(" && !raw && c === ";" && (s[i + 1] === ";" || s[i + 1] === "&" || s[i + 1] === "|") && act?.st === 3) { act.st = 2; act.pat = false; act.lp = false; wb = 0; inW = false; ws = false; dup = 0; cmdStart = false; shortKw = false; waitW = 0; i += s[i + 1] === ";" && s[i + 2] === "&" ? 2 : 1; } else if (c === o) { wb = 0; inW = false; ws = false; dup = 0; if (o === "{" && st) st.over = true; if (o === "(" && !raw && act?.st === 2) { if (!act.pat && (!i || /[ \t\n;|{]/.test(s[i - 1]))) { act.pat = true; act.lp = true; } else { if (st) st.over = true; d++; cmdStart = true; waitW = 0; } } else { d++; cmdStart = true; waitW = 0; } } else if (c === cl) { wb = 0; inW = false; ws = false; dup = 0; if (o === "(" && !raw && act?.st === 2) { if (act.lp && /^(?:[^ \t\n;]|[ \t]*(?:\\\n[ \t]*)*[)|])/.test(s.slice(i + 1)) && st) st.over = true; act.st = 3; act.pat = false; act.lp = false; cmdStart = true; shortKw = false; waitW = 0; } else if (!--d) return i; else { cmdStart = o === "(" && !raw; waitW = 0; } } else if (o === "(" && !raw && c === "{") { if (act?.st === 1 && (!i || /[ \t\n]/.test(s[i - 1]))) { act.st = 2; act.pat = false; act.lp = false; act.bd = 1; inW = true; ws = false; dup = 0; cmdStart = false; shortKw = false; waitW = 0; } else if ((!act || act.st === 3) && (cmdStart || shortKw) && (!i || /[ \t\n;&|(){]/.test(s[i - 1])) && !(s[i + 1] === "}" && (i + 2 >= s.length || /[ \t\n;&|()<>}]/.test(s[i + 2]))) && unqBraceEnd(s, i, st, dp) < 0) { if (act?.bd) act.bd++; inW = true; ws = false; dup = 0; cmdStart = true; shortKw = false; waitW = 0; } else { wb++; advW(); } } else if (o === "(" && !raw && c === "}") { const ew = i + 1 >= s.length || /[ \t\n;&|()<>}]/.test(s[i + 1]); if (wb > 0) { wb--; advW(); } else if (act?.bd && ew && (act.st === 3 || !i || /[ \t\n;&|(){]/.test(s[i - 1]))) { if (!--act.bd) cs.pop(); inW = true; ws = false; dup = 0; cmdStart = true; shortKw = false; waitW = 0; } else if ((!act || act.st === 3) && ew) { inW = true; ws = false; dup = 0; cmdStart = true; shortKw = false; waitW = 0; } else advW(); } else if (o === "(" && !raw && dup === 1 && c === "&") { wb = 0; inW = false; ws = false; dup = 2; if (act?.st === 2) act.pat = true; } else if (o === "(" && !raw && /[;\n&|]/.test(c)) { wb = 0; inW = false; ws = c === "\n"; dup = 0; if (act?.st === 2 && c !== "\n") act.pat = true; if (!act || act.st === 3) { cmdStart = true; shortKw = false; waitW = 0; } } else if (o === "(" && !raw && (c === "<" || c === ">")) { wb = 0; inW = false; ws = false; dup = !dup ? 1 : 0; if (act?.st === 2) act.pat = true; } else if (o === "(" && !raw && dup === 2 && c === "-") { const nk = skipC(s, i + 1); if (nk < s.length && !/[ \t\n;&|()<>]/.test(s[nk]) && st) st.over = true; wb = 0; inW = false; ws = false; dup = 0; } else if (o === "(" && !raw && c === "!" && cmdStart && (!act || act.st === 3) && (!i || /[ \t\n;&|({]/.test(s[i - 1])) && /[ \t\n]/.test(s[i + 1] || " ")) { inW = true; ws = false; dup = 0; waitW = 0; } else if (/[ \t\n]/.test(c)) { wb = 0; inW = false; ws = true; dup = dup === 2 && c !== "\n" ? 2 : 0; } else { if (o === "(" && !raw && waitW === 2 && s.slice(i, i + 2) === "-p" && /[ \t\n;&|()]/.test(s[i + 2] || " ")) { i++; inW = true; ws = false; dup = 0; cmdStart = true; waitW = 0; } else { waitW = 0; advW(); } }
  } return s.length;
}
function scanExp(s, subs, raw = false, inDq = false, st = null, dp = 0) { if (dp > 32) { if (st) st.over = true; return; } const dq = raw || inDq; for (let i = 0, n = s.length; i < n; i++) { const c = s[i]; if (c === "\\") { i++; continue; } if (!dq && c === "$" && s[i + 1] === "'") { for (i += 2; i < n && s[i] !== "'"; i++) if (s[i] === "\\") i++; continue; } if (!dq && c === "'") { const j = s.indexOf("'", i + 1); i = j < 0 ? n : j; continue; } if (!raw && c === '"') { const k = closeD(s, i + 1, st, dp + 1); scanExp(s.slice(i + 1, k), subs, true, true, st, dp + 1); i = k; continue; } if ((c === "$" || (!dq && (c === "<" || c === ">" || (c === "=" && !/\w/.test(s[i - 1] || ""))))) && s[i + 1] === "(") { if (c === "$" && s[i + 2] === "(") { const k1 = endArith(s, i + 3, st, dp + 1); if (k1 >= 0) { scanExp(s.slice(i + 3, k1), subs, false, false, st, dp + 1); i = k1 + 1; continue; } } const k = closeP(s, i + 2, "(", ")", false, 0, st, dp + 1), k0 = closeP(s, i + 2, "(", ")", false, 2, null, dp + 1); if (k0 !== k && k0 < n) { if (!st || (st.ambig = (st.ambig || 0) + 1) <= 8) { if (k0 > k) subs.push(s.slice(i + 2, k0)); scanExp(s.slice(k0 + 1), subs, raw, inDq, st, dp + 1); } else st.over = true; } subs.push(s.slice(i + 2, k)); i = k; } else if (c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}", dq, 0, st, dp + 1), k2 = dq ? closeP(s, i + 2, "{", "}", false, 0, null, dp + 1) : k; if (k2 > k && k2 < n) { if (!st || (st.ambig = (st.ambig || 0) + 1) <= 8) scanExp(s.slice(i + 2, k2), subs, true, true, st, dp + 1); else st.over = true; } scanExp(s.slice(i + 2, k), subs, false, dq, st, dp + 1); i = k; } else if (c === "$" && s[i + 1] === "[") { const kb = endBrk(s, i, st); if (kb >= 0) i = kb; else return; } else if (c === "`") { let k = i + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; const u = s.slice(i + 1, k), b0 = bt(u, false), b1 = inDq ? bt(u, true) : b0; if (b0 !== b1) { if (!st || (st.ambig = (st.ambig || 0) + 1) <= 8) subs.push([b1, b0]); else { subs.push(b1); st.over = true; } } else subs.push(b1); i = k; } } }
function maskShell(s, subs = [], skip = new Uint8Array(s.length), s2Out = null, st = null) {
  let m = "", w = "", i = 0, n = s.length, inW = false, dup = 0; const sp = (k) => " ".repeat(Math.max(0, k)), hdocs = [], addAlt = (t) => { if (!t) return; if (!st || (st.ambig = (st.ambig || 0) + 1) <= 8) subs.push(t); else st.over = true; };
  while (i < n) {
    const c = s[i]; if (c === "\n" && hdocs.length) { let j = i + 1; for (const h of hdocs) { const b0 = j; let bEnd = n; while (j < n) { const e = s.indexOf("\n", j), ln = s.slice(j, e < 0 ? n : e); if ((h.strip ? ln.replace(/^\t+/, "") : ln) === h.delim) { bEnd = j; j = e < 0 ? n : e; break; } j = e < 0 ? n : e + 1; } if (!h.qd) scanExp(s.slice(b0, bEnd), subs, true, false, st); } hdocs.length = 0; skip.fill(1, i + 1, j); m += "\n" + sp(j - i - 1); w += s.slice(i, j); inW = false; dup = 0; i = j; continue; }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<") { const hd = hdDelim(s, i, st, false); if (hd.delim || hd.qd) hdocs.push({ delim: hd.delim, strip: hd.strip, qd: hd.qd }); skip.fill(1, i + hd.w0, hd.end); m += hd.raw.slice(0, hd.w0) + sp(hd.end - i - hd.w0); w += hd.raw; inW = false; dup = 0; i = hd.end; continue; }
    if (c === "(" && s[i + 1] === "(") { const k1 = endArith(s, i + 2, st); if (k1 >= 0) { scanExp(s.slice(i + 2, k1), subs, false, false, st); skip.fill(1, i, k1 + 2); m += sp(k1 + 2 - i); w += "((" + san(s.slice(i + 2, k1)) + "))"; inW = false; dup = 0; i = k1 + 2; continue; } }
    if (c === "\\") { const e = Math.min(n, i + 2); if (i + 1 < n) skip[i + 1] = 1; m += sp(e - i); w += s.slice(i, e); inW = true; dup = 0; i = e; } else if (c === "'") { const j = s.indexOf("'", i + 1), e = j < 0 ? n : j + 1; skip.fill(1, i + 1, e); m += sp(e - i); w += s.slice(i, e); inW = true; dup = 0; i = e; } else if (c === "$" && s[i + 1] === "'") { let j = i + 2; while (j < n && s[j] !== "'") j += s[j] === "\\" ? 2 : 1; const e = Math.min(n, j + 1); skip.fill(1, i + 1, e); m += sp(e - i); w += s.slice(i, e); inW = true; dup = 0; i = e; }
    else if (c === '"') { let j = i + 1, q = '"'; while (j < n && s[j] !== '"') { if (s[j] === "\\") { q += s.slice(j, Math.min(n, j + 2)); j += 2; } else if (s[j] === "$" && s[j + 1] === "(") { if (s[j + 2] === "(") { const ka1 = endArith(s, j + 3, st); if (ka1 >= 0) { scanExp(s.slice(j + 3, ka1), subs, false, false, st); q += "$((" + san(s.slice(j + 3, ka1)) + "))"; j = ka1 + 2; continue; } } const k = closeP(s, j + 2, "(", ")", false, 0, st), k0 = closeP(s, j + 2, "(", ")", false, 2, null), e2 = Math.min(n, k + 1); if (k0 !== k && k0 < n) { if (k0 > k) addAlt(s.slice(j + 2, k0)); addAlt('"' + s.slice(k0 + 1)); } subs.push(s.slice(j + 2, k)); q += "$(" + san(s.slice(j + 2, k)) + (k < n ? ")" : ""); j = e2; } else if (s[j] === "$" && s[j + 1] === "{") { const k = closeP(s, j + 2, "{", "}", true, 0, st), k2 = closeP(s, j + 2, "{", "}", false, 0, null), e2 = Math.min(n, k + 1); if (k2 !== k) { if (k2 < n) { if (k2 > k) { if (!st || (st.ambig = (st.ambig || 0) + 1) <= 8) scanExp(s.slice(j + 2, k2), subs, true, true, st); else st.over = true; } addAlt('"' + s.slice(k2 + 1)); } else if (s.indexOf("'", k + 1) >= 0 && st) st.over = true; } scanExp(s.slice(j + 2, k), subs, false, true, st); q += "${" + san(s.slice(j + 2, k)) + (k < n ? "}" : ""); j = e2; } else if (s[j] === "$" && s[j + 1] === "[") { const kb = endBrk(s, j, st); if (kb >= 0) { q += "$[" + san(s.slice(j + 2, kb)) + "]"; j = kb + 1; } else { j = n; } } else if (s[j] === "`") { let k = j + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; const e2 = Math.min(n, k + 1); subs.push(bt(s.slice(j + 1, k), true)); q += "`" + san(s.slice(j + 1, k)) + (k < n ? "`" : ""); j = e2; } else q += s[j++]; } const e = Math.min(n, j + 1); if (j < n) q += '"'; skip.fill(1, i + 1, e); m += sp(e - i); w += q; inW = true; dup = 0; i = e; }
    else if ((c === "$" || c === "<" || c === ">" || (!inW && c === "=")) && s[i + 1] === "(") { if (c === "$" && s[i + 2] === "(") { const ka1 = endArith(s, i + 3, st); if (ka1 >= 0) { scanExp(s.slice(i + 3, ka1), subs, false, false, st); skip.fill(1, i + 1, ka1 + 2); m += sp(ka1 + 2 - i); w += "$((" + san(s.slice(i + 3, ka1)) + "))"; inW = true; dup = 0; i = ka1 + 2; continue; } } const k = closeP(s, i + 2, "(", ")", false, 0, st), k0 = closeP(s, i + 2, "(", ")", false, 2, null), e = Math.min(n, k + 1); if (k0 !== k && k0 < n) { if (k0 > k) addAlt(s.slice(i + 2, k0)); addAlt(s.slice(k0 + 1)); } subs.push(s.slice(i + 2, k)); skip.fill(1, i + 1, e); m += sp(e - i); w += (c === "=" || s[e] === "#" ? "$" : c) + "(" + san(s.slice(i + 2, k)) + (k < n ? ")" : ""); inW = true; dup = 0; i = e; } else if (c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}", false, 0, st), e = Math.min(n, k + 1); scanExp(s.slice(i + 2, k), subs, false, false, st); skip.fill(1, i + 1, e); m += sp(e - i); w += "${" + san(s.slice(i + 2, k)) + (k < n ? "}" : ""); inW = true; dup = 0; i = e; } else if (c === "$" && s[i + 1] === "[") { const kb = endBrk(s, i, st), e = kb >= 0 ? kb + 1 : n; skip.fill(1, i + 1, e); m += sp(e - i); w += "$[" + san(s.slice(i + 2, kb >= 0 ? kb : n)) + (kb >= 0 ? "]" : ""); inW = true; dup = 0; i = e; }
    else if (c === "`") { let k = i + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; const e = Math.min(n, k + 1); subs.push(bt(s.slice(i + 1, k), false)); skip.fill(1, i + 1, e); m += sp(e - i); w += "`" + san(s.slice(i + 1, k)) + (k < n ? "`" : ""); inW = true; dup = 0; i = e; } else if (c === "#" && !inW) { const j = s.indexOf("\n", i), e = j < 0 ? n : j; skip.fill(1, i, e); m += sp(e - i); w += s.slice(i, e); inW = false; dup = 0; i = e; } else if (dup === 2 && c === "-") { if (i + 1 < n && !/[ \t\n;&|()<>]/.test(s[i + 1]) && st) st.over = true; m += c; w += c; inW = false; dup = 0; i++; } else { m += c; w += c; dup = (c === "<" || c === ">") && !dup ? 1 : dup === 1 && c === "&" ? 2 : dup === 2 && (c === " " || c === "\t") ? 2 : 0; inW = !/[ \t\n;&|()<>]/.test(c); i++; }
  } if (s2Out) s2Out.s = w; return m;
}
function parseCmds(src0, depth = 0, inhEnv = false, inhMask = false, st = { bg: false, over: false }, inhGhR = false, inhGhH = false, scope = false, inhChdir = []) {
  const out = []; if (depth > 12) { st.over = true; return out; } const src = foldCont(src0, st), subs = [], skip = new Uint8Array(src.length), box = { s: src }, m = maskShell(src, subs, skip, box, st), s2 = normB(box.s, m, skip, st); if (BG_RE.test(m)) st.bg = true; if (m.includes("\r")) st.over = true; let cur = 0, runId = ++chainSeq, prevNeg = false, pushed = false;
  for (const c0 of splitCommands(s2, 0)) {
    if (c0.nested) continue; let p = c0.raw ? s2.indexOf(c0.raw, cur) : -1; while (p >= 0 && skip[p]) p = s2.indexOf(c0.raw, p + 1); let end = cur;
    if (c0.raw) { if (p >= 0) { if (cur > 0 && (prevNeg || /[(){}|;\n]|(?<![&><;|])&(?!&|>)/.test(m.slice(cur, p)))) runId = ++chainSeq; end = p + c0.raw.length; cur = end; } else runId = ++chainSeq; }
    const raw = p >= 0 ? src.slice(p, end) : c0.raw, eb = c0.raw && hasBrace(c0.raw, st) && splitCommands(expBraceCmd(c0.raw, st), 0)[0], c = eb ? { ...eb, heredoc: c0.heredoc } : c0, a = c.argv.slice(), extra = [], chdir = []; let envRepo = inhEnv, ghRepo = inhGhR, ghHost = inhGhH, preNeg = false;
    while (a.length) { if (a[0] === "!") { preNeg = true; a.shift(); } else if (a[0] === "{" || a[0] === "}" || /^(then|do|else|elif|if|while|until|fi|done|esac|always|nocorrect|noglob)$/.test(a[0])) a.shift(); else if (a[0] === "time") { a.shift(); if (a[0] === "-p") a.shift(); } else if (a[0] === "repeat" && a.length > 1) a.splice(0, 2); else if (a[0] === "function") { const lb = a.indexOf("{"); a.splice(0, lb >= 0 ? lb + 1 : 2); } else if (basename(a[0]) === "coproc") { st.bg = true; a.shift(); if (a[0] === "{") a.shift(); else if (a[1] === "{") a.splice(0, 2); } else break; }
    for (let j = 0, i = 0; i < a.length; i++) { if (basename(a[i]) !== "env") continue; const pre = unwrap(a.slice(0, i)); if (pre.argv.length || pre.inline.length) break; for (j = i + 1; j < a.length; j++) { const t = a[j]; if (t === "--") { a.splice(j, 1); break; } if (t === "-" || t === "--ignore-environment" || (/^-[i0v-]+/.test(t) && !t.startsWith("--") && t.includes("i"))) envRepo = ghRepo = ghHost = true; if (t === "-C" || t === "--chdir" || /^-[i0v-]+C$/.test(t)) { if (a[j + 1] !== undefined) chdir.push(a[j + 1]); a[j] = "-C"; envRepo = ghRepo = true; j++; } else if (/^(?:--chdir=|-[i0v-]*C)(.+)/.test(t)) { chdir.push(t.replace(/^(?:--chdir=|-[i0v-]*C)/, "")); envRepo = ghRepo = true; } else if (t === "-u" || t === "--unset" || /^-[i0v-]+u$/.test(t)) { a[j] = "-u"; const v = a[j + 1] || ""; if (ENV_NAME_RE.test(v)) envRepo = true; if (GH_REPO_RE.test(v)) ghRepo = true; if (GH_HOST_RE.test(v)) ghHost = true; j++; } else if (/^(?:--unset=|-[i0v-]*u)(.+)/.test(t)) { const v = t.replace(/^(?:--unset=|-[i0v-]*u)/, ""); if (ENV_NAME_RE.test(v)) envRepo = true; if (GH_REPO_RE.test(v)) ghRepo = true; if (GH_HOST_RE.test(v)) ghHost = true; } else if (t === "-P" || t === "--altpath" || /^-[i0v-]*P$/.test(t)) { a[j] = "-P"; j++; } else if (t === "-S" || t === "--split-string" || /^-[i0v-]+S$/.test(t)) { extra.push(["env", unescEnvS(a[j + 1]), ...a.slice(j + 2)].join(" ")); a.length = i; break; } else if (/^(?:--split-string=|-[i0v-]*S)(.+)$/s.test(t)) { extra.push(["env", unescEnvS(t.replace(/^(?:--split-string=|-[i0v-]*S)/, "")), ...a.slice(j + 1)].join(" ")); a.length = i; break; } else if (!t.startsWith("-")) { if (/^[A-Za-z_]\w*=/.test(t)) { if (BAD_GIT_ENV_RE.test(t)) st.over = true; if (ENV_NAME_RE.test(t)) envRepo = true; if (GH_REPO_RE.test(t)) ghRepo = true; if (GH_HOST_RE.test(t)) ghHost = true; } else break; } } }
    const { argv, inline } = unwrap(a), wLen = inline.length ? a.length : a.length - argv.length, negated = preNeg || (inline.length || extra.length ? c.argv : c.argv.slice(0, Math.max(0, c.argv.length - argv.length))).includes("!"); if (negated) runId = ++chainSeq; prevNeg = negated;
    const masked = inhMask || negated || (p >= 0 && MASK_OP_RE.test(m.slice(end).trimEnd())), andChain = !negated ? runId : 0, wSlice = a.slice(0, wLen); if (wSlice.some((w) => BAD_GIT_ENV_RE.test(w))) st.over = true; if (wSlice.some((w) => ENV_NAME_RE.test(w))) envRepo = true; if (wSlice.some((w) => GH_REPO_RE.test(w))) ghRepo = true; if (wSlice.some((w) => GH_HOST_RE.test(w))) ghHost = true;
    const b0 = basename(argv[0]), isExp = b0 === "export" || b0 === "unset" || (/^(declare|typeset|readonly)$/.test(b0) && argv.slice(1).some((w) => w === "--export" || (/^-[A-Za-z]+$/.test(w) && w.includes("x")) || ENV_NAME_RE.test(w) || GH_REPO_RE.test(w) || GH_HOST_RE.test(w))), envWords = !argv.length && !inline.length && !extra.length ? a : (isExp ? argv.slice(1).filter((w) => !w.startsWith("-")) : []), shellEnv = envWords.some((w) => ENV_NAME_RE.test(w)), shellGhR = envWords.some((w) => GH_REPO_RE.test(w)), shellGhH = envWords.some((w) => GH_HOST_RE.test(w)), anyShellEnv = shellEnv || shellGhR || shellGhH; if ((b0 !== "unset" && envWords.some((w) => BAD_GIT_ENV_RE.test(w))) || (b0 === "git" && badGitOpts(argv))) st.over = true;
    if (argv.length || anyShellEnv || c.redirects.length) { pushed = true; out.push({ argv: argv.length || anyShellEnv ? argv : [], redirects: c.redirects, raw, heredoc: c.heredoc, nested: scope, ...(argv.length || anyShellEnv ? { wrapped: argv[0] !== c.argv[0], shellEnv, shellGhR, shellGhH } : {}), ...(inhChdir.length ? { inhChdir } : {}), ...(chdir.length ? { chdir } : {}), envRepo, ghRepo, ghHost, andChain, masked }); }
    if (c.heredoc && /^(bash|sh|zsh|dash|ksh)$/.test(basename(argv[0]))) extra.push(c.heredoc); for (const code of [...inline, ...extra]) { const ns = `${scope || 0}.${++chainSeq}`; for (const r of parseCmds(code, depth + 1, envRepo, masked, st, ghRepo, ghHost, ns, pushed ? chdir : [...inhChdir, ...chdir])) out.push(r); }
  } const ck = (r) => [r.envRepo, r.ghRepo, r.ghHost, r.heredoc || "", ...(r.inhChdir || []), ...(r.chdir || []), ...r.argv, ...r.redirects.map((x) => x.op + x.target)].join("\0"); for (const code of subs) { const ch = pushed ? [] : inhChdir; if (Array.isArray(code)) { const r1 = parseCmds(code[0], depth + 1, inhEnv, true, st, inhGhR, inhGhH, `${scope || 0}.${++chainSeq}`, ch), sn = new Set(r1.map(ck)); for (const r of r1) out.push(r); for (const r of parseCmds(code[1], depth + 1, inhEnv, true, st, inhGhR, inhGhH, `${scope || 0}.${++chainSeq}`, ch)) if (!sn.has(ck(r))) out.push(r); } else for (const r of parseCmds(code, depth + 1, inhEnv, true, st, inhGhR, inhGhH, `${scope || 0}.${++chainSeq}`, ch)) out.push(r); } return out;
}

/**
 * Classify one shell command string.
 * opts: { cwd, deployWorkflows }
 */
export function classify(command, opts = {}) {
  const full = String(command ?? ""), st = { bg: false, over: false }, src = foldCont(full, st), cmds = parseCmds(src, 0, false, false, st);
  const findings = [];
  let cwd = opts.cwd || null;
  let pendingCommit = false, repoMutated = false, branchSwitched = false, refMoved = false, ghRepoMut = false, ghHostMut = false; const commitChains = new Set();
  if (st.over) { st.bg = true; findings.push({ rule: "force-push", cwd, raw: full, unknownRepo: true, detail: "shell nesting limit exceeded (fail closed)" }, { rule: "push-main", cwd, raw: full, unknownRepo: true, detail: "shell nesting limit exceeded (fail closed)" }, { rule: "push-branch", cwd, raw: full, unknownRepo: true, ambiguousRepo: true, ambiguousRef: true, detail: "shell nesting limit exceeded (fail closed)" }); }
  const unknownRepo = cmds.some((x) => basename(x.argv[0]) === "popd" || ((x.nested || x.wrapped) && /^(cd|pushd)$/.test(basename(x.argv[0])))) || (cmds.some((x) => /^(cd|pushd|popd)$/.test(basename(x.argv[0]))) && (/[|;\n]|\balways\b|(?:^|[^$\\])\(/.test(maskShell(src)) || st.bg));
  const mutCbs = { onCommit: () => { pendingCommit = true; }, onRepoMutate: () => { repoMutated = true; }, onBranchSwitch: () => { branchSwitched = true; }, onRefMove: () => { refMoved = true; } };
  for (const c of cmds) if (c.nested && basename(c.argv[0]) === "git") gitFindings(c.argv, mutCbs, []);
  const o = { deployWorkflows: opts.deployWorkflows || DEFAULT_DEPLOY_WORKFLOWS };
  for (const c of cmds) {
    if (c.shellEnv) repoMutated = true; if (c.shellGhR) ghRepoMut = true; if (c.shellGhH) ghHostMut = true;
    const argv = c.argv;
    if (!argv.length) continue;
    const w0 = basename(argv[0]);
    if (w0 === "cd" || w0 === "pushd") { if (!c.nested) { let j = 1; while (w0 === "cd" && j < argv.length && /^-[LP]+$/.test(argv[j])) j++; const dd = argv[j] === "--" && ++j; cwd = (w0 === "pushd" && (j >= argv.length || (!dd && /^[+-]\d+$/.test(argv[j])))) || (!dd && argv[j]?.startsWith("-") && argv[j] !== "-") ? null : resolveCd(cwd, argv[j]); } continue; }
    const ctx = { cwd, raw: c.raw, heredoc: c.heredoc, full, unknownRepo: unknownRepo || repoMutated || Boolean(c.envRepo), ghRepo: ghRepoMut || Boolean(c.ghRepo), ghHost: ghHostMut || Boolean(c.ghHost), pendingCommit, chainCommit: Boolean(!c.nested && c.andChain && commitChains.has(c.andChain)), branchSwitched, refMoved, andChain: c.andChain, masked: c.masked, ...mutCbs, onChainCommit: () => { if (!c.nested && c.andChain) commitChains.add(c.andChain); } };
    if (w0 === "git") gitFindings(argv, ctx, findings);
    else if (w0 === "gh") ghFindings(argv, ctx, findings, o);
    else if (w0 === "gradlew" || w0 === "gradle") gradleFindings(argv, ctx, findings);
    else otherFindings(w0, argv, ctx, findings);
  }
  return { findings, commands: cmds, hasBackground: st.bg, over: st.over };
}
