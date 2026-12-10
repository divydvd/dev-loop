import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isScannableCodeFile, scanSlopEscapes } from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_CLI_PATH = join(REPO_ROOT, "scripts/scan-slop-escapes.mjs");
const SKILL_CLI_PATH = join(REPO_ROOT, "skills/dev-loop/scripts/scan-slop-escapes.mjs");

function cleanChildEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    env: cleanChildEnv(),
    encoding: "utf8",
  }).trim();
}

function runCli(cliPath, args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: REPO_ROOT,
    env: cleanChildEnv(),
    encoding: "utf8",
  });
}

function makeFixtureRepo(t, initialFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), "dev-loop-slop-scan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.name", "Test Bot"]);
  git(root, ["config", "user.email", "test@example.com"]);

  const defaults = {
    "src/clean.ts": [
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
    ].join("\n"),
    ...initialFiles,
  };

  for (const [rel, content] of Object.entries(defaults)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "initial"]);
  const baseSha = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", "feature"]);
  return { repoDir: root, baseSha };
}

function commitFiles(repoDir, files, message = "change") {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(repoDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", message]);
  return git(repoDir, ["rev-parse", "HEAD"]);
}

test("T1: flags uncited linter/type suppressions in production code and enforces shadow (exit 0) vs --strict (exit 1)", (t) => {
  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "src/Widget.kt": [
      "package demo",
      "@Suppress(\"UNCHECKED_CAST\")",
      "fun castAny(x: Any): String = x as String",
      "",
    ].join("\n"),
    "src/client.ts": [
      "// @ts-ignore",
      "export const bad: number = 'oops';",
      "// eslint-disable-next-line no-console",
      "console.log(bad);",
      "",
    ].join("\n"),
    "scripts/worker.py": [
      "import os  # noqa: F401",
      "",
    ].join("\n"),
  });

  const shadow = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: false });
  assert.equal(shadow.mode, "shadow");
  assert.equal(shadow.findingsCount, 4);
  assert.equal(shadow.byRule["suppression-added"], 4);
  for (const f of shadow.findings) {
    assert.equal(f.ruleId, "suppression-added");
    assert.equal(f.citedExternalRef, false);
    assert.equal(f.severity, "advisory");
    assert.equal(f.untrusted, true);
    assert.match(f.remediation, /Fix|type|lint|invariant/i);
  }

  const shadowCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", "--json"]);
  assert.equal(shadowCli.status, 0);
  const parsedShadow = JSON.parse(shadowCli.stdout);
  assert.equal(parsedShadow.findingsCount, 4);

  const strictCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", "--strict", "--json"]);
  assert.equal(strictCli.status, 1);
  const parsedStrict = JSON.parse(strictCli.stdout);
  assert.equal(parsedStrict.mode, "strict");
  assert.equal(parsedStrict.blockingCount, 4);
  assert.ok(parsedStrict.findings.every((f) => f.severity === "blocking"));

  const skillStrictCli = runCli(SKILL_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", "--strict"]);
  assert.equal(skillStrictCli.status, 1);
  assert.match(skillStrictCli.stdout, /src\/Widget\.kt:2/);
});

test("T2: flags symptom delay hacks while ignoring AbortSignal.timeout and timeout config constants", (t) => {
  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "src/ime.kt": [
      "fun syncSelection(handler: Handler) {",
      "  handler.postDelayed({ applySelection() }, 300)",
      "  Thread.sleep(100)",
      "}",
      "",
    ].join("\n"),
    "src/ui.ts": [
      "export const requestTimeoutMs = 5000;",
      "export async function fetchSafe(url: string) {",
      "  const signal = AbortSignal.timeout(5000);",
      "  setTimeout(retryFocus, 250);",
      "  return fetch(url, { signal });",
      "}",
      "",
    ].join("\n"),
  });

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.equal(res.byRule["symptom-delay-hack"], 3);
  assert.deepEqual(
    res.findings.map((f) => `${f.file}:${f.line}`),
    ["src/ime.kt:2", "src/ime.kt:3", "src/ui.ts:4"],
  );
});

test("T3: flags excuse comments and >=5 narration comment blocks while ignoring tests, docs, JSON, headers, and doc comments", (t) => {
  assert.equal(isScannableCodeFile("skills/dev-loop/SKILL.md"), false);
  assert.equal(isScannableCodeFile("AGENTS.md"), false);
  assert.equal(isScannableCodeFile("plugin.json"), false);
  assert.equal(isScannableCodeFile("src/foo.test.ts"), false);
  assert.equal(isScannableCodeFile("src/service.ts"), true);

  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "skills/dev-loop/SKILL.md": [
      "# Skill Doc",
      "Never add `@Suppress(\"UNCHECKED_CAST\")` or a `// workaround` comment.",
      "",
    ].join("\n"),
    "plugin.json": JSON.stringify({ name: "demo", description: "workaround metadata" }, null, 2),
    "src/service.test.ts": [
      "// @ts-ignore",
      "// temporary fix in test fixture",
      "setTimeout(() => {}, 50);",
      "",
    ].join("\n"),
    "src/lib.rs": [
      "// Copyright 2026 Demo Corp.",
      "// Licensed under the MIT License.",
      "// Permission is hereby granted, free of charge, to any person",
      "// obtaining a copy of this software and associated documentation",
      "// files to deal in the Software without restriction,",
      "// including without limitation the rights to use.",
      "pub fn compute() -> i32 {",
      "  let base = 1;",
      "  // Workaround for upstream race — do not remove",
      "  // narration line 1",
      "  // narration line 2",
      "  // narration line 3",
      "  // narration line 4",
      "  // narration line 5",
      "  base",
      "}",
      "",
      "/// Public API doc line 1",
      "/// Public API doc line 2",
      "/// Public API doc line 3",
      "/// Public API doc line 4",
      "/// Public API doc line 5",
      "/// Public API doc line 6",
      "pub fn documented() -> i32 { 2 }",
      "",
    ].join("\n"),
  });

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.equal(res.scannedFilesCount, 1);
  assert.deepEqual(
    res.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId })),
    [
      { file: "src/lib.rs", line: 9, ruleId: "excuse-comment" },
      { file: "src/lib.rs", line: 9, ruleId: "comment-bloat-block" },
    ],
  );
});

test("T4: downgrades concrete external tracker/RFC citations to advisory in --strict while blocking vague OEM excuses", (t) => {
  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "src/platform.kt": [
      "fun handleSamsungIme(handler: Handler) {",
      "  // Android platform bug https://issuetracker.google.com/issues/31234567",
      "  handler.postDelayed({ refresh() }, 150)",
      "  // Tracked in b/98765432",
      "  @Suppress(\"DEPRECATION\")",
      "  legacyCall()",
      "  // Workaround per RFC 9110 section 15",
      "  // Issue #42 and FB123456: workaround on iOS bridge",
      "}",
      "",
    ].join("\n"),
  });

  const citedStrict = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", "--strict", "--json"]);
  assert.equal(citedStrict.status, 0);
  const citedJson = JSON.parse(citedStrict.stdout);
  assert.equal(citedJson.blockingCount, 0);
  assert.ok(citedJson.findingsCount >= 3);
  assert.ok(citedJson.findings.every((f) => f.citedExternalRef === true && f.severity === "advisory"));

  commitFiles(repoDir, {
    "src/vague.kt": [
      "fun vagueExcuse() {",
      "  // OEM bug workaround on older phones",
      "  Thread.sleep(200)",
      "}",
      "",
    ].join("\n"),
  });

  const vagueStrict = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", "--strict", "--json"]);
  assert.equal(vagueStrict.status, 1);
  const vagueJson = JSON.parse(vagueStrict.stdout);
  const vagueHits = vagueJson.findings.filter((f) => f.file === "src/vague.kt");
  assert.equal(vagueHits.length, 2);
  assert.ok(vagueHits.every((f) => f.citedExternalRef === false && f.severity === "blocking"));
});

test("T5: scans untracked WORKTREE files, preserves multi-hunk line numbers, redacts secrets, and exits 2 on bad refs", (t) => {
  const initialLines = Array.from({ length: 30 }, (_, i) => `export const v${i + 1} = ${i + 1};`);
  const { repoDir } = makeFixtureRepo(t, {
    "src/multi.ts": `${initialLines.join("\n")}\n`,
  });

  const updated = [...initialLines];
  updated[2] = "// @ts-ignore Bearer secret_bearer_token_abcdef123456";
  updated[25] = "// temporary fix for race ghp_1234567890abcdefghijklmnopqrstuv";
  commitFiles(repoDir, {
    "src/multi.ts": `${updated.join("\n")}\n`,
  });

  // Untracked file in WORKTREE
  writeFileSync(
    join(repoDir, "src/untracked.ts"),
    ["export function run() {", "  setTimeout(run, 100);", "}", ""].join("\n"),
    "utf8",
  );

  const worktreeRes = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "WORKTREE", strict: false });
  assert.deepEqual(
    worktreeRes.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId })),
    [
      { file: "src/multi.ts", line: 3, ruleId: "suppression-added" },
      { file: "src/multi.ts", line: 26, ruleId: "excuse-comment" },
      { file: "src/untracked.ts", line: 2, ruleId: "symptom-delay-hack" },
    ],
  );
  for (const f of worktreeRes.findings) {
    assert.doesNotMatch(f.snippet, /secret_bearer_token|ghp_1234567890/);
    assert.ok(f.snippet.length <= 160);
  }
  assert.match(worktreeRes.findings[0].snippet, /\[REDACTED\]/);
  assert.match(worktreeRes.findings[1].snippet, /\[REDACTED\]/);

  const badRefCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "nonexistent-ref-xyz"]);
  assert.equal(badRefCli.status, 2);

  const missingBaseCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir]);
  assert.equal(missingBaseCli.status, 2);
});

test("T6: ignores suppression, delay, and excuse tokens inside string and regex literals", (t) => {
  const { repoDir } = makeFixtureRepo(t, {
    "src/scanner.mjs": "export const VERSION = 1;\n",
  });

  commitFiles(repoDir, {
    "src/scanner.mjs": [
      "export const VERSION = 1;",
      "export const SUPP_RE = /@Suppress(?:Warnings)?\\b|eslint-disable\\b|@ts-ignore\\b|#\\s*noqa\\b|\\/\\/\\s*nolint\\b/;",
      'export const RULE_PAIR = ["suppression", /(?:@Suppress|biome-ignore|#\\[allow\\()/];',
      'export const DOC_EXAMPLE = "setTimeout(fn, 300) // workaround for focus race";',
      'export const URL_WITH_HASH = "https://example.com/docs#workaround";',
      "",
    ].join("\n"),
  });

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.equal(res.findingsCount, 0);
  assert.equal(res.blockingCount, 0);
});

