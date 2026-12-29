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
  if (/[$`…]|:\/\//.test(s) || s.startsWith("-")) return { unknown: true };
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
  const base = { cwd, raw: ctx.raw, unknownRepo, ...(ctx.andChain ? { andChain: ctx.andChain } : {}), masked: Boolean(ctx.masked) };
  if (sub === "push") return pushFindings(args, base, out, ctx);
  if (sub === "switch" || sub === "checkout") { const dd = args.indexOf("--"); if (!(sub === "checkout" && dd >= 0 && !args.slice(0, dd).some((a) => /^-(b|B|-orphan|-detach|d)$/.test(a))) && !args.some((a) => a === "-h" || a === "--help")) { ctx.onBranchSwitch?.(); ctx.onRefMove?.(); } return; }
  if (sub === "reset") { if ((args.includes("--") ? args.slice(0, args.indexOf("--")) : args).some((a) => /^--(hard|soft|keep|merge)$/.test(a) || (!a.startsWith("-") && a !== "HEAD" && a !== "@"))) ctx.onRefMove?.(); return; }
  if (sub === "branch") { if (args.some((a) => /^-(m|M|-move)$/.test(a))) { ctx.onBranchSwitch?.(); ctx.onRefMove?.(); } else if (args.some((a) => /^-(f|-force|c|C|-copy|d|D|-delete)$/.test(a)) || args.filter((a) => !a.startsWith("-")).length >= 2) ctx.onRefMove?.(); return; }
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
  if (/^(config|remote|init|clone)$/.test(sub)) {
    const r = args.filter((a) => a !== "-v" && a !== "--verbose");
    if (!((sub === "remote" && (!r.length || r[0] === "get-url" || r[0] === "show")) || (sub === "config" && (args[0] === "list" || args[0] === "get" || (args.some((a) => /^(-l|--list|--get(?:-(?:all|regexp|urlmatch))?)$/.test(a)) && !args.some((a) => /^(-e|--edit|--add|--replace-all|--unset(?:-all)?|--(?:rename|remove)-section)$/.test(a))))))) ctx.onRepoMutate?.();
    return;
  }
  if (sub === "commit" || sub === "cherry-pick" || sub === "merge" || sub === "revert" || sub === "am") {
    if (!args.some((a) => a === "--dry-run" || a === "--no-commit" || a === "--abort" || a === "--quit" || (a === "-n" && (sub === "cherry-pick" || sub === "revert")))) ctx.onCommit?.();
    if (sub === "commit" && args.some((a) => a === "--amend" || /^--fixup=(amend|reword):/.test(a))) out.push({ rule: "amend", ...base, detail: "git commit --amend" });
    return;
  }
  if (sub === "filter-branch" || sub === "filter-repo") out.push({ rule: "rebase", ...base, detail: `history rewrite (git ${sub})` });
}

const PUSH_OPTS = ["verbose", "quiet", "repo", "all", "branches", "mirror", "delete", "tags", "dry-run", "porcelain", "force", "force-with-lease", "force-if-includes", "recurse-submodules", "thin", "receive-pack", "exec", "upload-pack", "set-upstream", "progress", "prune", "verify", "follow-tags", "signed", "atomic", "push-option", "ipv4", "ipv6"], PUSH_VAL_OPTS = new Set(["repo", "receive-pack", "exec", "upload-pack", "push-option", "recurse-submodules"]);
function pushFindings(args, base, out, ctx) {
  let fOpt = false, fLease = false, fInc = false, rForce = false, allOpt = false, mirOpt = false, del = false, onlyTags = false, dry = false, hasRepoFlag = false, unknownOpt = false;
  const pos = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]; if (a === "--" || a === "--end-of-options") { pos.push(...args.slice(k + 1)); break; }
    if (a.startsWith("--")) {
      const [name] = splitOnce(a), neg = name.startsWith("--no-"), stem = name.slice(neg ? 5 : 2), ms = PUSH_OPTS.includes(stem) ? [stem] : (stem ? PUSH_OPTS.filter((o) => o.startsWith(stem)) : []), opt = ms.length === 1 ? ms[0] : null;
      if (!opt) { unknownOpt = true; if (neg) dry = del = onlyTags = false; continue; }
      if (opt === "repo") hasRepoFlag = !neg; else if (opt === "force") fOpt = !neg; else if (opt === "force-with-lease") fLease = !neg; else if (opt === "force-if-includes") fInc = !neg; else if (opt === "all" || opt === "branches") allOpt = !neg; else if (opt === "mirror") mirOpt = !neg; else if (opt === "delete") del = !neg; else if (opt === "tags") onlyTags = !neg; else if (opt === "dry-run") dry = !neg;
      if (!neg && !a.includes("=") && PUSH_VAL_OPTS.has(opt)) k++; continue;
    }
    if (a.startsWith("-") && a.length > 1) { for (let j = 1; j < a.length; j++) { const ch = a[j]; if (ch === "o") { if (j === a.length - 1) k++; break; } if (ch === "f") fOpt = true; else if (ch === "d") del = true; else if (ch === "n") dry = true; } continue; }
    pos.push(a);
  }
  if (dry) return;
  const all = allOpt || mirOpt, refs = pos.slice(1), branches = [], branchSources = {}, colonless = [], barePush = refs.length === 0 && !all && !onlyTags && !del;
  let ambiguousRepo = Boolean(base.unknownRepo || hasRepoFlag || unknownOpt || (pos[0] && (/[$\`]/.test(pos[0]) || pos[0].startsWith("-")))), implicit = refs.length === 0 && !all && !onlyTags, ambiguousRef = all || unknownOpt, needsCurrentBranch = refs.length === 0 && !onlyTags && !del;
  base = { ...base, remote: pos[0] || null, unknownRepo: base.unknownRepo || !pos[0] || hasRepoFlag || unknownOpt };
  for (const r of refs) {
    if (r.startsWith("+")) rForce = true;
    const spec = r.replace(/^\+/, ""), idx = spec.lastIndexOf(":"), src = idx >= 0 ? spec.slice(0, idx) : spec, dst = idx >= 0 ? spec.slice(idx + 1) : spec;
    if (spec === ":") { out.push({ rule: "push-main", ...base, detail: "matching refspec ':' also pushes main" }); ambiguousRepo = ambiguousRef = needsCurrentBranch = implicit = true; continue; }
    if (/^(?:(?:refs\/)?heads\/)?(main|master)$/i.test(dst)) out.push({ rule: "push-main", ...base, detail: del ? `delete ${dst}` : `push to ${dst}` });
    else if (dst === "HEAD" || dst === "@") implicit = true;
    if (!del && src !== "" && !dst.startsWith("refs/tags/")) {
      if (idx < 0) colonless.push(spec);
      const branch = dst.replace(/^(?:refs\/)?heads\//, "");
      if (/[$\`*?\[\\]/.test(dst) || dst.startsWith("-") || branch.startsWith("-")) ambiguousRef = true;
      else if (branch === "HEAD" || branch === "@" || branch === "") { needsCurrentBranch = true; if (src) branchSources.HEAD = src; }
      else { if (!branches.includes(branch)) branches.push(branch); branchSources[branch] = src || "HEAD"; }
    }
  }
  if (fOpt || fLease || fInc || rForce) out.push({ rule: "force-push", ...base, detail: "force push" });
  if (all) out.push({ rule: "push-main", ...base, detail: "--all/--mirror also pushes main" });
  if (ctx?.branchSwitched && needsCurrentBranch) ambiguousRef = true;
  if (implicit) out.push({ rule: "push-implicit", ...base, remote: pos[0] || null, branchSwitched: Boolean(ctx?.branchSwitched), barePush });
  if (!del && (branches.length > 0 || needsCurrentBranch || ambiguousRef)) out.push({ rule: "push-branch", ...base, remote: pos[0] || null, branches, branchSources, colonless, pendingCommit: Boolean(ctx?.pendingCommit), refMoved: Boolean(ctx?.refMoved), branchSwitched: Boolean(ctx?.branchSwitched), needsCurrentBranch, ambiguousRepo, ambiguousRef, barePush });
}

const PR_EDIT_VALUE = new Set(["--add-reviewer", "--remove-reviewer", "--add-label", "--remove-label", "--add-assignee", "--remove-assignee", "--add-project", "--remove-project", "--attach", "-t", "--title", "-b", "--body", "-F", "--body-file", "-B", "--base", "-m", "--milestone"]);
const PR_MERGE_VALUE = new Set(["-t", "--subject", "-b", "--body", "-F", "--body-file", "-A", "--author-email", "--match-head-commit"]);

function ghFindings(argv, ctx, out, opts) {
  let repo = null;
  const rest = [];
  for (let k = 1; k < argv.length; k++) {
    const a = argv[k];
    if (a === "--") { rest.push(...argv.slice(k)); break; }
    const values = rest[0] === "pr" && (rest[1] === "edit" ? PR_EDIT_VALUE : rest[1] === "merge" ? PR_MERGE_VALUE : null);
    if (values && values.has(a)) {
      rest.push(a);
      if (k + 1 < argv.length) rest.push(argv[++k]);
      continue;
    }
    if (a === "-R" || a === "--repo") { repo = argv[k + 1]; k++; continue; }
    if (a.startsWith("--repo=")) { repo = a.slice(7); continue; }
    if (/^-R[\w./:-]+$/.test(a)) { repo = a.slice(2); continue; }
    rest.push(a);
  }
  const base = { cwd: ctx.cwd, raw: ctx.raw, repo: normRepo(repo), unknownRepo: !!repo && !/^(?:[\w.-]+\/[\w.-]+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?)$/.test(repo), ...(ctx.andChain ? { andChain: ctx.andChain } : {}), masked: Boolean(ctx.masked) };
  const [group, sub, ...args] = rest;
  if (group === "pr" && sub === "merge") {
    let prRef = null, matchHead = null;
    const flags = {};
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === "--") { if (prRef === null && args[k + 1] !== undefined) prRef = args[k + 1]; break; }
      if (a.startsWith("--") && a.includes("=")) { const [nm, v] = splitOnce(a); if (nm === "--match-head-commit") matchHead = v; flags[nm] = true; continue; }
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

const ENV_NAME_RE = /^(?:GIT_(?:EXEC_PATH|DIR|WORK_TREE|COMMON_DIR|NAMESPACE|SSH|SSH_COMMAND|PROXY_COMMAND|CONFIG\w*)|HOME|XDG_CONFIG_HOME)(?:=|$)/, BG_RE = /(?<![&><;|])&(?!&|>)/, MASK_OP_RE = /[|;\n]|(?<![&><;|])&(?!&|>)/, unescEnvS = (x) => String(x || "").replace(/\\([_stn])/g, (_, ch) => (ch === "n" ? "\n" : " ")), san = (t) => t.replace(/[^\w@./:-]/g, "_"), bt = (u, dq) => u.replace(/\\\n/g, "").replace(dq ? /\\([\\$`"])/g : /\\([\\$`])/g, "$1");
let chainSeq = 0;
function closeD(s, i) { for (; i < s.length; i++) { const c = s[i]; if (c === "\\") i++; else if (c === '"') return i; else if (c === "$" && s[i + 1] === "(") i = closeP(s, i + 2); else if (c === "$" && s[i + 1] === "{") i = closeP(s, i + 2, "{", "}", true); else if (c === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; } } return s.length; }
function closeP(s, i, o = "(", cl = ")", dq = false) { for (let d = 1; i < s.length; i++) { const c = s[i]; if (c === "\\") i++; else if (!dq && c === "$" && s[i + 1] === "'") { for (i += 2; i < s.length && s[i] !== "'"; i++) if (s[i] === "\\") i++; } else if (c === "'") { const j = s.indexOf("'", i + 1); i = j < 0 ? s.length : j; } else if (c === '"') i = closeD(s, i + 1); else if (c === "$" && s[i + 1] === "(") i = closeP(s, i + 2); else if (c === "$" && s[i + 1] === "{") i = closeP(s, i + 2, "{", "}", dq); else if (c === "`") { for (i++; i < s.length && s[i] !== "`"; i++) if (s[i] === "\\") i++; } else if (o === "(" && c === "#" && (!i || /[\s;&|()<>]/.test(s[i - 1]))) { const j = s.indexOf("\n", i); i = j < 0 ? s.length : j; } else if (c === o) d++; else if (c === cl && !--d) return i; } return s.length; }
function scanExp(s, subs, raw = false, inDq = false) { const dq = raw || inDq; for (let i = 0, n = s.length; i < n; i++) { const c = s[i]; if (c === "\\") { i++; continue; } if (!dq && c === "$" && s[i + 1] === "'") { for (i += 2; i < n && s[i] !== "'"; i++) if (s[i] === "\\") i++; continue; } if (!dq && c === "'") { const j = s.indexOf("'", i + 1); i = j < 0 ? n : j; continue; } if (!raw && c === '"') { const k = closeD(s, i + 1); scanExp(s.slice(i + 1, k), subs, true, true); i = k; continue; } if ((c === "$" || (!dq && (c === "<" || c === ">"))) && s[i + 1] === "(") { const k = closeP(s, i + 2); if (c === "$" && s[i + 2] === "(" && closeP(s, i + 3) + 1 === k) scanExp(s.slice(i + 3, k - 1), subs); else subs.push(s.slice(i + 2, k)); i = k; } else if (c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}", dq); scanExp(s.slice(i + 2, k), subs, false, dq); i = k; } else if (c === "`") { let k = i + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; subs.push(bt(s.slice(i + 1, k), dq)); i = k; } } }
function maskShell(s, subs = [], skip = new Uint8Array(s.length), s2Out = null) {
  let m = "", w = "", i = 0, n = s.length; const sp = (k) => " ".repeat(Math.max(0, k)), hdocs = [];
  while (i < n) {
    const c = s[i]; if (c === "\n" && hdocs.length) { let j = i + 1; for (const h of hdocs) { const b0 = j; let bEnd = n; while (j < n) { const e = s.indexOf("\n", j), ln = s.slice(j, e < 0 ? n : e); if ((h.strip ? ln.replace(/^\t+/, "") : ln) === h.delim) { bEnd = j; j = e < 0 ? n : e; break; } j = e < 0 ? n : e + 1; } if (!h.qd) scanExp(s.slice(b0, bEnd), subs, true, true); } hdocs.length = 0; skip.fill(1, i + 1, j); m += "\n" + sp(j - i - 1); w += s.slice(i, j); i = j; continue; }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<") { const strip = s[i + 2] === "-"; let j = i + (strip ? 3 : 2), d = "", qd = false; while (j < n && (s[j] === " " || s[j] === "\t")) j++; const w0 = j; while (j < n && !/[\s;|&()<>]/.test(s[j])) { if (s[j] === "\\") { qd = true; d += s[j + 1] || ""; j += 2; } else if (s[j] === "'" || s[j] === '"') { qd = true; const q = s[j++], k = s.indexOf(q, j); d += s.slice(j, k < 0 ? n : k); j = k < 0 ? n : k + 1; } else d += s[j++]; } if (d) hdocs.push({ delim: d, strip, qd }); skip.fill(1, w0, j); m += s.slice(i, w0) + sp(j - w0); w += s.slice(i, j); i = j; continue; }
    if (c === "\\") { const e = Math.min(n, i + 2); if (i + 1 < n) skip[i + 1] = 1; m += sp(e - i); w += s.slice(i, e); i = e; } else if (c === "'") { const j = s.indexOf("'", i + 1), e = j < 0 ? n : j + 1; skip.fill(1, i + 1, e); m += sp(e - i); w += s.slice(i, e); i = e; } else if (c === "$" && s[i + 1] === "'") { let j = i + 2; while (j < n && s[j] !== "'") j += s[j] === "\\" ? 2 : 1; const e = Math.min(n, j + 1); skip.fill(1, i + 1, e); m += sp(e - i); w += s.slice(i, e); i = e; }
    else if (c === '"') { let j = i + 1, q = '"'; while (j < n && s[j] !== '"') { if (s[j] === "\\") { q += s.slice(j, Math.min(n, j + 2)); j += 2; } else if (s[j] === "$" && s[j + 1] === "(") { const k = closeP(s, j + 2), e2 = Math.min(n, k + 1); if (s[j + 2] === "(" && closeP(s, j + 3) + 1 === k) scanExp(s.slice(j + 3, k - 1), subs); else subs.push(s.slice(j + 2, k)); q += "$(" + san(s.slice(j + 2, k)) + (k < n ? ")" : ""); j = e2; } else if (s[j] === "$" && s[j + 1] === "{") { const k = closeP(s, j + 2, "{", "}", true), e2 = Math.min(n, k + 1); scanExp(s.slice(j + 2, k), subs, false, true); q += "${" + san(s.slice(j + 2, k)) + (k < n ? "}" : ""); j = e2; } else if (s[j] === "`") { let k = j + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; const e2 = Math.min(n, k + 1); subs.push(bt(s.slice(j + 1, k), true)); q += "`" + san(s.slice(j + 1, k)) + (k < n ? "`" : ""); j = e2; } else q += s[j++]; } const e = Math.min(n, j + 1); if (j < n) q += '"'; skip.fill(1, i + 1, e); m += sp(e - i); w += q; i = e; }
    else if ((c === "$" || c === "<" || c === ">") && s[i + 1] === "(") { const k = closeP(s, i + 2), e = Math.min(n, k + 1); if (c === "$" && s[i + 2] === "(" && closeP(s, i + 3) + 1 === k) scanExp(s.slice(i + 3, k - 1), subs); else subs.push(s.slice(i + 2, k)); skip.fill(1, i + 1, e); m += sp(e - i); w += c + "(" + san(s.slice(i + 2, k)) + (k < n ? ")" : ""); i = e; } else if (c === "$" && s[i + 1] === "{") { const k = closeP(s, i + 2, "{", "}"), e = Math.min(n, k + 1); scanExp(s.slice(i + 2, k), subs); skip.fill(1, i + 1, e); m += sp(e - i); w += "${" + san(s.slice(i + 2, k)) + (k < n ? "}" : ""); i = e; }
    else if (c === "`") { let k = i + 1; while (k < n && s[k] !== "`") k += s[k] === "\\" ? 2 : 1; const e = Math.min(n, k + 1); subs.push(bt(s.slice(i + 1, k), false)); skip.fill(1, i + 1, e); m += sp(e - i); w += "`" + san(s.slice(i + 1, k)) + (k < n ? "`" : ""); i = e; } else if (c === "#" && (!i || /[\s;&|()<>]/.test(s[i - 1]))) { const j = s.indexOf("\n", i), e = j < 0 ? n : j; skip.fill(1, i, e); m += sp(e - i); w += s.slice(i, e); i = e; } else { m += c; w += c; i++; }
  }
  if (s2Out) s2Out.s = w; return m;
}
function parseCmds(src, depth = 0, inhEnv = false, inhMask = false, st = { bg: false }) {
  const out = []; if (depth > 6) return out; const subs = [], skip = new Uint8Array(src.length), box = { s: src }, m = maskShell(src, subs, skip, box), s2 = box.s; if (BG_RE.test(m)) st.bg = true; let cur = 0, runId = ++chainSeq, prevNeg = false;
  for (const c of splitCommands(s2, 0)) {
    if (c.nested) continue; let p = c.raw ? s2.indexOf(c.raw, cur) : -1; while (p >= 0 && skip[p]) p = s2.indexOf(c.raw, p + 1); let end = cur;
    if (c.raw) { if (p >= 0) { if (cur > 0 && (prevNeg || /[()|;\n]|(?<![&><;|])&(?!&|>)/.test(m.slice(cur, p)))) runId = ++chainSeq; end = p + c.raw.length; cur = end; } else runId = ++chainSeq; }
    const raw = p >= 0 ? src.slice(p, end) : c.raw, a = c.argv.slice(), extra = []; let envRepo = inhEnv;
    for (let j = 0, i = 0; i < a.length; i++) {
      if (basename(a[i]) !== "env") continue; const pre = unwrap(a.slice(0, i)); if (pre.argv.length || pre.inline.length) break;
      for (j = i + 1; j < a.length; j++) {
        const t = a[j]; if (t === "--") { a.splice(j, 1); break; } if (t === "-" || t === "--ignore-environment" || (/^-[i0v-]+/.test(t) && !t.startsWith("--") && t.includes("i"))) envRepo = true;
        if (t === "-C" || t === "--chdir" || /^-[i0v-]+C$/.test(t)) { a[j] = "-C"; envRepo = true; j++; } else if (/^--chdir=|^-[i0v-]*C.+/.test(t)) envRepo = true; else if (t === "-u" || t === "--unset" || /^-[i0v-]+u$/.test(t)) { a[j] = "-u"; if (ENV_NAME_RE.test(a[j + 1] || "")) envRepo = true; j++; } else if (/^(?:--unset=|-[i0v-]*u)(.+)/.test(t)) { if (ENV_NAME_RE.test(t.replace(/^(?:--unset=|-[i0v-]*u)/, ""))) envRepo = true; }
        else if (t === "-P" || t === "--altpath" || /^-[i0v-]*P$/.test(t)) { a[j] = "-P"; j++; } else if (t === "-S" || t === "--split-string" || /^-[i0v-]+S$/.test(t)) { extra.push(["env", unescEnvS(a[j + 1]), ...a.slice(j + 2)].join(" ")); a.length = i; break; } else if (/^(?:--split-string=|-[i0v-]*S)(.+)$/s.test(t)) { extra.push(["env", unescEnvS(t.replace(/^(?:--split-string=|-[i0v-]*S)/, "")), ...a.slice(j + 1)].join(" ")); a.length = i; break; } else if (!t.startsWith("-")) { if (/^[A-Za-z_]\w*=/.test(t)) { if (ENV_NAME_RE.test(t)) envRepo = true; } else break; }
      }
    }
    const { argv, inline } = unwrap(a), wLen = inline.length ? a.length : a.length - argv.length, negated = (inline.length || extra.length ? c.argv : c.argv.slice(0, Math.max(0, c.argv.length - argv.length))).includes("!"); if (negated) runId = ++chainSeq; prevNeg = negated;
    const masked = inhMask || negated || (p >= 0 && MASK_OP_RE.test(m.slice(end).trimEnd())), andChain = !negated ? runId : 0; if (a.slice(0, wLen).some((w) => ENV_NAME_RE.test(w))) envRepo = true;
    const shellEnv = (!argv.length && !inline.length && !extra.length && c.argv.some((w) => ENV_NAME_RE.test(w))) || (/^(export|unset)$/.test(basename(argv[0])) && argv.slice(1).some((w) => ENV_NAME_RE.test(w)));
    if (argv.length || shellEnv || c.redirects.length) out.push({ argv: argv.length || shellEnv ? argv : [], redirects: c.redirects, raw, heredoc: c.heredoc, nested: depth > 0, ...(argv.length || shellEnv ? { wrapped: argv[0] !== c.argv[0], shellEnv } : {}), envRepo, andChain, masked });
    if (c.heredoc && /^(bash|sh|zsh|dash|ksh)$/.test(basename(argv[0]))) extra.push(c.heredoc); for (const code of [...inline, ...extra]) for (const r of parseCmds(code, depth + 1, envRepo, masked, st)) out.push({ ...r, nested: true });
  }
  for (const code of subs) for (const r of parseCmds(code, depth + 1, inhEnv, true, st)) out.push({ ...r, nested: true }); return out;
}

/**
 * Classify one shell command string.
 * opts: { cwd, deployWorkflows }
 */
export function classify(command, opts = {}) {
  const full = String(command ?? ""), src = full.replace(/\\\r\n/g, "\\\n"), st = { bg: false }, cmds = parseCmds(src, 0, false, false, st);
  const findings = [];
  let cwd = opts.cwd || null;
  let pendingCommit = false, repoMutated = false, branchSwitched = false, refMoved = false;
  const unknownRepo = cmds.some((x) => basename(x.argv[0]) === "popd" || ((x.nested || x.wrapped) && /^(cd|pushd)$/.test(basename(x.argv[0])))) || (cmds.some((x) => /^(cd|pushd|popd)$/.test(basename(x.argv[0]))) && (/[|;\n]|(?:^|[^$\\])\(/.test(maskShell(src)) || st.bg));
  const mutCbs = { onCommit: () => { pendingCommit = true; }, onRepoMutate: () => { repoMutated = true; }, onBranchSwitch: () => { branchSwitched = true; }, onRefMove: () => { refMoved = true; } };
  for (const c of cmds) if (c.nested && basename(c.argv[0]) === "git") gitFindings(c.argv, mutCbs, []);
  const o = { deployWorkflows: opts.deployWorkflows || DEFAULT_DEPLOY_WORKFLOWS };
  for (const c of cmds) {
    if (c.shellEnv) repoMutated = true;
    const argv = c.argv;
    if (!argv.length) continue;
    const w0 = basename(argv[0]);
    if (w0 === "cd" || w0 === "pushd") { if (!c.nested) { let j = 1; while (w0 === "cd" && j < argv.length && /^-[LP]+$/.test(argv[j])) j++; const dd = argv[j] === "--" && ++j; cwd = (w0 === "pushd" && (j >= argv.length || (!dd && /^[+-]\d+$/.test(argv[j])))) || (!dd && argv[j]?.startsWith("-") && argv[j] !== "-") ? null : resolveCd(cwd, argv[j]); } continue; }
    const ctx = { cwd, raw: c.raw, heredoc: c.heredoc, full, unknownRepo: unknownRepo || repoMutated || Boolean(c.envRepo), pendingCommit, branchSwitched, refMoved, andChain: c.andChain, masked: c.masked, ...mutCbs };
    if (w0 === "git") gitFindings(argv, ctx, findings);
    else if (w0 === "gh") ghFindings(argv, ctx, findings, o);
    else if (w0 === "gradlew" || w0 === "gradle") gradleFindings(argv, ctx, findings);
    else otherFindings(w0, argv, ctx, findings);
  }
  return { findings, commands: cmds, hasBackground: st.bg };
}
