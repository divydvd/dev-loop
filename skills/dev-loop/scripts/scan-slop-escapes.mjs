#!/usr/bin/env node
// Deterministic diff scanner for added slop-escape patterns in production code (shadow default; --strict exits 1).
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { computeDiffMoveStats, decodeWorktreeBytes, DIFF_DETERMINISTIC_ARGS, getWorkingTreeEncodings, GIT_PATH_ARGS, readWorktreeBytes, unquoteGitPath } from "./diff-move-budget.mjs";
import { isProductionFile } from "./prepare-review-panel.mjs";
const BLOAT_END = new WeakMap();

const NON_CODE_EXT_RE = /\.(?:md|mdc|txt|rst|adoc|json|toml|lock|snap|svg|png|jpg|jpeg|gif|webp|ico|pdf|woff2?|ttf|otf)$/i;
const HASH_COMMENT_FILE_RE = /(?:^|\/)(?:Dockerfile|Makefile|CMakeLists\.txt)$|\.(?:py|pyi|sh|bash|zsh|rb|pl|pm|r|ya?ml|conf|ini|cfg|env|mk|cmake)$/i;
const RAW_SECRET_RE = /(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----|$))/g;
const TYPED_SECRET_RE = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{0,64}(?:api[_-]?key|account[_-]?key|secret|token|password|passwd|authorization)\??\s*:\s*(?!["'`]|r#*"|[rbfu@]{1,2}["'])[A-Za-z0-9_$.<>[\]?&'|: ,]{1,48}=\s*)(?:r(#+)"[\s\S]{8,}?(?:"\2|$)|[rbfu@]{0,2}("""|''')(?:\\.|(?!\3)[\s\S]){8,}(\3|$)|[rbfu@]{0,2}(["'`])(?:\\.|(?!\5)[^\\]){8,}(\5|$))/gi;
const LABELED_SECRET_RE = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{0,64}(?:api[_-]?key|account[_-]?key|secret|token|password|passwd|authorization)["']?\??\s*(?::=|:|=)\s*)(?:r(#+)"[\s\S]{8,}?(?:"\2|$)|[rbfu@]{0,2}("""|''')(?:\\.|(?!\3)[\s\S]){8,}(\3|$)|[rbfu@]{0,2}(["'`])(?:\\.|(?!\5)[^\\]){8,}(\5|$)|(?!\[REDACTED\])([^\s"'`,;()]{8,}))/gi;
const EXTERNAL_REF_RE = /(?:https?:\/\/\S+|\bb\/\d{4,}\b|\bFB\d{4,}\b|\brdar:\/\/\d+\b|\bIssue\s+#\d+\b|\bRFC\s+\d+\b)/i;
const CODE_SUPPRESSION_RE = /(?:@(?:\w+:)?Suppress(?:Warnings)?\b|#!?\[allow\()/, DELAY_NUM_RE = /\b\d[\d_]*(?:[uUlLfFdDmMsSnN]{1,3})?\b/;
const COMMENT_SUPPRESSION_RE = /\b(?:eslint-disable(?:-next-line|-line)?|biome-ignore|nolint|noinspection|noqa)\b|@ts-(?:ignore|expect-error)\b|\btype:\s*ignore\b/;
const DELAY_CALL_RE = /\b(?:setTimeout|postDelayed|requestAnimationFrame|requestIdleCallback)\s*\(|\bThread\.sleep\s*\(|\bdelay\s*\(\s*\d[\d_]*(?:[uUlLfFdDmMsSnN]{1,3})?\b/;
const EXCUSE_WORDS_RE = /\b(?:workaround|hack|temporary\s+fix|fine\s+for\s+now|do\s+not\s+remove|don't\s+remove|too\s+risky\s+to|kludge)\b/i;
const TIMING_RACE_COMMENT_RE = /\b(?:race|flicker|wait\s+for|settle|frame|focus|timing)\b/i;
const JS_REGEX_KW_RE = /\b(?:return|case|throw|typeof|void|delete|in|of|yield|await)$/, REGEX_PRECEDERS = "=(,[!&|:?;{+-*~^%";
const REMEDIATIONS = { "suppression-added": "Fix the underlying type, lint, or nullability fault instead of adding a suppression directive (cite an upstream tracker URL/ID only for verified external platform bugs).", "symptom-delay-hack": "Replace fixed timer/sleep delays with deterministic state, lifecycle, callback, or coroutine synchronization.", "excuse-comment": "Fix the root cause and state the verified invariant instead of leaving an unanchored workaround/hack comment.", "comment-bloat-block": "Remove line-by-line narration comments (>=5 consecutive comment lines); keep code self-explanatory or extract a named helper." };
function runGit(repoRoot, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_")));
  return execFileSync("git", args, { cwd: repoRoot, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
function validateRef(ref, flag) {
  const s = typeof ref === "string" ? ref.trim() : "";
  if (!s || s.startsWith("-") || /[\s\0]/.test(s)) throw new Error(`Invalid or missing ${flag}: ${ref}`);
  return s;
}
export function isScannableCodeFile(relPath) {
  const norm = String(relPath ?? "").replaceAll("\\", "/").replace(/^\.\//, "");
  return Boolean(norm) && isProductionFile(norm) && !NON_CODE_EXT_RE.test(norm);
}
export function sanitizeSnippet(raw, maxChars = 160) {
  const fmtSec = (lhs, rh, q3, q3e, q1, q1e) => (rh ? `${lhs}"[REDACTED]"` : q3 ? `${lhs}${q3}[REDACTED]${q3e}` : `${lhs}${q1}[REDACTED]${q1e}`);
  const out = String(raw ?? "").slice(0, maxChars + 512).replace(/[\x00-\x1F\x7F]+/g, " ").trim()
    .replace(RAW_SECRET_RE, "[REDACTED]").replace(/\b(Bearer|Basic)\s+[^\s"'`,;()]{8,}/gi, "$1 [REDACTED]").replace(TYPED_SECRET_RE, (_m, lhs, rh, q3, q3e, q1, q1e) => fmtSec(lhs, rh, q3, q3e, q1, q1e))
    .replace(LABELED_SECRET_RE, (m, lhs, rh, q3, q3e, q1, q1e, _v, off, s) => (rh || q3 || q1 ? fmtSec(lhs, rh, q3, q3e, q1, q1e) : !/["'`]$/.test(lhs) && /^(\(|[^>=\r\n]{0,32}>\s*=|\s*=)/.test(s.slice(off + m.length)) ? m : `${lhs}[REDACTED]`));
  return out.length > maxChars ? `${out.slice(0, maxChars - 1)}…` : out;
}
function splitCodeAndComments(rawLine, relPath = "", state = { inBlock: false, inQuote: "", stack: [] }) {
  const line = String(rawLine ?? "").slice(0, 262144), allowHash = HASH_COMMENT_FILE_RE.test(relPath), isPy = /\.pyi?$/i.test(relPath);
  const isRust = /\.rs$/i.test(relPath), isGo = /\.go$/i.test(relPath), isJs = /\.[cm]?[jt]sx?$/i.test(relPath);
  let code = "", lastSig = "", inBlock = !allowHash && Boolean(state.inBlock), inQuote = state.inQuote || "";
  const stack = isJs && Array.isArray(state.stack) ? [...state.stack] : [], comments = [];
  const scanStr = (q, idx) => { for (let esc = false; idx < line.length; idx += 1) { if (esc) esc = false; else if (line[idx] === "\\") esc = true; else if (line[idx] === q) return { idx, closed: true, esc: false }; if (idx === line.length - 1) return { idx: line.length, closed: false, esc }; } return { idx, closed: false, esc: false }; };
  const scanPy3 = (q3, idx) => { for (; idx < line.length; idx += 1) { if (line[idx] === "\\") idx += 1; else if (line.startsWith(q3, idx)) return idx; } return -1; };
  for (let i = 0; i < line.length; i += 1) {
    if (inBlock) { const end = line.indexOf("*/", i); if (end < 0) { comments.push(line.slice(i)); break; } comments.push(line.slice(i, end + 2)); i = end + 1; inBlock = false; continue; }
    if (inQuote.startsWith("r:")) {
      const d = inQuote.slice(2); let end = line.indexOf(d, i); if (end < 0) break;
      if (d === '"""') while (line[end + 3] === '"') end += 1;
      i = end + d.length - 1; inQuote = ""; code += " "; lastSig = '"'; continue;
    }
    if (inQuote.length === 3) { const end = scanPy3(inQuote, i); if (end < 0) break; i = end + 2; inQuote = ""; code += " "; lastSig = '"'; continue; }
    if (inQuote) { const s = scanStr(inQuote, i); if (!s.closed) { inQuote = s.esc || isRust ? inQuote : ""; break; } i = s.idx; inQuote = ""; code += " "; lastSig = '"'; continue; }
    if (stack.at(-1) === "tmpl") {
      if (line[i] === "\\") i += 1;
      else if (line[i] === "`") { stack.pop(); code += " "; lastSig = '"'; }
      else if (line[i] === "$" && line[i + 1] === "{") { stack[stack.length - 1] = 0; code += " "; lastSig = "("; i += 1; }
      continue;
    }
    const ch = line[i], next = line[i + 1] ?? "";
    if (isJs && ch === "`") { stack.push("tmpl"); continue; }
    if (isJs && typeof stack.at(-1) === "number") {
      if (ch === "{") stack[stack.length - 1] += 1;
      else if (ch === "}") { if (stack.at(-1) === 0) { stack[stack.length - 1] = "tmpl"; code += " "; lastSig = ")"; continue; } stack[stack.length - 1] -= 1; }
    }
    if (isRust && (ch === "r" || (ch === "b" && next === "r"))) {
      let j = i + (ch === "b" ? 2 : 1); while (line[j] === "#" && j - i <= 260) j += 1;
      if (line[j] === '"') { const d = `"${"#".repeat(j - i - (ch === "b" ? 2 : 1))}`, end = line.indexOf(d, j + 1); code += " "; lastSig = '"'; if (end < 0) { inQuote = `r:${d}`; break; } i = end + d.length - 1; continue; }
    }
    if ((ch === '"' || ch === "'") && line.startsWith(ch.repeat(3), i) && (isPy || ch === '"')) {
      const q3 = ch.repeat(3), raw3 = !isPy; let end = raw3 ? line.indexOf(q3, i + 3) : scanPy3(q3, i + 3);
      if (raw3 && end >= 0) while (line[end + 3] === '"') end += 1;
      code += " "; lastSig = '"'; if (end < 0) { inQuote = raw3 ? `r:${q3}` : q3; break; } i = end + 2; continue;
    }
    if (ch === "'" && isRust) { const m = line.slice(i, i + 8).match(/^'(?:\\.|[^'\\])'/); if (m) { code += " "; lastSig = "'"; i += m[0].length - 1; } else { code += ch; lastSig = ch; } }
    else if (isGo && ch === "`") { const end = line.indexOf("`", i + 1); code += " "; lastSig = '"'; if (end < 0) { inQuote = "r:`"; break; } i = end; }
    else if (ch === '"' || ch === "'" || ch === "`") {
      const s = scanStr(ch, i + 1); i = s.idx; code += " "; lastSig = '"';
      if (!s.closed && ch !== "`" && (s.esc || (isRust && ch === '"'))) inQuote = ch;
    } else if (!allowHash && ch === "/" && next === "/") { comments.push(line.slice(i)); break; }
    else if (!allowHash && ch === "/" && next === "*") { const end = line.indexOf("*/", i + 2); if (end < 0) { comments.push(line.slice(i)); inBlock = true; break; } comments.push(line.slice(i, end + 2)); i = end + 1; }
    else if (allowHash && ch === "#" && next !== "!" && next !== "[" && (i === 0 || /\s/.test(line[i - 1]))) { comments.push(line.slice(i)); break; }
    else if (ch === "/" && (lastSig === "" || REGEX_PRECEDERS.includes(lastSig) || /=>\s*$/.test(code.slice(-16)) || JS_REGEX_KW_RE.test(code.slice(-16).trimEnd()))) {
      let j = i + 1; const maxJ = Math.min(line.length, i + 512);
      for (let inClass = false; j < maxJ; j += 1) {
        if (line[j] === "\\") j += 1;
        else if (line[j] === "[") inClass = true;
        else if (line[j] === "]") inClass = false;
        else if (!inClass && line[j] === "/" && (line[j + 1] === "/" || line[j + 1] === "*")) { j = maxJ; break; }
        else if (!inClass && line[j] === "/") break;
      }
      if (j > i + 1 && j < maxJ && line[j] === "/") { for (j += 1; j < line.length && /[dgimsuvy]/.test(line[j]); j += 1); code += " "; lastSig = "/"; i = j - 1; }
      else { code += ch; lastSig = ch; }
    } else { code += ch; if (!/\s/.test(ch)) lastSig = ch; }
  }
  return { code: code.slice(0, 4096), commentText: comments.join(" ").slice(0, 4096), state: { inBlock, inQuote, stack } };
}
function readPostImageLines(realRepoRoot, head, relPath) {
  try {
    if (head !== "WORKTREE") return runGit(realRepoRoot, ["show", `${head}:${relPath}`]).split(/\r?\n/);
    const prefix = `${realRepoRoot}${sep}`, abs = resolve(realRepoRoot, relPath), st = lstatSync(abs);
    if (!abs.startsWith(prefix) || !st.isFile() || !realpathSync(abs).startsWith(prefix)) return null;
    const dec = decodeWorktreeBytes(readWorktreeBytes(abs, relPath, st), getWorkingTreeEncodings(realRepoRoot, [relPath]).get(relPath), relPath);
    return dec.binary ? null : dec.text.split(/\r?\n/);
  } catch (err) { if (err?.exitCode === 2) throw err; return []; }
}
function parseUnifiedZeroDiff(diffText) {
  const addedByFile = new Map();
  let currentFile = null, nextLine = 0, oldRem = 0, newRem = 0;
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (oldRem > 0 || newRem > 0) {
      if (rawLine.startsWith(" ") && oldRem > 0 && newRem > 0) { oldRem -= 1; newRem -= 1; nextLine += 1; continue; }
      if (rawLine.startsWith("-") && oldRem > 0) { oldRem -= 1; continue; }
      if (rawLine.startsWith("+") && newRem > 0) {
        if (currentFile) { let l = addedByFile.get(currentFile); if (!l) addedByFile.set(currentFile, (l = [])); l.push({ line: nextLine, text: rawLine.slice(1) }); }
        nextLine += 1; newRem -= 1; continue;
      }
      if (rawLine.startsWith("\\")) continue;
      oldRem = 0; newRem = 0;
    }
    if (rawLine.startsWith("diff --git ")) { currentFile = null; nextLine = 0; }
    else if (rawLine.startsWith("+++ ")) { const t = unquoteGitPath(rawLine.slice(4)); currentFile = t === "/dev/null" ? null : t.startsWith("b/") ? t.slice(2) : t; }
    else if (rawLine.startsWith("@@ ")) { const m = rawLine.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/); if (m) { oldRem = m[1] === undefined ? 1 : +m[1]; nextLine = +m[2]; newRem = m[3] === undefined ? 1 : +m[3]; } }
  }
  return addedByFile;
}
function stripAbortTimeout(code) {
  let out = "", last = 0, m;
  for (const re = /\bAbortSignal\.timeout\s*\(/g; (m = re.exec(code)); ) {
    out += code.slice(last, m.index); let i = m.index + m[0].length;
    for (let d = 1; i < code.length && d > 0; i += 1) d += code[i] === "(" ? 1 : code[i] === ")" ? -1 : 0;
    last = re.lastIndex = i;
  }
  return out + code.slice(last);
}
function scanAddedFileLines(relPath, addedEntries, postImageLines, strict, verifyMoved = null) {
  const findings = [], allowHash = HASH_COMMENT_FILE_RE.test(relPath);
  const pushFinding = (line, ruleId, text, commentRefs, spanLen = 1) => {
    const citedExternalRef = EXTERNAL_REF_RE.test(commentRefs), movedFromBase = Boolean(verifyMoved?.(line, ruleId, citedExternalRef, spanLen)), severity = !movedFromBase && strict && (ruleId === "comment-bloat-block" || !citedExternalRef) ? "blocking" : "advisory";
    const f = { file: relPath, line, ruleId, severity, citedExternalRef, movedFromBase, snippet: sanitizeSnippet(text, 160), remediation: REMEDIATIONS[ruleId], untrusted: true };
    if (spanLen > 1) BLOAT_END.set(f, line + spanLen - 1); findings.push(f);
  };
  let runLines = [], lexState = { inBlock: false, inQuote: "", stack: [] }, carryRef = "";
  const flushRun = () => { if (runLines.length >= 5 && runLines[0].line >= 5) pushFinding(runLines[0].line, "comment-bloat-block", runLines[0].text, "", runLines.length); runLines = []; };
  const parsedLines = postImageLines.map((raw) => {
    const r = splitCodeAndComments(raw, relPath, lexState), out = { ...r, prevRef: carryRef };
    carryRef = r.commentText && !r.code.trim() ? `${carryRef} ${r.commentText}`.trim().slice(-1024) : ""; lexState = r.state; return out;
  });
  for (const entry of addedEntries) {
    const { line, text } = entry, { code, commentText, prevRef = "" } = parsedLines[line - 1] ?? splitCodeAndComments(text, relPath);
    const commentRefs = `${prevRef} ${commentText}`, delayCode = stripAbortTimeout(code);
    const hasSuppression = CODE_SUPPRESSION_RE.test(code) || COMMENT_SUPPRESSION_RE.test(commentText);
    if (hasSuppression) pushFinding(line, "suppression-added", text, commentRefs);
    if (DELAY_CALL_RE.test(delayCode) && (DELAY_NUM_RE.test(delayCode) || TIMING_RACE_COMMENT_RE.test(commentRefs))) pushFinding(line, "symptom-delay-hack", text, commentRefs);
    if (commentText && EXCUSE_WORDS_RE.test(commentText) && !hasSuppression) pushFinding(line, "excuse-comment", text, commentRefs);
    if (commentText && !code.trim() && (/^\s*\/\/(?!\/|!)/.test(text) || (allowHash && /^\s*#(?!\!|\[)/.test(text)))) {
      if (runLines.length === 0 || runLines[runLines.length - 1].line !== line - 1) flushRun();
      runLines.push(entry);
    } else flushRun();
  }
  flushRun();
  return findings.sort((a, b) => a.line - b.line);
}
export function scanSlopEscapes({ repoRoot, base, head = "HEAD", strict = false, movedAddedLinesByFile = null, movedLineSourcesByFile = null }) {
  if (!repoRoot || !existsSync(repoRoot)) throw new Error(`Repository root does not exist: ${repoRoot}`);
  const cleanBase = validateRef(base, "--base"), cleanHead = validateRef(head, "--head"), realRepoRoot = realpathSync(resolve(repoRoot));
  const baseSha = runGit(realRepoRoot, ["rev-parse", "--verify", "--quiet", `${cleanBase}^{commit}`]).trim();
  const headCommit = runGit(realRepoRoot, ["rev-parse", "--verify", "--quiet", `${cleanHead === "WORKTREE" ? "HEAD" : cleanHead}^{commit}`]).trim();
  let mergeBaseSha = baseSha;
  try { mergeBaseSha = runGit(realRepoRoot, ["merge-base", baseSha, headCommit]).trim() || baseSha; } catch { mergeBaseSha = baseSha; }
  const diffArgs = [...GIT_PATH_ARGS, "diff", "--no-color", ...DIFF_DETERMINISTIC_ARGS, "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", "--inter-hunk-context=0", ...(cleanHead === "WORKTREE" ? [mergeBaseSha, "--"] : [mergeBaseSha, headCommit, "--"])];
  const addedByFile = new Map([...parseUnifiedZeroDiff(runGit(realRepoRoot, diffArgs)).entries()].filter(([f]) => isScannableCodeFile(f)));
  if (cleanHead === "WORKTREE") {
    for (const relPath of runGit(realRepoRoot, ["-c", "core.quotePath=false", "ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter(Boolean).filter(isScannableCodeFile)) {
      if (addedByFile.has(relPath)) continue;
      const lines = readPostImageLines(realRepoRoot, "WORKTREE", relPath);
      if (!lines) continue;
      if (lines.at(-1) === "") lines.pop();
      addedByFile.set(relPath, lines.map((text, idx) => ({ line: idx + 1, text })));
    }
  }
  const computedMoves = (!movedAddedLinesByFile || (!movedLineSourcesByFile && movedAddedLinesByFile.size > 0)) && addedByFile.size ? computeDiffMoveStats({ repoRoot: realRepoRoot, mergeBaseSha, head: cleanHead === "WORKTREE" ? "WORKTREE" : headCommit, isProdFile: isScannableCodeFile }) : null;
  const moveMap = movedAddedLinesByFile ?? computedMoves?.movedAddedLinesByFile ?? new Map(), srcByFile = movedLineSourcesByFile ?? computedMoves?.movedLineSourcesByFile ?? new Map(), baseCache = new Map();
  const getBaseFindings = (srcFile) => { if (!baseCache.has(srcFile)) { const s = readPostImageLines(realRepoRoot, mergeBaseSha, srcFile); baseCache.set(srcFile, s?.length ? scanAddedFileLines(srcFile, s.map((text, i) => ({ line: i + 1, text })), s, false, null) : []); } return baseCache.get(srcFile); };
  const sortedFiles = [], findings = [], byRule = {};
  for (const relPath of [...addedByFile.keys()].sort()) {
    const postLines = readPostImageLines(realRepoRoot, cleanHead === "WORKTREE" ? "WORKTREE" : headCommit, relPath);
    if (postLines === null) continue;
    sortedFiles.push(relPath);
    const movedSet = moveMap.get(relPath), srcMap = srcByFile.get(relPath), verifyMoved = movedSet && srcMap ? (line, ruleId, destCited, spanLen) => {
      const s0 = srcMap.get(line); if (!s0 || !movedSet.has(line)) return false;
      for (let k = 1; k < spanLen; k += 1) { const sk = srcMap.get(line + k); if (!movedSet.has(line + k) || sk?.file !== s0.file || sk.line !== s0.line + k) return false; }
      return getBaseFindings(s0.file).some((sf) => sf.ruleId === ruleId && (spanLen > 1 ? sf.line <= s0.line && (BLOAT_END.get(sf) ?? sf.line) >= s0.line + spanLen - 1 : sf.line === s0.line && !(sf.citedExternalRef && !destCited)));
    } : null;
    findings.push(...scanAddedFileLines(relPath, addedByFile.get(relPath), postLines, Boolean(strict), verifyMoved));
  }
  let blockingCount = 0;
  for (const f of findings) { byRule[f.ruleId] = (byRule[f.ruleId] ?? 0) + 1; if (strict && f.severity === "blocking") blockingCount += 1; }
  return { mode: strict ? "strict" : "shadow", base: cleanBase, head: cleanHead, mergeBaseSha, scannedFilesCount: sortedFiles.length, findingsCount: findings.length, blockingCount, byRule, findings };
}
function parseCliArgs(argv) {
  const opts = { repoRoot: process.cwd(), base: "", head: "HEAD", strict: false, json: false };
  const valMap = new Map([["--repo-root", "repoRoot"], ["--base", "base"], ["--head", "head"]]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i], key = valMap.get(arg);
    if (key) { const v = argv[++i]; if (!v || v.startsWith("-")) throw new Error(`Missing or invalid value for ${arg}`); opts[key] = v; }
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--json") opts.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}
export function runScanSlopEscapesCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((line) => process.stdout.write(`${line}\n`)), stderr = io.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    const opts = parseCliArgs(argv), res = scanSlopEscapes(opts);
    if (opts.json) stdout(JSON.stringify(res, null, 2));
    else if (!res.findings.length) stdout(`scan-slop-escapes (${res.mode}): clean (${res.scannedFilesCount} file(s) scanned)`);
    else { stdout(`scan-slop-escapes (${res.mode}): ${res.findingsCount} finding(s) across ${res.scannedFilesCount} file(s)`); for (const f of res.findings) stdout(`- ${f.file}:${f.line} [${f.ruleId}, ${f.severity}, citedExternalRef=${f.citedExternalRef}] ${f.snippet}\n  Fix: ${f.remediation}`); }
    return opts.strict && res.blockingCount > 0 ? 1 : 0;
  } catch (err) { stderr(`scan-slop-escapes error: ${err instanceof Error ? err.message : String(err)}`); return 2; }
}
export function isDirectCli(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try { return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(argv1)); } catch { return fileURLToPath(metaUrl) === resolve(argv1); }
}
if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runScanSlopEscapesCli();
