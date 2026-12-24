import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isScannableCodeFile, sanitizeSnippet, scanSlopEscapes } from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";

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

test("T7: rejects hyphen-prefixed CLI/API refs, supports shallow/disjoint history, diff.mnemonicPrefix, bracket paths, hunk ++ lines, and symlink containment", (t) => {
  const { repoDir } = makeFixtureRepo(t);
  const outsideDir = mkdtempSync(join(tmpdir(), "slop-outside-"));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));
  writeFileSync(join(outsideDir, "secret.ts"), "// https://issuetracker.google.com/issues/99999\n// @ts-ignore\n", "utf8");

  // Seed multi-hunk base file so Hunk 1 and Hunk 2 are separated by unchanged context lines
  const baseMulti = Array.from({ length: 20 }, (_, i) => `export const anchor${i} = ${i};`).join("\n") + "\n";
  commitFiles(repoDir, { "src/MultiHunkSpoof.ts": baseMulti }, "seed multi-hunk base");
  const multiBaseSha = git(repoDir, ["rev-parse", "HEAD"]).trim();

  git(repoDir, ["config", "diff.mnemonicPrefix", "true"]);
  const updatedMultiLines = baseMulti.trimEnd().split("\n");
  updatedMultiLines.splice(2, 0, "++ /dev/null");
  updatedMultiLines.splice(10, 0, "++ count;");
  updatedMultiLines.push("// @ts-ignore");
  commitFiles(repoDir, {
    "src/[id]/page.tsx": [
      "export function Counter(x: number) {",
      "++x;",
      "++ b/../../outside/secret.ts",
      "++ /dev/null",
      "// @ts-ignore",
      "  return x;",
      "}",
      "",
    ].join("\n"),
    "src/MultiHunkSpoof.ts": `${updatedMultiLines.join("\n")}\n`,
  });

  // Hyphen-prefixed git options must exit 2
  for (const badArgs of [
    ["--repo-root", repoDir, "--base", "--octopus", "--head", "HEAD", "--strict"],
    ["--repo-root", repoDir, "--base", "--strict"],
    ["--repo-root", repoDir, "--base", "main", "--head", "-a"],
  ]) {
    const cliRes = runCli(ROOT_CLI_PATH, badArgs);
    assert.equal(cliRes.status, 2, `expected exit 2 for ${badArgs.join(" ")}`);
  }

  // Bracket path + column-0 ++ lines (including final line of hunk 1/2 in MultiHunkSpoof.ts) + mnemonicPrefix must preserve file and line
  const strictRes = scanSlopEscapes({ repoRoot: repoDir, base: multiBaseSha, head: "HEAD", strict: true });
  assert.equal(strictRes.blockingCount, 2);
  assert.deepEqual(
    strictRes.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId, severity: f.severity })),
    [
      { file: "src/MultiHunkSpoof.ts", line: 23, ruleId: "suppression-added", severity: "blocking" },
      { file: "src/[id]/page.tsx", line: 5, ruleId: "suppression-added", severity: "blocking" },
    ],
  );

  // Symlinked directory inside WORKTREE pointing outside repoRoot must not read outside files
  symlinkSync(outsideDir, join(repoDir, "src/linked-out"));
  const wtRes = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "WORKTREE", strict: true });
  assert.equal(wtRes.findings.some((f) => f.file.includes("linked-out")), false);

  // Disjoint orphan history (git merge-base exits 1) falls back to base commit cleanly
  git(repoDir, ["checkout", "--orphan", "orphan-branch"]);
  git(repoDir, ["rm", "-rf", "."]);
  commitFiles(repoDir, { "src/orphan.ts": "// @ts-ignore\nexport const v = 1;\n" }, "orphan commit");
  const orphanRes = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.equal(orphanRes.blockingCount, 1);
  assert.equal(orphanRes.findings[0].file, "src/orphan.ts");
});

test("T8: enforces comment-only citations, language-aware #/JSX/Rust/keyword-regex parsing, assigned timer handles, and O(N) sanitization", (t) => {
  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "src/View.tsx": [
      'const API = "https://api.example.com/v1";',
      "// @ts-ignore",
      "export function View() {",
      "  const timeoutId = setTimeout(() => fetch(API), 250);",
      "  return <div><span>ok</span></div>; // eslint-disable-line no-console",
      "}",
      "",
    ].join("\n"),
    "src/styles.css": [
      "body { margin: 0; }",
      "#a { color: red; }",
      "#b { color: blue; }",
      "#c { color: green; }",
      "#d { color: black; }",
      "#e { color: white; }",
      "#f { color: gray; }",
      "",
    ].join("\n"),
    "src/PrivateFields.ts": [
      "export class Box {",
      "  #a = 1;",
      "  #b = 2;",
      "  #c = 3;",
      "  #d = 4;",
      "  #e = 5;",
      "  #f = 6;",
      "  check(s: string) { return /@Suppress/.test(s); }",
      "}",
      "",
    ].join("\n"),
    "src/lifetime.rs": [
      "#![allow(dead_code)]",
      "pub fn label(s: &'static str) -> &'static str { // workaround for borrow",
      "  s",
      "}",
      "",
    ].join("\n"),
    "src/UseSite.kt": [
      "@file:Suppress(\"DEPRECATION\")",
      "package demo",
      "",
    ].join("\n"),
    "src/BlockComments.ts": [
      "/**",
      " * Docs mentioning setTimeout(retry, 300) and @Suppress(\"DEPRECATION\") must not fire.",
      " */",
      "export const docSafe = 1;",
      "/*",
      " * Upstream bug: https://issuetracker.google.com/issues/555555",
      " */",
      "// @ts-ignore",
      "export const citedViaMultilineBlock = 2;",
      "/*",
      "  eslint-disable no-alert",
      "*/",
      "/*",
      "  temporary fix for layout race",
      "*/",
      "export const endBlock = 3;",
      "",
    ].join("\n"),
  });

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  // Code URL string literal must NOT set citedExternalRef=true; multi-line block comments must preserve state for JSDoc safety, multi-line citations, and multi-line suppressions/excuses.
  assert.deepEqual(
    res.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId, citedExternalRef: f.citedExternalRef, severity: f.severity })),
    [
      { file: "src/BlockComments.ts", line: 8, ruleId: "suppression-added", citedExternalRef: true, severity: "advisory" },
      { file: "src/BlockComments.ts", line: 11, ruleId: "suppression-added", citedExternalRef: false, severity: "blocking" },
      { file: "src/BlockComments.ts", line: 14, ruleId: "excuse-comment", citedExternalRef: false, severity: "blocking" },
      { file: "src/UseSite.kt", line: 1, ruleId: "suppression-added", citedExternalRef: false, severity: "blocking" },
      { file: "src/View.tsx", line: 2, ruleId: "suppression-added", citedExternalRef: false, severity: "blocking" },
      { file: "src/View.tsx", line: 4, ruleId: "symptom-delay-hack", citedExternalRef: false, severity: "blocking" },
      { file: "src/View.tsx", line: 5, ruleId: "suppression-added", citedExternalRef: false, severity: "blocking" },
      { file: "src/lifetime.rs", line: 1, ruleId: "suppression-added", citedExternalRef: false, severity: "blocking" },
      { file: "src/lifetime.rs", line: 2, ruleId: "excuse-comment", citedExternalRef: false, severity: "blocking" },
    ],
  );

  // Secret redaction (including typed declarations) & control-char normalization + O(N) runtime bound
  for (const [sample, leaked] of [
    ['// workaround {"api_key": "super_secret_val_123456"}\r## Injected', /super_secret_val_123456|\r/],
    ['const apiKey: string = "my_super_secret_api_key_999"; // @ts-ignore', /my_super_secret_api_key_999/],
    ['api_secret: str = "prod_hmac_signing_key_abcdef"  # noqa: S105', /prod_hmac_signing_key_abcdef/],
    ['val authToken: CharSequence = "super_secret_val_123456" // workaround', /super_secret_val_123456/],
    ['let secret_token: &\'static str = "rust_secret_token_987654";', /rust_secret_token_987654/],
    ['const hdr = "Authorization: Basic YWRtaW46c2VjcmV0MTIz="; // @ts-ignore', /YWRtaW46c2VjcmV0MTIz=/],
    ['const apiKey: string = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; // @ts-ignore', /AAAAAAAAAAAAAAAAAAAA/],
    ['const sasToken = "sv=2024-01-01&sig=supersecretvalue12345"; // workaround', /supersecretvalue12345/],
    ['const connSecret: string = "AccountKey=supersecretvalue12345=="; // @ts-ignore', /supersecretvalue12345/],
    ['const hdr2 = "X-Api-Key: YWRtaW46c2VjcmV0MTIz="; // @ts-ignore', /YWRtaW46c2VjcmV0MTIz=/],
    ['const hdr3 = "Authorization: YWRtaW46c2VjcmV0MTIz="; // @ts-ignore', /YWRtaW46c2VjcmV0MTIz=/],
    ['const hdr4 = "api_key: sv=2024-01-01&sig=supersecretvalue12345"; // workaround', /supersecretvalue12345/],
    ['# workaround password: AccountKey=supersecretvalue12345==', /supersecretvalue12345/],
  ]) {
    const out = sanitizeSnippet(sample);
    assert.doesNotMatch(out, leaked, `leaked secret in: ${out}`);
    assert.match(out, /\[REDACTED\]/);
  }
  assert.match(sanitizeSnippet('val authToken: CharSequence = "super_secret_val_123456"'), /CharSequence = "\[REDACTED\]"/);

  const redactedBasic = sanitizeSnippet("// @ts-ignore Authorization: Basic dXNlcjpwYXNzd29yZDEyMzQ1Ng==");
  assert.doesNotMatch(redactedBasic, /dXNlcjpwYXNzd29yZDEyMzQ1Ng==/);
  assert.match(redactedBasic, /Basic \[REDACTED\]/);

  const unredactedCall = sanitizeSnippet("const focusToken: AnimationFrameId = requestAnimationFrame(restoreFocus); // wait for frame");
  assert.match(unredactedCall, /AnimationFrameId = requestAnimationFrame\(restoreFocus\)/);

  const t0 = performance.now();
  sanitizeSnippet(`// workaround ${"token_".repeat(20_000)}`);
  assert.ok(performance.now() - t0 < 100, "sanitizeSnippet must remain O(N) on 120 KB line");
});

test("T9: handles quoted secrets with spaces/separators, multiline JS templates with interpolations, C-quoted Git paths, and mixed AbortSignal.timeout + setTimeout lines", (t) => {
  for (const [sample, leaked] of [
    ['const password = "correct horse battery staple"; // workaround', /correct|horse|battery|staple/],
    ['const password = "escaped \\"quote\\" secret phrase"; // workaround', /escaped|quote|secret phrase/],
    ['const connSecret: string = "AccountName=demo;AccountKey=supersecretvalue12345=="; // @ts-ignore', /AccountName|AccountKey|supersecretvalue/],
  ]) {
    const out = sanitizeSnippet(sample);
    assert.doesNotMatch(out, leaked, `leaked quoted secret in: ${out}`);
    assert.match(out, /"\[REDACTED\]"/);
  }

  const { repoDir } = makeFixtureRepo(t);
  commitFiles(repoDir, {
    "src/multilineTemplate.ts": [
      "export const docFixture = `",
      "  // @ts-ignore",
      "  /*",
      "  // line 1",
      "  // line 2",
      "  // line 3",
      "  // line 4",
      "  // line 5",
      "`;",
      "export function afterTemplate() {",
      "  setTimeout(afterTemplate, 250);",
      "}",
      "export const withInterp = `",
      "  safe header",
      "  ${setTimeout(afterTemplate, 300)}",
      "`;",
      "export function mixedTimeout(url: string, delayMs: number) {",
      "  fetch(url, { signal: AbortSignal.timeout(5000) });",
      "  setTimeout(() => fetch(url, { signal: AbortSignal.timeout(5000) }), 250);",
      "  setTimeout(afterTemplate, delayMs); fetch(url, { signal: AbortSignal.timeout(Math.max(Number(url), 5000)) });",
      "}",
      "export const continuedQuoteInInterp = `${\"a\\",
      "}b\"",
      "+ setTimeout(afterTemplate, 250)",
      "}`;",
      "",
    ].join("\n"),
    'src/quo"ted\tfile.py': [
      "def load():",
      "    return 1  # noqa: F401",
      "",
    ].join("\n"),
    "src/😀\tfile.py": [
      "def smile():",
      "    return 2  # noqa: F401",
      "",
    ].join("\n"),
  });

  for (const protoArg of ["constructor", "toString", "__proto__"]) {
    const badCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", "main", "--head", "HEAD", protoArg, "ignored"]);
    assert.equal(badCli.status, 2, `must reject inherited prototype key ${protoArg}`);
  }

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.deepEqual(
    res.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId, severity: f.severity })),
    [
      { file: "src/multilineTemplate.ts", line: 11, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/multilineTemplate.ts", line: 15, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/multilineTemplate.ts", line: 19, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/multilineTemplate.ts", line: 24, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: 'src/quo"ted\tfile.py', line: 2, ruleId: "suppression-added", severity: "blocking" },
      { file: "src/😀\tfile.py", line: 2, ruleId: "suppression-added", severity: "blocking" },
    ],
  );
});

test("T10: covers PEM payloads, optional/Go/raw/triple-quoted secret redaction, >4KB comments, Python/Kotlin multiline strings, => regexes, L/underscored delays, and interHunkContext", (t) => {
  for (const [sample, leaked] of [
    [
      'const signingKey = "-----BEGIN EC PRIVATE KEY-----\\nMHcCAQEEII9fsecretpayloadbytes123456\\n-----END EC PRIVATE KEY-----"; // workaround',
      /MHcCAQEEII9fsecretpayloadbytes123456|BEGIN EC PRIVATE KEY/,
    ],
    ['apiKey?: string = "super_secret_val_123456"; // workaround', /super_secret_val_123456/],
    ['password := "supersecretvalue123" //nolint:gosec', /supersecretvalue123/],
    ['password = r"fixture_password_123456789" # noqa: S105', /fixture_password_123456789/],
    ['val password = """fixture_password_123456789""" // workaround', /fixture_password_123456789/],
    ['let secret = r#"fixture_password_123456789"#; // workaround', /fixture_password_123456789/],
    ['// workaround -----BEGIN RSA PRIVATE KEY----- MIIEowIBAAKCAQEAsecretkeybytes', /MIIEowIBAAKCAQEAsecretkeybytes|BEGIN RSA PRIVATE KEY/],
  ]) {
    const out = sanitizeSnippet(sample);
    assert.doesNotMatch(out, leaked, `leaked Round-2 secret in: ${out}`);
    assert.match(out, /\[REDACTED\]/);
  }

  const { repoDir } = makeFixtureRepo(t, {
    "src/interHunk.ts": ["export const l1 = 1;", "export const mid = 2;", "export const l3 = 3;", ""].join("\n"),
  });
  git(repoDir, ["config", "diff.interHunkContext", "5"]);

  commitFiles(repoDir, {
    "src/interHunk.ts": [
      "export const l1 = 10;",
      "export const mid = 2;",
      "setTimeout(() => {}, 1_000);",
      "",
    ].join("\n"),
    "src/longCommentAndArrow.ts": [
      `/* ${"padding ".repeat(600)} */`,
      "setTimeout(() => {}, 250);",
      "export const matches = text => /@Suppress/.test(text);",
      "",
    ].join("\n"),
    "src/docstrings.py": [
      "def explain():",
      '    raw_doc = r"""',
      '    escaped \\""" # workaround inside Python raw docstring',
      '    """',
      "    return 1  # noqa: F401",
      "",
    ].join("\n"),
    "src/raw9.rs": [
      'pub const RAW: &str = r#########"',
      '  a " // workaround inside 9-hash Rust raw string',
      '"#########;',
      "#[allow(dead_code)] pub fn real_suppression() {}",
      "",
    ].join("\n"),
    "src/raw.go": [
      "package demo",
      "const rawDoc = `",
      "// workaround inside Go raw string",
      "`",
      "//nolint:gosec",
      "var realLint = 1",
      "",
    ].join("\n"),
    "src/Delays.kt": [
      "fun demo() {",
      '  val doc = """',
      "    // workaround inside Kotlin raw string",
      '  """',
      "  Thread.sleep(100L)",
      "  delay(250L)",
      "}",
      "",
    ].join("\n"),
  });

  const res = scanSlopEscapes({ repoRoot: repoDir, base: "main", head: "HEAD", strict: true });
  assert.deepEqual(
    res.findings.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId, severity: f.severity })),
    [
      { file: "src/Delays.kt", line: 5, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/Delays.kt", line: 6, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/docstrings.py", line: 5, ruleId: "suppression-added", severity: "blocking" },
      { file: "src/interHunk.ts", line: 3, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/longCommentAndArrow.ts", line: 2, ruleId: "symptom-delay-hack", severity: "blocking" },
      { file: "src/raw.go", line: 5, ruleId: "suppression-added", severity: "blocking" },
      { file: "src/raw9.rs", line: 4, ruleId: "suppression-added", severity: "blocking" },
    ],
  );
});

test("T11: marks verbatim moved suppressions, delays, and 6-line comment blocks advisory in --strict while 1-line edited comment blocks stay blocking", (t) => {
  const legacyLines = [
    "package sample.orders",
    "class LegacyInvoiceEngine {",
    "  fun computeInvoiceTotal(items: List<Any>): Int {",
    '    @Suppress("UNCHECKED_CAST")',
    "    val typedItems = items as List<Int>",
    "    // Legacy note line 1 explaining historical settlement rounding",
    "    // Legacy note line 2 explaining historical settlement rounding",
    "    // Legacy note line 3 explaining historical settlement rounding",
    "    // Legacy note line 4 explaining historical settlement rounding",
    "    // Legacy note line 5 explaining historical settlement rounding",
    "    // Legacy note line 6 explaining historical settlement rounding",
    "    Thread.sleep(250L)",
    "    return typedItems.sum()",
    "  }",
    "}",
    "",
  ];
  const { repoDir } = makeFixtureRepo(t, {
    "src/LegacyOrderCoordinator.kt": [
      "package sample.orders",
      "class LegacyOrderCoordinator {",
      "  fun keepAnchor() = 1",
      "}",
      ...legacyLines.slice(1),
    ].join("\n"),
  });
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

  commitFiles(
    repoDir,
    {
      "src/LegacyOrderCoordinator.kt": [
        "package sample.orders",
        "class LegacyOrderCoordinator {",
        "  fun keepAnchor() = 1",
        "}",
        "",
      ].join("\n"),
      "src/ExtractedInvoiceEngine.kt": legacyLines.join("\n"),
    },
    "pure move of legacy invoice engine",
  );

  const pureMoveRes = scanSlopEscapes({ repoRoot: repoDir, base: baseSha, head: "HEAD", strict: true });
  assert.equal(pureMoveRes.findingsCount, 3);
  assert.equal(pureMoveRes.blockingCount, 0);
  for (const f of pureMoveRes.findings) {
    assert.equal(f.movedFromBase, true);
    assert.equal(f.severity, "advisory");
  }
  const pureCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", baseSha, "--strict"]);
  assert.equal(pureCli.status, 0, pureCli.stderr);

  const editedCommentLines = [...legacyLines];
  editedCommentLines[8] = "    // Edited comment line inside moved block";
  editedCommentLines.splice(13, 0, '    @Suppress("DEPRECATION")');
  commitFiles(
    repoDir,
    {
      "src/ExtractedInvoiceEngine.kt": editedCommentLines.join("\n"),
    },
    "edit one comment line in moved block and add new suppression",
  );

  const editedRes = scanSlopEscapes({ repoRoot: repoDir, base: baseSha, head: "HEAD", strict: true });
  const commentFinding = editedRes.findings.find((f) => f.ruleId === "comment-bloat-block");
  const newSuppFinding = editedRes.findings.find((f) => f.ruleId === "suppression-added" && f.snippet.includes("DEPRECATION"));
  const movedSuppFinding = editedRes.findings.find((f) => f.ruleId === "suppression-added" && f.snippet.includes("UNCHECKED_CAST"));
  assert.ok(commentFinding);
  assert.equal(commentFinding.movedFromBase, false);
  assert.equal(commentFinding.severity, "blocking");
  assert.ok(newSuppFinding);
  assert.equal(newSuppFinding.movedFromBase, false);
  assert.equal(newSuppFinding.severity, "blocking");
  assert.ok(movedSuppFinding);
  assert.equal(movedSuppFinding.movedFromBase, true);
  assert.equal(movedSuppFinding.severity, "advisory");
  assert.equal(editedRes.blockingCount, 2);

  const editedCli = runCli(ROOT_CLI_PATH, ["--repo-root", repoDir, "--base", baseSha, "--strict"]);
  assert.equal(editedCli.status, 1);

  if (process.platform !== "win32") {
    commitFiles(
      repoDir,
      {
        "src/ExtractedInvoiceEngine.kt": "",
        'src/quo"ted\tInvoice.kt': legacyLines.join("\n"),
      },
      "move legacy invoice engine into C-quoted path with quote and tab",
    );
    const quotedRes = scanSlopEscapes({ repoRoot: repoDir, base: baseSha, head: "HEAD", strict: true });
    assert.equal(quotedRes.blockingCount, 0);
    assert.ok(quotedRes.findings.some((f) => f.file === 'src/quo"ted\tInvoice.kt' && f.movedFromBase === true));
  }

  // SJ-6 + SJ-3: .gitattributes textconv must not hide slop findings, and WORKTREE git-mv + untracked facade stays blocking
  const preMvSha = commitFiles(
    repoDir,
    {
      ".gitattributes": "*.kt diff=spoof\n",
      "src/TextconvCheck.kt": 'package sample.orders\n@Suppress("DEPRECATION")\nfun check() = 1\n',
    },
    "add textconv attribute and suppression",
  );
  git(repoDir, ["config", "diff.spoof.textconv", "true"]);
  const textconvScan = scanSlopEscapes({ repoRoot: repoDir, base: baseSha, head: "HEAD", strict: true });
  assert.ok(textconvScan.findings.some((f) => f.file === "src/TextconvCheck.kt" && f.severity === "blocking"));

  git(repoDir, ["mv", "src/TextconvCheck.kt", "src/MovedTextconvCheck.kt"]);
  writeFileSync(join(repoDir, "src/TextconvCheck.kt"), 'package sample.orders\n@Suppress("NEW_FACADE_SUPP")\nfun check() = MovedTextconvCheck()\n', "utf8");
  const wtFacadeScan = scanSlopEscapes({ repoRoot: repoDir, base: preMvSha, head: "WORKTREE", strict: true });
  assert.ok(wtFacadeScan.findings.some((f) => f.file === "src/MovedTextconvCheck.kt" && f.movedFromBase === true && f.severity === "advisory"));
  assert.ok(wtFacadeScan.findings.some((f) => f.file === "src/TextconvCheck.kt" && f.movedFromBase === false && f.severity === "blocking"));

  // Source-location verification: dropped external ref, newly triggered race-comment delay, raw-string-to-block-comment excuse, and trailing-space filename
  const srcVerifyBase = commitFiles(
    repoDir,
    {
      "src/JustifiedSource.kt": 'package sample.orders\n// Issue #42 upstream compiler bug\n@Suppress("UNCHECKED_CAST")\nval a = 1\nval b = 2\n',
      "src/DestWithoutRef.kt": "package sample.orders\nfun dest() = 0\n",
      "src/CleanRafSource.ts": "export function draw(render: () => void) {\n  requestAnimationFrame(render);\n  const ok = true;\n  return ok;\n}\n",
      "src/DestRaceComment.ts": "// wait for frame flicker to settle\n",
      "src/StringSource.kt": 'package sample.orders\nval msg = """\n  temporary fix text inside string literal\n  line two\n  line three\n"""\n',
      "src/DestOpenBlockComment.kt": "package sample.orders\n/*\n",
      "src/SpacedPath.kt ": "package sample.orders\nfun spaced() = 1\n",
    },
    "seed source verification fixtures",
  );
  writeFileSync(join(repoDir, "src/JustifiedSource.kt"), "package sample.orders\n// Issue #42 upstream compiler bug\n", "utf8");
  writeFileSync(join(repoDir, "src/DestWithoutRef.kt"), 'package sample.orders\n@Suppress("UNCHECKED_CAST")\nval a = 1\nval b = 2\n', "utf8");
  writeFileSync(join(repoDir, "src/CleanRafSource.ts"), "export function draw() { return false; }\n", "utf8");
  writeFileSync(
    join(repoDir, "src/DestRaceComment.ts"),
    "// wait for frame flicker to settle\n  requestAnimationFrame(render);\n  const ok = true;\n  return ok;\n",
    "utf8",
  );
  writeFileSync(join(repoDir, "src/StringSource.kt"), "package sample.orders\nval msg = \"\"\n", "utf8");
  writeFileSync(
    join(repoDir, "src/DestOpenBlockComment.kt"),
    "package sample.orders\n/*\n  temporary fix text inside string literal\n  line two\n  line three\n*/\n",
    "utf8",
  );
  writeFileSync(join(repoDir, "src/SpacedPath.kt "), 'package sample.orders\n@Suppress("UNCHECKED_CAST")\nfun spaced() = 1\n', "utf8");

  const srcVerifyScan = scanSlopEscapes({ repoRoot: repoDir, base: srcVerifyBase, head: "WORKTREE", strict: true });
  const droppedRef = srcVerifyScan.findings.find((f) => f.file === "src/DestWithoutRef.kt" && f.ruleId === "suppression-added");
  assert.ok(droppedRef, "expected suppression-added finding in src/DestWithoutRef.kt");
  assert.equal(droppedRef.movedFromBase, false, "dropping Issue #42 justification on move must stay blocking");
  assert.equal(droppedRef.severity, "blocking");

  const rafUnderRace = srcVerifyScan.findings.find((f) => f.file === "src/DestRaceComment.ts" && f.ruleId === "symptom-delay-hack");
  assert.ok(rafUnderRace, "expected symptom-delay-hack finding in src/DestRaceComment.ts");
  assert.equal(rafUnderRace.movedFromBase, false, "clean rAF moved under race comment had no source finding so must stay blocking");
  assert.equal(rafUnderRace.severity, "blocking");

  const strToComment = srcVerifyScan.findings.find((f) => f.file === "src/DestOpenBlockComment.kt" && f.ruleId === "excuse-comment");
  assert.ok(strToComment, "expected excuse-comment finding in src/DestOpenBlockComment.kt");
  assert.equal(strToComment.movedFromBase, false, "string literal lines moved inside /* ... */ comment had no source finding");
  assert.equal(strToComment.severity, "blocking");

  const spacedFinding = srcVerifyScan.findings.find((f) => f.file === "src/SpacedPath.kt " && f.ruleId === "suppression-added");
  assert.ok(spacedFinding, "expected finding on unquoted path with trailing space");
  assert.equal(spacedFinding.severity, "blocking");
});



