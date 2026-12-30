import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { normRepo } from "./classify.mjs";

const GH_TIMEOUT_MS = 8000;
const GIT_TIMEOUT_MS = 4000;

function isExec(p) {
  try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; }
}

function versionKey(dir) {
  const m = dir.match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]) : 0;
}

/** Find a gh binary. The extension process may have a short PATH, so also try known places. */
export function findBinary(name, extra = []) {
  const dirs = [...extra, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", ...String(process.env.PATH || "").split(path.delimiter)];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, name);
    if (isExec(p)) return p;
  }
  return null;
}

export function findGh() {
  if (process.env.WORK_LEDGER_GH && isExec(process.env.WORK_LEDGER_GH)) return process.env.WORK_LEDGER_GH;
  const found = findBinary("gh");
  if (found) return found;
  const cache = path.join(os.homedir(), "Library", "Caches");
  try {
    const dirs = fs.readdirSync(cache).filter((d) => d.startsWith("copilot-desktop-gh-")).sort((a, b) => versionKey(b) - versionKey(a));
    for (const d of dirs) { const p = path.join(cache, d, "gh"); if (isExec(p)) return p; }
  } catch { /* no cache dir */ }
  return null;
}

export function run(bin, args, { cwd, timeoutMs = GH_TIMEOUT_MS, env } = {}) {
  return new Promise((resolve) => {
    if (!bin) { resolve({ code: -1, stdout: "", stderr: "binary not found" }); return; }
    execFile(bin, args, { cwd: cwd || undefined, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: env || { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : -1) : 0;
      resolve({ code, stdout: String(stdout || ""), stderr: String(stderr || (err && err.message) || "") });
    });
  });
}

function existingDir(d) {
  try { return d && fs.statSync(d).isDirectory() ? d : null; } catch { return null; }
}

const COPILOT_REVIEWER_RE = /^copilot-pull-request-reviewer(?:\[bot\])?$/i, NO_PR_RE = /no pull requests found|could not resolve to a PullRequest/i, GH_HOST_MENTION_RE = /(?:^|[@./:])github\.com\.?(?:[:/?#]|$)/i, decPct = (x) => String(x || "").replace(/%[0-7][0-9a-fA-F]/g, (m) => decodeURIComponent(m));
export function parseGithubRemoteUrl(url) { const s = typeof url === "string" ? url.trim() : "", hasFrag = /^[a-z+.-]+:\/\//i.test(s) && /[?#]/.test(s), clean = hasFrag ? s.replace(/[?#][\s\S]*$/, "") : s; if (!s) return { repo: null, mentionsGithub: false }; const u = clean.match(/^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:([^/@\s]+)@)?([^/:@\s]+)(?::\d+)?\/([^\s]*)$/i) || clean.match(/^(?:([^/@:\s]+)@)?([^/:\s]+):([^\s]+)$/); if (!u || !/^(?:ssh\.)?github\.com$/i.test(decPct(u[2]))) return { repo: null, mentionsGithub: GH_HOST_MENTION_RE.test(decPct(s)) }; const pm = !hasFrag && !/%(?![0-9a-fA-F]{2})/.test(u[1] || "") ? decPct(u[3]).match(/^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/) : null; return { repo: pm ? pm[1].toLowerCase() : null, mentionsGithub: true }; }
export function parseCopilotReviews(reviews) { const seen = new Set(), copilotReviews = []; let total = 0; for (const r of Array.isArray(reviews) ? reviews : []) if (COPILOT_REVIEWER_RE.test(r?.author?.login || "")) { total++; const sha = typeof r?.commit?.oid === "string" && r?.commit?.oid ? r.commit.oid : null; if (!sha || !seen.has(sha)) { if (sha) seen.add(sha); copilotReviews.push({ sha, state: typeof r?.state === "string" ? r.state : null }); } } return { copilotRounds: copilotReviews.length, copilotReviews, copilotReviewTotal: total }; }

/** Real lookups. Every function returns null on failure; callers decide fail-open or fail-closed. */
export function makeLookups({ gh = findGh(), git = findBinary("git") || "/usr/bin/git" } = {}) {
  const ghJson = async (args, cwd) => {
    const r = await run(gh, args, { cwd: existingDir(cwd) });
    if (r.code !== 0) return null;
    try { return JSON.parse(r.stdout); } catch { return null; }
  };
  const gitOut = async (cwd, args) => {
    const dir = existingDir(cwd);
    if (!dir) return null;
    const r = await run(git, ["-C", dir, ...args], { timeoutMs: GIT_TIMEOUT_MS });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const pr = (d) => (d && d.headRefOid ? { pr: d.number, number: d.number, sha: d.headRefOid, state: d.state, branch: d.headRefName, repo: d.url ? normRepo(d.url.replace(/\/pull\/\d+.*$/, "")) : null, ...(Array.isArray(d.reviews) ? parseCopilotReviews(d.reviews) : {}), ...(Array.isArray(d.reviewRequests) ? { copilotRequested: d.reviewRequests.some((r) => COPILOT_REVIEWER_RE.test(r?.login || r?.name || r?.slug || "")) } : {}) } : null);
  const FIELDS = "number,headRefOid,state,headRefName,url,reviews,reviewRequests";
  const numPrState = async (repo, b, cwd) => { const r = await run(gh, ["pr", "list", "--head", b, "--state", "open", "--limit", "5", ...(repo ? ["-R", repo] : []), "--json", `${FIELDS},isCrossRepository`], { cwd: existingDir(cwd) }); if (r.code !== 0) return { status: "error", pr: null }; try { const a = JSON.parse(r.stdout); if (!Array.isArray(a)) return { status: "error", pr: null }; const m = a.filter((x) => x && !x.isCrossRepository && (!x.headRefName || x.headRefName === b)).map(pr).filter(Boolean).sort((x, y) => (y.copilotRounds ?? 0) - (x.copilotRounds ?? 0)); return m.length ? { status: "ok", pr: m[0] } : { status: "none", pr: null }; } catch { return { status: "error", pr: null }; } };
  return {
    gh,
    async prHead(repo, number) {
      if (!repo || !number) return null;
      return pr(await ghJson(["pr", "view", String(number), "-R", repo, "--json", FIELDS]));
    },
    async prForBranch(repo, branch, cwd) {
      if (!branch || branch.startsWith("-")) return null; if (/^\d+$/.test(branch)) return (await numPrState(repo, branch, cwd)).pr; const info = pr(await ghJson(["pr", "view", branch, ...(repo ? ["-R", repo] : []), "--json", FIELDS], cwd)); return info && (!info.branch || info.branch === branch) ? info : null;
    },
    async prPushState(repo, branch, cwd) {
      if (!branch || branch.startsWith("-")) return { status: branch ? "error" : "none", pr: null }; if (/^\d+$/.test(branch)) return numPrState(repo, branch, cwd); const r = await run(gh, ["pr", "view", branch, ...(repo ? ["-R", repo] : []), "--json", FIELDS], { cwd: existingDir(cwd) }); if (r.code !== 0) return { status: NO_PR_RE.test(`${r.stderr || ""}\n${r.stdout || ""}`) ? "none" : "error", pr: null };
      let d = null; try { d = JSON.parse(r.stdout); } catch { return { status: "error", pr: null }; } const b = pr(d); return !b ? { status: "error", pr: null } : b.branch && b.branch !== branch ? { status: "none", pr: null } : { status: "ok", pr: b };
    },
    async prCurrent(cwd) {
      if (!existingDir(cwd)) return null;
      return pr(await ghJson(["pr", "view", "--json", FIELDS], cwd));
    },
    async runWorkflow(repo, runId, cwd) {
      const d = await ghJson(["run", "view", String(runId), ...(repo ? ["-R", repo] : []), "--json", "workflowName,name"], cwd);
      return d ? d.workflowName || d.name || null : null;
    },
    async jobWorkflow(repo, jobId) {
      if (!repo) return null;
      const d = await ghJson(["api", `repos/${repo}/actions/jobs/${jobId}`]);
      return d ? d.workflow_name || null : null;
    },
    gitBranch: (cwd) => gitOut(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
    gitHead: (cwd) => gitOut(cwd, ["rev-parse", "HEAD"]),
    gitRev: (cwd, ref = "HEAD") => (!ref || ref.startsWith("-") ? Promise.resolve(null) : gitOut(cwd, ["rev-parse", "--verify", "--end-of-options", ref.startsWith(":/") ? ref : `${ref}^{commit}`])),
    gitRoot: (cwd) => gitOut(cwd, ["rev-parse", "--show-toplevel"]),
    async gitTracked(cwd, file) {
      return (await gitOut(cwd, ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", file])) !== null;
    },
    async gitReviewedClean(cwd) {
      const [status, flags, entries] = await Promise.all([
        gitOut(cwd, ["--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.ignoreStat=false", "-c", "core.untrackedCache=false", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]),
        gitOut(cwd, ["ls-files", "-v", "-z"]),
        gitOut(cwd, ["ls-files", "--stage", "-z"]),
      ]);
      if (status !== "" || flags === null || entries === null || flags.split("\0").some(line => /^[a-zS] /.test(line))) return false;
      // Hash actual bytes: Git status can trust unchanged size and timestamps.
      for (const entry of entries.split("\0").filter(Boolean)) {
        const m = entry.match(/^(100644|100755) ([a-f0-9]{40}) 0\t([\s\S]+)$/);
        if (!m) return false; // Reject symlinks, submodules, and unresolved index stages.
        try {
          const file = path.join(cwd, m[3]);
          if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) return false;
          const bytes = fs.readFileSync(file);
          const hash = crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
          if (hash !== m[2]) return false;
        } catch { return false; }
      }
      return true;
    },
    async gitDirty(cwd) {
      const out = await gitOut(cwd, ["status", "--porcelain"]);
      return out === null ? null : out.length > 0;
    },
    async scopeRepo(cwd, remote) {
      const target = remote || "origin";
      if (!target || /[:/\\]|^-|[\r\n\0]/.test(target)) return null;
      const urls = await gitOut(cwd, ["remote", "get-url", ...(remote !== undefined ? ["--push", "--all"] : []), "--", target]);
      if (!urls) return null;
      const repos = urls.split("\n").map((url) => {
        const m = url.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/);
        return m ? m[1].toLowerCase() : null;
      });
      return repos.every((r) => r && r === repos[0]) ? repos[0] : null;
    },
    async pushRemote(cwd, b) { const br = b && b !== "HEAD" ? b : null, def = (await gitOut(cwd, ["config", "--get", "remote.pushDefault"])) || "origin"; if (br) return (await gitOut(cwd, ["config", "--get", `branch.${br}.pushRemote`])) || (def !== "origin" ? def : null) || (await gitOut(cwd, ["config", "--get", `branch.${br}.remote`])) || def; const rx = await gitOut(cwd, ["config", "--get-regexp", "^branch\\..*\\.(pushremote|remote)$"]); return rx && rx.split("\n").some((l) => { const m = l.trim().match(/^branch\..*\.(?:pushremote|remote)\s+(\S+)$/i); return m && m[1] !== def; }) ? null : def; },
    async pushTargets(cwd, remote, b, cli) { const okR = Boolean(remote && !remote.startsWith("-") && !/[\r\n\0]/.test(remote)), wildMain = (p) => { if (!/[*?\[]/.test(p) || p.startsWith("refs/tags/")) return false; try { const re = new RegExp("^" + p.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!([^\]]*)\]/g, "[^$1]") + "$", "i"); return ["main", "master", "heads/main", "heads/master", "refs/heads/main", "refs/heads/master"].some((m) => re.test(m)); } catch { return true; } }; if (okR && (await gitOut(cwd, ["config", "--bool", "--get", `remote.${remote}.mirror`])) === "true") return { branches: [], branchSources: {}, main: true, force: true, ambiguous: true, overridesDefault: true }; const t = okR ? await gitOut(cwd, ["config", "--get-all", `remote.${remote}.push`]) : null, rules = t ? t.split("\n").map((s) => s.trim()).filter(Boolean) : [], def = ((await gitOut(cwd, ["config", "--get", "push.default"])) || "simple").toLowerCase(), upMode = def === "upstream" || def === "tracking"; if (cli?.length) { if (!rules.length && !upMode) return { branches: [], branchSources: {}, main: false, force: false, ambiguous: false, overridesDefault: false }; const branches = [], branchSources = {}; let main = false, force = false, ambiguous = false; for (const c of cli) { if (c === "HEAD" || c === "@") { for (const raw of rules) if (raw.replace(/^\+/, "") === ":") { main = ambiguous = true; if (raw.startsWith("+")) force = true; } if (!b || b === "HEAD") ambiguous = true; else if (/^(main|master)$/i.test(b)) main = true; else { if (!branches.includes(b)) branches.push(b); branchSources[b] = c; } continue; } const full = c.startsWith("refs/") ? c : (!c.startsWith("-") ? await gitOut(cwd, ["rev-parse", "--symbolic-full-name", c]) : null); if (!full) { ambiguous = true; continue; } let hit = false; for (const raw of rules) { const f = raw.startsWith("+"), s = raw.replace(/^\+/, ""), i = s.lastIndexOf(":"); let d = null; if (s === ":") { main = ambiguous = true; if (f) force = true; hit = true; continue; } if (i >= 0) { const rs = s.slice(0, i), rd = s.slice(i + 1); if (rs.includes("*")) { const [p0, p1] = rs.split("*"); if (full.startsWith(p0) && full.endsWith(p1) && full.length >= p0.length + p1.length) d = rd.includes("*") ? rd.replace("*", full.slice(p0.length, full.length - p1.length)) : rd; } else if (rs === full) d = rd || full; } if (d === null) continue; hit = true; if (f) force = true; if (d.startsWith("refs/tags/")) continue; const br = d.replace(/^(?:refs\/)?heads\//, ""); if (/^(main|master)$/i.test(br) || wildMain(d)) main = true; else if ((d.startsWith("refs/") && !d.startsWith("refs/heads/")) || /[*?\[\\]/.test(d) || !br || br === "HEAD" || br === "@" || br.startsWith("-")) ambiguous = true; else { if (!branches.includes(br)) branches.push(br); branchSources[br] = c; } } if (!hit) { if (full.startsWith("refs/tags/")) continue; if (!full.startsWith("refs/heads/")) ambiguous = true; else { let cBr = full.slice(11); if (upMode && (await gitOut(cwd, ["config", "--get", `branch.${cBr}.remote`]))) { const mr = await gitOut(cwd, ["config", "--get", `branch.${cBr}.merge`]); if (mr) { if (mr.startsWith("refs/tags/")) continue; cBr = mr.replace(/^(?:refs\/)?heads\//, ""); } } if (/^(main|master)$/i.test(cBr)) main = true; else if (!cBr || cBr === "HEAD" || cBr === "@" || cBr.startsWith("-") || /[*?\[\\]/.test(cBr) || (cBr.startsWith("refs/") && !cBr.startsWith("refs/heads/"))) ambiguous = true; else { if (!branches.includes(cBr)) branches.push(cBr); branchSources[cBr] = c; } } } } return { branches, branchSources, main, force, ambiguous, overridesDefault: true }; } if (rules.length) { const branches = [], branchSources = {}; let main = false, force = false, ambiguous = false; for (const raw of rules) { if (raw.startsWith("+")) force = true; const s = raw.replace(/^\+/, ""), i = s.lastIndexOf(":"), src = i >= 0 ? s.slice(0, i) : s, d = i >= 0 ? s.slice(i + 1) : s; if (s === ":") { main = ambiguous = true; continue; } if (d.startsWith("refs/tags/")) continue; let br = d.replace(/^(?:refs\/)?heads\//, ""); if (!src) { if (/^(main|master)$/i.test(br) || /[*?\[\\]/.test(d)) main = true; continue; } if ((br === "HEAD" || br === "@") && b && b !== "HEAD") br = b; if (/^(main|master)$/i.test(br) || wildMain(d)) main = true; else if (/[*?\[\\]/.test(d) || /[*?\[\\]/.test(src)) ambiguous = true; else if (!br || br === "HEAD" || br === "@" || br.startsWith("-")) ambiguous = true; else { if (!branches.includes(br)) branches.push(br); branchSources[br] = src || "HEAD"; } } return { branches, branchSources, main, force, ambiguous, overridesDefault: true }; } if (def === "matching") return { branches: [], branchSources: {}, main: true, force: false, ambiguous: true, overridesDefault: true }; if (upMode && b && b !== "HEAD") { const mr = await gitOut(cwd, ["config", "--get", `branch.${b}.merge`]), br = mr ? mr.replace(/^(?:refs\/)?heads\//, "") : ""; if (br) return { branches: /^(main|master)$/i.test(br) ? [] : [br], branchSources: /^(main|master)$/i.test(br) ? {} : { [br]: "HEAD" }, main: /^(main|master)$/i.test(br), force: false, ambiguous: br.startsWith("-"), overridesDefault: true }; } return { branches: [], branchSources: {}, main: false, force: false, ambiguous: false, overridesDefault: false }; },
    async pushRepos(cwd, remote) { const dir = existingDir(cwd); if (!dir || !(await gitOut(dir, ["rev-parse", "--git-dir"]))) return { repos: [], totalUrls: 0, mentionsGithub: true }; const target = remote || "origin"; if (!target || target.startsWith("-")) return { repos: [], totalUrls: 0, mentionsGithub: false }; let urls = await gitOut(dir, ["remote", "get-url", "--push", "--all", "--", target]); if (!urls) { let rw = (await gitOut(dir, ["ls-remote", "--get-url", "--", target])) || target, best = "", base = ""; const cfg = await run(git, ["-C", dir, "config", "--null", "--get-regexp", "^url\\..*\\.pushinsteadof$"], { timeoutMs: GIT_TIMEOUT_MS }); if (cfg.code === 0) for (const rec of cfg.stdout.split("\0")) { const m = rec.match(/^url\.([^\n]+)\.pushinsteadof\n([\s\S]*)$/i); if (m && m[2] && target.startsWith(m[2]) && m[2].length > best.length) { best = m[2]; base = m[1]; } } if (best) rw = base + target.slice(best.length); if (rw && rw !== target) urls = rw; } if (!urls) return { repos: [], totalUrls: 0, mentionsGithub: false }; const lines = urls.split("\n").map((s) => s.trim()).filter(Boolean), repos = []; let mentionsGithub = false; for (const p of lines.map(parseGithubRemoteUrl)) { if (p.mentionsGithub) mentionsGithub = true; if (p.repo && !repos.includes(p.repo)) repos.push(p.repo); } return { repos, totalUrls: lines.length, mentionsGithub }; }, async ghBaseRepo(cwd) { if (process.env.GH_REPO || (process.env.GH_HOST && process.env.GH_HOST !== "github.com") || process.env.GITHUB_HOST) return null; const dir = existingDir(cwd); if (!dir || !(await gitOut(dir, ["rev-parse", "--git-dir"]))) return undefined; const remOut = await gitOut(dir, ["remote"]), rv = await gitOut(dir, ["remote", "-v"]); if (!remOut || !rv) return null; const rems = remOut.split("\n").map((s) => s.trim()).filter(Boolean), seen = new Set(), repos = []; if (!rems.length || rems.some((r) => r.startsWith("-"))) return null; for (const l of rv.split("\n").map((s) => s.trim()).filter(Boolean)) { const m = l.match(/^(\S+)\t(\S+)\s+\((?:fetch|push)\)$/); if (!m) return null; seen.add(m[1]); const p = parseGithubRemoteUrl(m[2]); if (!p.repo) return null; if (!repos.includes(p.repo)) repos.push(p.repo); } if (!rems.every((r) => seen.has(r))) return null; const cfg = await run(git, ["-C", dir, "config", "--null", "--get-regexp", "^remote\\..*\\.(url|pushurl|gh-resolved)$"], { timeoutMs: GIT_TIMEOUT_MS }); if (cfg.code === 0) for (const rec of cfg.stdout.split("\0").filter(Boolean)) { const nl = rec.indexOf("\n"), k = nl >= 0 ? rec.slice(0, nl) : rec, v = nl >= 0 ? rec.slice(nl + 1).trim() : ""; if (/\.gh-resolved$/i.test(k)) { if (v.toLowerCase() !== "base") return null; } else { const p = parseGithubRemoteUrl(v); if (!p.repo) return null; if (!repos.includes(p.repo)) repos.push(p.repo); } } return repos.length === 1 ? repos[0] : null; },
    async remoteRepo(cwd) {
      const url = await gitOut(cwd, ["remote", "get-url", "origin"]);
      if (!url) return null;
      return normRepo(url.replace(/^git@[^:]+:/, ""));
    },
  };
}
