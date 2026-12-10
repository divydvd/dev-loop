#!/usr/bin/env node
// Deterministic diff scanner for added slop-escape patterns in production code.
// Default mode is shadow (exit 0); pass --strict to exit 1 on uncited blocking findings.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isProductionFile } from "./prepare-review-panel.mjs";

const NON_CODE_EXT_RE =
  /\.(?:md|mdc|txt|rst|adoc|json|toml|lock|snap|svg|png|jpg|jpeg|gif|webp|ico|pdf|woff2?|ttf|otf)$/i;

const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9_]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
  /((?:api[_-]?key|secret|token|password|passwd|authorization)\s*[:=]\s*["']?)[^\s"',;]{8,}/gi,
];

const EXTERNAL_REF_RE =
  /(?:https?:\/\/\S+|\bb\/\d{4,}\b|\bFB\d{4,}\b|\brdar:\/\/\d+\b|\bIssue\s+#\d+\b|\bRFC\s+\d+\b)/i;
const CODE_SUPPRESSION_RE = /(?:@Suppress(?:Warnings)?\b|#\[allow\()/;
const COMMENT_SUPPRESSION_RE =
  /\b(?:eslint-disable(?:-next-line|-line)?|biome-ignore|nolint|noinspection|noqa)\b|@ts-(?:ignore|expect-error)\b|\btype:\s*ignore\b/;
const DELAY_CALL_RE =
  /\b(?:setTimeout|postDelayed|requestAnimationFrame|requestIdleCallback)\s*\(|\bThread\.sleep\s*\(|\bdelay\s*\(\s*\d+/;
const ABORT_TIMEOUT_RE = /\bAbortSignal\.timeout\s*\(/;
const CONFIG_TIMEOUT_DECL_RE = /\b[A-Za-z0-9_]*(?:timeout|interval|ttl|poll|backoff)[A-Za-z0-9_]*\s*(?::[^=]+)?=/i;
const EXCUSE_WORDS_RE =
  /\b(?:workaround|hack|temporary\s+fix|fine\s+for\s+now|do\s+not\s+remove|don't\s+remove|too\s+risky\s+to|kludge)\b/i;
const TIMING_RACE_COMMENT_RE = /\b(?:race|flicker|wait\s+for|settle|frame|focus|timing)\b/i;
const SINGLE_LINE_COMMENT_RE = /^\s*(?:\/\/(?!\/|!)|#(?!\!|\[))/;
const REGEX_PRECEDERS = "=(,[!&|:?;{+-*~^%<>";

const REMEDIATIONS = {
  "suppression-added":
    "Fix the underlying type, lint, or nullability fault instead of adding a suppression directive (cite an upstream tracker URL/ID only for verified external platform bugs).",
  "symptom-delay-hack":
    "Replace fixed timer/sleep delays with deterministic state, lifecycle, callback, or coroutine synchronization.",
  "excuse-comment":
    "Fix the root cause and state the verified invariant instead of leaving an unanchored workaround/hack comment.",
  "comment-bloat-block":
    "Remove line-by-line narration comments (>=5 consecutive comment lines); keep code self-explanatory or extract a named helper.",
};

function runGit(repoRoot, args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  return execFileSync("git", args, { cwd: repoRoot, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

export function isScannableCodeFile(relPath) {
  const norm = String(relPath ?? "").replaceAll("\\", "/").replace(/^\.\//, "");
  return Boolean(norm) && isProductionFile(norm) && !NON_CODE_EXT_RE.test(norm);
}

export function sanitizeSnippet(raw, maxChars = 160) {
  let out = String(raw ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ").trim();
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (...args) =>
      typeof args[1] === "string" && args.length > 3 ? `${args[1]}[REDACTED]` : "[REDACTED]",
    );
  }
  return out.length > maxChars ? `${out.slice(0, maxChars - 1)}…` : out;
}

function splitCodeAndComments(line) {
  let code = "";
  const comments = [];
  let lastSig = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1] ?? "";
    if (ch === '"' || ch === "'" || ch === "`") {
      i += 1;
      while (i < line.length && line[i] !== ch) {
        if (line[i] === "\\") i += 1;
        i += 1;
      }
      code += " ";
      lastSig = '"';
      continue;
    }
    if (ch === "/" && next === "/") {
      comments.push(line.slice(i));
      break;
    }
    if (ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end >= 0) {
        comments.push(line.slice(i, end + 2));
        i = end + 1;
        continue;
      }
      comments.push(line.slice(i));
      break;
    }
    if (ch === "#" && next !== "!" && next !== "[" && (i === 0 || /\s/.test(line[i - 1]))) {
      comments.push(line.slice(i));
      break;
    }
    if (ch === "/" && (lastSig === "" || REGEX_PRECEDERS.includes(lastSig))) {
      let j = i + 1;
      let inClass = false;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === "[") {
          inClass = true;
          j += 1;
        } else if (line[j] === "]") {
          inClass = false;
          j += 1;
        } else if (line[j] === "/" && !inClass) break;
        else j += 1;
      }
      if (j > i + 1 && j < line.length && line[j] === "/") {
        j += 1;
        while (j < line.length && /[dgimsuvy]/.test(line[j])) j += 1;
        code += " ";
        lastSig = "/";
        i = j - 1;
        continue;
      }
    }
    code += ch;
    if (!/\s/.test(ch)) lastSig = ch;
  }
  return { code, commentText: comments.join(" ") };
}

function readPostImageLines(repoRoot, head, relPath) {
  try {
    if (head === "WORKTREE") {
      const abs = join(repoRoot, relPath);
      return lstatSync(abs).isFile() ? readFileSync(abs, "utf8").split(/\r?\n/) : [];
    }
    return runGit(repoRoot, ["show", `${head}:${relPath}`]).split(/\r?\n/);
  } catch {
    return [];
  }
}

function parseUnifiedZeroDiff(diffText) {
  const addedByFile = new Map();
  let currentFile = null;
  let nextLine = 0;
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      currentFile = null;
      nextLine = 0;
    } else if (rawLine.startsWith("+++ ")) {
      let t = rawLine.slice(4).trim();
      if (t.startsWith('"') && t.endsWith('"')) {
        t = t.slice(1, -1).replace(/\\([\\"])/g, "$1").replace(/\\t/g, "\t").replace(/\\n/g, "\n");
      }
      currentFile = t === "/dev/null" ? null : t.startsWith("b/") ? t.slice(2) : t;
    } else if (rawLine.startsWith("@@ ")) {
      const m = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) nextLine = Number.parseInt(m[1], 10);
    } else if (currentFile && nextLine > 0 && rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      const list = addedByFile.get(currentFile) ?? [];
      list.push({ line: nextLine, text: rawLine.slice(1) });
      addedByFile.set(currentFile, list);
      nextLine += 1;
    }
  }
  return addedByFile;
}

function scanAddedFileLines(relPath, addedEntries, postImageLines, strict) {
  const findings = [];
  const pushFinding = (line, ruleId, text, prevText) => {
    const citedExternalRef = EXTERNAL_REF_RE.test(text) || EXTERNAL_REF_RE.test(prevText);
    const wouldBlock = !(ruleId !== "comment-bloat-block" && citedExternalRef);
    findings.push({
      file: relPath,
      line,
      ruleId,
      severity: strict && wouldBlock ? "blocking" : "advisory",
      citedExternalRef,
      snippet: sanitizeSnippet(text, 160),
      remediation: REMEDIATIONS[ruleId],
      untrusted: true,
    });
  };

  let runLines = [];
  const flushRun = () => {
    if (runLines.length >= 5 && runLines[0].line >= 5) {
      const first = runLines[0];
      pushFinding(first.line, "comment-bloat-block", first.text, postImageLines[first.line - 2] ?? "");
    }
    runLines = [];
  };

  for (const entry of addedEntries) {
    const { line, text } = entry;
    const prevText = line >= 2 ? postImageLines[line - 2] ?? "" : "";
    const { code, commentText } = splitCodeAndComments(text);
    const prevComment = splitCodeAndComments(prevText).commentText;
    const hasSuppression = CODE_SUPPRESSION_RE.test(code) || COMMENT_SUPPRESSION_RE.test(commentText);

    if (hasSuppression) pushFinding(line, "suppression-added", text, prevText);
    if (
      DELAY_CALL_RE.test(code) &&
      !ABORT_TIMEOUT_RE.test(code) &&
      !CONFIG_TIMEOUT_DECL_RE.test(code) &&
      (/\b\d+\b/.test(code) || TIMING_RACE_COMMENT_RE.test(`${prevComment} ${commentText}`))
    ) {
      pushFinding(line, "symptom-delay-hack", text, prevText);
    }
    if (commentText && EXCUSE_WORDS_RE.test(commentText) && !hasSuppression) {
      pushFinding(line, "excuse-comment", text, prevText);
    }
    if (SINGLE_LINE_COMMENT_RE.test(text)) {
      if (runLines.length === 0 || runLines[runLines.length - 1].line !== line - 1) flushRun();
      runLines.push(entry);
    } else {
      flushRun();
    }
  }
  flushRun();
  return findings.sort((a, b) => a.line - b.line);
}

export function scanSlopEscapes({ repoRoot, base, head = "HEAD", strict = false }) {
  if (!repoRoot || !existsSync(repoRoot)) throw new Error(`Repository root does not exist: ${repoRoot}`);
  if (!base || typeof base !== "string") throw new Error("Missing required --base <git-ref>.");

  const realRepoRoot = realpathSync(resolve(repoRoot));
  const mergeBaseSha = runGit(realRepoRoot, ["merge-base", base, head === "WORKTREE" ? "HEAD" : head]).trim();
  const targetArgs = head === "WORKTREE" ? [mergeBaseSha, "--"] : [mergeBaseSha, head, "--"];
  const changedPaths = runGit(realRepoRoot, ["diff", "--no-renames", "--name-only", "-z", ...targetArgs])
    .split("\0")
    .filter(Boolean)
    .filter(isScannableCodeFile);

  const addedByFile = new Map();
  if (changedPaths.length > 0) {
    const diffText = runGit(realRepoRoot, [
      "diff",
      "--no-color",
      "--no-renames",
      "--no-ext-diff",
      "--unified=0",
      ...targetArgs,
      ...changedPaths,
    ]);
    for (const [file, entries] of parseUnifiedZeroDiff(diffText).entries()) {
      if (isScannableCodeFile(file)) addedByFile.set(file, entries);
    }
  }
  if (head === "WORKTREE") {
    const untracked = runGit(realRepoRoot, ["ls-files", "-z", "--others", "--exclude-standard"])
      .split("\0")
      .filter(Boolean)
      .filter(isScannableCodeFile);
    for (const relPath of untracked) {
      if (addedByFile.has(relPath)) continue;
      const lines = readPostImageLines(realRepoRoot, "WORKTREE", relPath);
      if (lines.at(-1) === "") lines.pop();
      addedByFile.set(relPath, lines.map((text, idx) => ({ line: idx + 1, text })));
    }
  }

  const sortedFiles = [...addedByFile.keys()].sort();
  const findings = [];
  for (const relPath of sortedFiles) {
    findings.push(
      ...scanAddedFileLines(relPath, addedByFile.get(relPath), readPostImageLines(realRepoRoot, head, relPath), Boolean(strict)),
    );
  }
  const byRule = {};
  let blockingCount = 0;
  for (const f of findings) {
    byRule[f.ruleId] = (byRule[f.ruleId] ?? 0) + 1;
    if (strict && f.severity === "blocking") blockingCount += 1;
  }
  return {
    mode: strict ? "strict" : "shadow",
    base,
    head,
    mergeBaseSha,
    scannedFilesCount: sortedFiles.length,
    findingsCount: findings.length,
    blockingCount,
    byRule,
    findings,
  };
}

function parseCliArgs(argv) {
  const opts = { repoRoot: process.cwd(), base: "", head: "HEAD", strict: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo-root") opts.repoRoot = argv[++i] ?? "";
    else if (arg === "--base") opts.base = argv[++i] ?? "";
    else if (arg === "--head") opts.head = argv[++i] ?? "";
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--json") opts.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function runScanSlopEscapesCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((line) => process.stdout.write(`${line}\n`));
  const stderr = io.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    const opts = parseCliArgs(argv);
    const res = scanSlopEscapes(opts);
    if (opts.json) stdout(JSON.stringify(res, null, 2));
    else if (res.findings.length === 0) {
      stdout(`scan-slop-escapes (${res.mode}): clean (${res.scannedFilesCount} file(s) scanned)`);
    } else {
      stdout(`scan-slop-escapes (${res.mode}): ${res.findingsCount} finding(s) across ${res.scannedFilesCount} file(s)`);
      for (const f of res.findings) {
        stdout(
          `- ${f.file}:${f.line} [${f.ruleId}, ${f.severity}, citedExternalRef=${f.citedExternalRef}] ${f.snippet}\n  Fix: ${f.remediation}`,
        );
      }
    }
    return opts.strict && res.blockingCount > 0 ? 1 : 0;
  } catch (err) {
    stderr(`scan-slop-escapes error: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}

export function isDirectCli(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(argv1));
  } catch {
    return fileURLToPath(metaUrl) === resolve(argv1);
  }
}

if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runScanSlopEscapesCli();
