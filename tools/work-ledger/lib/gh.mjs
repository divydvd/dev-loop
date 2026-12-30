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

const COPILOT_RE = /^copilot-pull-request-reviewer(?:\[bot\])?$/i, NO_PR_RE = /no pull requests found|could not resolve to a PullRequest/i;
const GH_HOST_MENTION_RE = /(?:^|[@./:])github\.com\.?(?:[:/?#]|$)/i, decPct = (x) => String(x || "").replace(/%[0-7][0-9a-fA-F]/g, (m) => decodeURIComponent(m));

export function parseGithubRemoteUrl(url) {
  const s = typeof url === "string" ? url.trim() : "", hasFrag = /^[a-z+.-]+:\/\//i.test(s) && /[?#]/.test(s), clean = hasFrag ? s.replace(/[?#][\s\S]*$/, "") : s;
  if (!s) return { repo: null, mentionsGithub: false };
  const u = clean.match(/^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:([^/@\s]+)@)?([^/:@\s]+)(?::\d+)?\/([^\s]*)$/i) || clean.match(/^(?:([^/@:\s]+)@)?([^/:\s]+):([^\s]+)$/);
  if (u && /^(?:ssh\.)?github\.com$/i.test(decPct(u[2]))) {
    const pm = !hasFrag && !/%(?![0-9a-fA-F]{2})/.test(u[1] || "") ? decPct(u[3]).match(/^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/) : null;
    return { repo: pm ? pm[1].toLowerCase() : null, mentionsGithub: true };
  }
  return { repo: null, mentionsGithub: GH_HOST_MENTION_RE.test(decPct(s)) };
}

export function parseCopilotReviews(reviews, reviewRequests, headSha) {
  const seen = new Set(), copilotReviews = [], hSha = typeof headSha === "string" && headSha ? headSha : null;
  for (const r of Array.isArray(reviews) ? reviews : []) {
    const sha = typeof r?.commit?.oid === "string" && r.commit.oid ? r.commit.oid : null;
    if (!COPILOT_RE.test(r?.author?.login || "") || (sha && seen.has(sha))) continue;
    if (sha) seen.add(sha);
    copilotReviews.push({ sha, state: typeof r?.state === "string" ? r.state : null });
  }
  if (Array.isArray(reviewRequests) && reviewRequests.some((r) => COPILOT_RE.test(r?.login || r?.slug || "")) && (!hSha || !seen.has(hSha))) copilotReviews.push({ sha: hSha, state: "PENDING" });
  return { copilotRounds: copilotReviews.length, copilotReviews };
}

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
  const pr = (d) => (d && d.headRefOid ? { pr: d.number, number: d.number, sha: d.headRefOid, state: d.state, branch: d.headRefName, repo: d.url ? normRepo(d.url.replace(/\/pull\/\d+.*$/, "")) : null, ...(Array.isArray(d.reviews) || Array.isArray(d.reviewRequests) ? parseCopilotReviews(d.reviews, d.reviewRequests, d.headRefOid) : {}) } : null);
  const FIELDS = "number,headRefOid,state,headRefName,url,reviews,reviewRequests";
  return {
    gh,
    async prHead(repo, number) {
      if (!repo || !number) return null;
      return pr(await ghJson(["pr", "view", String(number), "-R", repo, "--json", FIELDS]));
    },
    async prForBranch(repo, branch, cwd) {
      if (!branch || branch.startsWith("-")) return null;
      const info = pr(await ghJson(["pr", "view", branch, ...(repo ? ["-R", repo] : []), "--json", FIELDS], cwd));
      return info && (!info.branch || info.branch === branch) ? info : null;
    },
    async prPushState(repo, branch, cwd) {
      if (!branch || branch.startsWith("-")) return { status: branch ? "error" : "none", pr: null };
      const r = await run(gh, ["pr", "view", branch, ...(repo ? ["-R", repo] : []), "--json", FIELDS], { cwd: existingDir(cwd) });
      if (r.code !== 0) return { status: NO_PR_RE.test(`${r.stderr || ""}\n${r.stdout || ""}`) ? "none" : "error", pr: null };
      let d = null;
      try { d = JSON.parse(r.stdout); } catch { return { status: "error", pr: null }; }
      const base = pr(d);
      return !base ? { status: "error", pr: null } : base.branch && base.branch !== branch ? { status: "none", pr: null } : { status: "ok", pr: base };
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
      if (!/^[\w.-]+$/.test(target) || target.startsWith("-")) return null;
      const urls = await gitOut(cwd, ["remote", "get-url", ...(remote !== undefined ? ["--push", "--all"] : []), target]);
      if (!urls) return null;
      const repos = urls.split("\n").map((url) => {
        const m = url.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/);
        return m ? m[1].toLowerCase() : null;
      });
      return repos.every((r) => r && r === repos[0]) ? repos[0] : null;
    },
    async pushRemote(cwd, branch) {
      const br = branch && branch !== "HEAD" ? branch : null;
      return (br && await gitOut(cwd, ["config", "--get", `branch.${br}.pushRemote`])) || await gitOut(cwd, ["config", "--get", "remote.pushDefault"]) || (br && await gitOut(cwd, ["config", "--get", `branch.${br}.remote`])) || "origin";
    },
    async pushRepos(cwd, remote) {
      const target = remote || "origin";
      if (!existingDir(cwd) || !target || target.startsWith("-")) return { repos: [], totalUrls: 0, mentionsGithub: !existingDir(cwd) };
      let urls = await gitOut(cwd, ["remote", "get-url", "--push", "--all", "--", target]);
      if (!urls) {
        let rewritten = (await gitOut(cwd, ["ls-remote", "--get-url", "--", target])) || target, best = "", base = "";
        for (const ln of ((await gitOut(cwd, ["config", "--get-regexp", "^url\\..*\\.pushinsteadof$"])) || "").split("\n")) {
          const m = ln.match(/^url\.(.+)\.pushinsteadof\s+(.+)$/i);
          if (m && target.startsWith(m[2]) && m[2].length > best.length) [best, base] = [m[2], m[1]];
        }
        if (best) rewritten = base + target.slice(best.length);
        if (rewritten && rewritten !== target) urls = rewritten;
      }
      if (!urls) return { repos: [], totalUrls: 0, mentionsGithub: false };
      const lines = urls.split("\n").map((s) => s.trim()).filter(Boolean), repos = [];
      let mentionsGithub = false;
      for (const p of lines.map(parseGithubRemoteUrl)) { if (p.mentionsGithub) mentionsGithub = true; if (p.repo && !repos.includes(p.repo)) repos.push(p.repo); }
      return { repos, totalUrls: lines.length, mentionsGithub };
    },
    async remoteRepo(cwd) {
      const url = await gitOut(cwd, ["remote", "get-url", "origin"]);
      if (!url) return null;
      return normRepo(url.replace(/^git@[^:]+:/, ""));
    },
  };
}
