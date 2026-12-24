#!/usr/bin/env node
import { spawnSync } from "node:child_process"; import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"; import { dirname, resolve, sep } from "node:path"; import { fileURLToPath } from "node:url";

export const MAX_STANDARD_PROD_LINES = 400, MAX_REFACTOR_MOVED_LINES = 900, MAX_REFACTOR_NON_MOVED_LINES = 200, MAX_NON_MOVED_RANGES = 25, MAX_TRIGRAM_BUCKET = 64, MAX_WORKTREE_BYTES = 32 * 1024 * 1024;
export const DIFF_DETERMINISTIC_ARGS = ["--diff-algorithm=myers", "--no-indent-heuristic", "--no-renames", "--no-ext-diff", "--no-textconv"], GIT_PATH_ARGS = ["-c", "core.quotePath=false", "--literal-pathspecs"];
const INDENT_SENSITIVE_RE = /\.(?:py|pyi|pyw|star|bzl|ya?ml|nim|coffee|pug|jade|haml|sass)$/i, ALNUM_RE = /[\p{L}\p{N}]/gu, SUPPORTED_WTE = new Set(["UTF-8", "UTF8", "UTF-8-BOM", "ASCII", "US-ASCII", "UTF-16", "UTF-16LE", "UTF-16BE", "UTF-16LE-BOM", "UTF-16BE-BOM"]), cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0), badArg = (msg) => Object.assign(new Error(msg), { exitCode: 2 });
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_"))), countLines = (s) => (s === "" ? 0 : s.replace(/\r?\n$/, "").split(/\r?\n/).length);
export const readWorktreeBytes = (abs, relPath, st = lstatSync(abs)) => { if (st.size > MAX_WORKTREE_BYTES) throw badArg(`Worktree line count unavailable: ${relPath} exceeds ${MAX_WORKTREE_BYTES} bytes`); return readFileSync(abs); };
function runGit(cwd, args, checkEnc = false, input = undefined) {
  const res = spawnSync("git", args, { cwd, input, env: gitEnv(), encoding: "utf8", maxBuffer: MAX_WORKTREE_BYTES });
  if (res.error || res.status !== 0) throw res.error ?? new Error((res.stderr || `git ${args[0]} exited ${res.status}`).trim());
  if (checkEnc && /^error: (?:failed to encode|.*BOM)/m.test(res.stderr || "")) throw badArg(`Worktree line count unavailable: ${res.stderr.trim()}`);
  return res.stdout;
}
export function getWorkingTreeEncodings(cwd, relPaths) {
  const map = new Map(); if (!relPaths.length) return map;
  const tok = runGit(cwd, ["-c", "core.quotePath=false", "check-attr", "--stdin", "-z", "working-tree-encoding"], false, `${relPaths.join("\0")}\0`).split("\0");
  for (let i = 0; i + 2 < tok.length; i += 3) if (tok[i] && tok[i + 2] && tok[i + 2] !== "unspecified" && tok[i + 2] !== "unset") map.set(tok[i], tok[i + 2]);
  return map;
}
export function decodeWorktreeBytes(bytes, wte = "", relPath = "") {
  const enc = String(wte || "").trim().toUpperCase(), fail = () => { throw badArg(`Worktree line count unavailable: cannot normalize working-tree-encoding="${wte}" for ${relPath}`); };
  if (!enc || enc === "UNSPECIFIED" || enc === "UNSET") return bytes.includes(0) ? { binary: true, text: null, lineCount: 1 } : ((text) => ({ binary: false, text, lineCount: countLines(text) }))(bytes.toString("utf8"));
  if (!SUPPORTED_WTE.has(enc)) fail(); if (!bytes.length) return { binary: false, text: "", lineCount: 0 };
  const le = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe, be = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff, u8b = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let td = "utf-8", sub = bytes;
  if (enc === "UTF-8" || enc === "UTF8") { if (u8b) sub = bytes.subarray(3); } else if (enc === "UTF-8-BOM") { if (!u8b) fail(); sub = bytes.subarray(3); }
  else if (enc === "ASCII" || enc === "US-ASCII") { if (bytes.some((b) => b > 0x7f)) fail(); } else if (enc === "UTF-16") { if (bytes.length % 2 || !(le || be)) fail(); td = le ? "utf-16le" : "utf-16be"; sub = bytes.subarray(2); }
  else if (enc === "UTF-16LE" || enc === "UTF-16BE") { if (bytes.length % 2 || le || be) fail(); td = enc.toLowerCase(); } else if (enc === "UTF-16LE-BOM" || enc === "UTF-16BE-BOM") { const wantLe = enc.startsWith("UTF-16LE"); if (bytes.length % 2 || !(wantLe ? le : be)) fail(); td = wantLe ? "utf-16le" : "utf-16be"; sub = bytes.subarray(2); }
  let text = ""; try { text = new TextDecoder(td, { fatal: true, ignoreBOM: true }).decode(sub); } catch { fail(); }
  return text.includes("\0") ? { binary: true, text: null, lineCount: 1 } : { binary: false, text, lineCount: countLines(text) };
}
const validateRef = (ref, flag) => { const s = typeof ref === "string" ? ref.trim() : ""; if (!s || s.startsWith("-") || /[\s\0]/.test(s)) throw badArg(`Invalid or missing ${flag}: ${ref}`); return s; };
const resolveCommit = (cwd, ref, flag) => { const clean = validateRef(ref, flag); try { return runGit(cwd, ["rev-parse", "--verify", "--quiet", `${clean}^{commit}`]).trim(); } catch { throw badArg(`Invalid commit for ${flag}: ${ref}`); } };
export function unquoteGitPath(raw) {
  const s = String(raw ?? "").replace(/\r$/, "").replace(/\t$/, ""); if (!(s.startsWith('"') && s.endsWith('"'))) return s;
  const esc = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 }, bytes = [];
  for (let i = 1; i < s.length - 1; i += 1) { const o = s[i] === "\\" ? s.slice(i + 1).match(/^[0-7]{1,3}/) : null; if (o) { bytes.push(parseInt(o[0], 8)); i += o[0].length; } else if (s[i] === "\\") { const cp = s.codePointAt(++i) ?? 0; bytes.push(...(Object.hasOwn(esc, s[i]) ? [esc[s[i]]] : Buffer.from(String.fromCodePoint(cp)))); if (cp > 0xffff) i += 1; } else { const cp = s.codePointAt(i); bytes.push(...Buffer.from(String.fromCodePoint(cp))); if (cp > 0xffff) i += 1; } }
  return Buffer.from(bytes).toString("utf8");
}
export function collectNumstat(cwd, rangeArgs, filterFn = null) {
  const rawNum = runGit(cwd, [...GIT_PATH_ARGS, "diff", "--numstat", "-z", ...DIFF_DETERMINISTIC_ARGS, ...rangeArgs], true).split("\0").filter(Boolean), statusMap = new Map(), stats = new Map();
  if (rawNum.some((tok) => tok.startsWith("-\t"))) { const st = runGit(cwd, [...GIT_PATH_ARGS, "diff", "--name-status", "-z", ...DIFF_DETERMINISTIC_ARGS, ...rangeArgs], true).split("\0"); for (let i = 0; i + 1 < st.length; i += 2) if (st[i]) statusMap.set(st[i + 1], st[i][0]); }
  for (const tok of rawNum) { const [a, d, ...rest] = tok.split("\t"), p = rest.join("\t"), st = statusMap.get(p); if (p && (!filterFn || filterFn(p))) stats.set(p, { added: a === "-" ? (st === "D" ? 0 : 1) : Number.parseInt(a, 10) || 0, deleted: d === "-" ? (st === "A" ? 0 : 1) : Number.parseInt(d, 10) || 0 }); }
  return stats;
}
function defaultIsProductionFile(relPath) {
  const p = String(relPath ?? "").replaceAll("\\", "/").replace(/^\.\//, ""); if (/^\.dev-loop\//.test(p)) return true;
  if (/\.(?:test|spec)\.[^/]+$/i.test(p) || /(?:^|\/)(?:test|tests|__tests__|androidTest)\//.test(p) || /(?:Test|Tests)\.(?:kt|java|swift)$/.test(p) || /_test\.(?:go|py|rs)$/.test(p) || /(?:^|\/)test_[^/]+\.py$/.test(p) || /\.(?:lock|sha256)$/i.test(p) || /(?:^|\/)(?:generated|build|dist|out|\.next|coverage)\//.test(p) || /^(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|Podfile\.lock|composer\.lock|Gemfile\.lock)$/.test(p)) return false;
  return /^(?:skills|com\.github\.copilot|hooks|\.claude-plugin|\.github)\//.test(p) || /^(?:plugin\.json|gemini-extension\.json|dev-loop-context\.md|GEMINI\.md|AGENTS\.md|CLAUDE\.md)$/.test(p) || /^scripts\/[^/]+\.(?:mjs|cjs|js|sh|py)$/.test(p) || !(/\.md$/i.test(p) || /^docs\//.test(p));
}
export function evaluateSizeBudget({ prodLinesChanged, movedProdLines, nonMovedProdLines }) {
  const withinStandardBudget = prodLinesChanged <= MAX_STANDARD_PROD_LINES, withinRefactorMoveBudget = movedProdLines > 0 && movedProdLines <= MAX_REFACTOR_MOVED_LINES && nonMovedProdLines <= MAX_REFACTOR_NON_MOVED_LINES;
  return { withinStandardBudget, withinRefactorMoveBudget, withinBudget: withinStandardBudget || withinRefactorMoveBudget, maxStandardLines: MAX_STANDARD_PROD_LINES, maxRefactorMovedLines: MAX_REFACTOR_MOVED_LINES, maxRefactorNonMovedLines: MAX_REFACTOR_NON_MOVED_LINES };
}
const leadWidth = (s) => { let w = 0; for (let i = 0; i < s.length; i += 1) if (s[i] === " ") w += 1; else if (s[i] === "\t") w += 4; else break; return w; };
const prepRuns = (runs) => runs.map((r) => ({ file: r.file, indentSens: INDENT_SENSITIVE_RE.test(r.file), lines: r.lines.map((l) => { const clean = String(l.raw ?? "").replace(/\r$/, ""), norm = clean.trimStart(); return { lineNumber: l.lineNumber, norm, indent: norm ? leadWidth(clean) : 0, alnum: (norm.match(ALNUM_RE) ?? []).length, used: false }; }) }));
function trimSlice(lines, start, len) { let s = start, e = start + len - 1, nonBlank = 0, alnum = 0; while (s <= e && !lines[s].norm) s += 1; while (e >= s && !lines[e].norm) e -= 1; for (let i = s; i <= e; i += 1) { if (lines[i].norm) nonBlank += 1; alnum += lines[i].alnum; } return { offset: s - start, len: e >= s ? e - s + 1 : 0, nonBlank, alnum }; }
export function matchMovedBlocks(removedRunsInput, addedRunsInput, { wholeDeletedFiles = new Set(), wholeAddedFiles = new Set() } = {}) {
  const rRuns = prepRuns(removedRunsInput), aRuns = prepRuns(addedRunsInput), movedAddedLinesByFile = new Map(), movedLineSourcesByFile = new Map(), rByFile = new Map(), aByFile = new Map(), wholeAddedByKey = new Map(), wholeKey = (run) => `${run.lines.length}\r${run.lines.map((l) => l.norm).join("\r")}`;
  let movedProdLines = 0;
  const sameDelta = (rRun, rs, aRun, as, len) => { if (!(rRun.indentSens || aRun.indentSens)) return true; for (let k = 0, d = null; k < len; k += 1) if (rRun.lines[rs + k].norm) { const c = rRun.lines[rs + k].indent - aRun.lines[as + k].indent; if (d === null) d = c; else if (c !== d) return false; } return true; };
  const markPair = (rRun, rs, aRun, as, len) => {
    let set = movedAddedLinesByFile.get(aRun.file), srcMap = movedLineSourcesByFile.get(aRun.file); if (!set) movedAddedLinesByFile.set(aRun.file, (set = new Set())); if (!srcMap) movedLineSourcesByFile.set(aRun.file, (srcMap = new Map()));
    for (let k = 0; k < len; k += 1) { rRun.lines[rs + k].used = aRun.lines[as + k].used = true; set.add(aRun.lines[as + k].lineNumber); srcMap.set(aRun.lines[as + k].lineNumber, { file: rRun.file, line: rRun.lines[rs + k].lineNumber }); }
    movedProdLines += len;
  };
  rRuns.forEach((r, idx) => rByFile.set(r.file, [...(rByFile.get(r.file) ?? []), idx])); aRuns.forEach((a, idx) => aByFile.set(a.file, [...(aByFile.get(a.file) ?? []), idx]));
  for (const aFile of [...wholeAddedFiles].sort(cmpStr)) { const aIdxs = aByFile.get(aFile), aRun = aIdxs?.length === 1 ? aRuns[aIdxs[0]] : null; if (aRun?.lines.some((l) => l.norm)) { const k = wholeKey(aRun), b = wholeAddedByKey.get(k) ?? (wholeAddedByKey.set(k, []), wholeAddedByKey.get(k)); b.push(aRun); } }
  for (const rFile of [...wholeDeletedFiles].sort(cmpStr)) { const rIdxs = rByFile.get(rFile), rRun = rIdxs?.length === 1 ? rRuns[rIdxs[0]] : null; if (rRun?.lines.some((l) => l.norm)) for (const aRun of wholeAddedByKey.get(wholeKey(rRun)) ?? []) if (!aRun.lines[0]?.used && sameDelta(rRun, 0, aRun, 0, rRun.lines.length)) { markPair(rRun, 0, aRun, 0, rRun.lines.length); break; } }
  const cmpCand = (x, y) => y.len - x.len || cmpStr(rRuns[x.rIdx].file, rRuns[y.rIdx].file) || rRuns[x.rIdx].lines[x.rs].lineNumber - rRuns[y.rIdx].lines[y.rs].lineNumber || cmpStr(aRuns[x.aIdx].file, aRuns[y.aIdx].file) || aRuns[x.aIdx].lines[x.as].lineNumber - aRuns[y.aIdx].lines[y.as].lineNumber;
  for (let pass = 0; pass < MAX_TRIGRAM_BUCKET; pass += 1) {
    const prevMoved = movedProdLines, index = new Map(), aKeyCount = new Map(), candidates = [], diagEnd = new Map(), keyEnd = new Map();
    rRuns.forEach(({ lines: ls, indentSens: rInd }, rIdx) => { for (let i = 0; i + 2 < ls.length; i += 1) if (!(ls[i].used || ls[i + 1].used || ls[i + 2].used) && (ls[i].norm || ls[i + 1].norm || ls[i + 2].norm) && !(i > 0 && !ls[i - 1].used && ls[i - 1].norm === ls[i].norm && ls[i].norm === ls[i + 1].norm && ls[i].norm === ls[i + 2].norm && (!rInd || (ls[i - 1].indent === ls[i].indent && ls[i].indent === ls[i + 1].indent && ls[i].indent === ls[i + 2].indent)))) { const key = `${ls[i].norm}\n${ls[i + 1].norm}\n${ls[i + 2].norm}`, b = index.get(key) ?? (index.set(key, []), index.get(key)); if (b.length < MAX_TRIGRAM_BUCKET) b.push([rIdx, i]); } });
    if (!index.size) break;
    aRuns.forEach(({ lines: als, indentSens: aInd }, aIdx) => {
      for (let j = 0; j + 2 < als.length; j += 1) {
        if (als[j].used || als[j + 1].used || als[j + 2].used) continue;
        const key = `${als[j].norm}\n${als[j + 1].norm}\n${als[j + 2].norm}`, hits = index.get(key), kEndKey = `${aIdx}\0${key}`, stKey = aKeyCount.get(key) ?? [0, 0], prevCand = candidates.length;
        if (!hits || j < (keyEnd.get(kEndKey) ?? -1) || stKey[0] >= MAX_TRIGRAM_BUCKET * 4 || stKey[1] >= MAX_TRIGRAM_BUCKET * 32) continue;
        stKey[1] += 1; aKeyCount.set(key, stKey);
        for (const [rIdx, i] of hits) {
          const rls = rRuns[rIdx].lines, checkInd = aInd || rRuns[rIdx].indentSens; let reqD = null;
          if (checkInd) { for (let k = 0; k < 3; k += 1) if (rls[i + k].norm) { const c = rls[i + k].indent - als[j + k].indent; reqD = reqD === null ? c : c === reqD ? reqD : Number.NaN; } if (Number.isNaN(reqD)) continue; }
          const dKey = `${rIdx}:${aIdx}:${i - j}:${checkInd ? (reqD ?? "x") : 0}`; if (i < (diagEnd.get(dKey) ?? -1)) continue;
          let rs = i, as = j, len = 3; const okStep = (ri, ai) => { if (!checkInd || !rls[ri].norm) return true; const c = rls[ri].indent - als[ai].indent; if (reqD === null) reqD = c; return c === reqD; };
          while (rs > 0 && as > 0 && !rls[rs - 1].used && !als[as - 1].used && rls[rs - 1].norm === als[as - 1].norm && okStep(rs - 1, as - 1)) { rs -= 1; as -= 1; }
          while (rs + len < rls.length && as + len < als.length && !rls[rs + len].used && !als[as + len].used && rls[rs + len].norm === als[as + len].norm && okStep(rs + len, as + len)) len += 1;
          diagEnd.set(dKey, rs + len); if (!checkInd && len > 3) keyEnd.set(kEndKey, Math.max(keyEnd.get(kEndKey) ?? 0, as + len));
          const t = trimSlice(rls, rs, len); if (t.nonBlank >= 3 && t.alnum >= 20) candidates.push({ rIdx, rs: rs + t.offset, aIdx, as: as + t.offset, len: t.len });
        }
        if (candidates.length > prevCand) stKey[0] += 1;
      }
    });
    const byLen = new Map(); let maxLen = 0; for (const c of candidates) { if (c.len > maxLen) maxLen = c.len; let b = byLen.get(c.len); if (!b) byLen.set(c.len, (b = [])); b.push(c); }
    for (let len = maxLen; len >= 3; len -= 1) for (const c of (byLen.get(len) ?? []).sort(cmpCand)) {
      const rRun = rRuns[c.rIdx], aRun = aRuns[c.aIdx], subs = []; let subStart = -1, clipped = false;
      const flushSub = (endEx) => { if (subStart < 0) return; const t = trimSlice(rRun.lines, c.rs + subStart, endEx - subStart); if (t.nonBlank >= 3 && t.alnum >= 20) subs.push({ rIdx: c.rIdx, rs: c.rs + subStart + t.offset, aIdx: c.aIdx, as: c.as + subStart + t.offset, len: t.len }); subStart = -1; };
      for (let k = 0; k < c.len; k += 1) if (!rRun.lines[c.rs + k].used && !aRun.lines[c.as + k].used) { if (subStart < 0) subStart = k; } else { clipped = true; flushSub(k); }
      flushSub(c.len); if (!clipped && subs[0]?.len === c.len) markPair(rRun, c.rs, aRun, c.as, c.len); else for (const s of subs) { let b = byLen.get(s.len); if (!b) byLen.set(s.len, (b = [])); b.push(s); }
    }
    if (movedProdLines === prevMoved) break;
  }
  const unmovedByFile = new Map(), allRanges = [];
  for (const aRun of aRuns) for (const l of aRun.lines) if (!l.used) { let arr = unmovedByFile.get(aRun.file); if (!arr) unmovedByFile.set(aRun.file, (arr = [])); arr.push(l.lineNumber); }
  for (const [file, nums] of [...unmovedByFile.entries()].sort(([a], [b]) => cmpStr(a, b))) {
    nums.sort((a, b) => a - b); const movedSet = movedAddedLinesByFile.get(file); let startLine = nums[0], endLine = nums[0];
    const pushRange = () => { let near = false; if (movedSet) for (let p = startLine - 2; p <= endLine + 2; p += 1) if (movedSet.has(p)) near = true; allRanges.push({ file, startLine, endLine, kind: near ? "edited-near-move" : "added" }); };
    for (let i = 1; i < nums.length; i += 1) if (nums[i] === endLine + 1) endLine = nums[i]; else { pushRange(); startLine = endLine = nums[i]; }
    pushRange();
  }
  allRanges.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "edited-near-move" ? -1 : 1) || cmpStr(a.file, b.file) || a.startLine - b.startLine);
  return Object.defineProperty({ movedProdLines, movedAddedLinesByFile, nonMovedAddedRanges: allRanges.slice(0, MAX_NON_MOVED_RANGES), totalNonMovedAddedRanges: allRanges.length }, "movedLineSourcesByFile", { value: movedLineSourcesByFile });
}
function parseDiffRuns(diffText, isProdFile) {
  const removedRuns = [], addedRuns = [], wholeDeletedFiles = new Set(), wholeAddedFiles = new Set();
  let oldFile = null, newFile = null, oldLine = 0, newLine = 0, oldRem = 0, newRem = 0, rCur = null, aCur = null;
  const flush = () => { if (rCur?.lines.length) removedRuns.push(rCur); if (aCur?.lines.length) addedRuns.push(aCur); rCur = aCur = null; };
  for (const raw of diffText.split("\n")) {
    if (oldRem > 0 || newRem > 0) {
      if (raw.startsWith("-") && oldRem > 0) { rCur?.lines.push({ lineNumber: oldLine, raw: raw.slice(1) }); oldLine += 1; oldRem -= 1; continue; }
      if (raw.startsWith("+") && newRem > 0) { aCur?.lines.push({ lineNumber: newLine, raw: raw.slice(1) }); newLine += 1; newRem -= 1; continue; }
      if (raw.startsWith(" ") && oldRem > 0 && newRem > 0) { flush(); oldLine += 1; newLine += 1; oldRem -= 1; newRem -= 1; continue; }
      if (raw.startsWith("\\")) continue;
      oldRem = newRem = 0;
    }
    flush();
    if (raw.startsWith("diff --git ")) oldFile = newFile = null;
    else if (raw.startsWith("--- ")) { const s = unquoteGitPath(raw.slice(4)); oldFile = s === "/dev/null" ? null : s.startsWith("a/") ? s.slice(2) : s; }
    else if (raw.startsWith("+++ ")) { const s = unquoteGitPath(raw.slice(4)); newFile = s === "/dev/null" ? null : s.startsWith("b/") ? s.slice(2) : s; if (!oldFile && newFile && isProdFile(newFile)) wholeAddedFiles.add(newFile); if (oldFile && !newFile && isProdFile(oldFile)) wholeDeletedFiles.add(oldFile); }
    else if (raw.startsWith("@@ ")) { const m = raw.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/); if (m) { oldLine = +m[1]; oldRem = m[2] === undefined ? 1 : +m[2]; newLine = +m[3]; newRem = m[4] === undefined ? 1 : +m[4]; rCur = oldFile && isProdFile(oldFile) ? { file: oldFile, lines: [] } : null; aCur = newFile && isProdFile(newFile) ? { file: newFile, lines: [] } : null; } }
  }
  flush(); return { removedRuns, addedRuns, wholeDeletedFiles, wholeAddedFiles };
}
export function computeDiffMoveStats({ repoRoot, base, mergeBaseSha: givenMergeBase = null, head = "HEAD", isProdFile = defaultIsProductionFile }) {
  if (!repoRoot || !existsSync(repoRoot)) throw badArg(`Repository root does not exist: ${repoRoot}`);
  const cleanHead = validateRef(head, "--head"), realRoot = realpathSync(resolve(repoRoot)), headCommit = resolveCommit(realRoot, cleanHead === "WORKTREE" ? "HEAD" : cleanHead, "--head");
  let mergeBaseSha = givenMergeBase !== null && givenMergeBase !== undefined ? resolveCommit(realRoot, givenMergeBase, "--merge-base") : "";
  if (!mergeBaseSha) { const baseSha = resolveCommit(realRoot, base, "--base"); try { mergeBaseSha = runGit(realRoot, ["merge-base", baseSha, headCommit]).trim() || baseSha; } catch { mergeBaseSha = baseSha; } }
  const rangeArgs = cleanHead === "WORKTREE" ? [mergeBaseSha, "--"] : [mergeBaseSha, headCommit, "--"], fileStats = collectNumstat(realRoot, rangeArgs, isProdFile);
  const { removedRuns, addedRuns, wholeDeletedFiles, wholeAddedFiles } = parseDiffRuns(runGit(realRoot, [...GIT_PATH_ARGS, "diff", "--no-color", ...DIFF_DETERMINISTIC_ARGS, "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", "--inter-hunk-context=0", ...rangeArgs], true), isProdFile);
  if (cleanHead === "WORKTREE") {
    const prefix = `${realRoot}${sep}`, untracked = runGit(realRoot, ["-c", "core.quotePath=false", "ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter((p) => p && isProdFile(p) && resolve(realRoot, p).startsWith(prefix)), wteMap = getWorkingTreeEncodings(realRoot, untracked);
    for (const relPath of untracked) {
      const abs = resolve(realRoot, relPath), prevDel = fileStats.get(relPath)?.deleted ?? 0, hadPrev = fileStats.has(relPath);
      let st; try { st = lstatSync(abs); } catch { continue; }
      if (st.isSymbolicLink()) { wholeDeletedFiles.delete(relPath); fileStats.set(relPath, { added: 1, deleted: prevDel }); continue; }
      if (!st.isFile() || !existsSync(abs) || !realpathSync(abs).startsWith(prefix)) continue;
      wholeDeletedFiles.delete(relPath); const dec = decodeWorktreeBytes(readWorktreeBytes(abs, relPath, st), wteMap.get(relPath), relPath);
      if (dec.binary) { fileStats.set(relPath, { added: 1, deleted: prevDel }); continue; }
      const rawLines = dec.text.split("\n"); if (rawLines.at(-1) === "") rawLines.pop();
      fileStats.set(relPath, { added: dec.lineCount, deleted: prevDel }); if (!hadPrev) wholeAddedFiles.add(relPath); addedRuns.push({ file: relPath, lines: rawLines.map((raw, idx) => ({ lineNumber: idx + 1, raw })) });
    }
  }
  let totalAdded = 0, totalDeleted = 0; for (const s of fileStats.values()) { totalAdded += s.added; totalDeleted += s.deleted; }
  const prodLinesChanged = totalAdded + totalDeleted, matched = matchMovedBlocks(removedRuns, addedRuns, { wholeDeletedFiles, wholeAddedFiles });
  const nonMovedAddedProdLines = Math.max(0, totalAdded - matched.movedProdLines), nonMovedDeletedProdLines = Math.max(0, totalDeleted - matched.movedProdLines), nonMovedProdLines = nonMovedAddedProdLines + nonMovedDeletedProdLines;
  return Object.defineProperty({ mergeBaseSha, head: cleanHead, prodLinesChanged, movedProdLines: matched.movedProdLines, nonMovedProdLines, nonMovedAddedProdLines, nonMovedDeletedProdLines, movedAddedLinesByFile: matched.movedAddedLinesByFile, nonMovedAddedRanges: matched.nonMovedAddedRanges, totalNonMovedAddedRanges: matched.totalNonMovedAddedRanges, sizeBudget: evaluateSizeBudget({ prodLinesChanged, movedProdLines: matched.movedProdLines, nonMovedProdLines }) }, "movedLineSourcesByFile", { value: matched.movedLineSourcesByFile });
}
export function isDirectCli(metaUrl, argv1 = process.argv[1]) { if (!argv1) return false; try { return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(metaUrl)); } catch { return resolve(argv1) === dirname(fileURLToPath(metaUrl)); } }
export function runDiffMoveBudgetCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((line) => process.stdout.write(`${line}\n`)), stderr = io.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    const opts = { repoRoot: process.cwd(), base: "main", head: "HEAD", json: false };
    for (let i = 0; i < argv.length; i += 1) { const a = argv[i]; if (a === "--repo-root" || a === "--base" || a === "--head") { const v = argv[++i]; if (!v || v.startsWith("-")) throw new Error(`Missing value for ${a}`); opts[a === "--repo-root" ? "repoRoot" : a.slice(2)] = v; } else if (a === "--json") opts.json = true; else throw new Error(`Unknown argument: ${a}`); }
    const stats = computeDiffMoveStats(opts);
    stdout(opts.json ? JSON.stringify({ ...stats, movedAddedLinesByFile: Object.fromEntries([...stats.movedAddedLinesByFile.entries()].sort(([a], [b]) => cmpStr(a, b)).map(([k, v]) => [k, [...v].sort((a, b) => a - b)])) }, null, 2) : `diff-move-budget: prodLinesChanged=${stats.prodLinesChanged} movedProdLines=${stats.movedProdLines} nonMovedProdLines=${stats.nonMovedProdLines} withinBudget=${stats.sizeBudget.withinBudget}`);
    return 0;
  } catch (err) { stderr(`diff-move-budget error: ${err?.message ?? String(err)}`); return 2; }
}
if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runDiffMoveBudgetCli();
