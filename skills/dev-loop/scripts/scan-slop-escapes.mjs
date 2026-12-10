#!/usr/bin/env node
// Deterministic diff scanner for added slop-escape patterns in production code.
// Default mode is shadow (exit 0); pass --strict to exit 1 on uncited blocking findings.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isProductionFile } from "./prepare-review-panel.mjs";

const NON_CODE_DOC_OR_DATA_EXT_RE =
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

const SUPPRESSION_RE =
  /@Suppress(?:Warnings)?\b|eslint-disable(?:-next-line|-line)?\b|biome-ignore\b|@ts-ignore\b|@ts-expect-error\b|#\s*noqa\b|#\s*type:\s*ignore\b|#\[allow\(|\/\/\s*nolint\b/;

const DELAY_CALL_RE =
  /\b(?:setTimeout|postDelayed|requestAnimationFrame|requestIdleCallback)\s*\(|\bThread\.sleep\s*\(|\bdelay\s*\(\s*\d+/;
const ABORT_TIMEOUT_RE = /\bAbortSignal\.timeout\s*\(/;
const CONFIG_TIMEOUT_DECL_RE = /\b[A-Za-z0-9_]*(?:timeout|interval|ttl|poll|backoff)[A-Za-z0-9_]*\s*(?::[^=]+)?=/i;
const NUMERIC_DELAY_RE = /\b\d+\b/;
const TIMING_RACE_COMMENT_RE = /\b(?:race|flicker|wait\s+for|settle|frame|focus|timing)\b/i;

const EXCUSE_WORDS_RE =
  /\b(?:workaround|hack|temporary\s+fix|fine\s+for\s+now|do\s+not\s+remove|don't\s+remove|too\s+risky\s+to|kludge)\b/i;

const SINGLE_LINE_COMMENT_RE = /^\s*(?:\/\/(?!\/|!)|#(?!\!))/;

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

function cleanGitEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

function runGit(repoRoot, args) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    env: cleanGitEnv(),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function isScannableCodeFile(relPath) {
  const norm = String(relPath ?? "").replaceAll("\\", "/").replace(/^\.\//, "");
  if (!norm || !isProductionFile(norm)) return false;
  if (NON_CODE_DOC_OR_DATA_EXT_RE.test(norm)) return false;
  return true;
}

export function sanitizeSnippet(raw, maxChars = 160) {
  let out = String(raw ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    .trim();
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (...args) => {
      if (typeof args[1] === "string" && args.length > 3) return `${args[1]}[REDACTED]`;
      return "[REDACTED]";
    });
  }
  if (out.length > maxChars) out = `${out.slice(0, maxChars - 1)}…`;
  return out;
}

function unquoteGitPath(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\([\\"])/g, "$1")
      .replace(/\\t/g, "\t")
      .replace(/\\n/g, "\n");
  }
  return trimmed;
}

function extractCommentPortion(line) {
  const slashIdx = line.indexOf("//");
  const blockIdx = line.indexOf("/*");
  const hashMatch = line.match(/(?:^|\s)#(?!\!)(.*)$/);
  const parts = [];
  if (slashIdx >= 0) parts.push(line.slice(slashIdx));
  if (blockIdx >= 0) parts.push(line.slice(blockIdx));
  if (hashMatch) parts.push(hashMatch[0]);
  return parts.join(" ");
}

function readPostImageLines(repoRoot, head, relPath) {
  try {
    if (head === "WORKTREE") {
      const abs = join(repoRoot, relPath);
      const st = lstatSync(abs);
      if (!st.isFile()) return [];
      return readFileSync(abs, "utf8").split(/\r?\n/);
    }
    return runGit(repoRoot, ["show", `${head}:${relPath}`]).split(/\r?\n/);
  } catch {
    return [];
  }
}

function parseUnifiedZeroDiff(diffText) {
  const addedByFile = new Map();
  let currentFile = null;
  let currentNewLine = 0;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      currentFile = null;
      currentNewLine = 0;
      continue;
    }
    if (rawLine.startsWith("+++ ")) {
      const target = unquoteGitPath(rawLine.slice(4));
      if (target === "/dev/null") {
        currentFile = null;
      } else {
        currentFile = target.startsWith("b/") ? target.slice(2) : target;
      }
      continue;
    }
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch) {
      currentNewLine = Number.parseInt(hunkMatch[1], 10);
      continue;
    }
    if (!currentFile || currentNewLine <= 0) continue;
    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      let entries = addedByFile.get(currentFile);
      if (!entries) {
        entries = [];
        addedByFile.set(currentFile, entries);
      }
      entries.push({ line: currentNewLine, text: rawLine.slice(1) });
      currentNewLine += 1;
    }
  }
  return addedByFile;
}

function scanAddedFileLines(relPath, addedEntries, postImageLines, strict) {
  const findings = [];

  const pushFinding = (line, ruleId, text, prevText) => {
    const citedExternalRef =
      EXTERNAL_REF_RE.test(text) || (typeof prevText === "string" && EXTERNAL_REF_RE.test(prevText));
    const canDowngrade = ruleId !== "comment-bloat-block" && citedExternalRef;
    const wouldBlock = !canDowngrade;
    const severity = strict && wouldBlock ? "blocking" : "advisory";
    findings.push({
      file: relPath,
      line,
      ruleId,
      severity,
      citedExternalRef,
      snippet: sanitizeSnippet(text, 160),
      remediation: REMEDIATIONS[ruleId],
      untrusted: true,
      _wouldBlock: wouldBlock,
    });
  };

  let commentRunStart = null;
  let commentRunLines = [];

  const flushCommentRun = () => {
    if (commentRunLines.length >= 5 && commentRunStart >= 5) {
      const first = commentRunLines[0];
      const prevText = first.line >= 2 ? postImageLines[first.line - 2] ?? "" : "";
      pushFinding(first.line, "comment-bloat-block", first.text, prevText);
    }
    commentRunStart = null;
    commentRunLines = [];
  };

  for (const entry of addedEntries) {
    const { line, text } = entry;
    const prevText = line >= 2 ? postImageLines[line - 2] ?? "" : "";

    if (SUPPRESSION_RE.test(text)) {
      pushFinding(line, "suppression-added", text, prevText);
    }

    if (
      DELAY_CALL_RE.test(text) &&
      !ABORT_TIMEOUT_RE.test(text) &&
      !CONFIG_TIMEOUT_DECL_RE.test(text) &&
      (NUMERIC_DELAY_RE.test(text) || TIMING_RACE_COMMENT_RE.test(`${prevText} ${text}`))
    ) {
      pushFinding(line, "symptom-delay-hack", text, prevText);
    }

    const commentText = extractCommentPortion(text);
    if (commentText && EXCUSE_WORDS_RE.test(commentText) && !SUPPRESSION_RE.test(text)) {
      pushFinding(line, "excuse-comment", text, prevText);
    }

    if (SINGLE_LINE_COMMENT_RE.test(text)) {
      if (commentRunLines.length > 0 && commentRunLines[commentRunLines.length - 1].line === line - 1) {
        commentRunLines.push(entry);
      } else {
        flushCommentRun();
        commentRunStart = line;
        commentRunLines = [entry];
      }
    } else {
      flushCommentRun();
    }
  }
  flushCommentRun();

  findings.sort((a, b) => a.line - b.line);
  return findings;
}

export function scanSlopEscapes({ repoRoot, base, head = "HEAD", strict = false }) {
  if (!repoRoot || !existsSync(repoRoot)) {
    throw new Error(`Repository root does not exist: ${repoRoot}`);
  }
  if (!base || typeof base !== "string") {
    throw new Error("Missing required --base <git-ref>.");
  }

  const realRepoRoot = realpathSync(resolve(repoRoot));
  const mergeTarget = head === "WORKTREE" ? "HEAD" : head;
  const mergeBaseSha = runGit(realRepoRoot, ["merge-base", base, mergeTarget]).trim();

  const nameArgs =
    head === "WORKTREE"
      ? ["diff", "--no-renames", "--name-only", "-z", mergeBaseSha, "--"]
      : ["diff", "--no-renames", "--name-only", "-z", mergeBaseSha, head, "--"];
  const changedPaths = runGit(realRepoRoot, nameArgs)
    .split("\0")
    .filter(Boolean)
    .filter(isScannableCodeFile);

  const addedByFile = new Map();
  if (changedPaths.length > 0) {
    const diffArgs =
      head === "WORKTREE"
        ? ["diff", "--no-color", "--no-renames", "--no-ext-diff", "--unified=0", mergeBaseSha, "--", ...changedPaths]
        : [
            "diff",
            "--no-color",
            "--no-renames",
            "--no-ext-diff",
            "--unified=0",
            mergeBaseSha,
            head,
            "--",
            ...changedPaths,
          ];
    const diffText = runGit(realRepoRoot, diffArgs);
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
      if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      addedByFile.set(
        relPath,
        lines.map((text, idx) => ({ line: idx + 1, text })),
      );
    }
  }

  const sortedFiles = [...addedByFile.keys()].sort();
  const rawFindings = [];
  for (const relPath of sortedFiles) {
    const postLines = readPostImageLines(realRepoRoot, head, relPath);
    rawFindings.push(...scanAddedFileLines(relPath, addedByFile.get(relPath), postLines, Boolean(strict)));
  }

  const byRule = {};
  let blockingCount = 0;
  const findings = rawFindings.map(({ _wouldBlock, ...rest }) => {
    byRule[rest.ruleId] = (byRule[rest.ruleId] ?? 0) + 1;
    if (strict && rest.severity === "blocking") blockingCount += 1;
    return rest;
  });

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
  const opts = {
    repoRoot: process.cwd(),
    base: "",
    head: "HEAD",
    strict: false,
    json: false,
  };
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
    const result = scanSlopEscapes(opts);
    if (opts.json) {
      stdout(JSON.stringify(result, null, 2));
    } else if (result.findings.length === 0) {
      stdout(`scan-slop-escapes (${result.mode}): clean (${result.scannedFilesCount} file(s) scanned)`);
    } else {
      stdout(
        `scan-slop-escapes (${result.mode}): ${result.findingsCount} finding(s) across ${result.scannedFilesCount} file(s)`,
      );
      for (const f of result.findings) {
        stdout(
          `- ${f.file}:${f.line} [${f.ruleId}, ${f.severity}, citedExternalRef=${f.citedExternalRef}] ${f.snippet}\n  Fix: ${f.remediation}`,
        );
      }
    }
    return opts.strict && result.blockingCount > 0 ? 1 : 0;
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

if (isDirectCli(import.meta.url, process.argv[1])) {
  process.exitCode = runScanSlopEscapesCli();
}
