import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI_WRAPPER_PATH = join(REPO_ROOT, "scripts/diff-move-budget.mjs");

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

function makeGitRepo(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "dev-loop-move-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test Bot"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "initial baseline"]);
  return dir;
}

test("evaluateSizeBudget enforces monotonic <= 400 standard and <= 900 moved / <= 200 glue refactor ceilings", async () => {
  const { evaluateSizeBudget } = await import("../scripts/diff-move-budget.mjs");

  const smallFeature = evaluateSizeBudget({ prodLinesChanged: 330, movedProdLines: 15, nonMovedProdLines: 300 });
  assert.equal(smallFeature.withinStandardBudget, true);
  assert.equal(smallFeature.withinRefactorMoveBudget, false);
  assert.equal(smallFeature.withinBudget, true);

  const validRefactor = evaluateSizeBudget({ prodLinesChanged: 1660, movedProdLines: 800, nonMovedProdLines: 60 });
  assert.equal(validRefactor.withinStandardBudget, false);
  assert.equal(validRefactor.withinRefactorMoveBudget, true);
  assert.equal(validRefactor.withinBudget, true);

  const exactBoundary = evaluateSizeBudget({ prodLinesChanged: 2000, movedProdLines: 900, nonMovedProdLines: 200 });
  assert.equal(exactBoundary.withinRefactorMoveBudget, true);
  assert.equal(exactBoundary.withinBudget, true);

  const overMoved = evaluateSizeBudget({ prodLinesChanged: 1850, movedProdLines: 901, nonMovedProdLines: 48 });
  assert.equal(overMoved.withinBudget, false);

  const overGlue = evaluateSizeBudget({ prodLinesChanged: 1601, movedProdLines: 700, nonMovedProdLines: 201 });
  assert.equal(overGlue.withinBudget, false);

  const zeroMoves = evaluateSizeBudget({ prodLinesChanged: 450, movedProdLines: 0, nonMovedProdLines: 450 });
  assert.equal(zeroMoves.withinRefactorMoveBudget, false);
  assert.equal(zeroMoves.withinBudget, false);
});

test("pairs a re-indented CRLF 40-line extraction intact without fragmenting on earlier 3-line boilerplate", async (t) => {
  const { computeDiffMoveStats } = await import("../scripts/diff-move-budget.mjs");

  const sharedBoilerplate = [
    "if (request == null) {",
    "  return defaultOrderState;",
    "}",
  ];
  const methodLines = [
    "function computeInvoiceBreakdown(request, catalog, taxTable) {",
    ...sharedBoilerplate,
    ...Array.from({ length: 35 }, (_, idx) => `  const stepValue${idx + 1} = catalog.lookupPrice(${idx + 1}) + taxTable.rateFor(${idx + 1});`),
    "  return stepValue35;",
  ];
  assert.equal(methodLines.length, 40);

  const originalCoordinator = [
    "export class OrderCoordinator {",
    ...sharedBoilerplate.map((line) => `\t\t${line}`),
    ...methodLines.map((line) => `\t\t${line}`),
    "}",
    "",
  ].join("\r\n");

  const repoDir = makeGitRepo(t, { "src/OrderCoordinator.ts": originalCoordinator });
  git(repoDir, ["checkout", "-b", "refactor-invoice"]);

  const updatedCoordinator = [
    "import { computeInvoiceBreakdown } from './InvoiceCalculator.ts';",
    "export class OrderCoordinator {",
    ...sharedBoilerplate.map((line) => `\t\t${line}`),
    "\t\tdelegateInvoice(req, cat, tax) { return computeInvoiceBreakdown(req, cat, tax); }",
    "}",
    "",
  ].join("\r\n");

  const extractedModule = [
    "// Extracted invoice calculation helper",
    ...methodLines.map((line) => `  ${line}`),
    "",
  ].join("\n");

  writeFileSync(join(repoDir, "src/OrderCoordinator.ts"), updatedCoordinator);
  writeFileSync(join(repoDir, "src/InvoiceCalculator.ts"), extractedModule);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "refactor: extract computeInvoiceBreakdown"]);

  const stats = computeDiffMoveStats({ repoRoot: repoDir, base: "main", head: "HEAD" });
  assert.equal(stats.movedProdLines, 40);
  assert.equal(stats.nonMovedAddedProdLines, 3);
  assert.equal(stats.nonMovedDeletedProdLines, 0);
  assert.equal(stats.nonMovedProdLines, 3);

  const movedSet = stats.movedAddedLinesByFile.get("src/InvoiceCalculator.ts");
  assert.ok(movedSet instanceof Set);
  assert.equal(movedSet.size, 40);
  for (let lineNo = 2; lineNo <= 41; lineNo += 1) {
    assert.equal(movedSet.has(lineNo), true, `expected line ${lineNo} to be marked moved`);
  }
  assert.equal(movedSet.has(1), false);
});

test("enforces 1-to-1 block consumption against copy-pasted duplicates", async (t) => {
  const { computeDiffMoveStats } = await import("../scripts/diff-move-budget.mjs");

  const helperLines = Array.from(
    { length: 20 },
    (_, idx) => `export const computeSlotMetric${idx + 1} = (inputValue) => inputValue * ${idx + 3};`,
  );
  const repoDir = makeGitRepo(t, {
    "src/LegacyMetrics.ts": `${helperLines.join("\n")}\n`,
  });
  git(repoDir, ["checkout", "-b", "copy-paste-attempt"]);

  rmSync(join(repoDir, "src/LegacyMetrics.ts"));
  writeFileSync(join(repoDir, "src/CopyOne.ts"), `${helperLines.join("\n")}\n`);
  writeFileSync(join(repoDir, "src/CopyTwo.ts"), `${helperLines.join("\n")}\n`);
  writeFileSync(join(repoDir, "src/CopyThree.ts"), `${helperLines.join("\n")}\n`);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "duplicate helper 3 times"]);

  const stats = computeDiffMoveStats({ repoRoot: repoDir, base: "main", head: "HEAD" });
  assert.equal(stats.prodLinesChanged, 80);
  assert.equal(stats.movedProdLines, 20);
  assert.equal(stats.nonMovedAddedProdLines, 40);
  assert.equal(stats.nonMovedDeletedProdLines, 0);
  assert.equal(stats.nonMovedProdLines, 40);
});

test("flags a 1-line mid-move edit as edited-near-move and sorts it ahead of plain added ranges", async (t) => {
  const { computeDiffMoveStats } = await import("../scripts/diff-move-budget.mjs");

  const methodLines = Array.from(
    { length: 20 },
    (_, idx) => `  const stageResult${idx + 1} = sessionStore.resolveStage(${idx + 1}, activeContext);`,
  );
  const repoDir = makeGitRepo(t, {
    "src/SessionStore.ts": ["export class SessionStore {", ...methodLines, "}", ""].join("\n"),
  });
  git(repoDir, ["checkout", "-b", "mid-move-edit"]);

  writeFileSync(join(repoDir, "src/SessionStore.ts"), "export class SessionStore {}\n");
  const mutatedMovedLines = [...methodLines];
  mutatedMovedLines[9] = "  const stageResult10 = sessionStore.resolveStageWithOverride(10, activeContext);";

  writeFileSync(
    join(repoDir, "src/BrandNewUtility.ts"),
    [
      "export function unrelatedGlueOne() { return 1; }",
      "export function unrelatedGlueTwo() { return 2; }",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(repoDir, "src/SessionStageRunner.ts"),
    ["export function runStages(sessionStore, activeContext) {", ...mutatedMovedLines, "}", ""].join("\n"),
  );
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "move with subtle 1-line mutation"]);

  const stats = computeDiffMoveStats({ repoRoot: repoDir, base: "main", head: "HEAD" });
  assert.equal(stats.movedProdLines, 20);
  assert.deepEqual(stats.nonMovedAddedRanges, [
    { file: "src/SessionStageRunner.ts", startLine: 1, endLine: 1, kind: "edited-near-move" },
    { file: "src/SessionStageRunner.ts", startLine: 11, endLine: 11, kind: "edited-near-move" },
    { file: "src/BrandNewUtility.ts", startLine: 1, endLine: 2, kind: "added" },
    { file: "src/SessionStore.ts", startLine: 1, endLine: 1, kind: "added" },
  ]);
});

test("rejects 1-2 line snippets and brace-only runs while pairing exact 2-line whole-file moves", async (t) => {
  const { computeDiffMoveStats } = await import("../scripts/diff-move-budget.mjs");

  const repoDir = makeGitRepo(t, {
    "src/TinyConstants.ts": "export const alphaLimit = 10;\nexport const betaLimit = 20;\n",
    "src/BracesOnly.ts": "export function oldFn() {\n  if (a) {\n    if (b) {\n      workOne();\n    }\n  }\n}\n",
  });
  git(repoDir, ["checkout", "-b", "whole-file-and-braces"]);

  rmSync(join(repoDir, "src/TinyConstants.ts"));
  writeFileSync(join(repoDir, "src/MovedConstants.ts"), "export const alphaLimit = 10;\nexport const betaLimit = 20;\n");
  writeFileSync(
    join(repoDir, "src/BracesOnly.ts"),
    "export function newFn() {\n  while (c) {\n    while (d) {\n      workTwo();\n    }\n  }\n}\n",
  );
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "move tiny file and edit braces"]);

  const stats = computeDiffMoveStats({ repoRoot: repoDir, base: "main", head: "HEAD" });
  assert.equal(stats.movedProdLines, 2);
  assert.equal(stats.movedAddedLinesByFile.get("src/MovedConstants.ts")?.size, 2);
  assert.equal(stats.movedAddedLinesByFile.has("src/BracesOnly.ts"), false);
});

test("supports WORKTREE untracked targets, ignores tests/docs, preserves binary diffs safely, and bounds repeated trigrams", async (t) => {
  const { matchMovedBlocks } = await import("../scripts/diff-move-budget.mjs");

  const block = Array.from(
    { length: 12 },
    (_, idx) => `  const ledgerRow${idx + 1} = normalizeLedgerEntry(rawRows[${idx}]);`,
  );
  const repoDir = makeGitRepo(t, {
    "src/LedgerService.ts": ["export function runLedger(rawRows) {", ...block, "  return true;", "}", ""].join("\n"),
    "assets/logo.bin": Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff]),
  });
  git(repoDir, ["checkout", "-b", "worktree-extract"]);

  writeFileSync(join(repoDir, "src/LedgerService.ts"), "export function runLedger(rawRows) {\n  return extractRows(rawRows);\n}\n");
  writeFileSync(join(repoDir, "src/ExtractedLedgerRows.ts"), ["export function extractRows(rawRows) {", ...block, "}", ""].join("\n"));
  writeFileSync(join(repoDir, "src/ExtractedLedgerRows.test.ts"), "export const testOnly = true;\n".repeat(50));
  mkdirSync(join(repoDir, "docs"), { recursive: true });
  writeFileSync(join(repoDir, "docs/notes.md"), "# Notes\n".repeat(30));
  writeFileSync(join(repoDir, "assets/logo.bin"), Buffer.from([0x00, 0x09, 0x08, 0x07, 0xfe]));

  const cli = spawnSync(
    process.execPath,
    [CLI_WRAPPER_PATH, "--repo-root", repoDir, "--base", "main", "--head", "WORKTREE", "--json"],
    { cwd: REPO_ROOT, env: cleanChildEnv(), encoding: "utf8" },
  );
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.movedProdLines, 12);
  assert.equal(parsed.sizeBudget.withinBudget, true);

  const repeatedRemoved = [{
    file: "src/RepeatedOld.ts",
    lines: Array.from({ length: 3000 }, (_, i) => ({ lineNumber: i + 1, raw: "  const repeatedTokenLine = computeSameValue(1);" })),
  }];
  const repeatedAdded = [{
    file: "src/RepeatedNew.ts",
    lines: Array.from({ length: 3000 }, (_, i) => ({ lineNumber: i + 1, raw: "  const repeatedTokenLine = computeSameValue(1);" })),
  }];
  const startedAt = performance.now();
  const perfResult = matchMovedBlocks(repeatedRemoved, repeatedAdded);
  const elapsedMs = performance.now() - startedAt;
  assert.ok(elapsedMs < 200, `expected < 200ms with trigram bucket cap, took ${elapsedMs.toFixed(1)}ms`);
  assert.equal(perfResult.movedProdLines, 3000);

  const splitRepeatedRemoved = [
    { file: "src/PartA.ts", lines: Array.from({ length: 10 }, (_, i) => ({ lineNumber: i + 1, raw: "  const repeatedTokenLine = computeSameValue(1);" })) },
    { file: "src/PartB.ts", lines: Array.from({ length: 10 }, (_, i) => ({ lineNumber: i + 1, raw: "  const repeatedTokenLine = computeSameValue(1);" })) },
  ];
  const mergedRepeatedAdded = [
    { file: "src/MergedParts.ts", lines: Array.from({ length: 20 }, (_, i) => ({ lineNumber: i + 1, raw: "  const repeatedTokenLine = computeSameValue(1);" })) },
  ];
  assert.equal(matchMovedBlocks(splitRepeatedRemoved, mergedRepeatedAdded).movedProdLines, 20);
});

test("T7 (SJ-2/SJ-3/SJ-4/SJ-6): validates mergeBaseSha without base, handles WORKTREE git-mv + untracked replacement/binary, sorts code-point deterministically, and ignores textconv", async (t) => {
  const { computeDiffMoveStats, matchMovedBlocks } = await import("../scripts/diff-move-budget.mjs");
  const block = Array.from({ length: 10 }, (_, i) => `  const domainRow${i} = input[${i}] + ${i + 1};`);
  const repoDir = makeGitRepo(t, {
    "src/OldService.ts": ["export function runOld(input) {", ...block, "}", ""].join("\n"),
  });
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);
  git(repoDir, ["checkout", "-b", "sj-branch"]);
  writeFileSync(join(repoDir, "src/OldService.ts"), "export function runOld(input) {\n  return runNew(input);\n}\n");
  writeFileSync(join(repoDir, "src/NewService.ts"), ["export function runNew(input) {", ...block, "}", ""].join("\n"));
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-m", "extract NewService"]);
  const headSha = git(repoDir, ["rev-parse", "HEAD"]);

  // SJ-2: mergeBaseSha works when base is omitted, canonicalizes <sha>^1, and rejects range/flag syntax
  const noBaseStats = computeDiffMoveStats({ repoRoot: repoDir, mergeBaseSha: `${headSha}^1`, head: headSha });
  assert.equal(noBaseStats.mergeBaseSha, baseSha);
  assert.equal(noBaseStats.movedProdLines, 10);
  for (const badMergeBase of [`${baseSha}..${headSha}`, "--all"]) {
    assert.throws(
      () => computeDiffMoveStats({ repoRoot: repoDir, mergeBaseSha: badMergeBase, head: headSha }),
      (err) => err?.exitCode === 2,
    );
  }

  // SJ-6: .gitattributes textconv filter must not mask diff stats
  writeFileSync(join(repoDir, ".gitattributes"), "*.ts diff=spoof\n");
  git(repoDir, ["config", "diff.spoof.textconv", "true"]);
  const textconvStats = computeDiffMoveStats({ repoRoot: repoDir, base: baseSha, head: headSha });
  assert.equal(textconvStats.movedProdLines, 10);

  // SJ-3: WORKTREE git mv + untracked facade at old path + untracked binary with embedded newlines
  rmSync(join(repoDir, ".gitattributes"));
  git(repoDir, ["checkout", "-b", "wt-mv", baseSha]);
  git(repoDir, ["mv", "src/OldService.ts", "src/MovedService.ts"]);
  writeFileSync(join(repoDir, "src/OldService.ts"), "export { runOld } from './MovedService';\nexport const facade = 1;\n");
  writeFileSync(join(repoDir, "src/blob.bin"), Buffer.from([0x00, 0x0a, 0x0a, 0x0a, 0x01]));
  const wtStats = computeDiffMoveStats({ repoRoot: repoDir, base: baseSha, head: "WORKTREE" });
  // MovedService.ts adds 12 lines (all moved from deleted staged OldService.ts), untracked OldService.ts adds 2 lines, blob.bin adds 1 line
  assert.equal(wtStats.movedProdLines, 12);
  assert.equal(wtStats.nonMovedProdLines, 3);
  assert.equal(wtStats.prodLinesChanged, 27);
  assert.ok(wtStats.nonMovedAddedRanges.some((r) => r.file === "src/OldService.ts" && r.startLine === 1 && r.endLine === 2));

  // F-1: WORKTREE git rm of 0-byte and binary tracked files + >400-line untracked replacement
  git(repoDir, ["reset", "--hard", baseSha]);
  rmSync(join(repoDir, "src/blob.bin"));
  writeFileSync(join(repoDir, "src/EmptyStub.ts"), "");
  writeFileSync(join(repoDir, "src/Tracked.bin"), Buffer.from([0x00, 0x01, 0x02]));
  git(repoDir, ["add", "src/EmptyStub.ts", "src/Tracked.bin"]);
  git(repoDir, ["commit", "-m", "add empty and binary tracked files"]);
  const emptyBinBase = git(repoDir, ["rev-parse", "HEAD"]);
  git(repoDir, ["rm", "src/EmptyStub.ts", "src/Tracked.bin"]);
  writeFileSync(
    join(repoDir, "src/EmptyStub.ts"),
    Array.from({ length: 405 }, (_, idx) => `export const stubItem${idx} = ${idx};`).join("\n") + "\n",
  );
  writeFileSync(join(repoDir, "src/Tracked.bin"), Buffer.from([0x00, 0x09]));
  const emptyBinWt = computeDiffMoveStats({ repoRoot: repoDir, base: emptyBinBase, head: "WORKTREE" });
  assert.equal(emptyBinWt.prodLinesChanged, emptyBinWt.nonMovedProdLines + 2 * emptyBinWt.movedProdLines);
  assert.equal(emptyBinWt.nonMovedProdLines, 407);
  assert.equal(emptyBinWt.sizeBudget.withinBudget, false);

  // SJ-4: code-point tie-breaking ("src/Alpha.ts" < "src/alpha.ts") + numerically sorted CLI JSON line numbers
  const tieBlock = ["  const k1 = 1;", "  const k2 = 2;", "  const k3 = 3;"];
  const singleRemoved = [{ file: "src/Source.ts", lines: tieBlock.map((raw, i) => ({ lineNumber: i + 1, raw })) }];
  const competingAdded = [
    { file: "src/alpha.ts", lines: tieBlock.map((raw, i) => ({ lineNumber: i + 1, raw })) },
    { file: "src/Alpha.ts", lines: tieBlock.map((raw, i) => ({ lineNumber: i + 1, raw })) },
  ];
  const caseMatched = matchMovedBlocks(singleRemoved, competingAdded);
  assert.equal(caseMatched.movedAddedLinesByFile.has("src/Alpha.ts"), true, "cmpStr must pick 'src/Alpha.ts' before 'src/alpha.ts'");
  assert.equal(caseMatched.movedAddedLinesByFile.has("src/alpha.ts"), false);
  const cliJson = JSON.parse(
    spawnSync(
      process.execPath,
      [CLI_WRAPPER_PATH, "--repo-root", repoDir, "--base", baseSha, "--head", headSha, "--json"],
      { cwd: REPO_ROOT, env: cleanChildEnv(), encoding: "utf8" },
    ).stdout,
  );
  const movedLinesJson = cliJson.movedAddedLinesByFile["src/NewService.ts"];
  assert.deepEqual(movedLinesJson, [...movedLinesJson].sort((a, b) => a - b));
});

test("handles unquoted whitespace paths, Python relative indentation, repeated/split spans, binary status accounting, and local diff config", async (t) => {
  const { computeDiffMoveStats, matchMovedBlocks } = await import("../scripts/diff-move-budget.mjs");

  // 1) Unquoted patch paths with trailing spaces preserve exact file names across git diff
  if (process.platform !== "win32") {
    const spacedRepo = makeGitRepo(t, {
      "src/old trailing ": "export const a1 = 10;\nexport const b1 = 20;\nexport const c1 = 30;\n",
    });
    const spacedBase = git(spacedRepo, ["rev-parse", "HEAD"]);
    git(spacedRepo, ["mv", "src/old trailing ", "src/new trailing "]);
    git(spacedRepo, ["commit", "-m", "move file with trailing space"]);
    const spacedStats = computeDiffMoveStats({ repoRoot: spacedRepo, base: spacedBase, head: "HEAD" });
    assert.equal(spacedStats.movedProdLines, 3);
    assert.equal(spacedStats.movedAddedLinesByFile.has("src/new trailing "), true);
  }

  // 2) Python relative indentation: uniform dedent matches, altered relative indentation within block breaks move match
  const pyMethodRemoved = [{
    file: "src/service.py",
    lines: [
      { lineNumber: 10, raw: "    def compute(x):" },
      { lineNumber: 11, raw: "        if x > 0:" },
      { lineNumber: 12, raw: "            total = x + 1" },
      { lineNumber: 13, raw: "            return total" },
      { lineNumber: 14, raw: "        return 0" },
    ],
  }];
  const pyUniformDedentAdded = [{
    file: "src/extracted.py",
    lines: [
      { lineNumber: 1, raw: "def compute(x):" },
      { lineNumber: 2, raw: "    if x > 0:" },
      { lineNumber: 3, raw: "        total = x + 1" },
      { lineNumber: 4, raw: "        return total" },
      { lineNumber: 5, raw: "    return 0" },
    ],
  }];
  assert.equal(matchMovedBlocks(pyMethodRemoved, pyUniformDedentAdded).movedProdLines, 5, "uniform Python dedentation preserves relative block structure");

  const pyBrokenIndentAdded = [{
    file: "src/extracted.py",
    lines: [
      { lineNumber: 1, raw: "def compute(x):" },
      { lineNumber: 2, raw: "    if x > 0:" },
      { lineNumber: 3, raw: "        total = x + 1" },
      { lineNumber: 4, raw: "    return total" }, // dedented out of `if x > 0:` -> control-flow change!
      { lineNumber: 5, raw: "    return 0" },
    ],
  }];
  const pyBrokenMatch = matchMovedBlocks(pyMethodRemoved, pyBrokenIndentAdded);
  assert.equal(pyBrokenMatch.movedAddedLinesByFile.get("src/extracted.py")?.has(4) ?? false, false, "dedented statement changing Python control flow must not match as moved");
  assert.ok(pyBrokenMatch.nonMovedAddedRanges.some((r) => r.file === "src/extracted.py" && r.kind === "edited-near-move" && r.startLine <= 4 && r.endLine >= 4));

  // 3) Repeated blocks > 64 trigrams AND single repeated block split across two destination files
  const repeatedRemoved = [{
    file: "src/Table.ts",
    lines: [
      ...Array.from({ length: 200 }, (_, i) => ({ lineNumber: i + 1, raw: "  row += 1;" })),
      { lineNumber: 201, raw: "  flush();" },
      ...Array.from({ length: 600 }, (_, i) => ({ lineNumber: i + 202, raw: "  row += 1;" })),
    ],
  }];
  const repeatedAdded = [
    { file: "src/PartA.ts", lines: Array.from({ length: 200 }, (_, i) => ({ lineNumber: i + 1, raw: "  row += 1;" })) },
    { file: "src/PartB.ts", lines: Array.from({ length: 600 }, (_, i) => ({ lineNumber: i + 1, raw: "  row += 1;" })) },
  ];
  assert.equal(matchMovedBlocks(repeatedRemoved, repeatedAdded).movedProdLines, 800, "both 200-line and 600-line repeated spans must match completely");

  const splitRemoved = [{
    file: "src/AllRepeats.ts",
    lines: Array.from({ length: 10 }, (_, i) => ({ lineNumber: i + 1, raw: "  step();" })),
  }];
  const splitAdded = [
    { file: "src/Half1.ts", lines: Array.from({ length: 5 }, (_, i) => ({ lineNumber: i + 1, raw: "  step();" })) },
    { file: "src/Half2.ts", lines: Array.from({ length: 5 }, (_, i) => ({ lineNumber: i + 1, raw: "  step();" })) },
  ];
  assert.equal(matchMovedBlocks(splitRemoved, splitAdded).movedProdLines, 10, "10-line block split into two 5-line files must match all 10 lines");

  // 4) Binary A/D/M accounting and pinned diff algorithm/indentHeuristic
  const repoDir = makeGitRepo(t, {
    "src/del.bin": Buffer.from([0x00, 0x01, 0x02]),
    "src/mod.bin": Buffer.from([0x00, 0x03, 0x04]),
    "src/MoveMe.ts": "export function moveMe() {\n  const x = 1;\n  const y = 2;\n  return x + y;\n}\n",
  });
  git(repoDir, ["config", "diff.algorithm", "histogram"]);
  git(repoDir, ["config", "diff.indentHeuristic", "true"]);
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

  git(repoDir, ["rm", "src/del.bin"]);
  git(repoDir, ["commit", "-m", "delete bin"]);
  const delBinStats = computeDiffMoveStats({ repoRoot: repoDir, base: baseSha, head: "HEAD" });
  assert.equal(delBinStats.prodLinesChanged, 1);
  assert.equal(delBinStats.nonMovedProdLines, 1);

  const preModSha = git(repoDir, ["rev-parse", "HEAD"]);
  writeFileSync(join(repoDir, "src/add.bin"), Buffer.from([0x00, 0x09, 0x0a]));
  writeFileSync(join(repoDir, "src/mod.bin"), Buffer.from([0x00, 0xff, 0xfe]));
  git(repoDir, ["mv", "src/MoveMe.ts", "src/Moved.ts"]);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "add+mod bin and move text"]);
  const modBinStats = computeDiffMoveStats({ repoRoot: repoDir, base: preModSha, head: "HEAD" });
  assert.equal(modBinStats.movedProdLines, 5);
  assert.equal(modBinStats.nonMovedProdLines, 3, "added binary (1) + modified binary (2) = 3 non-moved lines");
  assert.equal(modBinStats.prodLinesChanged, 13, "3 non-moved + 2*5 moved = 13");
});

test("R2: case-sensitive test_*.py, preserved trailing spaces, indexed whole-file moves, >4 repeated spans, and working-tree-encoding", async (t) => {
  const { computeDiffMoveStats, matchMovedBlocks } = await import("../scripts/diff-move-budget.mjs");

  // 1) Case-sensitive Python test prefix: src/TEST_orders.py counts as production; src/test_helpers.py stays excluded
  const pyCaseRepo = makeGitRepo(t, { "src/init.py": "x = 1\n" });
  const pyCaseBase = git(pyCaseRepo, ["rev-parse", "HEAD"]);
  writeFileSync(join(pyCaseRepo, "src/TEST_orders.py"), `${Array.from({ length: 401 }, (_, i) => `v_${i} = ${i}`).join("\n")}\n`, "utf8");
  writeFileSync(join(pyCaseRepo, "src/test_helpers.py"), `${Array.from({ length: 50 }, (_, i) => `t_${i} = ${i}`).join("\n")}\n`, "utf8");
  const pyCaseStats = computeDiffMoveStats({ repoRoot: pyCaseRepo, base: pyCaseBase, head: "WORKTREE" });
  assert.equal(pyCaseStats.prodLinesChanged, 401, "src/TEST_orders.py must count as production like prepare-review-panel.mjs");
  assert.equal(pyCaseStats.sizeBudget.withinStandardBudget, false);

  // 2) Trailing-space edits on non-blank lines inside moved multiline literals are NOT hidden as moved
  const tplRemoved = [{
    file: "src/OldTemplate.js",
    lines: [
      { lineNumber: 1, raw: "export function renderRecord() {" },
      { lineNumber: 2, raw: "  return [" },
      { lineNumber: 3, raw: "    `header:fixed`," },
      { lineNumber: 4, raw: "    `pad:abc   `," },
      { lineNumber: 5, raw: "    `footer:done`," },
      { lineNumber: 6, raw: "  ].join('\\n').toString();" },
      { lineNumber: 7, raw: "}" },
    ],
  }];
  const tplAdded = [{
    file: "src/NewTemplate.js",
    lines: [
      { lineNumber: 1, raw: "  export function renderRecord() {\r" },
      { lineNumber: 2, raw: "    return [\r" },
      { lineNumber: 3, raw: "      `header:fixed`,\r" },
      { lineNumber: 4, raw: "      `pad:abc`,\r" }, // trailing spaces inside literal mutated!
      { lineNumber: 5, raw: "      `footer:done`,\r" },
      { lineNumber: 6, raw: "    ].join('\\n').toString();\r" },
      { lineNumber: 7, raw: "  }\r" },
    ],
  }];
  const tplMatch = matchMovedBlocks(tplRemoved, tplAdded);
  assert.equal(tplMatch.movedProdLines, 6, "3 lines above + 3 lines below match despite re-indent/CRLF; mutated line 4 must not match");
  assert.equal(tplMatch.movedAddedLinesByFile.get("src/NewTemplate.js")?.has(4) ?? false, false);
  assert.ok(tplMatch.nonMovedAddedRanges.some((r) => r.file === "src/NewTemplate.js" && r.kind === "edited-near-move" && r.startLine === 4 && r.endLine === 4));

  // 3) Indexed whole-file fast path: 250 deleted + 250 added whole files match deterministically in linear time
  const wholeDelSet = new Set(), wholeAddSet = new Set(), wholeRem = [], wholeAdd = [];
  for (let i = 0; i < 248; i += 1) {
    const df = `src/old_${String(i).padStart(3, "0")}.ts`, af = `src/new_${String(i).padStart(3, "0")}.ts`;
    wholeDelSet.add(df); wholeAddSet.add(af);
    wholeRem.push({ file: df, lines: [{ lineNumber: 1, raw: `export const oldOnly${i} = ${i};` }] });
    wholeAdd.push({ file: af, lines: [{ lineNumber: 1, raw: `export const newOnly${i} = ${i};` }] });
  }
  wholeDelSet.add("src/z_del.ts");
  wholeAddSet.add("src/b_dest.ts");
  wholeAddSet.add("src/a_dest.ts");
  const sharedBody = [{ lineNumber: 1, raw: "export const exactWhole = 42;" }, { lineNumber: 2, raw: "export const exactTwo = 43;" }];
  wholeRem.push({ file: "src/z_del.ts", lines: sharedBody });
  wholeAdd.push({ file: "src/b_dest.ts", lines: sharedBody }, { file: "src/a_dest.ts", lines: sharedBody });
  const tWhole0 = performance.now();
  const wholeRes = matchMovedBlocks(wholeRem, wholeAdd, { wholeDeletedFiles: wholeDelSet, wholeAddedFiles: wholeAddSet });
  assert.ok(performance.now() - tWhole0 < 500, "indexed whole-file matching must stay fast");
  assert.equal(wholeRes.movedProdLines, 2);
  assert.equal(wholeRes.movedAddedLinesByFile.has("src/a_dest.ts"), true, "deterministic path order picks src/a_dest.ts first");

  // 4) >4 identical 162-line periodic extractions (5 * 162 = 810 moved lines, 0 non-moved)
  const makePeriodicBlock = (startLine) => Array.from({ length: 162 }, (_, k) => ({
    lineNumber: startLine + k,
    raw: k % 3 === 0 ? "  const stepA = input + 1;" : k % 3 === 1 ? "  const stepB = stepA * 2;" : "  acc.push(stepB);",
  }));
  const fiveBlocksRemoved = [{
    file: "src/Monolith.ts",
    lines: Array.from({ length: 5 }, (_, b) => [
      ...makePeriodicBlock(b * 163 + 1),
      { lineNumber: (b + 1) * 163, raw: `  const sep_${b} = ${b};` },
    ]).flat(),
  }];
  const fiveBlocksAdded = Array.from({ length: 5 }, (_, b) => ({
    file: `src/Slice${b}.ts`,
    lines: makePeriodicBlock(1),
  }));
  const fiveMatch = matchMovedBlocks(fiveBlocksRemoved, fiveBlocksAdded);
  assert.equal(fiveMatch.movedProdLines, 810, "all 5 identical 162-line extracted blocks (810 lines) must count as moved");

  // 5) Untracked WORKTREE file with working-tree-encoding=UTF-16LE counts all 401 lines, and un-normalizable encoding fails closed
  const wteRepo = makeGitRepo(t, {
    ".gitattributes": "*.ps1 text working-tree-encoding=UTF-16LE\n",
    "src/Base.ps1": Buffer.from("Write-Host 'alpha'\r\nWrite-Host 'beta'\r\nWrite-Host 'gamma'\r\nWrite-Host 'delta'\r\n", "utf16le"),
  });
  const wteBase = git(wteRepo, ["rev-parse", "HEAD"]);
  const psLines = Array.from({ length: 401 }, (_, i) => `Write-Host "row-${i}"`).join("\r\n") + "\r\n";
  writeFileSync(join(wteRepo, "src/Untracked.ps1"), Buffer.from(psLines, "utf16le"));
  const wteStats = computeDiffMoveStats({ repoRoot: wteRepo, base: wteBase, head: "WORKTREE" });
  assert.equal(wteStats.prodLinesChanged, 401, "untracked UTF-16LE file must count all 401 lines, not 1 binary line");
  assert.equal(wteStats.sizeBudget.withinStandardBudget, false);

  // Prohibiting BOM under UTF-16LE or unsupported working-tree-encoding throws unavailable instead of undercounting
  writeFileSync(join(wteRepo, "src/Untracked.ps1"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Write-Host 1\r\n", "utf16le")]));
  assert.throws(
    () => computeDiffMoveStats({ repoRoot: wteRepo, base: wteBase, head: "WORKTREE" }),
    /unavailable/i,
  );
  writeFileSync(join(wteRepo, ".gitattributes"), "*.ps1 text working-tree-encoding=SHIFT_JIS\n", "utf8");
  writeFileSync(join(wteRepo, "src/Untracked.ps1"), Buffer.from("Write-Host 1\r\n", "utf8"));
  assert.throws(
    () => computeDiffMoveStats({ repoRoot: wteRepo, base: wteBase, head: "WORKTREE" }),
    /unavailable/i,
  );

  // 6) SJ-R2-1: >= 64 mismatched-indent occurrences in an earlier added run must not starve a later valid moved Python block
  const pyMoved = [
    { lineNumber: 1, raw: "if ready_state:" },
    { lineNumber: 2, raw: "    alpha = compute_alpha()" },
    { lineNumber: 3, raw: "    return alpha" },
  ];
  const pyNoisyLines = [];
  for (let i = 0; i < 70; i += 1) {
    pyNoisyLines.push(
      { lineNumber: pyNoisyLines.length + 1, raw: "if ready_state:" },
      { lineNumber: pyNoisyLines.length + 2, raw: "alpha = compute_alpha()" },
      { lineNumber: pyNoisyLines.length + 3, raw: "return alpha" },
      { lineNumber: pyNoisyLines.length + 4, raw: `sep_${i} = ${i}` },
    );
  }
  const pyStarveRes = matchMovedBlocks(
    [{ file: "src/old_mod.py", lines: pyMoved }],
    [
      { file: "src/noisy_mod.py", lines: pyNoisyLines },
      { file: "src/new_mod.py", lines: pyMoved },
    ],
  );
  assert.equal(pyStarveRes.movedProdLines, 3, "mismatched-indent hits in earlier run must not starve valid moved block");

  // 7) SJ-R2-2: Oversized untracked regular file (> 32 MiB) fails closed before reading into memory
  unlinkSync(join(wteRepo, ".gitattributes"));
  unlinkSync(join(wteRepo, "src/Untracked.ps1"));
  writeFileSync(join(wteRepo, "src/Huge.js"), "");
  truncateSync(join(wteRepo, "src/Huge.js"), 32 * 1024 * 1024 + 1);
  assert.throws(
    () => computeDiffMoveStats({ repoRoot: wteRepo, base: wteBase, head: "WORKTREE" }),
    /unavailable.*exceeds/i,
  );
});



