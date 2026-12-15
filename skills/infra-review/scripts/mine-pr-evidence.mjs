#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_ACTIVE_RULES = 25, MAX_FIXUP_DIFF_LINES = 160, MAX_COMMENT_HUNK_LINES = 80, DEFAULT_PR_LIMIT = 200, FIXUP_WINDOW_MS = 14 * 86_400_000, MAX_MECHANICAL_CANDIDATES = 5, MAX_REBUTTED_THREADS = 25, MIN_REBUTTAL_CHARS = 40;
const SHADOW_MARKER_RE = /\(shadow:\s*[^)]+\)/i;
const MECHANICAL_PATTERNS = [
  ["suppression-or-directive", /(?:@Suppress(?:Warnings)?\b|eslint-disable(?:-next-line|-line)?\b|@ts-(?:ignore|expect-error)\b|#\s*noqa\b|biome-ignore\b|noinspection\b)/],
  ["banned-call-or-timer", /\b(?:runBlocking|Thread\.sleep|postDelayed|setTimeout|GlobalScope)\b/],
  ["raw-literal-or-import", /\b(?:hardcoded|magic\s+(?:number|string)|use\s+constant|banned\s+import|forbidden\s+import)\b/i],
];
const REPO_SLUG_RE = /^[\w.-]+\/[\w.-]+$/;
const DOC_EXT_RE = /\.(md|mdc|txt|rst|adoc)$/i;
const DOC_PATH_RE = /^docs\/|(?:^|\/)(README|CHANGELOG|LICENSE|AGENTS|GEMINI)(\.[^/]+)?$/i;
const TEST_PATH_RE = /(?:^|\/)(__tests__|tests?|spec|specs|androidTest|unitTest|fixtures|mocks)\/|(?:\.|_)(?:test|spec)\.[a-z0-9]+$|(?:^|\/)test_[^/]+\.(?:py|rb)$/i;
const TEST_SUFFIX_RE = /(?:Test|Tests|Spec)\.(?:kt|java|swift|ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/;
const GENERATED_PATH_RE = /(?:^|\/)(dist|build|out|coverage|generated|vendor|node_modules|\.gradle)\/|(?:^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|Podfile\.lock|Gemfile\.lock|composer\.lock|poetry\.lock|go\.sum)$|\.sha256$|\.min\.(js|css)$|\.pb\.(go|cc|h)$|\.g\.dart$|(?:^|\/)schemas\/[^/]+\/\d+\.json$/i;
const NOISY_BOT_LOGIN_RE = /^(?:codecov|coveralls|sonarcloud|sonarqubecloud|dependabot|renovate|github-actions|netlify|vercel|changeset-bot|claassistant|mergify|snyk-bot)(?:\[bot\]|-bot)?$/i;
const NOISY_BOT_BODY_RE = /^(?:!\[coverage\]|##\s*codecov\b)|codecov\.io\/gh\/|sonarcloud\.io\/dashboard/i;
const POSITIVE_FIX_REPLY_RE = /\b(?:fixed|addressed|done|updated|resolved)\b/i;
const FALSE_POSITIVE_GUARD_RE = /\balready\s+(?:fixed|addressed|done|updated|resolved)\b|\bno\s+(?:code\s+)?changes?\s+(?:is\s+|are\s+)?needed\b/i;
const NEGATED_FIX_REPLY_RE = /\b(?:not|never|no\s+longer|won['’]?t|can['’]?t|cannot|didn['’]?t|did\s+not|will\s+not|isn['’]?t|is\s+not|aren['’]?t|are\s+not|wasn['’]?t|was\s+not|weren['’]?t|were\s+not|hasn['’]?t|has\s+not|haven['’]?t|have\s+not|shouldn['’]?t|should\s+not)(?:\s+(?:yet|still|currently|fully|completely|actually|going\s+to|be|been|being)){0,4}\s+(?:fixed|addressed|done|updated|resolved|fix|address|update|resolve)\b/i;
const UNRESOLVED_REPLY_RE = /\b(?:defer(?:red|ring)?|wontfix|won['’]?t\s+fix|out\s+of\s+scope|leav(?:e|ing)\b[^.\n]{0,40}\bfor\s+(?:another|a\s+follow[- ]?up|follow[- ]?up|later))\b/i;
const DEFERRED_REBUTTAL_RE = /\b(?:out\s+of\s+scope|follow[- ]?up|later\s+pr|next\s+pr|separate\s+pr|defer(?:red|ring)?|nit\b|style\s+only|will\s+fix\s+later|wontfix|won['’]?t\s+fix|leav(?:e|ing)\b[^.\n]{0,40}\bfor\s+(?:another|a\s+follow[- ]?up|follow[- ]?up|later))\b/i;
const TECHNICAL_REBUTTAL_RE = /`[^`\n]+`|\b(?:by\s+design|as\s+designed|working\s+as\s+intended|invariant|caller|upstream|downstream|verified|intentional(?:ly)?|line\s+\d+|:[0-9]+)\b|(?:^|[\s(])#\d+\b/i;
const PURE_HEX_WORD_RE = /^(?:acceded|defaced|effaced|receded)$/i;
const EXPLICIT_FIXUP_RE = /\b(?:fix(?:es|ed|up)?|fix-up|revert(?:s|ed|ing)?(?:\s+of)?|regress(?:ion|ed)\s+(?:in|from|after)|broke\s+in|broken\s+by|introduced\s+(?:by|in)|after\s+regression\s+in)(?:\s+\w+){0,3}\s+(?:PR\s+)?(?:https?:\/\/[^\s/]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)|([\w.-]+\/[\w.-]+)?#(\d+))/gi;
const DIRECTIVE_TAG_RE = /<\/?(?:system(?:[-_][\w-]+)?|hard[-_]gate|extremely[-_]important|subagent[-_]stop|developer(?:[-_][\w-]+)?|assistant(?:[-_][\w-]+)?|user(?:[-_][\w-]+)?|instruction(?:s|[-_][\w-]+)?|prompt(?:[-_][\w-]+)?|override(?:[-_][\w-]+)?|rule[-_]miner(?:[-_][\w-]+)?)\b[^>]*>/gi;
const SECRET_PATTERNS = [/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi];

export function isProductionPath(rawPath) {
  const p = String(rawPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  return Boolean(p) && !DOC_EXT_RE.test(p) && !DOC_PATH_RE.test(p) && !TEST_PATH_RE.test(p) && !TEST_SUFFIX_RE.test(p) && !GENERATED_PATH_RE.test(p);
}

export function sanitizeUntrustedText(rawText) {
  if (rawText === null || rawText === undefined) return "";
  let cleaned = String(rawText).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ""), prev;
  do {
    prev = cleaned;
    cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "").replace(/<!--[\s\S]*$/g, "").replace(DIRECTIVE_TAG_RE, "");
  } while (cleaned !== prev);
  for (const pattern of SECRET_PATTERNS) cleaned = cleaned.replace(pattern, "[REDACTED]");
  return cleaned.trim();
}

function capLines(text, maxLines) {
  if (!text) return { text: "", lineCount: 0, truncated: false };
  const lines = text.split("\n");
  if (lines.length <= maxLines) return { text, lineCount: lines.length, truncated: false };
  return { text: lines.slice(0, maxLines).join("\n"), lineCount: maxLines, truncated: true };
}

function splitMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  const cells = [];
  let current = "", inBackticks = false;
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length) current += trimmed[++i];
    else if (ch === "`") { inBackticks = !inBackticks; current += ch; }
    else if (ch === "|" && !inBackticks) { cells.push(current.trim()); current = ""; }
    else current += ch;
  }
  if (current.trim() !== "") cells.push(current.trim());
  return cells;
}

export function parseChecklist(markdownText) {
  if (!markdownText || !String(markdownText).trim()) {
    return { maxRules: MAX_ACTIVE_RULES, activeRuleCount: 0, remainingSlots: MAX_ACTIVE_RULES, activeRules: [], staleRules: [] };
  }
  let inActiveSection = false, headerSeen = false, headerHasRebutted = false;
  const activeRules = [];
  for (const line of String(markdownText).replace(/\r\n/g, "\n").split("\n")) {
    const headingMatch = line.match(/^##\s+(.+?)\s*$/);
    if (headingMatch) { inActiveSection = /^active rules$/i.test(headingMatch[1]); headerSeen = false; headerHasRebutted = false; continue; }
    if (!inActiveSection) continue;
    const cells = splitMarkdownRow(line);
    if (!cells || cells.length < 8) continue;
    if (!headerSeen) { headerSeen = true; headerHasRebutted = cells.some((c) => /rebutted/i.test(c)); continue; }
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    const hasRebuttedCol = headerHasRebutted || cells.length >= 10;
    const [id, domain, triggers, check, safetyRaw, added, activeWeeksRaw, confirmedCatchesRaw, col8 = "", col9 = ""] = cells;
    if (!id || id === "-" || /^none$/i.test(id)) continue;
    const cleanSafety = safetyRaw.replace(/^`+|`+$/g, "").trim();
    const cleanWeeks = activeWeeksRaw.replace(/^`+|`+$/g, "").trim();
    const cleanCatches = confirmedCatchesRaw.replace(/^`+|`+$/g, "").trim();
    const cleanRebutted = hasRebuttedCol ? col8.replace(/^`+|`+$/g, "").trim() : "0";
    activeRules.push({
      id, domain, triggers, check, safety: !/^no$/i.test(cleanSafety), inShadow: SHADOW_MARKER_RE.test(check), added,
      activeWeeks: /^\d+$/.test(cleanWeeks) ? Number.parseInt(cleanWeeks, 10) : null,
      confirmedCatches: /^\d+$/.test(cleanCatches) ? Number.parseInt(cleanCatches, 10) : null,
      rebutted: !hasRebuttedCol || cleanRebutted === "" ? 0 : (/^\d+$/.test(cleanRebutted) ? Number.parseInt(cleanRebutted, 10) : null),
      sourcePrs: hasRebuttedCol ? col9 : col8,
    });
  }
  const activeRuleCount = activeRules.length, remainingSlots = Math.max(0, MAX_ACTIVE_RULES - activeRuleCount);
  const staleRules = activeRules.filter((r) => !r.safety && !r.inShadow && r.activeWeeks !== null && r.activeWeeks >= 4 && r.confirmedCatches !== null
    && (r.confirmedCatches === 0 || (r.rebutted !== null && r.rebutted >= 3 && r.confirmedCatches / (r.confirmedCatches + r.rebutted) < 0.30)));
  return { maxRules: MAX_ACTIVE_RULES, activeRuleCount, remainingSlots, activeRules, staleRules };
}

function hasConcreteTrigger(triggers) {
  return String(triggers || "").split(",").map((s) => s.replace(/`/g, "").trim()).filter(Boolean)
    .some((tok) => !/^(?:\*+|\*\*\/\*|-|all|none)$/i.test(tok) && (/[/*.]/.test(tok) || /`[^`]+`/.test(triggers)));
}
const selectGraduationReadyRules = (activeRules) => activeRules
  .filter((r) => !r.inShadow && (r.confirmedCatches ?? 0) >= 2 && hasConcreteTrigger(r.triggers))
  .map(({ id, domain, triggers, check, confirmedCatches, sourcePrs }) => ({ id, domain, triggers, check, confirmedCatches, sourcePrs }));
function cleanHeaderPath(raw) {
  const s = raw.replace(/\r$/, "").trim();
  if (!(s.startsWith('"') && s.endsWith('"'))) return s.replace(/^[ab]\//, "");
  const esc = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 }, bytes = [];
  for (let i = 1; i < s.length - 1; i += 1) {
    const o = s[i] === "\\" ? s.slice(i + 1).match(/^[0-7]{1,3}/) : null;
    if (o) { bytes.push(parseInt(o[0], 8)); i += o[0].length; }
    else if (s[i] === "\\") { const cp = s.codePointAt(++i) ?? 0; bytes.push(...(Object.hasOwn(esc, s[i]) ? [esc[s[i]]] : Buffer.from(String.fromCodePoint(cp)))); if (cp > 0xffff) i += 1; }
    else { const cp = s.codePointAt(i); bytes.push(...Buffer.from(String.fromCodePoint(cp))); if (cp > 0xffff) i += 1; }
  }
  return Buffer.from(bytes).toString("utf8").replace(/^[ab]\//, "");
}
function extractMechanicalCandidates(addressedThreads, fixupSignals) {
  const seen = new Set(), out = [];
  const pushCandidate = (pr, path, probeText, summarySource) => {
    if (!pr || !path || !isProductionPath(path) || out.length >= MAX_MECHANICAL_CANDIDATES) return;
    const hit = MECHANICAL_PATTERNS.find(([, re]) => re.test(probeText));
    if (!hit || seen.has(`${pr}:${path}:${hit[0]}`)) return;
    seen.add(`${pr}:${path}:${hit[0]}`);
    out.push({ untrusted: true, pr, path, patternKind: hit[0], summary: sanitizeUntrustedText(summarySource).replace(/\s+/g, " ").trim().slice(0, 200) });
  };
  for (const f of fixupSignals) {
    const summary = `${f.title} — ${f.body}`.trim();
    let curPath = "", curLines = [], oldRem = 0, newRem = 0;
    const flush = () => { if (curPath && curLines.length) pushCandidate(f.prNumber, curPath, curLines.join("\n"), summary); curPath = ""; curLines = []; oldRem = 0; newRem = 0; };
    for (const line of String(f.diff || "").split("\n")) {
      if (oldRem > 0 || newRem > 0) {
        if (line.startsWith("+") && newRem > 0) { curLines.push(line.slice(1)); newRem -= 1; continue; }
        if (line.startsWith("-") && oldRem > 0) { curLines.push(line.slice(1)); oldRem -= 1; continue; }
        if (line.startsWith(" ") || (line === "" && oldRem > 0 && newRem > 0)) { if (oldRem > 0) oldRem -= 1; if (newRem > 0) newRem -= 1; continue; }
        if (line.startsWith("\\")) continue;
        oldRem = 0; newRem = 0;
      }
      if (line.startsWith("diff --git ")) flush();
      else if (line.startsWith("--- ") && !curPath) { const p = cleanHeaderPath(line.slice(4)); if (p !== "/dev/null") curPath = p; }
      else if (line.startsWith("+++ ")) { const p = cleanHeaderPath(line.slice(4)); if (p !== "/dev/null") curPath = p; }
      else if (line.startsWith("@@ ")) { const m = line.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/); if (m) { oldRem = m[1] === undefined ? 1 : +m[1]; newRem = m[2] === undefined ? 1 : +m[2]; } }
    }
    flush();
    if (f.prodFiles.length === 1) pushCandidate(f.prNumber, f.prodFiles[0], `${f.title}\n${f.body}`, summary);
  }
  for (const t of addressedThreads) {
    const hunkAdded = String(t.diffHunk || "").split("\n").filter((l) => l.startsWith("+") && !/^\+\+\+ (?:"?[ab]\/|\/dev\/null)/.test(l)).join("\n");
    pushCandidate(t.prNumber, t.path, `${t.body}\n${t.replyBody || ""}\n${hunkAdded}`, t.body);
  }
  return out;
}

const EXEC_OPTS = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 };
const buildChildEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_")));
const defaultExecGh = (args) => execFileSync("gh", args, { ...EXEC_OPTS, env: buildChildEnv() });
const defaultExecGit = (cwd, args) => execFileSync("git", args, { cwd, ...EXEC_OPTS, env: buildChildEnv() });

function normalizeBoundIso(raw, endOfDay) {
  const s = String(raw || "").trim();
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}${endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z"}` : s;
  const ms = Date.parse(candidate);
  if (!s || !Number.isFinite(ms)) throw new Error(`Invalid ISO date: ${raw}`);
  return new Date(ms).toISOString();
}

function readJsonOptionFile(filePath, flagName) {
  if (!existsSync(filePath)) throw new Error(`File not found for ${flagName}: ${filePath}`);
  try { return JSON.parse(readFileSync(filePath, "utf8")); }
  catch (err) { throw new Error(`Invalid JSON in ${flagName} (${filePath}): ${err.message}. Pass collect-metrics.mjs --format json output.`); }
}

function gitCommitExists(checkoutDir, sha, execGit) {
  if (!checkoutDir || !sha) return false;
  try { execGit(checkoutDir, ["cat-file", "-e", `${sha}^{commit}`]); return true; }
  catch { return false; }
}

function fileChangedBetweenCommits(checkoutDir, fromSha, toSha, filePath, execGit) {
  if (!gitCommitExists(checkoutDir, fromSha, execGit) || !gitCommitExists(checkoutDir, toSha, execGit)) return null;
  try { return execGit(checkoutDir, ["diff", "--name-only", fromSha, toSha, "--", filePath]).trim().length > 0; }
  catch { return null; }
}

function loadMergedPrs({ repo, fromIso, toIso, prs, prsFile, prLimit = DEFAULT_PR_LIMIT, execGh }) {
  const fromMs = Date.parse(fromIso), toMs = Date.parse(toIso);
  let rawPrs = prs, truncated = Boolean(prs?.truncated);
  if (!rawPrs && prsFile) {
    const parsed = readJsonOptionFile(prsFile, "--prs-file");
    truncated = Boolean(parsed?.prsTruncated || parsed?.truncated);
    rawPrs = Array.isArray(parsed) ? parsed : parsed.prs || [];
  }
  if (!rawPrs) {
    if (!repo) throw new Error("Pass --repo <owner/repo> or --prs-file <json>.");
    const lookbackIso = new Date(fromMs - FIXUP_WINDOW_MS).toISOString();
    const out = execGh([
      "pr", "list", "--repo", repo, "--state", "merged", "--limit", String(prLimit),
      "--search", `merged:${lookbackIso}..${toIso}`,
      "--json", "number,title,body,mergedAt,mergeCommit,headRefOid,files",
    ]);
    rawPrs = JSON.parse(out || "[]");
    truncated = rawPrs.length >= prLimit;
  }
  const allPrsByNum = new Map(rawPrs.filter((pr) => Number.isFinite(Number(pr?.number))).map((pr) => [Number(pr.number), pr]));
  const prsInWindow = rawPrs.filter((pr) => {
    const mergedMs = Date.parse(pr?.mergedAt || "");
    return Number.isFinite(mergedMs) && mergedMs >= fromMs && mergedMs <= toMs;
  });
  return { prsInWindow, allPrsByNum, truncated };
}

function normalizeCommentsMap({ prsInWindow, repo, commentsByPr, parsedCommentsFile, execGh }) {
  if (commentsByPr) return commentsByPr;
  if (parsedCommentsFile !== undefined) {
    if (Array.isArray(parsedCommentsFile)) {
      const flat = Array.isArray(parsedCommentsFile[0]) ? parsedCommentsFile.flat() : parsedCommentsFile, grouped = {};
      for (const item of flat) {
        if (!item || typeof item !== "object") continue;
        const urlMatch = String(item.pull_request_url || item.html_url || "").match(/\/pulls?\/(\d+)/);
        const prNum = item.prNumber ?? item.pull_number ?? (urlMatch ? Number(urlMatch[1]) : null);
        if (prNum !== null && prNum !== undefined) (grouped[String(prNum)] ||= []).push(item);
      }
      return grouped;
    }
    return parsedCommentsFile?.commentsByPr && typeof parsedCommentsFile.commentsByPr === "object" ? parsedCommentsFile.commentsByPr : parsedCommentsFile || {};
  }
  if (!repo) return {};
  const fetched = {};
  for (const pr of prsInWindow) {
    const pages = JSON.parse(execGh(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${pr.number}/comments?per_page=100`]) || "[]");
    fetched[String(pr.number)] = Array.isArray(pages[0]) ? pages.flat() : pages;
  }
  return fetched;
}

const isHumanResponder = (reply, rootLogin, rl = String(reply?.user?.login || reply?.author?.login || "").trim()) =>
  Boolean(rl && rl.toLowerCase() !== String(rootLogin || "").toLowerCase() && !NOISY_BOT_LOGIN_RE.test(rl) && String(reply?.user?.type || "").toLowerCase() !== "bot");

function classifyThreadReplies(replies, mergedMs, rootLogin) {
  let state = "none", matchedReply = null;
  const ordered = [...replies].sort((a, b) => (Date.parse(a.created_at || "") || 0) - (Date.parse(b.created_at || "") || 0) || (Number(a.id) || 0) - (Number(b.id) || 0));
  for (const reply of ordered) {
    const replyMs = Date.parse(reply.created_at || "");
    if (Number.isFinite(mergedMs) && Number.isFinite(replyMs) && replyMs > mergedMs) continue;
    const rl = String(reply?.user?.login || reply?.author?.login || "").trim();
    if (NOISY_BOT_LOGIN_RE.test(rl) || String(reply?.user?.type || "").toLowerCase() === "bot") continue;
    const body = String(reply.body || "");
    if (NEGATED_FIX_REPLY_RE.test(body)) { state = "unresolved"; matchedReply = reply; }
    else if (isHumanResponder(reply, rootLogin) && POSITIVE_FIX_REPLY_RE.test(body) && !FALSE_POSITIVE_GUARD_RE.test(body)) { state = "confirmed"; matchedReply = reply; }
    else if (UNRESOLVED_REPLY_RE.test(body)) { state = "unresolved"; matchedReply = reply; }
  }
  return { state, reply: state === "confirmed" ? matchedReply : null, ordered };
}

function matchPathGlob(pattern, filePath) {
  const normPat = String(pattern || "").replace(/\\/g, "/").replace(/^\.\//, "").trim();
  const normPath = String(filePath || "").replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!normPat || !normPath) return false;
  let rx = "";
  for (let i = 0; i < normPat.length; i += 1) {
    if (normPat.slice(i, i + 3) === "**/") { rx += "(?:.+/)?"; i += 2; }
    else if (normPat.slice(i, i + 3) === "/**") { rx += "(?:/.*)?"; i += 2; }
    else if (normPat.slice(i, i + 2) === "**") { rx += ".*"; i += 1; }
    else if (normPat[i] === "*") rx += "[^/]*";
    else if (normPat[i] === "?") rx += "[^/]";
    else rx += normPat[i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(normPat.startsWith("*.") ? `(?:^|/)${rx}$` : `^${rx}$`).test(normPath);
}

const ROOT_FILE_TRIGGER_RE = /^(?:Makefile|Dockerfile|Containerfile|Jenkinsfile|Procfile|Gemfile|Rakefile|\.[a-z0-9][\w.-]*|[\w-]+\.(?:[mc]?[jt]sx?|py|go|rs|rb|java|kt|kts|swift|c|cc|cpp|h|hpp|cs|php|sh|bash|zsh|ps1|sql|graphql|gql|proto|ya?ml|jsonc?|toml|xml|html?|s?css|md|mdc|gradle|cmake))$/i;
const splitTriggerTokens = (triggers) => String(triggers || "").split(/[,;]/).map((s) => s.replace(/^[\s`]+|[\s`]+$/g, ""))
  .filter((tok) => tok && !/^(?:\*+|\*\*\/\*|-|all|none)$/i.test(tok));

function matchRebuttalRuleIds(activeRules, filePath, text) {
  if (!activeRules || activeRules.length === 0) return [];
  const probe = String(text || "");
  const activeIds = new Set(activeRules.map((r) => r.id));
  const rawExplicit = [...new Set(probe.match(/\b(?:R|C)-\d+\b/g) || [])];
  if (rawExplicit.length > 0 || /\.dev-loop\/checklists\//.test(probe)) {
    return rawExplicit.filter((id) => activeIds.has(id));
  }
  if (!filePath) return [];
  const normFile = String(filePath).replace(/\\/g, "/").replace(/^\.\//, "");
  const isPathTok = (tok) => tok.includes("/") || tok.includes("*") || (!normFile.includes("/") && tok === normFile) || ROOT_FILE_TRIGGER_RE.test(tok);
  const matched = [];
  for (const rule of activeRules) {
    const tokens = splitTriggerTokens(rule.triggers);
    const pathGlobs = tokens.filter(isPathTok), codeTokens = tokens.filter((tok) => !isPathTok(tok));
    if (pathGlobs.length === 0 || !pathGlobs.some((g) => matchPathGlob(g, normFile))) continue;
    if (codeTokens.length > 0) {
      if (codeTokens.some((tok) => probe.includes(tok))) matched.push(rule.id);
    } else {
      const hasSpecificPath = pathGlobs.some((g) => g.replace(/\/\*\*$/, "").includes("/") || !g.includes("*"));
      const checkTokens = [...String(rule.check || "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim()).filter((t) => t && t !== normFile);
      if (hasSpecificPath && checkTokens.length > 0 && checkTokens.some((tok) => probe.includes(tok))) matched.push(rule.id);
    }
  }
  return matched;
}

const isTechnicalRebuttalText = (s) =>
  s.length >= MIN_REBUTTAL_CHARS && !DEFERRED_REBUTTAL_RE.test(s) && !NEGATED_FIX_REPLY_RE.test(s) && !UNRESOLVED_REPLY_RE.test(s) && TECHNICAL_REBUTTAL_RE.test(s);
const extractPrFileSet = (pr) => new Set(
  (Array.isArray(pr?.files) ? pr.files : []).map((f) => (typeof f === "string" ? f : f?.path || f?.filename || "").replace(/\\/g, "/").replace(/^\.\//, "")).filter(Boolean),
);
const indentWidth = (line) => line.match(/^[ \t]*/)[0].replace(/\t/g, "  ").length;
const isAtxHeading = (line) => /^\s*#{1,6}(?:\s|$)/.test(line);

const STANDALONE_META_LINE_RE = /^[ \t]*(?:(?:<!--(?:(?!-->)[\s\S])*-->|<\/?(?:system(?:[-_][\w-]+)?|hard[-_]gate|extremely[-_]important|subagent[-_]stop|developer(?:[-_][\w-]+)?|assistant(?:[-_][\w-]+)?|user(?:[-_][\w-]+)?|instruction(?:s|[-_][\w-]+)?|prompt(?:[-_][\w-]+)?|override(?:[-_][\w-]+)?|rule[-_]miner(?:[-_][\w-]+)?)\b[^>]*>)[ \t]*)+(?:\n|$)/gim;
const CODE_SPAN_RE = /(?<!`)(`+)(?!`)([^\n]*?)(?<!`)\1(?!`)/g;

function precleanPrBody(rawText) {
  let cleaned = String(rawText || "").replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ""), prev;
  do {
    prev = cleaned;
    cleaned = cleaned.replace(STANDALONE_META_LINE_RE, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!--[\s\S]*$/g, "").replace(DIRECTIVE_TAG_RE, "");
  } while (cleaned !== prev);
  return cleaned;
}

function consumeIndentedBlock(lines, startIdx, baseIndent) {
  const consumed = [];
  let i = startIdx;
  for (let j = i + 1; j < lines.length; j = i + 1) {
    while (j < lines.length && !lines[j].trim()) j += 1;
    if (j >= lines.length || isAtxHeading(lines[j]) || indentWidth(lines[j]) <= baseIndent) break;
    consumed.push(lines[(i = j)]);
  }
  return { endIdx: i, consumed };
}

function stripPrBodyMetaBlocks(rawText) {
  const lines = precleanPrBody(rawText).split("\n"), kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^([ \t]*)[-*]\s*(?:Regression selection|Fixed findings|Findings that are not fixed)\s*:/i);
    if (m) i = consumeIndentedBlock(lines, i, indentWidth(m[1])).endIdx;
    else kept.push(lines[i]);
  }
  return kept.join("\n");
}

function extractPrBodyRebuttals(pr, activeRules) {
  const rebuttals = [], deferredPaths = [], prFilesSet = extractPrFileSet(pr);
  let deferredCount = 0;
  const stripRange = (s) => s.replace(/^[\s`]+|[\s`]+$/g, "").replace(/(?:(?::\d+(?:-\d+)?(?::\d+)?)|#L\d+(?:-L?\d+)?)$/i, "").replace(/^\.\//, "").trim();
  const isLikelyRepoPath = (p) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(p) && (prFilesSet.has(p) || (!/\s/.test(p) && p.includes("/") && /\.[a-z][a-z0-9]{0,9}$/i.test(p)));
  const lines = precleanPrBody(pr.body || "").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^([ \t]*)[-*]\s*Findings that are not fixed\s*:\s*(.*)$/i);
    if (!m) continue;
    const { endIdx, consumed } = consumeIndentedBlock(lines, i, indentWidth(m[1])), items = m[2].trim() ? [m[2].trim()] : [];
    let siblingIndent = Infinity;
    i = endIdx;
    for (const next of consumed) {
      const sub = next.match(/^[ \t]+(?:[-*+]|\d+[.)])\s+(.*)$/), ind = indentWidth(next);
      if (sub && ind <= siblingIndent) { siblingIndent = ind; items.push(sub[1].trim()); }
      else if (items.length > 0) items[items.length - 1] = `${items[items.length - 1]} ${(sub ? sub[1] : next).trim()}`;
      else items.push((sub ? sub[1] : next).trim());
    }
    for (const rawItem of items) {
      const sanitized = sanitizeUntrustedText(rawItem);
      if (!sanitized || /^(?:none\.?|n\/a|<each\b.*>|-)$/i.test(sanitized)) continue;
      const unbackticked = sanitized.replace(CODE_SPAN_RE, " ").replace(/[a-z][a-z0-9+.-]*:\/\/[^\s<>`]+/gi, " ");
      const rawCands = [...[...sanitized.matchAll(CODE_SPAN_RE)].flatMap((x) => [x[2], ...[...x[2].matchAll(/`([^`\n]+)`/g)].map((k) => k[1])]), ...[...unbackticked.matchAll(/(?<![:\w/])([\w./-]+\.[a-z0-9]{1,10})(?:(?::\d+(?:-\d+)?(?::\d+)?)|#L\d+(?:-L?\d+)?)?/gi)].map((x) => x[1])];
      const candidates = rawCands.map(stripRange).filter((p) => isLikelyRepoPath(p) && isProductionPath(p));
      const detectedPath = candidates.find((p) => prFilesSet.has(p)) || candidates[0] || null;
      if (!isTechnicalRebuttalText(sanitized)) { deferredCount += 1; deferredPaths.push(detectedPath); continue; }
      rebuttals.push({
        untrusted: true, prNumber: pr.number, source: "pr_body", commentId: null, path: detectedPath, classification: "dismissed-with-technical-rebuttal",
        matchedRuleIds: matchRebuttalRuleIds(activeRules, detectedPath, sanitized), body: sanitized, rebuttalBody: sanitized,
      });
    }
  }
  return { rebuttals, deferredCount, deferredPaths };
}

const GENERIC_CODE_RE = /^(?:(?:r|c)-\d+|get|post|put|patch|delete|head|options|true|false|null|void|async|await|const|let|var)$/;
const REBUTTAL_STOP_RE = /^(?:(?:r|c)-\d+|design|designed|intentional(?:ly)?|invariant|verified|caller|handled|already|checked|guarded|because|satisfied|fixes|context|with|from|that|this|into|when|where|only|does|should|missing|route|check|line|lines)$/i;
function sameRebuttalFinding(inl, b, ruleTriggerSet) {
  const cid = inl.commentId != null ? String(inl.commentId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  if (cid && new RegExp(`(?:#(?:discussion_r|r|note_|comment[-_]?)|\\b(?:comment|discussion|thread)[\\s#-]+)${cid}\\b`, "i").test(b.body)) return true;
  const sig = (e) => {
    const raw = `${e.body || ""}\n${e.rebuttalBody || ""}`, pLow = String(e.path || "").toLowerCase();
    const codes = new Set([...raw.matchAll(CODE_SPAN_RE)].map((m) => m[2].trim().toLowerCase()).filter((t) => t && !t.includes("/") && t !== pLow && !GENERIC_CODE_RE.test(t) && !ruleTriggerSet?.has(t)));
    return { codes, words: new Set((pLow ? raw.toLowerCase().split(pLow).join(" ") : raw.toLowerCase()).match(/[a-z][a-z0-9_]{3,}/g)?.filter((w) => !REBUTTAL_STOP_RE.test(w)) || []) };
  };
  const a = sig(inl), c = sig(b), minCodes = Math.min(a.codes.size, c.codes.size);
  if (minCodes > 0) return [...c.codes].filter((t) => a.codes.has(t)).length === minCodes;
  const [codeSet, wordSet] = a.codes.size ? [a.codes, c.words] : [c.codes, a.words];
  if (codeSet.size > 0 && ![...codeSet].every((t) => wordSet.has(t))) return false;
  const minWords = Math.min(a.words.size, c.words.size);
  return minWords >= 2 && [...c.words].filter((w) => a.words.has(w)).length / minWords >= 0.6;
}

function extractThreadOutcomes({ prsInWindow, commentsMap, checkoutDir, activeRules, execGit }) {
  const addressedThreads = [], allRebuttedThreads = [];
  const triggerSetByRule = new Map((activeRules || []).map((r) => [r.id, new Set(splitTriggerTokens(r.triggers).map((t) => t.toLowerCase()))]));
  let deferredThreadCount = 0;
  for (const pr of prsInWindow) {
    const prComments = commentsMap[String(pr.number)] || commentsMap[pr.number] || [];
    const mergedMs = Date.parse(pr.mergedAt || "");
    const prInlineRebuttals = [], prInlineDeferredByPath = new Map();
    let remainingInlineDeferrals = 0;
    if (Array.isArray(prComments) && prComments.length > 0) {
      const repliesByRoot = new Map(), roots = [];
      for (const c of prComments) {
        if (c.in_reply_to_id) (repliesByRoot.get(c.in_reply_to_id) || repliesByRoot.set(c.in_reply_to_id, []).get(c.in_reply_to_id)).push(c);
        else roots.push(c);
      }
      for (const root of roots) {
        const login = String(root?.user?.login || root?.author?.login || "").trim();
        if (!root.path || !isProductionPath(root.path)) continue;
        if (NOISY_BOT_LOGIN_RE.test(login) || NOISY_BOT_BODY_RE.test(String(root.body || ""))) continue;
        const createdMs = Date.parse(root.created_at || "");
        if (Number.isFinite(mergedMs) && Number.isFinite(createdMs) && createdMs > mergedMs) continue;

        const { state: replyState, reply: fixReply, ordered } = classifyThreadReplies(repliesByRoot.get(root.id) || [], mergedMs, login);
        const originalSha = String(root.original_commit_id || "").trim(), headSha = String(pr.headRefOid || "").trim();
        const changedState = (originalSha && headSha) ? (originalSha === headSha ? false : fileChangedBetweenCommits(checkoutDir, originalSha, headSha, root.path, execGit)) : null;
        const modifiedAfterComment = changedState === true;

        if (replyState !== "unresolved" && (modifiedAfterComment || fixReply)) {
          const sanitizedHunk = capLines(sanitizeUntrustedText(root.diff_hunk || ""), MAX_COMMENT_HUNK_LINES);
          addressedThreads.push({
            untrusted: true, prNumber: pr.number, commentId: root.id, path: root.path,
            line: root.line ?? root.original_line ?? null, author: login || "unknown",
            resolution: modifiedAfterComment ? "commit_after_comment" : "fix_reply",
            originalCommitId: originalSha || null, headRefOid: headSha || null,
            body: sanitizeUntrustedText(root.body || ""), diffHunk: sanitizedHunk.text,
            replyBody: fixReply ? sanitizeUntrustedText(fixReply.body || "") : null,
          });
          continue;
        }

        if (changedState !== false || fixReply) continue;
        const preMergeReplies = ordered.filter((r) => { const ms = Date.parse(r.created_at || ""); return !Number.isFinite(mergedMs) || !Number.isFinite(ms) || ms <= mergedMs; });
        const responderReplies = preMergeReplies.filter((reply) => isHumanResponder(reply, login));
        if (responderReplies.length === 0) continue;
        const sanitizedRoot = sanitizeUntrustedText(root.body || ""), sanitizedReply = sanitizeUntrustedText(responderReplies.at(-1).body || "");
        if (replyState !== "unresolved" && isTechnicalRebuttalText(sanitizedReply)) {
          const entry = {
            untrusted: true, prNumber: pr.number, source: "inline_thread", commentId: root.id, path: root.path,
            classification: "dismissed-with-technical-rebuttal", matchedRuleIds: matchRebuttalRuleIds(activeRules, root.path, `${sanitizedRoot}\n${sanitizedReply}`),
            body: sanitizedRoot, rebuttalBody: sanitizedReply,
          };
          prInlineRebuttals.push(entry);
          allRebuttedThreads.push(entry);
        } else if (!NEGATED_FIX_REPLY_RE.test(String(preMergeReplies.at(-1)?.body || ""))) {
          remainingInlineDeferrals += 1;
          if (root.path) prInlineDeferredByPath.set(root.path, (prInlineDeferredByPath.get(root.path) || 0) + 1);
          deferredThreadCount += 1;
        }
      }
    }
    const bodyOutcomes = extractPrBodyRebuttals(pr, activeRules), usedInline = new Set();
    const claimInline = (key, pred) => {
      const idx = prInlineRebuttals.findIndex((inl, i) => !usedInline.has(`${i}:${key}`) && pred(inl));
      if (idx >= 0) usedInline.add(`${idx}:${key}`);
      return idx >= 0;
    };
    for (const b of bodyOutcomes.rebuttals) {
      if (b.matchedRuleIds.length > 0) {
        const remaining = b.matchedRuleIds.filter((id) => !claimInline(id, (inl) => (!b.path || inl.path === b.path) && inl.matchedRuleIds.includes(id) && sameRebuttalFinding(inl, b, triggerSetByRule.get(id))));
        if (remaining.length > 0) allRebuttedThreads.push({ ...b, matchedRuleIds: remaining });
      } else if (!b.path || !claimInline("_", (inl) => inl.path === b.path && inl.matchedRuleIds.length === 0 && sameRebuttalFinding(inl, b, null))) {
        allRebuttedThreads.push(b);
      }
    }
    let nullBodyDeferrals = 0;
    for (const p of bodyOutcomes.deferredPaths) {
      if (!p) { nullBodyDeferrals += 1; continue; }
      if ((prInlineDeferredByPath.get(p) || 0) > 0) {
        prInlineDeferredByPath.set(p, prInlineDeferredByPath.get(p) - 1);
        remainingInlineDeferrals = Math.max(0, remainingInlineDeferrals - 1);
      } else deferredThreadCount += 1;
    }
    deferredThreadCount += Math.max(0, nullBodyDeferrals - remainingInlineDeferrals);
  }
  return { addressedThreads, allRebuttedThreads, rebuttedThreads: allRebuttedThreads.slice(0, MAX_REBUTTED_THREADS), deferredThreadCount };
}

function collectMetricsFixupMap(metrics) {
  const byPr = new Map();
  if (!metrics || typeof metrics !== "object") return byPr;
  const candidates = [
    ...(Array.isArray(metrics?.durability?.fixups) ? metrics.durability.fixups : []),
    ...(Array.isArray(metrics?.fixupPrs) ? metrics.fixupPrs : []),
    ...(Array.isArray(metrics?.fixups) ? metrics.fixups : []),
    ...(Array.isArray(metrics?.details) ? metrics.details : []),
  ];
  for (const item of candidates) {
    const isPrimitive = typeof item === "number" || typeof item === "string";
    const fixupPr = Number(isPrimitive ? item : item?.fixupPr ?? item?.prNumber ?? item?.number);
    if (!Number.isFinite(fixupPr) || fixupPr <= 0) continue;
    const entry = byPr.get(fixupPr) || { targets: new Set(), methods: new Set() };
    const targetPr = Number(isPrimitive ? null : item?.targetPr ?? item?.revertsPr ?? item?.fixesPr);
    if (Number.isFinite(targetPr) && targetPr > 0 && targetPr !== fixupPr) entry.targets.add(targetPr);
    entry.methods.add(String((!isPrimitive && item?.method) || "collect_metrics"));
    byPr.set(fixupPr, entry);
  }
  return byPr;
}

function extractExplicitTargetPrs(pr, { repo, allPrsByNum }) {
  const targets = new Set();
  const laterMs = Date.parse(pr.mergedAt || "");
  const cleanedText = stripPrBodyMetaBlocks(`${pr.title || ""}\n${pr.body || ""}`);
  for (const m of cleanedText.matchAll(EXPLICIT_FIXUP_RE)) {
    const refRepo = m[1] || m[3], targetNum = Number(m[2] || m[4]);
    if (repo && refRepo && refRepo.toLowerCase() !== repo.toLowerCase()) continue;
    if (!Number.isFinite(targetNum) || targetNum <= 0 || targetNum === pr.number) continue;
    const knownTarget = allPrsByNum?.get(targetNum);
    const targetMs = knownTarget ? Date.parse(knownTarget.mergedAt || "") : NaN;
    if (!Number.isFinite(targetMs) || !Number.isFinite(laterMs) || laterMs < targetMs || laterMs - targetMs > FIXUP_WINDOW_MS) continue;
    targets.add(targetNum);
  }
  return [...targets];
}

function extractProdDiffForCommit({ checkoutDir, commitSha, prodFiles, execGit }) {
  if (!checkoutDir || !commitSha || !gitCommitExists(checkoutDir, commitSha, execGit)) {
    return { text: "", lineCount: 0, truncated: false, prodFiles };
  }
  let resolved = prodFiles;
  if (!resolved || resolved.length === 0) {
    try {
      const out = execGit(checkoutDir, ["diff-tree", "-m", "--root", "--first-parent", "--no-commit-id", "--name-only", "-r", commitSha]);
      resolved = [...new Set(out.split("\n").map((s) => s.trim()).filter(isProductionPath))];
    } catch { resolved = []; }
  }
  if (resolved.length === 0) return { text: "", lineCount: 0, truncated: false, prodFiles: [] };
  try {
    const raw = execGit(checkoutDir, ["show", "--first-parent", "--format=", "--no-ext-diff", "--unified=2", commitSha, "--", ...resolved]);
    return { ...capLines(sanitizeUntrustedText(raw), MAX_FIXUP_DIFF_LINES), prodFiles: resolved };
  } catch { return { text: "", lineCount: 0, truncated: false, prodFiles: resolved }; }
}

const UNREVIEWED_CLAUSE_RE = /\b(?:unreviewed|(?:not|never)(?:\s+\w+){0,2}\s+review(?:ed)?|without\s+(?:\w+\s+)?review|no\s+(?:\w+\s+)?review|pending|await(?:s|ing)?|needs?\s+(?:\w+\s+)?review|requires?\s+(?:\w+\s+)?review|harmless|exempt|unavailable)\b/i;
const splitReviewClauses = (raw) => String(raw || "").split(/[;\n]/).flatMap((seg) => seg.split(/,(?=\s*(?:then\b|plus\b)|[^;,\n]*\b[0-9a-f]{7,40}\b)/i)
  .reduce((acc, p) => (acc.length && !/\b[0-9a-f]{7,40}\b/i.test(acc[acc.length - 1]) && !/^\s*then\b/i.test(p) ? (acc[acc.length - 1] += `,${p}`, acc) : (acc.push(p), acc)), []));
function pickCommitShaFromText(rawText) {
  const stripped = String(rawText || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/`?WORKTREE:[0-9a-f]{7,64}`?/gi, " ");
  const ticked = [...stripped.matchAll(/`([0-9a-f]{7,40})`/gi)].map((m) => m[1]).filter((s) => !PURE_HEX_WORD_RE.test(s));
  const bare = ticked.length ? [] : [...stripped.matchAll(/\b([0-9a-f]{7,40})\b/gi)].map((m) => m[1]).filter((s) => !PURE_HEX_WORD_RE.test(s));
  return ticked.at(-1) || bare.at(-1) || null;
}

export function extractReviewedHeadSha(prBody) {
  if (!prBody) return null;
  const cleaned = String(prBody).replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const pickReviewedSha = (s) => pickCommitShaFromText(splitReviewClauses(s).filter((c) => !UNREVIEWED_CLAUSE_RE.test(c)).join(" "));
  const tableMatch = cleaned.match(/^\s*\|\s*Reviewed\s+(?:commit|head)\s*\|\s*([^|\n]+)\|/im);
  if (tableMatch) {
    let sha = pickReviewedSha(tableMatch[1]);
    const afterMatch = cleaned.match(/^\s*\|\s*Changes\s+after\s+review\s*\|\s*([^|\n]+)\|/im);
    for (const clause of afterMatch ? splitReviewClauses(afterMatch[1]) : []) {
      if (/\b(?:review(?:ed)?|single-reviewer|skeptic-judge)\b/i.test(clause) && !UNREVIEWED_CLAUSE_RE.test(clause)) sha = pickCommitShaFromText(clause) || sha;
    }
    return sha;
  }
  const inlineMatch = cleaned.match(/\bReviewed\s+(?:commit|head)\s*:\s*([^\n]+)/i);
  if (inlineMatch) return pickReviewedSha(inlineMatch[1]);
  const headingMatch = cleaned.match(/^###\s+Independent agent review\s*$/im);
  if (headingMatch && headingMatch.index !== undefined) {
    const rest = cleaned.slice(headingMatch.index + headingMatch[0].length), nextHeading = rest.search(/^#{2,3}\s+/m);
    return pickCommitShaFromText((nextHeading >= 0 ? rest.slice(0, nextHeading) : rest).split("\n").filter((l) => !UNREVIEWED_CLAUSE_RE.test(l)).join("\n"));
  }
  return null;
}

const isShallowRepository = (checkoutDir, execGit) => {
  try { return !checkoutDir || execGit(checkoutDir, ["rev-parse", "--is-shallow-repository"]).trim().toLowerCase() !== "false"; } catch { return true; }
};
const splitGitPaths = (out) => (String(out || "").includes("\0") ? String(out).split("\0") : String(out || "").split("\n").map((s) => s.trim())).filter(Boolean);

function groundFixupSignal({ targetPrNumbers, prodFiles, allPrsByNum, checkoutDir, isShallow, execGit }) {
  const rank = { UNGROUNDED: 0, LOW: 1, HIGH: 2 }, tryGit = (args) => { try { return execGit(checkoutDir, args); } catch { return null; } };
  let reviewedHead = null, groundingConfidence = "UNGROUNDED";
  for (const targetNum of targetPrNumbers) {
    const targetPr = allPrsByNum?.get(targetNum);
    if (!targetPr) continue;
    const candidateHead = extractReviewedHeadSha(targetPr.body || "");
    if (reviewedHead === null && candidateHead) reviewedHead = candidateHead;
    if (!checkoutDir || isShallow || !candidateHead || prodFiles.length === 0 || !gitCommitExists(checkoutDir, candidateHead, execGit)) continue;
    const mergeOid = (typeof targetPr.mergeCommit === "string" ? targetPr.mergeCommit : targetPr.mergeCommit?.oid) || null;
    if (!mergeOid || !gitCommitExists(checkoutDir, mergeOid, execGit)) continue;
    const targetEndSha = (targetPr.headRefOid && gitCommitExists(checkoutDir, targetPr.headRefOid, execGit))
      ? targetPr.headRefOid
      : (gitCommitExists(checkoutDir, `${mergeOid}^2`, execGit) ? `${mergeOid}^2` : mergeOid);
    if (tryGit(["merge-base", "--is-ancestor", candidateHead, targetEndSha]) === null) continue;
    const targetFiles = extractPrFileSet(targetPr), mParent = gitCommitExists(checkoutDir, `${mergeOid}^1`, execGit) ? `${mergeOid}^1` : null;
    let headFiles, postReviewFiles;
    try {
      headFiles = new Set(splitGitPaths(execGit(checkoutDir, ["ls-tree", "-r", "-z", "--name-only", candidateHead, "--", ...prodFiles])));
      const prBase = (mParent && tryGit(["merge-base", mParent, candidateHead])?.trim()) || (gitCommitExists(checkoutDir, `${candidateHead}^1`, execGit) ? `${candidateHead}^1` : null);
      if (prBase) for (const p of splitGitPaths(execGit(checkoutDir, ["diff", "--no-renames", "--diff-filter=D", "-z", "--name-only", prBase, candidateHead, "--", ...prodFiles]))) headFiles.add(p);
      postReviewFiles = new Set(splitGitPaths(execGit(checkoutDir, ["diff", "--no-renames", "-z", "--name-only", candidateHead, targetEndSha, "--", ...prodFiles])));
      if (mergeOid !== targetEndSha) {
        const mergeDrift = splitGitPaths(execGit(checkoutDir, ["diff", "--no-renames", "-z", "--name-only", targetEndSha, mergeOid, "--", ...prodFiles]));
        const mergedInPr = mParent ? new Set(splitGitPaths(execGit(checkoutDir, ["diff", "--no-renames", "-z", "--name-only", mParent, mergeOid, "--", ...prodFiles]))) : null;
        const prChanged = prBase ? new Set(splitGitPaths(execGit(checkoutDir, ["diff", "--no-renames", "-z", "--name-only", prBase, targetEndSha, "--", ...prodFiles]))) : null;
        for (const p of mergeDrift) if (!mergedInPr || mergedInPr.has(p) || prChanged?.has(p)) postReviewFiles.add(p);
      }
    } catch { continue; }
    const hasEscape = prodFiles.some((f) => (headFiles.has(f) || targetFiles.has(f)) && !postReviewFiles.has(f));
    const allPostReviewEdits = prodFiles.length > 0 && prodFiles.every((f) => postReviewFiles.has(f));
    if (!hasEscape && !allPostReviewEdits) continue;
    const conf = hasEscape ? "HIGH" : "LOW";
    if (rank[conf] > rank[groundingConfidence]) { groundingConfidence = conf; reviewedHead = candidateHead; }
  }
  return { reviewedHead, groundingConfidence };
}

function extractFixupSignals({ prsInWindow, allPrsByNum, repo, metrics, checkoutDir, execGit }) {
  const metricsMap = collectMetricsFixupMap(metrics);
  const metricsAuthoritative = Boolean(metrics && typeof metrics === "object" && (metrics?.durability?.fixupStatus === "ok" || Array.isArray(metrics?.fixupPrs) || Array.isArray(metrics?.fixups)));
  const isShallow = isShallowRepository(checkoutDir, execGit);
  const fixupSignals = [];
  for (const pr of prsInWindow) {
    const explicitTargets = metricsAuthoritative ? [] : extractExplicitTargetPrs(pr, { repo, allPrsByNum });
    const metricRecord = metricsMap.get(Number(pr.number));
    if (!metricRecord && explicitTargets.length === 0) continue;
    const declaredProdFiles = Array.isArray(pr.files) ? [...new Set(pr.files.map((f) => (typeof f === "string" ? f : f?.path)).filter(isProductionPath))] : null;
    if (declaredProdFiles && declaredProdFiles.length === 0) continue;
    const commitSha = (typeof pr.mergeCommit === "string" ? pr.mergeCommit : pr.mergeCommit?.oid) || pr.headRefOid || null;
    const diffResult = extractProdDiffForCommit({ checkoutDir, commitSha, prodFiles: declaredProdFiles || [], execGit });
    if (diffResult.prodFiles.length === 0) continue;
    const targets = new Set([...(metricRecord ? metricRecord.targets : []), ...explicitTargets]);
    const targetPrNumbers = [...targets].sort((a, b) => a - b);
    const methods = new Set([...(metricRecord ? metricRecord.methods : []), ...(explicitTargets.length ? ["explicit_ref"] : [])]);
    const { reviewedHead, groundingConfidence } = groundFixupSignal({
      targetPrNumbers, prodFiles: diffResult.prodFiles, allPrsByNum, checkoutDir, isShallow, execGit,
    });
    fixupSignals.push({
      untrusted: true, prNumber: pr.number, title: sanitizeUntrustedText(pr.title || ""), body: sanitizeUntrustedText(pr.body || ""),
      mergedAt: pr.mergedAt || null, commitSha, targetPrNumbers, methods: [...methods],
      reviewedHead, groundingConfidence,
      prodFiles: diffResult.prodFiles, diff: diffResult.text, diffLineCount: diffResult.lineCount, truncated: diffResult.truncated,
    });
  }
  return fixupSignals;
}

function buildRebuttalCountsByRule(allRebuttedThreads, prsTruncated) {
  const counts = new Map();
  if (!prsTruncated) for (const item of allRebuttedThreads) for (const id of item.matchedRuleIds || []) counts.set(id, (counts.get(id) || 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function selectNoisyRulesForNarrowing(activeRules, rebuttalCountsByRule) {
  const noisy = [];
  for (const r of activeRules) {
    if (r.inShadow || r.confirmedCatches === null || r.rebutted === null) continue;
    const { confirmedCatches, rebutted } = r, newlyMatchedRebuttals = rebuttalCountsByRule[r.id] || 0, totalRebutted = rebutted + newlyMatchedRebuttals;
    if (totalRebutted < 2 || totalRebutted <= confirmedCatches) continue;
    const rawPrecision = confirmedCatches / (confirmedCatches + totalRebutted), precision = Number(rawPrecision.toFixed(4));
    noisy.push({ id: r.id, domain: r.domain, triggers: r.triggers, check: r.check, safety: r.safety, confirmedCatches, rebutted, newlyMatchedRebuttals, totalRebutted, precision, protectedFromRetirement: Boolean(r.safety || rawPrecision >= 0.30) });
  }
  return noisy;
}

function loadForgeProviderEvidence({ forgeProvider, repo, fromIso, toIso }) {
  if (!repo) throw new Error("--forge-provider requires --repo <owner/repo>.");
  const providerPath = resolve(String(forgeProvider));
  if (!existsSync(providerPath)) throw new Error(`Forge provider not found: ${providerPath}`);
  const env = buildChildEnv(), lookbackIso = new Date(Date.parse(fromIso) - FIXUP_WINDOW_MS).toISOString();
  const providerArgs = ["--op", "pr-evidence", "--repo", repo, "--from", lookbackIso, "--to", toIso], useNode = /\.(?:mjs|cjs|js)$/i.test(providerPath);
  const rawOut = execFileSync(useNode ? process.execPath : providerPath, useNode ? [providerPath, ...providerArgs] : providerArgs, {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000, maxBuffer: 32 * 1024 * 1024, shell: false, env,
  });
  let parsed;
  try { parsed = JSON.parse(rawOut); }
  catch (err) { throw new Error(`Invalid JSON from --forge-provider (${providerPath}): ${err.message}`); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.prs)) throw new Error(`Invalid payload from --forge-provider (${providerPath}): expected object with prs array.`);
  if (parsed.commentsByPr !== undefined && (!parsed.commentsByPr || typeof parsed.commentsByPr !== "object" || Array.isArray(parsed.commentsByPr))) throw new Error(`Invalid commentsByPr from --forge-provider (${providerPath}): expected object.`);
  return { prs: parsed.prs, prsTruncated: Boolean(parsed.prsTruncated || parsed.truncated), commentsByPr: parsed.commentsByPr || {} };
}

export function minePrEvidence(options = {}) {
  const repo = options.repo || null;
  if (repo !== null && !REPO_SLUG_RE.test(repo)) throw new Error(`Invalid --repo value: ${repo}. Expected <owner/repo>.`);
  if (options.forgeProvider && (options.prs || options.prsFile || options.commentsByPr || options.commentsFile)) throw new Error("Cannot combine --forge-provider with --prs-file or --comments-file.");
  const toIso = normalizeBoundIso(options.to || new Date().toISOString(), true);
  const fromIso = normalizeBoundIso(options.from || new Date(Date.parse(toIso) - 7 * 86_400_000).toISOString(), false);
  if (Date.parse(fromIso) > Date.parse(toIso)) throw new Error(`Invalid window: --from (${fromIso}) is after --to (${toIso}).`);
  const checkoutDir = options.checkoutDir ? resolve(options.checkoutDir) : null;
  const execGh = options.execGh || defaultExecGh, execGit = options.execGit || defaultExecGit;
  const metrics = options.metrics || (options.metricsFile ? readJsonOptionFile(options.metricsFile, "--metrics-file") : null);
  const providerData = options.forgeProvider ? loadForgeProviderEvidence({ forgeProvider: options.forgeProvider, repo, fromIso, toIso }) : null;
  const parsedCommentsFile = options.commentsFile ? readJsonOptionFile(options.commentsFile, "--comments-file") : undefined;
  const checklistText = options.checklistText ?? (options.checklistPath && existsSync(options.checklistPath) ? readFileSync(options.checklistPath, "utf8") : null);
  const checklist = parseChecklist(checklistText);
  const { prsInWindow, allPrsByNum, truncated } = loadMergedPrs({
    repo, fromIso, toIso, prs: providerData ? providerData.prs : options.prs, prsFile: options.prsFile, prLimit: options.prLimit, execGh,
  });
  const prsTruncated = Boolean(truncated || providerData?.prsTruncated || options.prsTruncated || metrics?.prsTruncated);
  const commentsMap = prsTruncated ? {} : normalizeCommentsMap({
    prsInWindow, repo, commentsByPr: providerData ? providerData.commentsByPr : options.commentsByPr, parsedCommentsFile, execGh,
  });
  const { addressedThreads, allRebuttedThreads, rebuttedThreads, deferredThreadCount } = prsTruncated
    ? { addressedThreads: [], allRebuttedThreads: [], rebuttedThreads: [], deferredThreadCount: 0 }
    : extractThreadOutcomes({ prsInWindow, commentsMap, checkoutDir, activeRules: checklist.activeRules, execGit });
  const fixupSignals = prsTruncated ? [] : extractFixupSignals({ prsInWindow, allPrsByNum, repo, metrics, checkoutDir, execGit });
  const activeRulesReadyForGraduation = selectGraduationReadyRules(checklist.activeRules);
  const rebuttalCountsByRule = buildRebuttalCountsByRule(allRebuttedThreads, prsTruncated);
  const noisyRulesForNarrowing = selectNoisyRulesForNarrowing(checklist.activeRules, rebuttalCountsByRule);
  const mechanicalCandidates = prsTruncated ? [] : extractMechanicalCandidates(addressedThreads, fixupSignals);
  const status = prsTruncated ? "unavailable" : "ok";
  const eligibleForMining = !prsTruncated && (fixupSignals.length >= 1 || addressedThreads.length >= 2);
  return {
    repo, status, prsTruncated, window: { from: fromIso, to: toIso }, untrusted: true, eligibleForMining,
    summary: {
      mergedPrCount: prsTruncated ? null : prsInWindow.length, addressedThreadCount: prsTruncated ? null : addressedThreads.length,
      rebuttedThreadCount: prsTruncated ? null : allRebuttedThreads.length, deferredThreadCount: prsTruncated ? null : deferredThreadCount,
      fixupSignalCount: prsTruncated ? null : fixupSignals.length,
      mechanicalCandidateCount: prsTruncated ? null : mechanicalCandidates.length,
      activeRuleCount: checklist.activeRuleCount, remainingSlots: checklist.remainingSlots, staleRuleCount: checklist.staleRules.length,
      graduationReadyRuleCount: activeRulesReadyForGraduation.length, noisyRuleCount: noisyRulesForNarrowing.length,
    },
    addressedThreads, rebuttedThreads, rebuttalCountsByRule, fixupSignals, mechanicalCandidates, activeRulesReadyForGraduation, noisyRulesForNarrowing, checklist,
  };
}

export function formatEvidenceSummary(p) {
  const s = p.summary, counts = p.prsTruncated
    ? "Merged PRs: n/a (prs_truncated) | Addressed threads: n/a | Rebutted threads: n/a | 14-day fix-ups: n/a"
    : `Merged PRs: ${s.mergedPrCount} | Addressed threads: ${s.addressedThreadCount} | Rebutted threads: ${s.rebuttedThreadCount ?? 0} | 14-day fix-ups: ${s.fixupSignalCount}`;
  const mech = p.prsTruncated ? "n/a" : String(s.mechanicalCandidateCount ?? 0);
  return `# PR Evidence Packet (${p.repo || "local-fixtures"})\n- Status: ${p.prsTruncated ? "unavailable (prs_truncated)" : p.status}\n- Window: ${p.window.from} .. ${p.window.to}\n- ${counts}\n- Eligible for mining: ${p.eligibleForMining} | Checklist: ${s.activeRuleCount}/${p.checklist.maxRules} active (${s.remainingSlots} remaining, ${s.staleRuleCount} stale)\n- Graduation-ready rules: ${s.graduationReadyRuleCount ?? 0} | Noisy rules: ${s.noisyRuleCount ?? 0} | Mechanical candidates: ${mech}\n`;
}

function parseCliArgs(argv) {
  const opts = { json: false, help: false };
  const flagMap = { "--repo": "repo", "--from": "from", "--to": "to", "--checkout": "checkoutDir", "--metrics-file": "metricsFile", "--prs-file": "prsFile", "--comments-file": "commentsFile", "--checklist": "checklistPath", "--forge-provider": "forgeProvider" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (flagMap[arg]) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      opts[flagMap[arg]] = argv[++i];
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function isMainModule(argv1) {
  if (!argv1) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try { return realpathSync(resolve(argv1)) === realpathSync(selfPath); }
  catch { return resolve(argv1) === selfPath; }
}

if (isMainModule(process.argv[1])) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  if (cliOpts.help) {
    process.stdout.write("Usage: node skills/infra-review/scripts/mine-pr-evidence.mjs [--repo <owner/repo>] [--from <ISO>] [--to <ISO>] [--checkout <dir>] [--metrics-file <json>] [--prs-file <json>] [--comments-file <json>] [--checklist <path>] [--forge-provider <path>] [--json]\n");
  } else {
    const packet = minePrEvidence(cliOpts);
    process.stdout.write(cliOpts.json ? `${JSON.stringify(packet, null, 2)}\n` : formatEvidenceSummary(packet));
  }
}
