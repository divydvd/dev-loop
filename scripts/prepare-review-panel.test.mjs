import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTER_PATH = join(REPO_ROOT, "skills/dev-loop/scripts/prepare-review-panel.mjs");

test("the Gemini context mirror remains an operational file after renaming", async () => {
  const { isProductionFile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  assert.equal(isProductionFile("dev-loop-context.md"), true);
});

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

function runRouterCli(args) {
  return spawnSync(process.execPath, [ROUTER_PATH, ...args], {
    cwd: REPO_ROOT,
    env: cleanChildEnv(),
    encoding: "utf8",
  });
}

function makeFixtureRepo(t, initialFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), "dev-loop-review-panel-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repoDir = join(root, "repo");
  const outRoot = join(root, "packets");
  mkdirSync(repoDir, { recursive: true });
  git(repoDir, ["init", "-b", "main"]);
  git(repoDir, ["config", "user.name", "Test Bot"]);
  git(repoDir, ["config", "user.email", "test@example.com"]);

  const defaults = {
    "AGENTS.md": [
      "# Sample Project",
      "",
      "### Risky areas",
      "- `src/billing/ledger.ts`: touches balance accounting.",
      "- `com.github.copilot/rules/core.mdc`: global session rules.",
      "",
      "### Review checklist",
      "- Preserve idempotent transaction IDs on retries.",
      "- Never log raw tokens or personal emails.",
      "",
    ].join("\n"),
    "README.md": [
      "# Sample App",
      "",
      "This guide explains teh setup workflow for contributors.",
      "",
      "```sh",
      ...Array.from({ length: 30 }, (_, i) => `echo "step ${i + 1}"`),
      "```",
      "",
    ].join("\n"),
    ...initialFiles,
  };

  for (const [rel, content] of Object.entries(defaults)) {
    const abs = join(repoDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-m", "initial"]);
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);
  git(repoDir, ["checkout", "-b", "feature"]);
  return { root, repoDir, outRoot, baseSha };
}

function writeAndCommit(repoDir, files, message = "change") {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(repoDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", message]);
  return git(repoDir, ["rev-parse", "HEAD"]);
}

test("1. prose typo fix in README.md routes to mode exempt with zero roles", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  const current = readFileSync(join(repoDir, "README.md"), "utf8");
  writeAndCommit(repoDir, {
    "README.md": current.replace("explains teh setup", "explains the setup"),
  });

  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.mode, "exempt");
  assert.deepEqual(parsed.roles, []);
  assert.equal(parsed.synthesisJudge, false);
  assert.equal(parsed.prodLinesChanged, 0);
});

test("2. operational command edit in skills/flow-docs/SKILL.md is never exempt", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "skills/flow-docs/SKILL.md": [
      "---",
      "name: flow-docs",
      "description: Maintain flow docs.",
      "---",
      "",
      "Run `node scripts/check-flows.mjs` before committing.",
      "",
    ].join("\n"),
  });
  writeAndCommit(repoDir, {
    "skills/flow-docs/SKILL.md": [
      "---",
      "name: flow-docs",
      "description: Maintain flow docs.",
      "---",
      "",
      "Run `node scripts/check-flows.mjs --strict` before committing.",
      "",
    ].join("\n"),
  });

  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.notEqual(parsed.mode, "exempt");
  assert.ok(["single", "panel"].includes(parsed.mode));
  assert.ok(parsed.prodLinesChanged > 0);
});

test("3. fenced-block command edits, inline code edits, and normative rule edits in README.md are not exempt", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  const original = readFileSync(join(repoDir, "README.md"), "utf8");

  // Edit deep inside a 30-line fenced code block (no ``` fence in -U3 diff context)
  writeAndCommit(repoDir, {
    "README.md": original.replace('echo "step 15"', 'echo "step 15" --force'),
  });
  const fencedRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(fencedRes.status, 0, fencedRes.stderr);
  assert.notEqual(JSON.parse(fencedRes.stdout).mode, "exempt");

  // Reset and edit normative rule text ("must") in prose
  writeAndCommit(repoDir, {
    "README.md": `${original}\nContributors must run smoke verification before release.\n`,
  });
  const ruleRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(ruleRes.status, 0, ruleRes.stderr);
  assert.notEqual(JSON.parse(ruleRes.stdout).mode, "exempt");
});

test("4. 45-line single-domain concurrency fix outside risky areas routes to mode single", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "src/queue/workerPool.ts": "export class WorkerPool {}\n",
  });
  const lines = [
    "export class WorkerPool {",
    "  private readonly lock = new Mutex();",
    "  async drainQueue(items: string[]): Promise<number> {",
    "    await this.lock.acquire();",
    ...Array.from({ length: 37 }, (_, i) => `    const step${i} = items[${i}] ?? "";`),
    "    return items.length;",
    "  }",
    "}",
  ];
  // 1 line removed + 44 lines added = exact 45 prod lines changed
  assert.equal(lines.length, 44);
  writeAndCommit(repoDir, {
    "src/queue/workerPool.ts": `${lines.join("\n")}\n`,
  });

  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.touchesRiskyArea, false);
  assert.deepEqual(parsed.triggeredDomains, ["concurrency-state"]);
  assert.equal(parsed.prodLinesChanged, 45);
  assert.equal(parsed.mode, "single");
  assert.deepEqual(parsed.roles, ["single-reviewer"]);
  assert.equal(parsed.synthesisJudge, false);
});

test("5. 30-line edit touching AGENTS.md risky area escalates to panel with 2-4 roles and skeptic-judge", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "src/billing/ledger.ts": "export function totalCents(xs: number[]): number { return xs.reduce((a, b) => a + b, 0); }\n",
  });
  const updated = [
    "export function totalCents(xs: number[]): number {",
    ...Array.from({ length: 27 }, (_, i) => `  const adjustment${i} = ${i};`),
    "  return xs.reduce((a, b) => a + b, 0) + adjustment0;",
    "}",
  ];
  writeAndCommit(repoDir, {
    "src/billing/ledger.ts": `${updated.join("\n")}\n`,
  });

  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.touchesRiskyArea, true);
  assert.equal(parsed.mode, "panel");
  assert.ok(parsed.roles.length >= 2 && parsed.roles.length <= 4, `expected 2-4 roles, got ${JSON.stringify(parsed.roles)}`);
  assert.ok(parsed.roles.includes("arch-correctness"));
  assert.equal(parsed.synthesisJudge, true);
  assert.equal(parsed.judgeRole, "skeptic-judge");
});

test("6. 180-line multi-domain feature (@Composable + CoroutineScope + authToken) routes all 4 specialists and writes frozen packets outside repoRoot", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);
  const ktLines = [
    "package com.example.app.ui",
    "",
    "@Composable",
    "fun ProfileScreen(scope: CoroutineScope, authToken: String) {",
    ...Array.from({ length: 175 }, (_, i) => `  val itemLabel${i} = "Row ${i}: " + authToken.length`),
    "}",
  ];
  const headSha = writeAndCommit(repoDir, {
    "app/src/main/java/com/example/app/ui/ProfileScreen.kt": `${ktLines.join("\n")}\n`,
  });

  const res = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--head",
    headSha,
    "--out-dir",
    outRoot,
    "--json",
  ]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.mode, "panel");
  assert.deepEqual(parsed.roles, [
    "arch-correctness",
    "concurrency-state",
    "security-privacy",
    "ui-a11y",
  ]);
  assert.equal(parsed.synthesisJudge, true);
  assert.equal(parsed.judgeRole, "skeptic-judge");
  assert.ok(parsed.prodLinesChanged >= 180);

  // Verify frozen packets exist outside repoRoot and git working tree is clean
  assert.equal(git(repoDir, ["status", "--porcelain"]), "");
  assert.ok(existsSync(join(outRoot, "routing.json")));
  for (const role of parsed.roles) {
    const packetPath = join(outRoot, `${role}-packet.md`);
    assert.ok(existsSync(packetPath), `missing packet: ${packetPath}`);
    const packet = readFileSync(packetPath, "utf8");
    assert.ok(packet.includes(baseSha));
    assert.ok(packet.includes(headSha));
    assert.ok(packet.includes("ProfileScreen.kt"));
    assert.match(packet, /"severity":\s*"Critical"\s*\|\s*"Important"\s*\|\s*"Minor"/);
    assert.ok(packet.includes("suggestedFix"));
  }
  assert.ok(existsSync(join(outRoot, "skeptic-judge-packet.md")));
});

test("7. false-positive guard: author, evaluate, execute, and workflow do not trigger security or concurrency domains", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  const lines = [
    "export function formatBookSummary(author: string, workflow: string): string {",
    "  const evaluateScore = author.trim().length;",
    "  const executeFormatting = `${author}:${workflow}:${evaluateScore}`;",
    ...Array.from({ length: 15 }, (_, i) => `  const line${i} = executeFormatting;`),
    "  return executeFormatting;",
    "}",
  ];
  writeAndCommit(repoDir, {
    "src/books/formatter.ts": `${lines.join("\n")}\n`,
  });

  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(parsed.triggeredDomains, []);
  assert.equal(parsed.mode, "single");
  assert.deepEqual(parsed.roles, ["single-reviewer"]);
});

test("8. rejects --out-dir inside repoRoot (including symlink aliases) and hyphen-prefixed git refs", (t) => {
  const { root, repoDir, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, { "src/index.ts": "export const x = 1;\n" });

  // Direct in-repo out-dir
  const insideRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--out-dir",
    join(repoDir, ".tmp-packets"),
  ]);
  assert.equal(insideRes.status, 1);
  assert.match(insideRes.stderr, /out-dir.*outside.*repo/i);
  assert.equal(existsSync(join(repoDir, ".tmp-packets")), false);

  // Symlinked repo alias trying to sneak --out-dir inside real repoDir
  const symlinkRepo = join(root, "repo-link");
  symlinkSync(repoDir, symlinkRepo);
  const symlinkInsideRes = runRouterCli([
    "--repo-root",
    symlinkRepo,
    "--base",
    baseSha,
    "--out-dir",
    join(repoDir, "sneaky-packets"),
  ]);
  assert.equal(symlinkInsideRes.status, 1);
  assert.match(symlinkInsideRes.stderr, /out-dir.*outside.*repo/i);
  assert.equal(existsSync(join(repoDir, "sneaky-packets")), false);

  // Hyphen-prefixed git ref injection guard
  const badRefRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base=--output=/tmp/pwn",
  ]);
  assert.equal(badRefRes.status, 1);
  assert.match(badRefRes.stderr, /invalid git ref/i);

  // Symlinked script entrypoint still runs main() and prints JSON
  const symlinkScript = join(root, "linked-router.mjs");
  symlinkSync(ROUTER_PATH, symlinkScript);
  const linkedRun = spawnSync(process.execPath, [symlinkScript, "--repo-root", repoDir, "--base", baseSha, "--json"], {
    cwd: REPO_ROOT,
    env: cleanChildEnv(),
    encoding: "utf8",
  });
  assert.equal(linkedRun.status, 0, linkedRun.stderr);
  assert.equal(JSON.parse(linkedRun.stdout).mode, "single");
});

test("9. handles missing review-checklist.md gracefully and filters Active rules when present", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, {
    "app/ui/LoginScreen.kt": [
      "@Composable",
      "fun LoginScreen(authToken: String) {",
      "  val header = authToken",
      "}",
      "",
    ].join("\n"),
  });

  const missingDir = join(outRoot, "without-checklist");
  const withoutRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--out-dir",
    missingDir,
    "--json",
  ]);
  assert.equal(withoutRes.status, 0, withoutRes.stderr);
  const withoutJson = JSON.parse(withoutRes.stdout);
  assert.equal(withoutJson.checklistLoaded, false);
  const secPacketWithout = readFileSync(join(missingDir, "security-privacy-packet.md"), "utf8");
  assert.ok(secPacketWithout.includes("Never log raw tokens or personal emails."));

  // Now add docs/testing/review-checklist.md with Active rules and Retired rules
  writeAndCommit(repoDir, {
    "docs/testing/review-checklist.md": [
      "# Project Review Checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Rule | Source PRs |",
      "| --- | --- | --- | --- |",
      "| `R-SEC-1` | `security-privacy` | Redact bearer tokens in crash breadcrumbs. | #12, #18 |",
      "| `R-UI-1` | `ui-a11y` | Every icon button needs contentDescription. | #14, #19 |",
      "| `R-CONC-1` | `concurrency-state` | Cancel child coroutines on view detach. | #15, #20 |",
      "",
      "## Retired rules",
      "| Rule ID | Domain | Reason |",
      "| --- | --- | --- |",
      "| `R-OLD-1` | `security-privacy` | Legacy v1 auth removed. |",
      "",
    ].join("\n"),
  });

  const presentDir = join(outRoot, "with-checklist");
  const withRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--out-dir",
    presentDir,
    "--json",
  ]);
  assert.equal(withRes.status, 0, withRes.stderr);
  const withJson = JSON.parse(withRes.stdout);
  assert.equal(withJson.checklistLoaded, true);
  const secPacketWith = readFileSync(join(presentDir, "security-privacy-packet.md"), "utf8");
  assert.ok(secPacketWith.includes("R-SEC-1"));
  assert.equal(secPacketWith.includes("R-UI-1"), false);
  assert.equal(secPacketWith.includes("R-OLD-1"), false);
  const uiPacketWith = readFileSync(join(presentDir, "ui-a11y-packet.md"), "utf8");
  assert.ok(uiPacketWith.includes("R-UI-1"));
});

test("10. --head WORKTREE captures tracked modifications, tracked deletions, and untracked files with deterministic SHA-256", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "src/obsolete.ts": "export const obsolete = true;\n",
  });

  // Delete tracked file + add untracked file without committing
  unlinkSync(join(repoDir, "src/obsolete.ts"));
  mkdirSync(join(repoDir, "src/auth"), { recursive: true });
  writeFileSync(
    join(repoDir, "src/auth/session.ts"),
    "export async function refresh(authToken: string) { return await Promise.resolve(authToken); }\n",
    "utf8"
  );

  const res1 = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--head",
    "WORKTREE",
    "--json",
  ]);
  assert.equal(res1.status, 0, res1.stderr);
  const parsed1 = JSON.parse(res1.stdout);
  assert.match(parsed1.head, /^WORKTREE:[0-9a-f]{64}$/);
  assert.ok(parsed1.changedFiles.includes("src/obsolete.ts"));
  assert.ok(parsed1.changedFiles.includes("src/auth/session.ts"));
  assert.equal(parsed1.mode, "panel");
  assert.deepEqual(parsed1.roles, ["arch-correctness", "concurrency-state", "security-privacy"]);

  // Repeat without edits -> identical digest
  const res2 = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--head",
    "WORKTREE",
    "--json",
  ]);
  assert.equal(JSON.parse(res2.stdout).head, parsed1.head);

  // Modify untracked file -> digest changes
  writeFileSync(
    join(repoDir, "src/auth/session.ts"),
    "export async function refresh(authToken: string) { return await Promise.resolve(authToken.trim()); }\n",
    "utf8"
  );
  const res3 = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--head",
    "WORKTREE",
    "--json",
  ]);
  assert.notEqual(JSON.parse(res3.stdout).head, parsed1.head);
});

test("11. excludes tests, docs, and lockfiles from prodLinesChanged while counting plugin operational paths", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, {
    "src/math.test.ts": Array.from({ length: 200 }, (_, i) => `// test line ${i}`).join("\n") + "\n",
    "docs/architecture.md": "Updated architecture overview.\n",
    "package-lock.json": '{\n  "lockfileVersion": 3\n}\n',
  });

  const testOnlyRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(testOnlyRes.status, 0, testOnlyRes.stderr);
  const testOnlyJson = JSON.parse(testOnlyRes.stdout);
  assert.equal(testOnlyJson.prodLinesChanged, 0);
  assert.notEqual(testOnlyJson.mode, "exempt");
  assert.equal(testOnlyJson.mode, "single");

  // Operational workflow file in .github/workflows/ counts toward prodLinesChanged
  writeAndCommit(repoDir, {
    ".github/workflows/ci.yml": Array.from({ length: 15 }, (_, i) => `# step ${i}`).join("\n") + "\n",
  });
  const workflowRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(workflowRes.status, 0, workflowRes.stderr);
  assert.ok(JSON.parse(workflowRes.stdout).prodLinesChanged >= 15);
});

test("12. AC-1: behavior-changing prose in README.md ('before release' -> 'after release') is never exempt", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "README.md": "# Guide\n\nRun the smoke suite before release.\n",
  });
  writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nRun the smoke suite after release.\n",
  });
  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.notEqual(JSON.parse(res.stdout).mode, "exempt");
});

test("13. AC-2 & AC-3: concept-based risky areas and zero-segment globstars ('src/**/auth.js' -> 'src/auth.js') escalate to panel", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Risky areas",
      "- `src/**/auth.js`: auth boundary",
      "- The approval points and the finish rules: they decide when an agent stops or merges.",
      "",
    ].join("\n"),
    "src/auth.js": "export const ok = true;\n",
    "skills/dev-loop/SKILL.md": "# Skill\n\n## Finish\nKeep the finish rules strict.\n",
  });

  // Zero-segment globstar match: src/**/auth.js must match src/auth.js
  const globHead = writeAndCommit(repoDir, {
    "src/auth.js": "export const ok = false;\n",
  });
  const globRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", globHead, "--json"]).stdout);
  assert.equal(globRes.touchesRiskyArea, true);
  assert.equal(globRes.mode, "panel");

  // Concept risky-area match on changed section touching 'finish rules'
  const conceptBase = globHead;
  const conceptHead = writeAndCommit(repoDir, {
    "skills/dev-loop/SKILL.md": "# Skill\n\n## Finish\nUpdate the finish rules and approval points.\n",
  });
  const conceptRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", conceptBase, "--json"]).stdout);
  assert.equal(conceptRes.touchesRiskyArea, true);
  assert.equal(conceptRes.mode, "panel");

  // Concept phrase appearing ONLY inside a test file alongside a benign prod edit must NOT trigger touchesRiskyArea
  writeAndCommit(repoDir, {
    "src/math.js": "export const sum = (a, b) => a + b;\n",
    "scripts/router.test.mjs": "// fixture mentioning approval points and finish rules\n",
  });
  const nonRiskyRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", conceptHead, "--json"]).stdout);
  assert.equal(nonRiskyRes.touchesRiskyArea, false);
  assert.equal(nonRiskyRes.mode, "single");
});

test("32. embeds shadow slopEscapes in routing.json and role/skeptic-judge packets with secret redaction and 20-item packet cap", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Risky areas",
      "- `src/billing/ledger.ts`: touches balance accounting.",
      "",
    ].join("\n"),
  });

  const extraSuppressions = Array.from({ length: 20 }, (_, i) => `  // @ts-ignore extra-${i}\n  const x${i} = ${i};`).join("\n");
  writeAndCommit(repoDir, {
    "src/billing/ledger.ts": [
      "export function settleLedger() {",
      "  // @ts-ignore",
      "  const bad: number = 'raw';",
      "  // Upstream Android bug https://issuetracker.google.com/issues/99999",
      "  setTimeout(settleLedger, 200);",
      "  // workaround secret Bearer supersecret_token_1234567890abcdef",
      extraSuppressions,
      "  return bad;",
      "}",
      "",
    ].join("\n"),
  });

  const packetDir = join(outRoot, "slop-shadow");
  const cliRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", packetDir, "--json"]);
  assert.equal(cliRes.status, 0, cliRes.stderr);

  const parsed = JSON.parse(cliRes.stdout);
  assert.ok(parsed.slopEscapes);
  assert.equal(parsed.slopEscapes.mode, "shadow");
  assert.equal(parsed.slopEscapes.findingsCount, 23);
  assert.equal(parsed.slopEscapes.byRule["suppression-added"], 21);
  assert.equal(parsed.slopEscapes.byRule["symptom-delay-hack"], 1);
  assert.equal(parsed.slopEscapes.byRule["excuse-comment"], 1);

  const routingJson = JSON.parse(readFileSync(join(packetDir, "routing.json"), "utf8"));
  assert.equal(routingJson.slopEscapes.findingsCount, 23);

  const archPacket = readFileSync(join(packetDir, "arch-correctness-packet.md"), "utf8");
  const judgePacket = readFileSync(join(packetDir, "skeptic-judge-packet.md"), "utf8");
  for (const pkt of [archPacket, judgePacket]) {
    assert.match(pkt, /## Deterministic Slop-Escape Scan \(Shadow Mode\)/);
    assert.match(pkt, /src\/billing\/ledger\.ts:2.*suppression-added.*citedExternalRef=`false`/);
    assert.match(pkt, /src\/billing\/ledger\.ts:5.*symptom-delay-hack.*citedExternalRef=`true`/);
    assert.doesNotMatch(pkt, /supersecret_token_1234567890abcdef/);
    assert.match(pkt, /\[REDACTED\]/);
    assert.match(pkt, /3 additional finding\(s\) omitted/);
  }
});

test("33. exempt tier skips slop-escape scan and returns empty shadow object", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  const readmeLines = readFileSync(join(repoDir, "README.md"), "utf8").replace("teh setup", "the setup");
  writeAndCommit(repoDir, { "README.md": readmeLines });

  const cliRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]);
  assert.equal(cliRes.status, 0, cliRes.stderr);
  const parsed = JSON.parse(cliRes.stdout);
  assert.equal(parsed.mode, "exempt");
  assert.deepEqual(parsed.slopEscapes, {
    mode: "shadow",
    findingsCount: 0,
    byRule: {},
    findings: [],
  });

  // Orphan branch (no merge-base with baseSha) + backtick filename must not crash prepareReviewPanel or break packet code spans
  git(repoDir, ["checkout", "--orphan", "orphan-panel-test"]);
  git(repoDir, ["rm", "-rf", "."]);
  writeAndCommit(
    repoDir,
    {
      "AGENTS.md": "# Project\n",
      "src/bad`name.ts": "// @ts-ignore\nexport const x = 1;\n",
    },
    "orphan panel commit"
  );
  const orphanOut = join(tmpdir(), `devloop-orphan-pkt-${process.pid}-${Date.now()}`);
  t.after(() => rmSync(orphanOut, { recursive: true, force: true }));
  const orphanCli = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "HEAD", "--out-dir", orphanOut, "--json"]);
  assert.equal(orphanCli.status, 0, orphanCli.stderr);
  const orphanParsed = JSON.parse(orphanCli.stdout);
  const orphanPkt = readFileSync(orphanParsed.packets[0], "utf8");
  assert.match(orphanPkt, /src\/bad_name\.ts:1/);
});

test("14. AC-4: operational skills/** references and assets count toward prodLinesChanged and 120 vs 121 threshold", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  const h120 = writeAndCommit(repoDir, {
    "skills/dev-loop/references/guide.md": Array.from({ length: 120 }, (_, i) => `Line ${i}`).join("\n") + "\n",
  });
  const r120 = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", h120, "--json"]).stdout);
  assert.equal(r120.prodLinesChanged, 120);
  assert.equal(r120.mode, "single");

  const h121 = writeAndCommit(repoDir, {
    "skills/dev-loop/assets/template.md": "Extra operational line\n",
  });
  const r121 = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", h121, "--json"]).stdout);
  assert.equal(r121.prodLinesChanged, 121);
  assert.equal(r121.mode, "panel");
});

test("15. AC-5: 9-column PR-2 review-checklist.md schema emits actual Check and Source PRs into role packets", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, {
    "docs/testing/review-checklist.md": [
      "# Review Checklist",
      "",
      "## Active rules",
      "| ID | Domain | Trigger paths | Check | Evidence example | Added | Last hit | Status | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| `RC-1` | `security-privacy` | `src/auth/**` | Verify token scopes before cache write. | `auth.ts:42` | 2026-11-01 | 2026-11-15 | active | #31, #39 |",
      "| `RC-2` | `security-privacy` | `src/auth/**` | Obsolete check. | - | 2026-10-01 | 2026-10-02 | retired | #10 |",
      "",
    ].join("\n"),
    "src/auth/tokenStore.ts": "export async function save(authToken: string) { return await Promise.resolve(authToken); }\n",
  });

  const outDir = join(outRoot, "nine-col");
  const res = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", outDir, "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const packet = readFileSync(join(outDir, "security-privacy-packet.md"), "utf8");
  assert.ok(packet.includes("Verify token scopes before cache write."), packet);
  assert.ok(packet.includes("#31, #39"), packet);
  assert.equal(packet.includes("Obsolete check."), false);
});

test("16. AC-7, UA-2, UA-3: Swift Task closures, compound camelCase/snake_case a11y tokens, and qualified Android res/layout-land paths trigger domains", (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, {
    "ios/ProfileLoader.swift": "func load() {\n  Task {\n    performSync()\n  }\n}\n",
    "app/src/main/res/layout-land/profile.xml": "<TextView android:id=\"@+id/title\" />\n",
    "src/a11y/Helper.kt": "val buttonContentDescription = \"Save\"\n",
  });

  const res = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]).stdout);
  assert.ok(res.triggeredDomains.includes("concurrency-state"), JSON.stringify(res.triggeredDomains));
  assert.ok(res.triggeredDomains.includes("ui-a11y"), JSON.stringify(res.triggeredDomains));
  assert.equal(res.mode, "panel");
});

test("17. CS-2 & SG-1: WORKTREE handles untracked dangling/file symlinks and mode changes, and --out-dir rejects pre-existing packet symlinks", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);
  const originalReadme = readFileSync(join(repoDir, "README.md"), "utf8");

  // Untracked dangling symlink in WORKTREE must not crash or classify as exempt
  symlinkSync("nonexistent-target-v1", join(repoDir, "broken-link"));
  const r1 = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--json"]);
  assert.equal(r1.status, 0, r1.stderr);
  const j1 = JSON.parse(r1.stdout);
  assert.ok(j1.changedFiles.includes("broken-link"));
  assert.notEqual(j1.mode, "exempt");

  // Retargeting symlink changes WORKTREE digest
  unlinkSync(join(repoDir, "broken-link"));
  symlinkSync("nonexistent-target-v2", join(repoDir, "broken-link"));
  const j2 = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.notEqual(j2.head, j1.head);

  // Stale packet files in --out-dir are cleaned before writing fresh packets
  const cleanOut = join(outRoot, "reused-out");
  mkdirSync(cleanOut, { recursive: true });
  writeFileSync(join(cleanOut, "ui-a11y-packet.md"), "stale", "utf8");
  const rClean = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--out-dir", cleanOut, "--json"]);
  assert.equal(rClean.status, 0, rClean.stderr);
  assert.equal(existsSync(join(cleanOut, "ui-a11y-packet.md")), false);

  // Pre-existing symlink at <out-dir>/routing.json pointing inside repoDir must be rejected
  const poisonedOut = join(outRoot, "poisoned-out");
  mkdirSync(poisonedOut, { recursive: true });
  symlinkSync(join(repoDir, "README.md"), join(poisonedOut, "routing.json"));
  const bad = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--out-dir", poisonedOut, "--json"]);
  assert.notEqual(bad.status, 0);
  assert.equal(readFileSync(join(repoDir, "README.md"), "utf8"), originalReadme);
});

test("18. F-1..F-8: negating prose prefixes, exact PR-2 checklist header + token triggers, known-packet cleanup + hardlink safety, distant risky headings, .github/** markdown, and commit-pinned profile/checklist", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t, {
    "README.md": "# Guide\n\nEncrypt user data and store tokens securely.\n",
    "AGENTS.md": [
      "# Project",
      "",
      "### Risky areas",
      "- The finish rules: they decide when an agent merges.",
      "",
    ].join("\n"),
    "skills/dev-loop/SKILL.md": [
      "# Skill",
      "",
      "## Finish rules",
      ...Array.from({ length: 15 }, (_, i) => `Step ${i}: keep baseline policy.`),
      "Final line: verify evidence.",
      "",
    ].join("\n"),
  });

  // F-1: 'Encrypt' -> 'Decrypt' and 'securely' -> 'insecurely' must NEVER be exempt
  const encHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nDecrypt user data and store tokens securely.\n",
  });
  assert.notEqual(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", encHead, "--json"]).stdout).mode,
    "exempt"
  );
  const insecHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nDecrypt user data and store tokens insecurely.\n",
  });
  assert.notEqual(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", encHead, "--head", insecHead, "--json"]).stdout).mode,
    "exempt"
  );

  // F-7: operational Markdown under .github/** outside workflows/plugin is never exempt
  const ghMdHead = writeAndCommit(repoDir, {
    ".github/ISSUE_TEMPLATE/bug.md": "Describe the defect and reproduction steps.\n",
  });
  const ghMdEditHead = writeAndCommit(repoDir, {
    ".github/ISSUE_TEMPLATE/bug.md": "Describe the defcet and reproduction steps.\n",
  });
  assert.notEqual(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", ghMdHead, "--head", ghMdEditHead, "--json"]).stdout).mode,
    "exempt"
  );

  // F-6: edit 15 lines below '## Finish rules' heading (outside 3-line diff context) still escalates touchesRiskyArea
  const distantHead = writeAndCommit(repoDir, {
    "skills/dev-loop/SKILL.md": [
      "# Skill",
      "",
      "## Finish rules",
      ...Array.from({ length: 15 }, (_, i) => `Step ${i}: keep baseline policy.`),
      "Final line: require explicit confirmation.",
      "",
    ].join("\n"),
  });
  const distantRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", ghMdEditHead, "--head", distantHead, "--json"]).stdout
  );
  assert.equal(distantRes.touchesRiskyArea, true);
  assert.equal(distantRes.mode, "panel");

  // F-2 & F-3: exact PR-2 9-column header ('Check (observable defect to verify)') + token trigger ('Mutex') in diff hunk
  const pr2ChecklistHead = writeAndCommit(repoDir, {
    "docs/testing/review-checklist.md": [
      "# Project review checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-001 | concurrency-state | `src/sync/**`, `Mutex`, `Flow` | Verify cancellation propagates instead of swallowing CancellationException. | no | 2026-11-16 | 0 | 0 | #142, #149 |",
      "",
    ].join("\n"),
    "src/service.kt": "class Service {\n  val lock = Mutex()\n  fun tokenAuth(authToken: String) = authToken\n}\n",
  });

  // F-8: dirty uncommitted working-tree edits to AGENTS.md / review-checklist.md must NOT alter explicit commit --head routing
  writeFileSync(join(repoDir, "AGENTS.md"), "# Wiped working tree AGENTS\n", "utf8");
  unlinkSync(join(repoDir, "docs/testing/review-checklist.md"));

  // F-4: unrelated user 'notes-packet.md' in reused --out-dir must NOT be deleted
  const outDir = join(outRoot, "f2-f8-out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "notes-packet.md"), "keep user file", "utf8");
  writeFileSync(join(outDir, "ui-a11y-packet.md"), "stale router packet", "utf8");

  const pr2Res = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    distantHead,
    "--head",
    pr2ChecklistHead,
    "--out-dir",
    outDir,
    "--json",
  ]);
  assert.equal(pr2Res.status, 0, pr2Res.stderr);
  const pr2Json = JSON.parse(pr2Res.stdout);
  assert.equal(pr2Json.checklistLoaded, true);
  assert.equal(existsSync(join(outDir, "notes-packet.md")), true);
  assert.equal(existsSync(join(outDir, "ui-a11y-packet.md")), false);
  const concPacket = readFileSync(join(outDir, "concurrency-state-packet.md"), "utf8");
  assert.ok(concPacket.includes("Verify cancellation propagates instead of swallowing CancellationException."), concPacket);
  assert.ok(concPacket.includes("#142, #149"), concPacket);

  // Restore clean checkout before F-5 hardlink test
  git(repoDir, ["checkout", "--", "AGENTS.md", "docs/testing/review-checklist.md"]);
  const originalAgents = readFileSync(join(repoDir, "AGENTS.md"), "utf8");
  const hardlinkOut = join(outRoot, "hardlink-out");
  mkdirSync(hardlinkOut, { recursive: true });
  linkSync(join(repoDir, "AGENTS.md"), join(hardlinkOut, "routing.json"));
  const hlRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    distantHead,
    "--head",
    pr2ChecklistHead,
    "--out-dir",
    hardlinkOut,
    "--json",
  ]);
  assert.notEqual(hlRes.status, 0);
  assert.equal(readFileSync(join(repoDir, "AGENTS.md"), "utf8"), originalAgents);
});

test("19. R3-F1..F3: 1-char word substitutions, fenced '# comment' under risky heading, and in-repo symlinked profile/checklist", (t) => {
  const { repoDir, outRoot } = makeFixtureRepo(t);

  // Positive control: doubled-letter typo ('formating' -> 'formatting') in README.md remains exempt
  const fmtBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nCheck formating before saving notes.\n",
  });
  const fmtHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nCheck formatting before saving notes.\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", fmtBase, "--head", fmtHead, "--json"]).stdout).mode,
    "exempt"
  );

  // R3-F1: 1-char word substitution ('prevent errors' -> 'present errors') is NOT a harmless typo
  const prevBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nThis check helps prevent errors in output.\n",
  });
  const presHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nThis check helps present errors in output.\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", prevBase, "--head", presHead, "--json"]).stdout).mode,
    "single"
  );

  // R3-F2: fenced '# Example' comment under '## Finish rules' must not clobber enclosing risky heading
  const fenceBase = writeAndCommit(repoDir, {
    "AGENTS.md": `${readFileSync(join(repoDir, "AGENTS.md"), "utf8").replace("### Review checklist", "- The approval points and the finish rules: they decide when an agent stops or merges.\n\n### Review checklist")}`,
    "skills/dev-loop/SKILL.md": [
      "# Dev loop",
      "",
      "## Finish rules",
      "```bash",
      "# Example shell comment",
      "echo ok",
      "```",
      ...Array.from({ length: 10 }, (_, i) => `Line ${i}: steady text.`),
      "Target line: baseline wording.",
      "",
    ].join("\n"),
  });
  const fenceHead = writeAndCommit(repoDir, {
    "skills/dev-loop/SKILL.md": [
      "# Dev loop",
      "",
      "## Finish rules",
      "```bash",
      "# Example shell comment",
      "echo ok",
      "```",
      ...Array.from({ length: 10 }, (_, i) => `Line ${i}: steady text.`),
      "Target line: updated wording.",
      "",
    ].join("\n"),
  });
  const fenceRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", fenceBase, "--head", fenceHead, "--json"]).stdout
  );
  assert.equal(fenceRes.touchesRiskyArea, true);
  assert.equal(fenceRes.mode, "panel");

  // R3-F3: in-repository symlinked AGENTS.md and review-checklist.md resolve in both commit and WORKTREE modes
  mkdirSync(join(repoDir, "config"), { recursive: true });
  writeFileSync(join(repoDir, "config/real-agents.md"), readFileSync(join(repoDir, "AGENTS.md"), "utf8"), "utf8");
  writeFileSync(
    join(repoDir, "config/real-checklist.md"),
    [
      "# Project review checklist",
      "",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Source PRs |",
      "| --- | --- | --- | --- | --- |",
      "| R-SYM | arch-correctness | `com.github.copilot/**` | Verify symlinked checklist rule loads cleanly. | #201 |",
      "",
    ].join("\n"),
    "utf8"
  );
  unlinkSync(join(repoDir, "AGENTS.md"));
  symlinkSync("config/real-agents.md", join(repoDir, "AGENTS.md"));
  mkdirSync(join(repoDir, "docs/testing"), { recursive: true });
  symlinkSync("../../config/real-checklist.md", join(repoDir, "docs/testing/review-checklist.md"));
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "symlink profile and checklist"]);
  const symSetupSha = git(repoDir, ["rev-parse", "HEAD"]);

  // Edit risky file in commit mode
  const symEditSha = writeAndCommit(repoDir, {
    "com.github.copilot/rules/core.mdc": "# Core rules\nUpdated rule line.\n",
  });
  const symCommitOut = join(outRoot, "sym-commit");
  const symCommitRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", symSetupSha, "--head", symEditSha, "--out-dir", symCommitOut, "--json"]).stdout
  );
  assert.equal(symCommitRes.touchesRiskyArea, true);
  assert.equal(symCommitRes.checklistLoaded, true);
  assert.ok(readFileSync(join(symCommitOut, "arch-correctness-packet.md"), "utf8").includes("Verify symlinked checklist rule loads cleanly."));

  // Also check WORKTREE mode with symlinked AGENTS.md and checklist
  writeFileSync(join(repoDir, "com.github.copilot/rules/core.mdc"), "# Core rules\nWorktree edit.\n", "utf8");
  const symWtRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", symSetupSha, "--head", "WORKTREE", "--out-dir", join(outRoot, "sym-wt"), "--json"]).stdout
  );
  assert.equal(symWtRes.touchesRiskyArea, true);
  assert.equal(symWtRes.checklistLoaded, true);
});

test("20. Copilot PR review: indented/4-backtick/4-space code blocks, list-prefixed commands, Unicode text, and risky doc sections", (t) => {
  const { repoDir } = makeFixtureRepo(t, {
    "AGENTS.md": [
      "# Sample Project",
      "",
      "### Risky areas",
      "- `com.github.copilot/rules/core.mdc`: global session rules.",
      "- The approval points and the finish rules: they decide when an agent stops or merges.",
      "",
      "### Review checklist",
      "- Keep core rules generic.",
      "",
    ].join("\n"),
  });

  // 1a. 4-backtick fenced code block edit in README.md must NOT be exempt
  const b4Base = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n````sh\nrm -rf \"$CACHE\"/*\n````\n",
  });
  const b4Head = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n````sh\nrm -rf \"$CACHE\"/ *\n````\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", b4Base, "--head", b4Head, "--json"]).stdout).mode,
    "single"
  );

  // 1b. Indented 2-space fence edit in README.md must NOT be exempt
  const indFenceBase = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n  ```sh\n  rm -rf \"$CACHE\"/*\n  ```\n",
  });
  const indFenceHead = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n  ```sh\n  rm -rf \"$CACHE\"/ *\n  ```\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", indFenceBase, "--head", indFenceHead, "--json"]).stdout).mode,
    "single"
  );

  // 1c. 4-space indented code block edit in README.md must NOT be exempt
  const indCodeBase = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n    rm -rf \"$CACHE\"/*\n",
  });
  const indCodeHead = writeAndCommit(repoDir, {
    "README.md": "# Clean\n\n    rm -rf \"$CACHE\"/ *\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", indCodeBase, "--head", indCodeHead, "--json"]).stdout).mode,
    "single"
  );

  // 2. Markdown list-prefixed command edit ('- npm run test:unit' -> '- npm run test-unit') must NOT be exempt
  const listCmdBase = writeAndCommit(repoDir, {
    "README.md": "# Scripts\n\n- npm run test:unit\n",
  });
  const listCmdHead = writeAndCommit(repoDir, {
    "README.md": "# Scripts\n\n- npm run test-unit\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", listCmdBase, "--head", listCmdHead, "--json"]).stdout).mode,
    "single"
  );

  // 3. Unicode prose edit ('Разрешить доступ.' -> 'Запретить доступ.') must NOT be exempt
  const uniBase = writeAndCommit(repoDir, {
    "README.md": "# Доступ\n\nРазрешить доступ.\n",
  });
  const uniHead = writeAndCommit(repoDir, {
    "README.md": "# Доступ\n\nЗапретить доступ.\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", uniBase, "--head", uniHead, "--json"]).stdout).mode,
    "single"
  );

  // 4. Concept-based risky area under '## Finish rules' in README.md escalates to panel, while test files stay excluded
  const docRiskBase = writeAndCommit(repoDir, {
    "README.md": "# Handbook\n\n## Finish rules\n\nWait for owner confirmation.\n",
  });
  const docRiskHead = writeAndCommit(repoDir, {
    "README.md": "# Handbook\n\n## Finish rules\n\nProceed once checks pass.\n",
  });
  const docRiskRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", docRiskBase, "--head", docRiskHead, "--json"]).stdout
  );
  assert.equal(docRiskRes.touchesRiskyArea, true);
  assert.equal(docRiskRes.mode, "panel");
});

test("21. Copilot PR review Round 2: reference-style link destinations, numeric signs/operators, and escaped pipes in review-checklist.md", (t) => {
  const { repoDir } = makeFixtureRepo(t, {});
  const outDir = join(mkdtempSync(join(tmpdir(), "review-panel-out-")), "packets");
  t.after(() => rmSync(join(outDir, ".."), { recursive: true, force: true }));

  // 1. Reference-style link destination changes (path separator, multiline, and case-only) must NOT be exempt
  const refBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nSee [setup] and [api].\n\n[setup]: docs/getting-started.md\n[api]:\n  Docs/Api.md\n",
  });
  const refPathHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nSee [setup] and [api].\n\n[setup]: docs/getting/started.md\n[api]:\n  Docs/Api.md\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", refBase, "--head", refPathHead, "--json"]).stdout).mode,
    "single"
  );
  const refCaseHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nSee [setup] and [api].\n\n[setup]: docs/getting/started.md\n[api]:\n  docs/api.md\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", refPathHead, "--head", refCaseHead, "--json"]).stdout).mode,
    "single"
  );
  const refTitleBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\n[r]: /setup \"Allow access\"\n",
  });
  const refTitleHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\n[r]: /setup \"Deny access\"\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", refTitleBase, "--head", refTitleHead, "--json"]).stdout).mode,
    "single"
  );
  const unclosedBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\n[doc]: /x \"unclosed\n\nAllow access.\n\nLater \"quote\".\n",
  });
  const unclosedHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\n[doc]: /x \"unclosed\n\nDeny access.\n\nLater \"quote\".\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", unclosedBase, "--head", unclosedHead, "--json"]).stdout).mode,
    "single"
  );
  const mlInlineBase = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nSee [Guide](docs/old/path\n  \"Setup title\").\n",
  });
  const mlInlineHead = writeAndCommit(repoDir, {
    "README.md": "# Guide\n\nSee [Guide](docs/old-path\n  \"Setup title\").\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", mlInlineBase, "--head", mlInlineHead, "--json"]).stdout).mode,
    "single"
  );

  // 2. Numeric sign ('-1' -> '1') and comparison operator ('<' -> '>') edits must NOT be exempt
  const signBase = writeAndCommit(repoDir, {
    "README.md": "# Limits\n\nMinimum offset: -1.\n",
  });
  const signHead = writeAndCommit(repoDir, {
    "README.md": "# Limits\n\nMinimum offset: 1.\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", signBase, "--head", signHead, "--json"]).stdout).mode,
    "single"
  );
  const opBase = writeAndCommit(repoDir, {
    "README.md": "# Limits\n\nAccepted values: x < 10.\n",
  });
  const opHead = writeAndCommit(repoDir, {
    "README.md": "# Limits\n\nAccepted values: x > 10.\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", opBase, "--head", opHead, "--json"]).stdout).mode,
    "single"
  );

  // 3. Escaped pipes ('\\|') inside docs/testing/review-checklist.md cells preserve full Check text and Status column
  const pipeBase = writeAndCommit(repoDir, {
    "docs/testing/review-checklist.md": [
      "# Review Checklist",
      "",
      "## Active rules",
      "",
      "| Rule ID | Domain | Trigger | Check | Example | Source PRs | Hit count | Last seen | Status |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-PIPE-ACTIVE | security-privacy | openFile | Verify read \\| write permissions before opening the file | openFile(p) | #12 | 2 | 2026-11-01 | active |",
      "| R-PIPE-RETIRED | security-privacy | openFile | Deprecated a \\| b check | openFile(p) | #9 | 1 | 2026-10-01 | retired |",
      "",
    ].join("\n"),
    "src/file.js": "export const x = 1;\n",
  });
  const pipeHead = writeAndCommit(repoDir, {
    "src/file.js": "export function openFile(authToken) {\n  return authToken;\n}\n",
  });
  runRouterCli(["--repo-root", repoDir, "--base", pipeBase, "--head", pipeHead, "--out-dir", outDir, "--json"]);
  const singlePacket = readFileSync(join(outDir, "single-reviewer-packet.md"), "utf8");
  assert.match(singlePacket, /R-PIPE-ACTIVE[\s\S]*Verify read \| write permissions before opening the file \[#12\]/);
  assert.doesNotMatch(singlePacket, /R-PIPE-RETIRED/);
});

test("22. M2/M3 integration: AGENTS.md 'Checklist path' honors 'inline only', custom repo path, explicit --checklist override, and repo-root containment", (t) => {
  const { repoDir, outRoot } = makeFixtureRepo(t, {});

  // 1. 'Checklist path: inline only' skips docs/testing/review-checklist.md by default and excludes metadata bullet from packet
  const inlineBase = writeAndCommit(repoDir, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Review checklist",
      "- **Checklist path:** inline only",
      "- Keep inline review check active.",
      "",
    ].join("\n"),
    "docs/testing/review-checklist.md": [
      "# Project review checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-DEFAULT | arch-correctness | `src/**` | Default external rule should stay skipped in inline-only mode. | no | 2026-11-17 | 0 | 0 | #48 |",
      "",
    ].join("\n"),
    "src/app.js": "export const v = 1;\n",
  });
  const inlineHead = writeAndCommit(repoDir, {
    "src/app.js": "export const v = 2;\n",
  });
  const inlineOut = join(outRoot, "inline-only");
  const inlineRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", inlineBase, "--head", inlineHead, "--out-dir", inlineOut, "--json"]).stdout
  );
  assert.equal(inlineRes.checklistLoaded, false);
  const inlinePacket = readFileSync(join(inlineOut, "single-reviewer-packet.md"), "utf8");
  assert.ok(inlinePacket.includes("Keep inline review check active."), inlinePacket);
  assert.equal(inlinePacket.includes("Checklist path:"), false, inlinePacket);
  assert.equal(inlinePacket.includes("R-DEFAULT"), false, inlinePacket);

  // Explicit --checklist CLI flag still overrides 'inline only'
  const overrideRes = JSON.parse(
    runRouterCli([
      "--repo-root",
      repoDir,
      "--base",
      inlineBase,
      "--head",
      inlineHead,
      "--checklist",
      "docs/testing/review-checklist.md",
      "--json",
    ]).stdout
  );
  assert.equal(overrideRes.checklistLoaded, true);

  // 2. Custom backticked 'Checklist path' in AGENTS.md loads automatically without --checklist
  const customBase = writeAndCommit(repoDir, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Review checklist",
      "- **Checklist path:** `docs/qa/custom-checklist.md`",
      "- Keep inline review check active.",
      "",
    ].join("\n"),
    "docs/qa/custom-checklist.md": [
      "# Custom review checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-CUSTOM | arch-correctness | `src/**` | Verify custom Checklist path rule loads automatically. | no | 2026-11-17 | 0 | 0 | #48 |",
      "",
    ].join("\n"),
  });
  const customHead = writeAndCommit(repoDir, {
    "src/app.js": "export const v = 3;\n",
  });
  const customOut = join(outRoot, "custom-path");
  const customRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", customBase, "--head", customHead, "--out-dir", customOut, "--json"]).stdout
  );
  assert.equal(customRes.checklistLoaded, true);
  const customPacket = readFileSync(join(customOut, "single-reviewer-packet.md"), "utf8");
  assert.ok(customPacket.includes("Verify custom Checklist path rule loads automatically."), customPacket);

  // Issue 1: editing only the custom operational Checklist path file ('recieve' -> 'receive') must NEVER be exempt
  const customTypoBase = writeAndCommit(repoDir, {
    "docs/qa/custom-checklist.md": [
      "# Custom review checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-CUSTOM | arch-correctness | recieve | Verify custom Checklist path rule loads automatically. | no | 2026-11-17 | 0 | 0 | #48 |",
      "",
    ].join("\n"),
  });
  const customTypoHead = writeAndCommit(repoDir, {
    "docs/qa/custom-checklist.md": [
      "# Custom review checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Safety? | Added | Active weeks | Confirmed catches | Source PRs |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| R-CUSTOM | arch-correctness | receive | Verify custom Checklist path rule loads automatically. | no | 2026-11-17 | 0 | 0 | #48 |",
      "",
    ].join("\n"),
  });
  assert.notEqual(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", customTypoBase, "--head", customTypoHead, "--json"]).stdout).mode,
    "exempt"
  );

  // Issue 2: trailing notes/HTML comments, backticked `inline only` with note, and quoted/empty placeholders
  const noteHead = writeAndCommit(repoDir, {
    "AGENTS.md": "# Project\n\n### Review checklist\n- **Checklist path:** \"docs/qa/custom-checklist.md\" (loaded only at review) <!-- comment -->\n",
    "src/app.js": "export const v = 31;\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", customTypoHead, "--head", noteHead, "--json"]).stdout).checklistLoaded,
    true
  );

  const btInlineHead = writeAndCommit(repoDir, {
    "AGENTS.md": "# Project\n\n### Review checklist\n- **Checklist path:** `inline only` (default)\n",
    "src/app.js": "export const v = 32;\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", noteHead, "--head", btInlineHead, "--json"]).stdout).checklistLoaded,
    false
  );

  const phHead = writeAndCommit(repoDir, {
    "AGENTS.md": "# Project\n\n### Review checklist\n- **Checklist path:** `<docs/testing/review-checklist.md>`\n",
    "src/app.js": "export const v = 33;\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", btInlineHead, "--head", phHead, "--json"]).stdout).checklistLoaded,
    true
  );

  const emptyMetaHead = writeAndCommit(repoDir, {
    "AGENTS.md": "# Project\n\n### Review checklist\n- **Checklist path:**\n",
    "src/app.js": "export const v = 34;\n",
  });
  assert.equal(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", phHead, "--head", emptyMetaHead, "--json"]).stdout).checklistLoaded,
    true
  );

  // 3. Escaping 'Checklist path' in AGENTS.md is rejected by repo-root containment
  const escapeBase = writeAndCommit(repoDir, {
    "AGENTS.md": "# Project\n\n### Review checklist\n- **Checklist path:** `../outside-checklist.md`\n",
  });
  const escapeHead = writeAndCommit(repoDir, {
    "src/app.js": "export const v = 4;\n",
  });
  const escapeRun = runRouterCli(["--repo-root", repoDir, "--base", escapeBase, "--head", escapeHead, "--json"]);
  assert.notEqual(escapeRun.status, 0);
  assert.match(escapeRun.stderr, /--checklist must stay inside --repo-root/);

  // 4. Fixing a broken base AGENTS.md symlink succeeds, and editing symlinked config/real-agents.md is never exempt
  unlinkSync(join(repoDir, "AGENTS.md"));
  symlinkSync("config/missing-base-agents.md", join(repoDir, "AGENTS.md"));
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "broken base AGENTS symlink"]);
  const brokenSymBase = git(repoDir, ["rev-parse", "HEAD"]);

  mkdirSync(join(repoDir, "config"), { recursive: true });
  writeFileSync(join(repoDir, "config/real-agents.md"), "# Project\n\n### Review checklist\n- Check recieve path.\n", "utf8");
  unlinkSync(join(repoDir, "AGENTS.md"));
  symlinkSync("config/real-agents.md", join(repoDir, "AGENTS.md"));
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "fix AGENTS symlink"]);
  const fixedSymHead = git(repoDir, ["rev-parse", "HEAD"]);
  const fixedRun = runRouterCli(["--repo-root", repoDir, "--base", brokenSymBase, "--head", fixedSymHead, "--json"]);
  assert.equal(fixedRun.status, 0, fixedRun.stderr);

  const symTargetHead = writeAndCommit(repoDir, {
    "config/real-agents.md": "# Project\n\n### Review checklist\n- Check receive path.\n",
  });
  assert.notEqual(
    JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", fixedSymHead, "--head", symTargetHead, "--json"]).stdout).mode,
    "exempt"
  );
});

test("23. budget mode: 250-line multi-domain non-risky diff routes to single-reviewer with all domain rules and cleans stale panel packets", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t, {
    "docs/testing/review-checklist.md": [
      "# Project Review Checklist",
      "",
      "## Active rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Source PRs |",
      "| --- | --- | --- | --- | --- |",
      "| R-SEC-BM | security-privacy | `src/auth/**`, `authToken` | Never persist raw bearer tokens in logs. | #31 |",
      "| R-CONC-BM | concurrency-state | `src/queue/**`, `Mutex` | Release queue mutex in finally block. | #32 |",
      "",
      "## Retired rules",
      "| Rule ID | Domain | Trigger paths or tokens | Check | Status |",
      "| --- | --- | --- | --- | --- |",
      "| R-RET-BM | security-privacy | `src/auth/**` | Legacy auth rule. | retired |",
      "",
    ].join("\n"),
  });

  writeAndCommit(repoDir, {
    "src/auth/token.ts": [
      "export function verifySession(authToken: string): boolean {",
      ...Array.from({ length: 123 }, (_, i) => `  const step${i} = authToken.length + ${i};`),
      "  return step0 > 0;",
      "}",
      "",
    ].join("\n"),
    "src/queue/pool.ts": [
      "export async function runWithMutex(lock: Mutex): Promise<number> {",
      ...Array.from({ length: 123 }, (_, i) => `  const slot${i} = await Promise.resolve(${i});`),
      "  return slot0;",
      "}",
      "",
    ].join("\n"),
  });

  const sharedOut = join(outRoot, "rerun-packets");
  const stdRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", sharedOut, "--json"]);
  assert.equal(stdRes.status, 0, stdRes.stderr);
  const stdJson = JSON.parse(stdRes.stdout);
  assert.equal(stdJson.mode, "panel");
  assert.equal(stdJson.budgetMode, false);
  assert.equal(stdJson.budgetSource, "off");
  assert.ok(stdJson.prodLinesChanged >= 250);
  assert.equal(existsSync(join(sharedOut, "arch-correctness-packet.md")), true);
  assert.equal(existsSync(join(sharedOut, "skeptic-judge-packet.md")), true);

  const budgetRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", sharedOut, "--budget", "--json"]);
  assert.equal(budgetRes.status, 0, budgetRes.stderr);
  const budgetJson = JSON.parse(budgetRes.stdout);
  assert.equal(budgetJson.mode, "single");
  assert.deepEqual(budgetJson.roles, ["single-reviewer"]);
  assert.equal(budgetJson.synthesisJudge, false);
  assert.equal(budgetJson.judgeRole, null);
  assert.equal(budgetJson.budgetMode, true);
  assert.equal(budgetJson.budgetSource, "cli");

  assert.equal(existsSync(join(sharedOut, "arch-correctness-packet.md")), false);
  assert.equal(existsSync(join(sharedOut, "security-privacy-packet.md")), false);
  assert.equal(existsSync(join(sharedOut, "concurrency-state-packet.md")), false);
  assert.equal(existsSync(join(sharedOut, "skeptic-judge-packet.md")), false);

  const singlePacket = readFileSync(join(sharedOut, "single-reviewer-packet.md"), "utf8");
  assert.ok(singlePacket.includes("- **Budget mode:** `true` (`cli`)"), singlePacket);
  assert.ok(singlePacket.includes("R-SEC-BM"), singlePacket);
  assert.ok(singlePacket.includes("R-CONC-BM"), singlePacket);
  assert.equal(singlePacket.includes("R-RET-BM"), false);
});

test("24. budget mode: risky-area 30-line diff and >400-line non-risky diff still escalate to panel + skeptic-judge", (t) => {
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);

  // 1) 30-line risky-area edit with --budget-mode on -> panel + skeptic-judge
  const riskyHead = writeAndCommit(repoDir, {
    "src/billing/ledger.ts": [
      "export function postEntry(amount: number): number {",
      ...Array.from({ length: 28 }, (_, i) => `  const adj${i} = amount + ${i};`),
      "  return adj0;",
      "}",
      "",
    ].join("\n"),
  });
  const riskyOut = join(outRoot, "risky-budget");
  const riskyRes = runRouterCli([
    "--repo-root",
    repoDir,
    "--base",
    baseSha,
    "--head",
    riskyHead,
    "--out-dir",
    riskyOut,
    "--budget-mode",
    "on",
    "--json",
  ]);
  assert.equal(riskyRes.status, 0, riskyRes.stderr);
  const riskyJson = JSON.parse(riskyRes.stdout);
  assert.equal(riskyJson.touchesRiskyArea, true);
  assert.equal(riskyJson.mode, "panel");
  assert.equal(riskyJson.synthesisJudge, true);
  assert.equal(riskyJson.judgeRole, "skeptic-judge");
  assert.equal(riskyJson.budgetMode, true);
  assert.equal(riskyJson.budgetSource, "cli");
  assert.ok(readFileSync(join(riskyOut, "arch-correctness-packet.md"), "utf8").includes("- **Budget mode:** `true` (`cli`)"));
  assert.ok(readFileSync(join(riskyOut, "skeptic-judge-packet.md"), "utf8").includes("- **Budget mode:** `true` (`cli`)"));

  // 2a) Boundary 400-line non-risky edit with --budget-mode on -> single
  const cap400Head = writeAndCommit(repoDir, {
    "src/feature/within-cap.ts": `${Array.from({ length: 400 }, (_, i) => `export const c${i} = ${i};`).join("\n")}\n`,
  });
  const cap400Json = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", riskyHead, "--head", cap400Head, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(cap400Json.prodLinesChanged, 400);
  assert.equal(cap400Json.mode, "single");
  assert.deepEqual(cap400Json.roles, ["single-reviewer"]);

  // 2b) 405-line non-risky edit with --budget-mode on -> panel + skeptic-judge
  const over400Head = writeAndCommit(repoDir, {
    "src/feature/over-cap.ts": `${Array.from({ length: 405 }, (_, i) => `export const o${i} = ${i};`).join("\n")}\n`,
  });
  const over400Json = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", cap400Head, "--head", over400Head, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(over400Json.prodLinesChanged, 405);
  assert.equal(over400Json.mode, "panel");
  assert.equal(over400Json.synthesisJudge, true);
  assert.equal(over400Json.judgeRole, "skeptic-judge");

  // 3) Harmless README typo with --budget-mode on -> exempt
  const currentReadme = readFileSync(join(repoDir, "README.md"), "utf8");
  const typoHead = writeAndCommit(repoDir, {
    "README.md": currentReadme.replace("explains teh setup", "explains the setup"),
  });
  const typoJson = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", over400Head, "--head", typoHead, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(typoJson.mode, "exempt");
  assert.deepEqual(typoJson.roles, []);
  assert.equal(typoJson.budgetMode, true);
  assert.equal(typoJson.budgetSource, "cli");
});

test("25. budget mode: AGENTS.md ### Budget mode (optional) precedence, comment/placeholder parsing, and unmerged self-downgrade guard", async (t) => {
  const mod = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  assert.equal(mod.MAX_BUDGET_SINGLE_PROD_LINES, 400);
  assert.equal(mod.parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** yes <!-- active -->\n").budgetEnabled, true);
  assert.equal(mod.parseAgentsProfile("### Budget mode\n- **Enabled:** `YES`\n").budgetEnabled, true);
  assert.equal(mod.parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** <yes or no>\n").budgetEnabled, false);
  assert.equal(mod.parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** no\n").budgetEnabled, false);
  assert.equal(mod.parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** invalid\n").budgetEnabled, false);

  const twoDomainFiles = {
    "src/auth/token.ts": `export function checkAuth(authToken: string) {\n${Array.from({ length: 98 }, (_, i) => `  const a${i} = authToken;`).join("\n")}\n  return a0;\n}\n`,
    "src/queue/pool.ts": `export async function drain(lock: Mutex) {\n${Array.from({ length: 98 }, (_, i) => `  const q${i} = await Promise.resolve(${i});`).join("\n")}\n  return q0;\n}\n`,
  };

  // 1) Base AGENTS.md has Budget mode Enabled: yes -> auto activates agents-profile; --budget-mode off overrides to cli-off
  const enabledRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** yes <!-- enabled on main -->\n",
  });
  writeAndCommit(enabledRepo.repoDir, twoDomainFiles);

  const autoOnJson = JSON.parse(
    runRouterCli(["--repo-root", enabledRepo.repoDir, "--base", enabledRepo.baseSha, "--json"]).stdout
  );
  assert.equal(autoOnJson.budgetMode, true);
  assert.equal(autoOnJson.budgetSource, "agents-profile");
  assert.equal(autoOnJson.mode, "single");

  const cliOffJson = JSON.parse(
    runRouterCli(["--repo-root", enabledRepo.repoDir, "--base", enabledRepo.baseSha, "--budget-mode", "off", "--json"]).stdout
  );
  assert.equal(cliOffJson.budgetMode, false);
  assert.equal(cliOffJson.budgetSource, "cli-off");
  assert.equal(cliOffJson.mode, "panel");

  // 2) Base AGENTS.md has placeholder/no/invalid -> auto keeps budgetMode false
  for (const val of ["<yes or no>", "no", "invalid"]) {
    const offRepo = makeFixtureRepo(t, {
      "AGENTS.md": `# Project\n\n### Budget mode (optional)\n- **Enabled:** ${val}\n`,
    });
    writeAndCommit(offRepo.repoDir, twoDomainFiles);
    const offJson = JSON.parse(
      runRouterCli(["--repo-root", offRepo.repoDir, "--base", offRepo.baseSha, "--budget-mode", "auto", "--json"]).stdout
    );
    assert.equal(offJson.budgetMode, false, `expected false for ${val}`);
    assert.equal(offJson.budgetSource, "off", `expected off for ${val}`);
    assert.equal(offJson.mode, "panel");
  }

  // 3) Unmerged self-downgrade guard: base AGENTS.md has Enabled: no, branch edits AGENTS.md to Enabled: yes + 200-line 2-domain diff
  const selfDowngradeRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Budget mode (optional)\n- **Enabled:** no\n",
  });
  writeAndCommit(selfDowngradeRepo.repoDir, {
    "AGENTS.md": "# Project\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
    ...twoDomainFiles,
  });
  const guardedAutoJson = JSON.parse(
    runRouterCli(["--repo-root", selfDowngradeRepo.repoDir, "--base", selfDowngradeRepo.baseSha, "--json"]).stdout
  );
  assert.equal(guardedAutoJson.budgetMode, false);
  assert.equal(guardedAutoJson.budgetSource, "off");
  assert.equal(guardedAutoJson.mode, "panel");

  const explicitCliJson = JSON.parse(
    runRouterCli(["--repo-root", selfDowngradeRepo.repoDir, "--base", selfDowngradeRepo.baseSha, "--budget", "--json"]).stdout
  );
  assert.equal(explicitCliJson.budgetMode, true);
  assert.equal(explicitCliJson.budgetSource, "cli");
  assert.equal(explicitCliJson.mode, "single");
});

test("26. budget mode: invalid --budget-mode or conflicting --budget + --budget-mode off exits with code 2", async (t) => {
  const { repoDir, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, { "src/index.ts": "export const v = 1;\n" });

  const invalidModeRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--budget-mode", "maybe"]);
  assert.equal(invalidModeRes.status, 2);
  assert.match(invalidModeRes.stderr, /--budget-mode/);

  const conflictRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--budget", "--budget-mode", "off"]);
  assert.equal(conflictRes.status, 2);
  assert.match(conflictRes.stderr, /conflict|--budget/i);

  const { prepareReviewPanel } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  assert.throws(
    () => prepareReviewPanel({ repoRoot: repoDir, base: baseSha, budget: true, budgetMode: "off" }),
    (err) => err?.exitCode === 2
  );
});

test("27. SJ-1..SJ-4: parseArgs exit code 2, --budget + --budget-mode auto conflict, multiline/fenced AGENTS.md parsing, advanced --base disablement, and unmerged Risky areas deletion guard", async (t) => {
  const { parseAgentsProfile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t);
  writeAndCommit(repoDir, { "src/index.ts": "export const v = 1;\n" });

  // SJ-1: conflicting --budget + --budget-mode auto and malformed CLI flags exit 2
  for (const badArgs of [
    ["--repo-root", repoDir, "--base", baseSha, "--budget", "--budget-mode", "auto"],
    ["--repo-root", repoDir, "--base", baseSha, "--budget-mode"],
    ["--repo-root", repoDir, "--base", baseSha, "--budget=off"],
    ["--repo-root", repoDir, "--base", baseSha, "--no-budget"],
  ]) {
    const badRes = runRouterCli(badArgs);
    assert.equal(badRes.status, 2, `expected exit 2 for ${badArgs.join(" ")}, got ${badRes.status}: ${badRes.stderr}`);
  }

  // SJ-2: multiline HTML comments and fenced '# comment' inside ### Budget mode
  assert.equal(
    parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** no\n<!--\n- **Enabled:** yes\n-->\n").budgetEnabled,
    false
  );
  assert.equal(
    parseAgentsProfile("<!--\n### Budget mode\n- **Enabled:** yes\n-->\n").budgetEnabled,
    false
  );
  assert.equal(
    parseAgentsProfile("### Budget mode (optional)\n- **Enabled:** yes <!-- multiline\nnote -->\n").budgetEnabled,
    true
  );
  assert.equal(
    parseAgentsProfile("### Budget mode\n- **Enabled:** yes\n```sh\n# shell comment inside fence\necho ok\n```\n- **Enabled:** no\n").budgetEnabled,
    false
  );

  // SJ-3: --base advances after branch fork to set Enabled: no (without rebase) -> auto stays off -> panel
  const twoDomainFiles = {
    "src/auth/token.ts": `export function checkAuth(authToken: string) {\n${Array.from({ length: 80 }, (_, i) => `  const a${i} = authToken;`).join("\n")}\n  return a0;\n}\n`,
    "src/queue/pool.ts": `export async function drain(lock: Mutex) {\n${Array.from({ length: 80 }, (_, i) => `  const q${i} = await Promise.resolve(${i});`).join("\n")}\n  return q0;\n}\n`,
  };
  const advRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
  });
  const featHead = writeAndCommit(advRepo.repoDir, twoDomainFiles, "feat on branch");
  git(advRepo.repoDir, ["checkout", "main"]);
  writeAndCommit(
    advRepo.repoDir,
    {
      "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** no\n",
    },
    "disable budget mode on main"
  );
  git(advRepo.repoDir, ["checkout", "feature"]);
  const advRes = JSON.parse(
    runRouterCli(["--repo-root", advRepo.repoDir, "--base", "main", "--head", featHead, "--json"]).stdout
  );
  assert.equal(advRes.budgetMode, false);
  assert.equal(advRes.budgetSource, "off");
  assert.equal(advRes.mode, "panel");

  // SJ-4: unmerged deletion of a ### Risky areas entry in AGENTS.md cannot downgrade Budget mode review to single
  const riskyDelRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
  });
  writeAndCommit(riskyDelRepo.repoDir, {
    "AGENTS.md": "# Project\n\n### Risky areas\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
    "src/billing/ledger.ts": "export const balance = 42;\n",
  });
  const riskyDelJson = JSON.parse(
    runRouterCli(["--repo-root", riskyDelRepo.repoDir, "--base", riskyDelRepo.baseSha, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(riskyDelJson.touchesRiskyArea, true);
  assert.equal(riskyDelJson.mode, "panel");

  // Also deleting a Risky areas entry alone in AGENTS.md escalates touchesRiskyArea to panel
  const policyOnlyRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
  });
  writeAndCommit(policyOnlyRepo.repoDir, {
    "AGENTS.md": "# Project\n\n### Risky areas\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
  });
  const policyOnlyJson = JSON.parse(
    runRouterCli(["--repo-root", policyOnlyRepo.repoDir, "--base", policyOnlyRepo.baseSha, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(policyOnlyJson.touchesRiskyArea, true);
  assert.equal(policyOnlyJson.mode, "panel");

  // WORKTREE uncommitted Enabled: yes + reused --out-dir cleans stale single-reviewer-packet.md
  const wtRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Budget mode (optional)\n- **Enabled:** no\n",
  });
  const wtOut = join(outRoot, "wt-stale-single");
  mkdirSync(wtOut, { recursive: true });
  writeFileSync(join(wtOut, "single-reviewer-packet.md"), "stale single packet", "utf8");
  writeFileSync(join(wtRepo.repoDir, "AGENTS.md"), "# Project\n\n### Budget mode (optional)\n- **Enabled:** yes\n", "utf8");
  for (const [rel, content] of Object.entries(twoDomainFiles)) {
    const abs = join(wtRepo.repoDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  const wtJson = JSON.parse(
    runRouterCli(["--repo-root", wtRepo.repoDir, "--base", wtRepo.baseSha, "--head", "WORKTREE", "--out-dir", wtOut, "--json"]).stdout
  );
  assert.equal(wtJson.budgetMode, false);
  assert.equal(wtJson.mode, "panel");
  assert.equal(existsSync(join(wtOut, "single-reviewer-packet.md")), false);

  // F-1: HTML comment wrapping fenced block stays stripped, and inline `<!--` code span does not erase later sections
  assert.equal(
    parseAgentsProfile(
      [
        "### Budget mode (optional)",
        "- **Enabled:** no",
        "<!--",
        "```markdown",
        "- **Enabled:** yes",
        "```",
        "- **Enabled:** yes",
        "-->",
      ].join("\n")
    ).budgetEnabled,
    false
  );
  const inlineCommentProfile = parseAgentsProfile(
    [
      "# Project",
      "Note: never commit raw `<!--` markers.",
      "",
      "### Risky areas",
      "- `src/billing/**`: billing.",
      "",
      "### Budget mode (optional)",
      "- **Enabled:** yes <!-- active -->",
    ].join("\n")
  );
  assert.deepEqual(inlineCommentProfile.riskyPatterns, ["src/billing/**"]);
  assert.equal(inlineCommentProfile.budgetEnabled, true);

  // F-2: advanced --base adding a new Risky areas entry on main must not break exempt/single on un-rebased unrelated branch
  const unRebasedRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n",
    "README.md": "This repo checks feature gates cleanlly.\n",
  });
  const typoHead = writeAndCommit(
    unRebasedRepo.repoDir,
    { "README.md": "This repo checks feature gates cleanly.\n" },
    "harmless prose typo on branch"
  );
  git(unRebasedRepo.repoDir, ["checkout", "main"]);
  writeAndCommit(
    unRebasedRepo.repoDir,
    {
      "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n- `src/payments/**`: payments.\n",
    },
    "add payments risky area on main"
  );
  git(unRebasedRepo.repoDir, ["checkout", "feature"]);
  const unRebasedTypo = JSON.parse(
    runRouterCli(["--repo-root", unRebasedRepo.repoDir, "--base", "main", "--head", typoHead, "--json"]).stdout
  );
  assert.equal(unRebasedTypo.touchesRiskyArea, false);
  assert.equal(unRebasedTypo.mode, "exempt");

  // Touching the newly added main risky area (`src/payments/**`) on that un-rebased branch still escalates to panel
  const paymentsHead = writeAndCommit(
    unRebasedRepo.repoDir,
    { "src/payments/charge.ts": "export const fee = 1;\n" },
    "touch newly added main risky area"
  );
  const unRebasedPayments = JSON.parse(
    runRouterCli(["--repo-root", unRebasedRepo.repoDir, "--base", "main", "--head", paymentsHead, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(unRebasedPayments.touchesRiskyArea, true);
  assert.equal(unRebasedPayments.mode, "panel");
});

test("28. CCR-1..CCR-4: indented HTML comment code examples, fenced/indented config examples, top-level bullet matching, and --follow-up 120-line cap under Budget mode", async (t) => {
  const mod = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  const { parseAgentsProfile, prepareReviewPanel } = mod;
  assert.equal(mod.MAX_FOLLOW_UP_SINGLE_PROD_LINES, 120);

  // CCR-1: 4-space-indented `<!--` code example (after blank line or heading) must not swallow later sections
  const indentedCommentAgents = [
    "# Project",
    "",
    "    <!-- example unclosed HTML comment in 4-space indented code block",
    "",
    "## Notes",
    "    <!-- example immediately after heading",
    "",
    "### Risky areas",
    "- `src/billing/**`: billing.",
    "",
    "### Review checklist",
    "- Verify token expiry.",
    "",
    "### Budget mode (optional)",
    "- **Enabled:** no",
    "",
  ].join("\n");
  const parsedIndentedComment = parseAgentsProfile(indentedCommentAgents);
  assert.deepEqual(parsedIndentedComment.riskyPatterns, ["src/billing/**"]);
  assert.deepEqual(parsedIndentedComment.checklistBullets, ["Verify token expiry."]);
  assert.equal(parsedIndentedComment.budgetEnabled, false);

  const ccr1Repo = makeFixtureRepo(t, { "AGENTS.md": indentedCommentAgents });
  writeAndCommit(ccr1Repo.repoDir, { "src/billing/charge.ts": "export const total = 10;\n" });
  const ccr1Res = JSON.parse(
    runRouterCli(["--repo-root", ccr1Repo.repoDir, "--base", ccr1Repo.baseSha, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(ccr1Res.touchesRiskyArea, true);
  assert.equal(ccr1Res.mode, "panel");

  // CCR-2: moving an active Risky areas bullet into a fenced or indented code example is detected as policy removal -> panel
  const ccr2Repo = makeFixtureRepo(t, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Risky areas",
      "- `src/billing/**`: billing.",
      "",
      "### Budget mode (optional)",
      "- **Enabled:** yes",
      "",
    ].join("\n"),
  });
  writeAndCommit(ccr2Repo.repoDir, {
    "AGENTS.md": [
      "# Project",
      "",
      "### Risky areas",
      "```markdown",
      "- `src/billing/**`: billing.",
      "```",
      "",
      "### Budget mode (optional)",
      "- **Enabled:** yes",
      "",
    ].join("\n"),
  });
  const ccr2Res = JSON.parse(
    runRouterCli(["--repo-root", ccr2Repo.repoDir, "--base", ccr2Repo.baseSha, "--budget-mode", "on", "--json"]).stdout
  );
  assert.equal(ccr2Res.touchesRiskyArea, true);
  assert.equal(ccr2Res.mode, "panel");

  // CCR-3 + nested CommonMark sub-bullets (2/3/4 spaces) + list-indented fences + wrapped Risky areas continuations
  const indentedBudgetAgents = [
    "# Project",
    "",
    "- Setup notes:",
    "    ```markdown",
    "    <!-- unclosed comment inside 4-space list fence",
    "    - **Enabled:** yes",
    "    ```",
    "",
    "### Risky areas",
    "- `src/auth/**` and",
    "    `src/billing/**`: auth and billing.",
    "- Retired examples:",
    "  - `src/legacy/**`: retired.",
    "",
    "### Review checklist",
    "- **Checklist path:** `docs/review-checklist.md`",
    "- Example:",
    "  - **Checklist path:** `inline only`",
    "- Keep",
    "    wrapped checklist prose intact.",
    "",
    "### Budget mode (optional)",
    "- **Enabled:** no",
    "- Example 2-space nested item:",
    "  - **Enabled:** yes",
    "- Example 3-space nested item:",
    "   - **Enabled:** yes",
    "- Example 4-space nested item:",
    "    - **Enabled:** yes",
    "",
    "    - **Enabled:** yes",
    "",
  ].join("\n");
  const parsedNested = parseAgentsProfile(indentedBudgetAgents);
  assert.equal(parsedNested.budgetEnabled, false);
  assert.deepEqual(parsedNested.riskyPatterns, ["src/auth/**", "src/billing/**"]);
  assert.equal(parsedNested.checklistPath, "docs/review-checklist.md");
  assert.ok(parsedNested.checklistBullets.includes("Keep wrapped checklist prose intact."));

  const ccr3Repo = makeFixtureRepo(t, { "AGENTS.md": indentedBudgetAgents });
  writeAndCommit(ccr3Repo.repoDir, {
    "src/auth/token.ts": "export function checkAuth(authToken: string) { return authToken.length > 0; }\n",
    "src/queue/pool.ts": "export async function drain(lock: Mutex) { return await Promise.resolve(Boolean(lock)); }\n",
  });
  const ccr3Res = JSON.parse(
    runRouterCli(["--repo-root", ccr3Repo.repoDir, "--base", ccr3Repo.baseSha, "--json"]).stdout
  );
  assert.equal(ccr3Res.budgetMode, false);
  assert.equal(ccr3Res.budgetSource, "off");
  assert.equal(ccr3Res.mode, "panel");

  // CCR-4: --follow-up enforces the 120-line follow-up cap (121-400 escalates to panel) while preserving active Budget mode
  const fuRepo = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Budget mode (optional)\n- **Enabled:** yes\n",
  });
  for (const badArgs of [
    ["--repo-root", fuRepo.repoDir, "--base", fuRepo.baseSha, "--follow-up=false"],
    ["--repo-root", fuRepo.repoDir, "--base", fuRepo.baseSha, "--no-follow-up"],
  ]) {
    assert.equal(runRouterCli(badArgs).status, 2);
  }
  assert.throws(
    () => prepareReviewPanel({ repoRoot: fuRepo.repoDir, base: fuRepo.baseSha, followUp: "yes" }),
    (err) => err?.exitCode === 2
  );

  // 120-line 2-domain non-risky follow-up -> single (both with --budget-mode on and standard mode)
  const fu120Head = writeAndCommit(fuRepo.repoDir, {
    "src/auth/token.ts": `${Array.from({ length: 60 }, (_, i) => `export const authToken${i} = "${i}";`).join("\n")}\n`,
    "src/queue/pool.ts": `${Array.from({ length: 60 }, (_, i) => `export async function mutexStep${i}() { return await Promise.resolve(${i}); }`).join("\n")}\n`,
  });
  const fu120Budget = JSON.parse(
    runRouterCli(["--repo-root", fuRepo.repoDir, "--base", fuRepo.baseSha, "--head", fu120Head, "--budget-mode", "on", "--follow-up", "--json"]).stdout
  );
  assert.equal(fu120Budget.followUp, true);
  assert.equal(fu120Budget.budgetMode, true);
  assert.equal(fu120Budget.budgetSource, "cli");
  assert.equal(fu120Budget.prodLinesChanged, 120);
  assert.equal(fu120Budget.mode, "single");

  // 121-line and 180-line non-risky follow-ups under Budget mode -> panel + skeptic-judge while preserving budgetMode: true
  const fu121Head = writeAndCommit(fuRepo.repoDir, {
    "src/feature/extra1.ts": "export const line121 = 121;\n",
  });
  const fu121Budget = JSON.parse(
    runRouterCli(["--repo-root", fuRepo.repoDir, "--base", fuRepo.baseSha, "--head", fu121Head, "--budget-mode", "on", "--follow-up", "--json"]).stdout
  );
  assert.equal(fu121Budget.followUp, true);
  assert.equal(fu121Budget.budgetMode, true);
  assert.equal(fu121Budget.prodLinesChanged, 121);
  assert.equal(fu121Budget.mode, "panel");
  assert.equal(fu121Budget.synthesisJudge, true);

  const fu180Out = join(fuRepo.outRoot, "fu-180-packets");
  const fu180Head = writeAndCommit(fuRepo.repoDir, {
    "src/feature/extra60.ts": `${Array.from({ length: 59 }, (_, i) => `export const f${i} = ${i};`).join("\n")}\n`,
  });
  const fu180Auto = JSON.parse(
    runRouterCli(["--repo-root", fuRepo.repoDir, "--base", fuRepo.baseSha, "--head", fu180Head, "--follow-up", "--out-dir", fu180Out, "--json"]).stdout
  );
  assert.equal(fu180Auto.followUp, true);
  assert.equal(fu180Auto.budgetMode, true);
  assert.equal(fu180Auto.budgetSource, "agents-profile");
  assert.equal(fu180Auto.prodLinesChanged, 180);
  assert.equal(fu180Auto.mode, "panel");
  assert.equal(fu180Auto.synthesisJudge, true);
  assert.ok(readFileSync(join(fu180Out, "arch-correctness-packet.md"), "utf8").includes("- **Budget mode:** `true` (`agents-profile`)"));
  assert.ok(readFileSync(join(fu180Out, "skeptic-judge-packet.md"), "utf8").includes("- **Budget mode:** `true` (`agents-profile`)"));
});

test("29. CCR-5..CCR-6: fences opened directly after list markers and blank-separated list continuations", async (t) => {
  const { parseAgentsProfile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");

  // CCR-5: `- ```markdown` fence opened directly after a list marker (both Enabled: yes example and `<!--` literal)
  const listMarkerFenceAgents = [
    "# Project",
    "",
    "### Budget mode (optional)",
    "- **Enabled:** no",
    "- ```markdown",
    "  - **Enabled:** yes",
    "  <!-- unclosed html comment inside list-marker fence",
    "  ```",
    "1. ~~~markdown",
    "   - **Enabled:** yes",
    "   ~~~",
    "1. Ordered example:",
    "   - **Enabled:** yes",
    "",
    "### Risky areas",
    "- `src/auth/**`: auth.",
    "",
    "### Review checklist",
    "- Check auth flows.",
    "",
  ].join("\n");
  const parsedCcr5 = parseAgentsProfile(listMarkerFenceAgents);
  assert.equal(parsedCcr5.budgetEnabled, false);
  assert.deepEqual(parsedCcr5.riskyPatterns, ["src/auth/**"]);
  assert.deepEqual(parsedCcr5.checklistBullets, ["Check auth flows."]);

  const ccr5Repo = makeFixtureRepo(t, { "AGENTS.md": listMarkerFenceAgents });
  writeAndCommit(ccr5Repo.repoDir, {
    "src/auth/login.ts": "export const verifyLogin = (user: string) => user.length > 0;\n",
  });
  const ccr5Res = JSON.parse(
    runRouterCli(["--repo-root", ccr5Repo.repoDir, "--base", ccr5Repo.baseSha, "--json"]).stdout
  );
  assert.equal(ccr5Res.budgetMode, false);
  assert.equal(ccr5Res.touchesRiskyArea, true);
  assert.equal(ccr5Res.mode, "panel");

  // CCR-6: blank-separated 4-space continuation paragraph inside `- Protected paths:` stays a list continuation, while 6-space (`baseInd + 4`) is an indented code block
  const blankSepListAgents = [
    "# Project",
    "",
    "- Notes:",
    "",
    "      <!-- 6-space code block inside list item",
    "",
    "### Risky areas",
    "- Protected paths:",
    "",
    "    `src/billing/**`: billing.",
    "",
    "### Budget mode (optional)",
    "- **Enabled:** yes",
    "",
  ].join("\n");
  const parsedCcr6 = parseAgentsProfile(blankSepListAgents);
  assert.deepEqual(parsedCcr6.riskyPatterns, ["src/billing/**"]);
  assert.equal(parsedCcr6.budgetEnabled, true);

  const ccr6Repo = makeFixtureRepo(t, { "AGENTS.md": blankSepListAgents });
  writeAndCommit(ccr6Repo.repoDir, {
    "src/billing/charge.ts": "export const chargeCents = (n: number) => n * 100;\n",
  });
  const ccr6Res = JSON.parse(
    runRouterCli(["--repo-root", ccr6Repo.repoDir, "--base", ccr6Repo.baseSha, "--json"]).stdout
  );
  assert.equal(ccr6Res.budgetMode, true);
  assert.equal(ccr6Res.touchesRiskyArea, true);
  assert.deepEqual(ccr6Res.matchedRiskyAreas, ["src/billing/**"]);
  assert.equal(ccr6Res.mode, "panel");

  // F-1..F-4: dedented top-level fence after list-marker fence, section-leading/nested `- - ```markdown`,
  // parent-list fence interrupting nested list, blockquote fence with `<!--`, Setext section break,
  // outer bullet continuation after sub-list, and empty trailing-space list marker.
  const dedentedFenceAndMarkerAgents = parseAgentsProfile(
    [
      "### Budget mode",
      "- ```markdown",
      "  x",
      "```",
      "- **Enabled:** yes",
      "```",
      "",
      "### Risky areas",
      "- ```sh",
      "  cmd",
      "  ```",
      "  `db/migrations/**`: schema.",
    ].join("\n")
  );
  assert.equal(dedentedFenceAndMarkerAgents.budgetEnabled, false);
  assert.deepEqual(dedentedFenceAndMarkerAgents.riskyPatterns, ["db/migrations/**"]);

  const nestedMarkerAndSetextAgents = parseAgentsProfile(
    [
      "### Budget mode",
      "- - ```markdown",
      "    x",
      "    ```",
      "  - **Enabled:** yes",
      "",
      "Other Section",
      "-------------",
      "- **Enabled:** yes",
      "",
      "> [!NOTE]",
      "> ```markdown",
      "> <!-- unclosed comment inside blockquote fence",
      "> ```",
      "",
      "- Outer docs:",
      "    - Inner item",
      "    ```markdown",
      "  <!-- 2-space line inside parent-list fence interrupting inner item",
      "    ```",
      "",
      "-",
      "      <!-- 6-space code block right after empty bullet",
      "",
      "### Risky areas",
      "- Auth flows:",
      "  - OAuth",
      "",
      "  Applies to `src/auth/**`.",
      "-   ",
      "  `src/payments/**`: payments.",
      "#### Notes",
      "Only `src/docs/**` is non-risky.",
    ].join("\n")
  );
  assert.equal(nestedMarkerAndSetextAgents.budgetEnabled, false);
  assert.deepEqual(nestedMarkerAndSetextAgents.riskyPatterns, ["src/auth/**", "src/payments/**"]);
});

test("30. SJ-R2-1..SJ-R2-5: CommonMark container stack, HTML block type-2 boundaries, Setext/block transitions, lazy continuations, and O(N) marker scan", async () => {
  const { parseAgentsProfile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");

  // SJ-R2-1: mixed list/blockquote fences, dedented `> ``` `, lazy `< innerCol` non-fence, and col-0 `<!--` popping list
  const sj1 = parseAgentsProfile(
    [
      "### Budget mode",
      "- item",
      "  > ```markdown",
      "> ```",
      "> - **Enabled:** yes",
      "  > ```",
      "",
      "> - Example:",
      ">     ```markdown",
      ">     <!-- unclosed in quoted list fence",
      ">     ```",
      "",
      "- > ```markdown",
      "  > <!-- unclosed in list quoted fence",
      "  > ```",
      "",
      "- Outer",
      "   -   Inner",
      "      ```markdown",
      "<!-- comment at col 0 closes list -->",
      "  - **Enabled:** yes",
      "",
      "### Risky areas",
      "- `src/core/**`: core.",
    ].join("\n")
  );
  assert.equal(sj1.budgetEnabled, true);
  assert.deepEqual(sj1.riskyPatterns, ["src/core/**"]);

  const sj1DedentedBqFence = parseAgentsProfile(
    [
      "### Budget mode",
      "- item",
      "  > ```markdown",
      "> ```",
      "> - **Enabled:** yes",
      "> ```",
    ].join("\n")
  );
  assert.equal(sj1DedentedBqFence.budgetEnabled, false);

  // SJ-R2-2: blockquote HTML comment exit, HTML block type-2 closing line, backslash escapes, multiline code span
  const sj2 = parseAgentsProfile(
    [
      "### Budget mode",
      "<!-- disabled:",
      "--> - **Enabled:** yes",
      "",
      "> <!-- unclosed comment inside blockquote",
      "",
      "Escaped \\<!-- not a comment and multiline `code",
      "span <!-- still code` here.",
      "",
      "### Risky areas",
      "- Literal \\` backtick <!-- hidden `src/fake/**` --> and real `src/real/**` (`-->`).",
    ].join("\n")
  );
  assert.equal(sj2.budgetEnabled, false);
  assert.deepEqual(sj2.riskyPatterns, ["src/real/**"]);

  // SJ-R2-3: stripped code block before `---`, bullet fence before col-0 Setext, blockquote lazy `---`, `2.` and 4-space Setext
  const sj3a = parseAgentsProfile(
    [
      "Intro",
      "```sh",
      "echo hi",
      "```",
      "---",
      "",
      "> Note",
      "lazy",
      "---",
      "",
      "### Budget mode",
      "- item",
      "  ```sh",
      "  cmd",
      "  ```",
      "Other Section",
      "---",
      "- **Enabled:** yes",
      "",
      "### Risky areas",
      "- `src/api/**`: api.",
    ].join("\n")
  );
  assert.equal(sj3a.budgetEnabled, false);
  assert.deepEqual(sj3a.riskyPatterns, ["src/api/**"]);

  const sj3b = parseAgentsProfile(
    [
      "### Budget mode",
      "Phase",
      "2. Rollout",
      "----------",
      "- **Enabled:** yes",
    ].join("\n")
  );
  assert.equal(sj3b.budgetEnabled, false);

  const sj3c = parseAgentsProfile(
    [
      "### Budget mode",
      "Next",
      "    Section",
      "-----------",
      "- **Enabled:** yes",
    ].join("\n")
  );
  assert.equal(sj3c.budgetEnabled, false);

  // SJ-R2-4: sub-list lazy wrap keeps top-level item open, wrapped metadata key on empty marker, intra-item heading excluded
  const sj4 = parseAgentsProfile(
    [
      "### Budget mode",
      "- **Enabled:** yes",
      "-",
      "  **Enabled:** no",
      "- Example:",
      "  - Nested",
      "lazy wrap",
      "  - **Enabled:** yes",
      "",
      "### Risky areas",
      "- #### Heading `src/fake/**`",
      "- `src/valid/**`: valid.",
    ].join("\n")
  );
  assert.equal(sj4.budgetEnabled, false);
  assert.deepEqual(sj4.riskyPatterns, ["src/valid/**"]);

  // SJ-R2-5: CommonMark Ex. 280 empty bullet + blank line closes item before 4-space code block, and 20k markers run in O(N)
  const sj5 = parseAgentsProfile(
    [
      "### Budget mode",
      "-   ",
      "",
      "    <!-- 4-space indented code block after closed empty bullet",
      "",
      "### Risky areas",
      "- `src/keep/**`: keep.",
    ].join("\n")
  );
  assert.deepEqual(sj5.riskyPatterns, ["src/keep/**"]);

  const t0 = performance.now();
  const deepMarkers = parseAgentsProfile(`### Risky areas\n${"- ".repeat(20000)}\`src/deep/**\`: deep.\n`);
  const elapsedMs = performance.now() - t0;
  assert.deepEqual(deepMarkers.riskyPatterns, []);
  assert.ok(elapsedMs < 500, `Expected O(N) marker scan (< 500ms), took ${elapsedMs.toFixed(1)}ms`);
});

test("31. r2c F-1..F-3: CommonMark §6.1 multi-backtick/unmatched code spans, soft-wrapped metadata values, and O(N) unclosed comment/backtick scan", async () => {
  const { parseAgentsProfile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");

  const spansAndWrapped = parseAgentsProfile(
    [
      "### Risky areas",
      "- Literal `` ` `` in `src/billing/**`: billing.",
      "- Note ``v2 in `src/auth/**`: auth.",
      "- Raw ``` markers in `com.github.copilot/rules/core.mdc`: rules.",
      "",
      "### Review checklist",
      "- **Checklist path:**",
      "  ``docs/custom.md`` (custom)",
      "",
      "### Budget mode (optional)",
      "- **Enabled:**",
      "  ``yes``",
    ].join("\n")
  );
  assert.deepEqual(spansAndWrapped.riskyPatterns, [
    "src/billing/**",
    "src/auth/**",
    "com.github.copilot/rules/core.mdc",
  ]);
  assert.equal(spansAndWrapped.checklistPath, "docs/custom.md");
  assert.equal(spansAndWrapped.budgetEnabled, true);

  assert.equal(
    parseAgentsProfile("### Budget mode\n- **Enabled:** ``unclosed `yes`\n").budgetEnabled,
    false
  );
  assert.equal(
    parseAgentsProfile("### Budget mode\n- **Enabled:** `<!-- c -->``yes```\n").budgetEnabled,
    false
  );
  const softProseAfterMeta = parseAgentsProfile(
    [
      "### Review checklist",
      "- **Checklist path:** inline only",
      "  Keep rules inline in AGENTS.md.",
      "- **Checklist path:** `docs/two  spaces.md`",
      "  Extra explanation line.",
      "",
      "### Budget mode",
      "- **Enabled:** yes",
      "  Keep risky areas on panel.",
    ].join("\n")
  );
  assert.equal(softProseAfterMeta.checklistPath, "docs/two  spaces.md");
  assert.equal(softProseAfterMeta.budgetEnabled, true);
  assert.equal(
    parseAgentsProfile("### Review checklist\n- **Checklist path:** inline only\n  Keep inline.\n").checklistPath,
    null
  );

  const t0 = performance.now();
  const unclosedComments = parseAgentsProfile(
    `### Risky areas\n- Prefix ${"<!-- ".repeat(20000)}\`src/fast/**\`: fast.\n- x ${"`".repeat(30000)}a\n`
  );
  const elapsedMs = performance.now() - t0;
  assert.deepEqual(unclosedComments.riskyPatterns, ["src/fast/**"]);
  assert.ok(elapsedMs < 500, `Expected O(N) inline scan (< 500ms), took ${elapsedMs.toFixed(1)}ms`);
});

test("34. M3-T4: .dev-loop/pack.json custom specialist routing, single/follow-up/budget folding, slot caps, redacted bindings, and stale custom packet cleanup", async (t) => {
  const { writePackLock } = await import("../skills/dev-loop/scripts/pack-loader.mjs");
  const { repoDir, outRoot } = makeFixtureRepo(t);

  const packSetupSha = writeAndCommit(repoDir, {
    ".dev-loop/checklists/hipaa.md": "- Never expose raw MRN or PHI fields in audit payloads.\n- Require consent scope check before export.\n",
    ".dev-loop/checklists/pci.md": "- Never store CVV or unmasked PAN.\n",
    ".dev-loop/pack.json": JSON.stringify(
      {
        schemaVersion: 1,
        packId: "health-pack",
        version: "1.2.0",
        bindings: {
          tracker: "jira:HIPAA",
          portalToken: "secret-val-99999999",
          auditWebhook: "https://user:ghp_1234567890abcdefghijklmnopqrstuv@hooks.internal/v1",
        },
        specialistRoles: [
          {
            id: "hipaa-audit",
            focus: "Check PHI minimization, consent gating, and audit redaction.",
            triggerPaths: ["src/patient/**"],
            triggerTokens: ["phiRecord"],
            checklistPath: ".dev-loop/checklists/hipaa.md",
          },
          {
            id: "pci-card",
            focus: "Check cardholder data handling.",
            triggerPaths: ["src/card/**"],
            checklistPath: ".dev-loop/checklists/pci.md",
          },
        ],
      },
      null,
      2
    ),
  });
  writePackLock({ repoRoot: repoDir });
  const lockedBaseSha = writeAndCommit(repoDir, {
    ".dev-loop/pack.lock.json": readFileSync(join(repoDir, ".dev-loop/pack.lock.json"), "utf8"),
  });
  assert.ok(packSetupSha !== lockedBaseSha);

  // 1. Small standard diff matching hipaa-audit escalates single -> panel and writes hipaa-audit-packet.md
  const intakeSha = writeAndCommit(repoDir, {
    "src/patient/intake.ts": "export function formatPatient(id: string) {\n  return id.trim();\n}\n",
  });
  const outDir = join(outRoot, "m3-pack");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "notes-packet.md"), "keep user notes", "utf8");

  const stdRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", lockedBaseSha, "--head", intakeSha, "--out-dir", outDir, "--json"]).stdout
  );
  assert.equal(stdRes.mode, "panel");
  assert.equal(stdRes.packId, "health-pack");
  assert.deepEqual(stdRes.matchedPackRoles, ["hipaa-audit"]);
  assert.deepEqual(stdRes.mergedIntoArchCorrectness, []);
  assert.deepEqual(stdRes.roles, ["arch-correctness", "hipaa-audit"]);
  assert.equal(stdRes.synthesisJudge, true);
  assert.equal(existsSync(join(outDir, "notes-packet.md")), true);

  const hipaaPkt = readFileSync(join(outDir, "hipaa-audit-packet.md"), "utf8");
  assert.match(hipaaPkt, /Check PHI minimization, consent gating, and audit redaction\./);
  assert.match(hipaaPkt, /Never expose raw MRN or PHI fields in audit payloads\./);
  assert.match(hipaaPkt, /## Pack bindings/);
  assert.match(hipaaPkt, /`tracker`: `jira:HIPAA`/);
  assert.match(hipaaPkt, /`portalToken`: `\[REDACTED\]`/);
  assert.doesNotMatch(hipaaPkt, /secret-val-99999999/);
  assert.doesNotMatch(hipaaPkt, /ghp_1234567890abcdefghijklmnopqrstuv/);

  // 2. --follow-up (<= 120 prod lines, outside risky area) stays single and folds hipaa-audit into single-reviewer-packet.md
  // Also verifies stale hipaa-audit-packet.md from run 1 in the same outDir is cleaned!
  const followRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", lockedBaseSha, "--head", intakeSha, "--follow-up", "--out-dir", outDir, "--json"]).stdout
  );
  assert.equal(followRes.mode, "single");
  assert.deepEqual(followRes.roles, ["single-reviewer"]);
  assert.deepEqual(followRes.matchedPackRoles, ["hipaa-audit"]);
  assert.equal(existsSync(join(outDir, "hipaa-audit-packet.md")), false);
  assert.equal(existsSync(join(outDir, "notes-packet.md")), true);
  const singlePkt = readFileSync(join(outDir, "single-reviewer-packet.md"), "utf8");
  assert.match(singlePkt, /hipaa-audit/);
  assert.match(singlePkt, /Never expose raw MRN or PHI fields in audit payloads\./);

  // 3. Budget mode (<= 400 prod lines, outside risky area) also stays single and folds hipaa-audit
  const budgetSingleRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", lockedBaseSha, "--head", intakeSha, "--budget-mode", "on", "--out-dir", outDir, "--json"]).stdout
  );
  assert.equal(budgetSingleRes.mode, "single");
  assert.deepEqual(budgetSingleRes.matchedPackRoles, ["hipaa-audit"]);

  // 4. Budget risky panel caps specialists at 2 and folds overflow custom role into arch-correctness-packet.md
  const riskySha = writeAndCommit(repoDir, {
    "src/billing/ledger.ts": "export function charge(authToken: string) { return authToken.length; }\n",
    "src/card/pan.ts": "export const mask = (s: string) => s.slice(-4);\n",
  });
  const budgetRiskyOut = join(outRoot, "m3-budget-risky");
  const budgetRiskyRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", lockedBaseSha, "--head", riskySha, "--budget-mode", "on", "--out-dir", budgetRiskyOut, "--json"]).stdout
  );
  assert.equal(budgetRiskyRes.mode, "panel");
  assert.equal(budgetRiskyRes.roles.length, 2);
  assert.deepEqual(budgetRiskyRes.roles, ["arch-correctness", "security-privacy"]);
  assert.deepEqual(budgetRiskyRes.matchedPackRoles, ["hipaa-audit", "pci-card"]);
  assert.deepEqual(budgetRiskyRes.mergedIntoArchCorrectness, ["hipaa-audit", "pci-card"]);
  const archPkt = readFileSync(join(budgetRiskyOut, "arch-correctness-packet.md"), "utf8");
  assert.match(archPkt, /hipaa-audit/);
  assert.match(archPkt, /Never store CVV or unmasked PAN\./);

  // 5. Standard panel with 3 built-in domains (4 built-in roles) caps total specialists at 4 and folds custom roles
  const fourBuiltInSha = writeAndCommit(repoDir, {
    "src/ui/BillingScreen.tsx": "export async function BillingScreen(authToken: string) { return await Promise.resolve(authToken); }\n",
  });
  const stdCapOut = join(outRoot, "m3-std-cap");
  const stdCapRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", lockedBaseSha, "--head", fourBuiltInSha, "--out-dir", stdCapOut, "--json"]).stdout
  );
  assert.equal(stdCapRes.roles.length, 4);
  assert.deepEqual(stdCapRes.mergedIntoArchCorrectness, ["hipaa-audit", "pci-card"]);
});

test("35. M3-T6: .dev-loop/** edits are never exempt and commit --head loads pack.json from git tree rather than dirty worktree", async (t) => {
  const { writePackLock } = await import("../skills/dev-loop/scripts/pack-loader.mjs");
  const { repoDir } = makeFixtureRepo(t);

  writeAndCommit(repoDir, {
    ".dev-loop/checklists/hipaa.md": "Check formating of audit logs.\n",
    ".dev-loop/pack.json": JSON.stringify(
      {
        schemaVersion: 1,
        packId: "audit-pack",
        version: "1.0.0",
        specialistRoles: [
          {
            id: "hipaa-audit",
            focus: "Check audit logs.",
            triggerTokens: ["phiRecord"],
            checklistPath: ".dev-loop/checklists/hipaa.md",
          },
        ],
      },
      null,
      2
    ),
  });
  writePackLock({ repoRoot: repoDir });
  const baseWithLock = writeAndCommit(repoDir, {
    ".dev-loop/pack.lock.json": readFileSync(join(repoDir, ".dev-loop/pack.lock.json"), "utf8"),
  });

  // 1. Typo-only edit inside .dev-loop/checklists/hipaa.md (with updated lock) is operational -> NEVER exempt
  writeFileSync(join(repoDir, ".dev-loop/checklists/hipaa.md"), "Check formatting of audit logs.\n", "utf8");
  writePackLock({ repoRoot: repoDir });
  const checklistEditSha = writeAndCommit(repoDir, {
    ".dev-loop/checklists/hipaa.md": readFileSync(join(repoDir, ".dev-loop/checklists/hipaa.md"), "utf8"),
    ".dev-loop/pack.lock.json": readFileSync(join(repoDir, ".dev-loop/pack.lock.json"), "utf8"),
  });
  const nonExemptRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", baseWithLock, "--head", checklistEditSha, "--json"]).stdout
  );
  assert.notEqual(nonExemptRes.mode, "exempt");
  assert.ok(nonExemptRes.prodLinesChanged > 0);

  // 2. Commit triggering hipaa-audit via token
  const tokenSha = writeAndCommit(repoDir, {
    "src/handler.ts": "export const readPhi = (phiRecord: string) => phiRecord.length;\n",
  });

  // Corrupt .dev-loop/pack.json in dirty working tree WITHOUT committing
  writeFileSync(join(repoDir, ".dev-loop/pack.json"), "{ broken json", "utf8");

  // Explicit --head <tokenSha> reads pack.json from <tokenSha> git tree -> succeeds cleanly!
  const commitMode = runRouterCli(["--repo-root", repoDir, "--base", checklistEditSha, "--head", tokenSha, "--json"]);
  assert.equal(commitMode.status, 0, commitMode.stderr);
  assert.deepEqual(JSON.parse(commitMode.stdout).matchedPackRoles, ["hipaa-audit"]);

  // --head WORKTREE reads dirty worktree pack.json -> fails closed!
  const wtMode = runRouterCli(["--repo-root", repoDir, "--base", checklistEditSha, "--head", "WORKTREE", "--json"]);
  assert.notEqual(wtMode.status, 0);
});

test("36. M3-SJ: committed raw-byte pack lock check, ? pack glob matching, and total 2-specialist Budget panel cap with domain folding", async (t) => {
  const { writePackLock } = await import("../skills/dev-loop/scripts/pack-loader.mjs");
  const { repoDir, outRoot } = makeFixtureRepo(t, {
    "AGENTS.md": "# Project\n\n### Risky areas\n- `src/billing/**`: billing.\n\n### Review checklist\n- **Checklist path:** `docs/testing/review-checklist.md`\n",
    "docs/testing/review-checklist.md": [
      "# Project review checklist",
      "",
      "| Rule ID | Domain | Trigger paths or tokens | Check (observable defect to verify) | Source PRs |",
      "| --- | --- | --- | --- | --- |",
      "| R-CONC | concurrency-state | `Mutex` | Verify lock release on error. | #10 |",
      "| R-SEC | security-privacy | `authToken` | Verify token redaction. | #11 |",
      "| R-UI | ui-a11y | `src/ui/**` | Verify accessible label. | #12 |",
      "",
    ].join("\n"),
  });

  mkdirSync(join(repoDir, "scripts"), { recursive: true });
  const binRel = "scripts/bin-validator.sh";
  writeFileSync(join(repoDir, binRel), Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x23, 0x80, 0x0a]), { mode: 0o755 });
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "sj-router-pack",
        version: "1.0.0",
        specialistRoles: [
          {
            id: "qmark-role",
            focus: "Check single-character wildcard route.",
            triggerPaths: ["src/file?.ts"],
          },
        ],
        validators: [{ id: "bin-val", kind: "command", argv: [binRel] }],
      },
      null,
      2
    ),
    "utf8"
  );
  writePackLock({ repoRoot: repoDir });
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "add locked pack with binary script and ? glob"]);
  const baseWithPack = git(repoDir, ["rev-parse", "HEAD"]);

  // SJ-04: ? wildcard in specialistRoles[].triggerPaths matches src/file1.ts in prepare-review-panel.mjs
  const qmarkSha = writeAndCommit(repoDir, { "src/file1.ts": "export const x = 1;\n" });
  const qmarkRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseWithPack, "--head", qmarkSha, "--json"]).stdout);
  assert.deepEqual(qmarkRes.matchedPackRoles, ["qmark-role"]);
  assert.equal(qmarkRes.mode, "panel");
  assert.ok(qmarkRes.roles.includes("qmark-role"));

  // SJ-03: Budget risky panel and >120-line Budget follow-up panel triggering all 3 built-in domains + custom role cap total roles at <= 2 and fold omitted domains into arch-correctness-packet.md
  const allDomainsSha = writeAndCommit(repoDir, {
    "src/billing/charge.ts": "export const run = (authToken: string) => { const m = 'Mutex'; return m + authToken; };\n",
    "src/ui/PayButton.tsx": `${Array.from({ length: 130 }, (_, i) => `export const line${i} = ${i};`).join("\n")}\n`,
    "src/file2.ts": "export const y = 2;\n",
  });
  for (const extraFlags of [[], ["--follow-up"]]) {
    const subOut = join(outRoot, extraFlags.length ? "sj-budget-fu" : "sj-budget-risky");
    const res = JSON.parse(
      runRouterCli(["--repo-root", repoDir, "--base", baseWithPack, "--head", allDomainsSha, "--budget-mode", "on", ...extraFlags, "--out-dir", subOut, "--json"]).stdout
    );
    assert.equal(res.mode, "panel");
    assert.equal(res.roles.length, 2, `Budget panel must run at most 2 specialists, got ${JSON.stringify(res.roles)}`);
    const archPacket = readFileSync(join(subOut, "arch-correctness-packet.md"), "utf8");
    assert.match(archPacket, /R-SEC/, "omitted security-privacy rule must fold into arch-correctness-packet.md");
    assert.match(archPacket, /R-UI/, "omitted ui-a11y rule must fold into arch-correctness-packet.md");
    assert.match(archPacket, /qmark-role/, "custom pack role must fold into arch-correctness-packet.md");
  }

  // SJ-02: committed 0x80 -> 0x81 byte mutation without relocking fails committed --head <sha> review
  writeFileSync(join(repoDir, binRel), Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x23, 0x81, 0x0a]), { mode: 0o755 });
  git(repoDir, ["add", binRel]);
  git(repoDir, ["commit", "-m", "tamper binary byte 0x80 -> 0x81"]);
  const tamperedSha = git(repoDir, ["rev-parse", "HEAD"]);
  const tamperedRes = runRouterCli(["--repo-root", repoDir, "--base", baseWithPack, "--head", tamperedSha, "--json"]);
  assert.notEqual(tamperedRes.status, 0, "committed binary byte mutation must fail pack lock check");
  assert.match(tamperedRes.stderr, /digest|lock/i);
});

test("M3-CCR1: .dev-loop/tests and .dev-loop/generated stay non-exempt, and WORKTREE symlink targets of unlocked packs stay non-exempt", async (t) => {
  const { isProductionFile } = await import("../skills/dev-loop/scripts/prepare-review-panel.mjs");
  const { repoDir } = makeFixtureRepo(t, {
    "AGENTS.md": "# Repo\n\n### Risky areas\n- `src/billing/**`\n\n### Review checklist\n- Check inputs.\n",
    "docs/company-policy.md": "# Policy\n\nAlways recieve explicit audit receipts.\n",
    ".dev-loop/tests/checks.md": "# Pack test notes\n\nAlways recieve explicit audit receipts.\n",
    ".dev-loop/generated/checks.md": "# Pack generated notes\n\nAlways recieve explicit audit receipts.\n",
  });

  // Create intra-repo symlink .dev-loop/policy-link.md -> ../docs/company-policy.md with an UNLOCKED pack
  symlinkSync("../docs/company-policy.md", join(repoDir, ".dev-loop/policy-link.md"));
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "symlink-worktree-pack",
      version: "1.0.0",
      specialistRoles: [
        {
          id: "audit-specialist",
          focus: "Check audit receipts.",
          triggerPaths: ["src/audit/**"],
          checklistPath: ".dev-loop/policy-link.md",
        },
      ],
    }),
    "utf8",
  );
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "add unlocked pack with symlinked checklist and .dev-loop subdirs"]);
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

  assert.equal(isProductionFile(".dev-loop/tests/checks.md"), true);
  assert.equal(isProductionFile(".dev-loop/generated/checks.md"), true);

  // 1. Typo-only edit under .dev-loop/tests/checks.md or .dev-loop/generated/checks.md must NEVER route to exempt
  const devLoopTestsTypoSha = writeAndCommit(repoDir, {
    ".dev-loop/tests/checks.md": "# Pack test notes\n\nAlways receive explicit audit receipts.\n",
  });
  const devLoopTestsRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", devLoopTestsTypoSha, "--json"]).stdout);
  assert.notEqual(devLoopTestsRes.mode, "exempt", ".dev-loop/tests/** must never qualify as exempt");
  assert.equal(devLoopTestsRes.mode, "single");

  // Reset back to baseSha and test WORKTREE typo edit on symlink target docs/company-policy.md
  git(repoDir, ["checkout", "--detach", baseSha]);
  writeFileSync(join(repoDir, "docs/company-policy.md"), "# Policy\n\nAlways receive explicit audit receipts.\n", "utf8");
  const wtRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.notEqual(wtRes.mode, "exempt", "WORKTREE edit to resolved symlink target of pack checklist must never qualify as exempt");
  assert.equal(wtRes.mode, "single");
});

test("M3-CCR2: committed symlinked .dev-loop directory resolution/containment and path-like triggerTokens matching", async (t) => {
  const { writePackLock } = await import("../skills/dev-loop/scripts/pack-loader.mjs");
  const { repoDir } = makeFixtureRepo(t, {
    "config/company-pack/hipaa.md": "# HIPAA\n\nAlways recieve explicit patient consent.\n",
    "config/company-pack/pack.json": JSON.stringify(
      {
        schemaVersion: 1,
        packId: "symlinked-dir-pack",
        version: "1.0.0",
        specialistRoles: [
          {
            id: "patient-endpoint",
            focus: "Check patient API consent and SQL projections.",
            triggerTokens: ["api/v1/patients", "@company/hipaa-sdk", "SELECT * FROM"],
            checklistPath: ".dev-loop/hipaa.md",
          },
        ],
      },
      null,
      2,
    ),
  });

  // Link .dev-loop -> config/company-pack, generate lockfile, and commit
  symlinkSync("config/company-pack", join(repoDir, ".dev-loop"));
  writePackLock({ repoRoot: repoDir });
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "add symlinked .dev-loop -> config/company-pack with lock"]);
  const baseWithSymDir = git(repoDir, ["rev-parse", "HEAD"]);

  // 1 & 2. Committed --head <sha> resolves .dev-loop -> config/company-pack AND matches path-like triggerToken "api/v1/patients"
  const endpointHead = writeAndCommit(repoDir, {
    "src/client.ts": "export const url = '/api/v1/patients';\n",
  });
  const endpointRes = runRouterCli(["--repo-root", repoDir, "--base", baseWithSymDir, "--head", endpointHead, "--json"]);
  assert.equal(endpointRes.status, 0, endpointRes.stderr);
  const endpointJson = JSON.parse(endpointRes.stdout);
  assert.equal(endpointJson.packId, "symlinked-dir-pack");
  assert.deepEqual(endpointJson.matchedPackRoles, ["patient-endpoint"]);
  assert.equal(endpointJson.mode, "panel");
  assert.ok(endpointJson.roles.includes("patient-endpoint"));

  // Wildcard/scoped triggerTokens ("@company/hipaa-sdk" and "SELECT * FROM") also match in diff hunks
  const sdkHead = writeAndCommit(repoDir, {
    "src/query.ts": "import '@company/hipaa-sdk';\nexport const sql = 'SELECT * FROM records';\n",
  });
  const sdkJson = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", endpointHead, "--head", sdkHead, "--json"]).stdout);
  assert.deepEqual(sdkJson.matchedPackRoles, ["patient-endpoint"]);

  // Typo-only edit in config/company-pack/hipaa.md (with updated lock) behind .dev-loop symlink is operational -> never exempt
  writeFileSync(join(repoDir, "config/company-pack/hipaa.md"), "# HIPAA\n\nAlways receive explicit patient consent.\n", "utf8");
  writePackLock({ repoRoot: repoDir });
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "update hipaa checklist behind symlinked .dev-loop"]);
  const checklistEditSha = git(repoDir, ["rev-parse", "HEAD"]);
  const nonExemptJson = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", sdkHead, "--head", checklistEditSha, "--json"]).stdout);
  assert.notEqual(nonExemptJson.mode, "exempt");

  // Escaping committed .dev-loop -> ../outside symlink must fail closed rather than silently pretending no pack exists
  unlinkSync(join(repoDir, ".dev-loop"));
  symlinkSync("../outside-pack", join(repoDir, ".dev-loop"));
  writeFileSync(join(repoDir, "src/other.ts"), "export const z = 1;\n", "utf8");
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "commit escaping .dev-loop symlink"]);
  const escapeSha = git(repoDir, ["rev-parse", "HEAD"]);
  const escapeRes = runRouterCli(["--repo-root", repoDir, "--base", checklistEditSha, "--head", escapeSha, "--json"]);
  assert.notEqual(escapeRes.status, 0, "committed escaping .dev-loop symlink must fail closed");
  assert.match(escapeRes.stderr, /escape|repo-root/i);
});

test("M3-CCR3-F1: committed pack allows contained symlinked directory operands (link/ and --policy-dir=link/) while rejecting directory lockfiles", async (t) => {
  const { writePackLock } = await import("../skills/dev-loop/scripts/pack-loader.mjs");
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "driver.mjs": "process.exit(0);\n",
    "real-policy/rule.txt": "allow\n",
    ".dev-loop/pack.json": JSON.stringify(
      {
        schemaVersion: 1,
        packId: "dir-symlink-pack",
        version: "1.0.0",
        validators: [
          {
            id: "policy-check",
            kind: "command",
            mode: "strict",
            argv: ["node", "driver.mjs", "link/", "--policy-dir=link/", "--alt-dir=link"],
          },
        ],
      },
      null,
      2,
    ),
  });

  symlinkSync("real-policy", join(repoDir, "link"));
  writePackLock({ repoRoot: repoDir });
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "add pack with symlinked directory validator operands"]);
  const packHead = git(repoDir, ["rev-parse", "HEAD"]);

  const okRes = runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", packHead, "--json"]);
  assert.equal(okRes.status, 0, okRes.stderr);
  assert.equal(JSON.parse(okRes.stdout).packId, "dir-symlink-pack");

  // Replacing .dev-loop/pack.lock.json with a directory in a commit must fail closed rather than skip lock verification
  unlinkSync(join(repoDir, ".dev-loop/pack.lock.json"));
  mkdirSync(join(repoDir, ".dev-loop/pack.lock.json"), { recursive: true });
  writeFileSync(join(repoDir, ".dev-loop/pack.lock.json/keep"), "x\n", "utf8");
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "replace pack.lock.json with directory"]);
  const dirLockHead = git(repoDir, ["rev-parse", "HEAD"]);
  const dirLockRes = runRouterCli(["--repo-root", repoDir, "--base", packHead, "--head", dirLockHead, "--json"]);
  assert.notEqual(dirLockRes.status, 0, "directory at pack.lock.json must fail closed");
});

test("36. move-aware refactor keeps panel escalation on raw prodLinesChanged in standard and budget modes and renders Move-Aware Refactor Focus", (t) => {
  const domainBody = Array.from(
    { length: 800 },
    (_, i) => `  const invoiceRuleStep${i} = baseTotal + ${i * 3 + 1};`,
  );
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t, {
    "src/OrderCoordinator.ts": [
      "export class OrderCoordinator {",
      "  computeAll(baseTotal: number): number {",
      ...domainBody,
      "    return invoiceRuleStep799;",
      "  }",
      "}",
      "",
    ].join("\n"),
  });

  const movedWithEdit = [...domainBody];
  movedWithEdit[400] = "  const invoiceRuleStep400 = baseTotal + 999999; // subtle mid-move edit";
  const delegators = Array.from({ length: 20 }, (_, i) => `  delegateStep${i}(): number { return ${i}; }`);
  writeAndCommit(repoDir, {
    "src/OrderCoordinator.ts": [
      'import { runInvoiceRules } from "./InvoiceRulesEngine";',
      "export class OrderCoordinator {",
      "  computeAll(baseTotal: number): number {",
      "    return runInvoiceRules(baseTotal);",
      "  }",
      ...delegators,
      "}",
      "",
    ].join("\n"),
    "src/InvoiceRulesEngine.ts": [
      "export function runInvoiceRules(baseTotal: number): number {",
      ...movedWithEdit,
      "  return invoiceRuleStep799;",
      "}",
      "",
    ].join("\n"),
  });

  const stdDir = join(outRoot, "refactor-std");
  const stdRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", stdDir, "--json"]).stdout);
  assert.equal(stdRes.mode, "panel");
  assert.equal(stdRes.synthesisJudge, true);
  assert.ok(stdRes.prodLinesChanged > 1600);
  assert.ok(stdRes.movedProdLines >= 798);
  assert.ok(stdRes.nonMovedProdLines <= 60);
  assert.equal(stdRes.sizeBudget.withinStandardBudget, false);
  assert.equal(stdRes.sizeBudget.withinRefactorMoveBudget, true);
  assert.equal(stdRes.nonMovedAddedRanges[0].kind, "edited-near-move");

  const budgetDir = join(outRoot, "refactor-budget");
  const budgetRes = JSON.parse(
    runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--budget-mode", "on", "--out-dir", budgetDir, "--json"]).stdout,
  );
  assert.equal(budgetRes.mode, "panel", "Budget mode must still escalate >400 raw prodLinesChanged refactors to panel");
  assert.equal(budgetRes.synthesisJudge, true);

  const archPacket = readFileSync(join(stdDir, "arch-correctness-packet.md"), "utf8");
  const judgePacket = readFileSync(join(stdDir, "skeptic-judge-packet.md"), "utf8");
  for (const pkt of [archPacket, judgePacket]) {
    assert.match(pkt, /## Move-Aware Refactor Focus/);
    assert.match(pkt, /edited-near-move/);
    assert.match(pkt, /src\/InvoiceRulesEngine\.ts:402/);
  }
});

test("37. sorts movedFromBase=false slop findings ahead of movedFromBase=true legacy hits inside the 20-item packet cap", (t) => {
  const legacySuppressions = Array.from(
    { length: 35 },
    (_, i) => `  // @ts-ignore legacy-hit-${i}\n  const legacyVal${i}: number = rawInput[${i}];`,
  );
  const { repoDir, outRoot, baseSha } = makeFixtureRepo(t, {
    "src/LegacyBatchProcessor.ts": [
      "export function processBatch(rawInput: any[]): number {",
      ...legacySuppressions,
      "  return legacyVal34;",
      "}",
      "",
    ].join("\n"),
  });

  writeAndCommit(repoDir, {
    "src/LegacyBatchProcessor.ts": [
      'export { processBatch } from "./ExtractedBatchProcessor";',
      "",
    ].join("\n"),
    "src/ExtractedBatchProcessor.ts": [
      "export function processBatch(rawInput: any[]): number {",
      ...legacySuppressions,
      "  // @ts-ignore brand-new-unmoved-escape",
      "  const brandNewVal: number = rawInput[99];",
      "  return legacyVal34 + brandNewVal;",
      "}",
      "",
    ].join("\n"),
  });

  const packetDir = join(outRoot, "slop-move-cap");
  const res = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--out-dir", packetDir, "--json"]).stdout);
  assert.equal(res.slopEscapes.findingsCount, 36);
  assert.equal(res.slopEscapes.findings[0].movedFromBase, false);
  assert.match(res.slopEscapes.findings[0].snippet, /brand-new-unmoved-escape/);

  const archPacket = readFileSync(join(packetDir, "arch-correctness-packet.md"), "utf8");
  const judgePacket = readFileSync(join(packetDir, "skeptic-judge-packet.md"), "utf8");
  for (const pkt of [archPacket, judgePacket]) {
    assert.match(pkt, /brand-new-unmoved-escape.*movedFromBase=`false`|movedFromBase=`false`.*brand-new-unmoved-escape/);
    assert.match(pkt, /16 additional finding\(s\) omitted/);
  }
});

test("38. synchronizes binary/symlink prodLinesChanged with sizeBudget and prevents operational Markdown examples from masking slop findings", (t) => {
  const docSnippet = [
    "export function sampleExample(x: any): number {",
    "  // @ts-ignore operational-doc-example",
    "  const coerced: number = x;",
    "  return coerced + 1;",
    "}",
  ];
  const { repoDir, baseSha } = makeFixtureRepo(t, {
    "assets/logo.bin": "\u0000\u0001\u0002\u0003",
    "skills/dev-loop/SKILL.md": ["# Skill", ...docSnippet, ""].join("\n"),
  });

  writeFileSync(join(repoDir, "assets/logo.bin"), Buffer.from([0x00, 0x09, 0x08, 0x07]));
  const paddingLines = Array.from({ length: 393 }, (_, i) => `export const linePad${i} = ${i};`);
  writeAndCommit(repoDir, {
    "skills/dev-loop/SKILL.md": "# Skill\n",
    "src/app.ts": [...docSnippet, ...paddingLines, ""].join("\n"),
  });

  const commitRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--json"]).stdout);
  assert.equal(commitRes.prodLinesChanged, commitRes.nonMovedProdLines + 2 * commitRes.movedProdLines);
  assert.ok(commitRes.prodLinesChanged > 400);
  assert.equal(commitRes.sizeBudget.withinStandardBudget, false);
  assert.equal(commitRes.sizeBudget.withinBudget, false);
  assert.equal(commitRes.slopEscapes.findingsCount, 1);
  assert.equal(commitRes.slopEscapes.findings[0].movedFromBase, false);

  symlinkSync("app.ts", join(repoDir, "src/app-link.ts"));
  const wtRes = JSON.parse(runRouterCli(["--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.equal(wtRes.prodLinesChanged, wtRes.nonMovedProdLines + 2 * wtRes.movedProdLines);

  // SJ-3 & SJ-6: WORKTREE git-mv + untracked facade + untracked binary + outside file symlink + textconv bypass guard
  const outsideDir = mkdtempSync(join(tmpdir(), "router-outside-"));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));
  writeFileSync(join(outsideDir, "plain.ts"), "export const authToken = 'secret';\n", "utf8");

  const mvRepo = makeFixtureRepo(t, {
    "src/OldFacade.ts": [
      "export function runItemCalc(input: string): boolean {",
      "  const trimmed = input.trim();",
      "  const valid = trimmed.length > 3;",
      "  return valid;",
      "}",
      "",
    ].join("\n"),
  });
  git(mvRepo.repoDir, ["mv", "src/OldFacade.ts", "src/NewFacade.ts"]);
  writeFileSync(join(mvRepo.repoDir, "src/OldFacade.ts"), "export { runItemCalc } from './NewFacade';\n", "utf8");
  writeFileSync(join(mvRepo.repoDir, "src/icon.bin"), Buffer.from([0x00, 0x0a, 0x0a, 0x0a, 0xff]));
  symlinkSync(join(outsideDir, "plain.ts"), join(mvRepo.repoDir, "src/escaped-file.ts"));
  writeFileSync(join(mvRepo.repoDir, ".gitattributes"), "*.ts diff=spoof\n", "utf8");
  git(mvRepo.repoDir, ["config", "diff.spoof.textconv", "true"]);

  const mvOut = join(mvRepo.outRoot, "wt-mv-packets");
  const mvRes = JSON.parse(
    runRouterCli(["--repo-root", mvRepo.repoDir, "--base", mvRepo.baseSha, "--head", "WORKTREE", "--out-dir", mvOut, "--json"]).stdout,
  );
  assert.equal(mvRes.prodLinesChanged, mvRes.nonMovedProdLines + 2 * mvRes.movedProdLines);
  assert.equal(mvRes.movedProdLines, 5);
  assert.equal(mvRes.triggeredDomains.includes("security-privacy"), false, "outside symlinked file must not leak trigger tokens");

  // F-1 & F-3: 0-byte tracked deletion + >400-line untracked replacement, and NUL-appended Markdown must not be exempt
  const edgeRepo = makeFixtureRepo(t, {
    "src/EmptyStub.ts": "",
    "docs/guide.md": "# Guide\n\nHello world.\n",
  });
  git(edgeRepo.repoDir, ["rm", "src/EmptyStub.ts"]);
  mkdirSync(join(edgeRepo.repoDir, "src"), { recursive: true });
  writeFileSync(
    join(edgeRepo.repoDir, "src/EmptyStub.ts"),
    Array.from({ length: 405 }, (_, idx) => `export const stubLine${idx} = ${idx};`).join("\n") + "\n",
    "utf8",
  );
  const stubRes = JSON.parse(runRouterCli(["--repo-root", edgeRepo.repoDir, "--base", edgeRepo.baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.equal(stubRes.prodLinesChanged, stubRes.nonMovedProdLines + 2 * stubRes.movedProdLines);
  assert.equal(stubRes.sizeBudget.withinBudget, false);

  const mdNulRepo = makeFixtureRepo(t, { "docs/guide.md": "# Guide\n\nHello world.\n" });
  git(mdNulRepo.repoDir, ["rm", "docs/guide.md"]);
  mkdirSync(join(mdNulRepo.repoDir, "docs"), { recursive: true });
  writeFileSync(join(mdNulRepo.repoDir, "docs/guide.md"), Buffer.from("# Guide\n\nHello world.\n\u0000\u0001", "utf8"));
  const mdNulRes = JSON.parse(runRouterCli(["--repo-root", mdNulRepo.repoDir, "--base", mdNulRepo.baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.notEqual(mdNulRes.mode, "exempt");
});

test("counts binary add/delete as 1 and modify as 2, handles '..' prefix paths inside repo, and points omitted move-range note to git diff", (t) => {
  // 1) Binary A=1, D=1, M=2
  const binRepo = makeFixtureRepo(t, {
    "src/del.bin": Buffer.from([0x00, 0x01]),
    "src/mod.bin": Buffer.from([0x00, 0x02]),
  });
  git(binRepo.repoDir, ["rm", "src/del.bin"]);
  writeFileSync(join(binRepo.repoDir, "src/add.bin"), Buffer.from([0x00, 0x03]));
  writeFileSync(join(binRepo.repoDir, "src/mod.bin"), Buffer.from([0x00, 0x04]));
  git(binRepo.repoDir, ["add", "-A"]);
  git(binRepo.repoDir, ["commit", "-m", "binary add+del+mod"]);
  const binRes = JSON.parse(runRouterCli(["--repo-root", binRepo.repoDir, "--base", binRepo.baseSha, "--head", "HEAD", "--json"]).stdout);
  assert.equal(binRes.prodLinesChanged, 4, "add(1) + del(1) + mod(2) = 4");
  assert.equal(binRes.nonMovedProdLines, 4);

  // 2) Path starting with '..' inside repo: '--out-dir <repo>/..out' must be rejected as inside repo, and untracked '..staging.ts' must be counted
  const dotDotInsideOut = join(binRepo.repoDir, "..out");
  const badOutRun = runRouterCli(["--repo-root", binRepo.repoDir, "--base", binRepo.baseSha, "--head", "HEAD", "--out-dir", dotDotInsideOut, "--json"]);
  assert.notEqual(badOutRun.status, 0, "--out-dir <repo>/..out is inside repoRoot and must be rejected");
  assert.match(badOutRun.stderr, /--out-dir must resolve outside --repo-root/);

  const dotFileRepo = makeFixtureRepo(t, { "src/a.ts": "export const a = 1;\n" });
  writeFileSync(join(dotFileRepo.repoDir, "..staging.ts"), "export const s1 = 1;\nexport const s2 = 2;\n", "utf8");
  const dotFileRes = JSON.parse(runRouterCli(["--repo-root", dotFileRepo.repoDir, "--base", dotFileRepo.baseSha, "--head", "WORKTREE", "--json"]).stdout);
  assert.equal(dotFileRes.prodLinesChanged, 2, "untracked '..staging.ts' inside repo must be counted");

  // 3) >25 non-moved added ranges in packet.md directs reviewer to full git diff, not routing.json
  const manyHunksSrc = Array.from({ length: 60 }, (_, i) => `export const base${i} = ${i};`).join("\n") + "\n";
  const manyHunksRepo = makeFixtureRepo(t, {
    "src/ManyHunks.ts": manyHunksSrc,
    "src/MoveBlock.ts": "export function mv() {\n  const x = 1;\n  const y = 2;\n  return x + y;\n}\n",
  });
  const editedMany = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? `export const base${i} = ${i};\nexport const added${i} = ${i};` : `export const base${i} = ${i};`)).join("\n") + "\n";
  writeFileSync(join(manyHunksRepo.repoDir, "src/ManyHunks.ts"), editedMany, "utf8");
  git(manyHunksRepo.repoDir, ["mv", "src/MoveBlock.ts", "src/MovedBlock.ts"]);
  git(manyHunksRepo.repoDir, ["add", "-A"]);
  git(manyHunksRepo.repoDir, ["commit", "-m", "30 non-moved hunks plus move"]);
  const manyOut = join(manyHunksRepo.outRoot, "many-hunks-out");
  const manyRun = runRouterCli(["--repo-root", manyHunksRepo.repoDir, "--base", manyHunksRepo.baseSha, "--head", "HEAD", "--out-dir", manyOut, "--json"]);
  assert.equal(manyRun.status, 0, manyRun.stderr);
  const packetText = readFileSync(join(manyOut, "single-reviewer-packet.md"), "utf8");
  assert.match(packetText, /additional range\(s\) omitted; inspect full `git diff`/);
  assert.doesNotMatch(packetText, /additional range\(s\) omitted; see `routing\.json`/);

  // 4) Untracked 401-line UTF-16LE file via .gitattributes escalates to panel instead of counting as 1 binary line; invalid encoding fails closed
  const utf16Repo = makeFixtureRepo(t, {
    ".gitattributes": "*.ps1 text working-tree-encoding=UTF-16LE\n",
  });
  mkdirSync(join(utf16Repo.repoDir, "src"), { recursive: true });
  const ps401 = `${Array.from({ length: 401 }, (_, i) => `Write-Host "item-${i}"`).join("\r\n")}\r\n`;
  writeFileSync(join(utf16Repo.repoDir, "src/Deploy.ps1"), Buffer.from(ps401, "utf16le"));
  const utf16Run = runRouterCli(["--repo-root", utf16Repo.repoDir, "--base", utf16Repo.baseSha, "--head", "WORKTREE", "--budget-mode", "on", "--json"]);
  assert.equal(utf16Run.status, 0, utf16Run.stderr);
  const utf16Res = JSON.parse(utf16Run.stdout);
  assert.equal(utf16Res.prodLinesChanged, 401, "untracked UTF-16LE file must count all 401 lines");
  assert.equal(utf16Res.mode, "panel", "401-line untracked UTF-16LE file must escalate to panel even under --budget-mode on");

  // Invalid BOM for UTF-16LE or unsupported working-tree-encoding reports worktree count unavailable (non-zero exit)
  writeFileSync(join(utf16Repo.repoDir, "src/Deploy.ps1"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ps401, "utf16le")]));
  const badBomRun = runRouterCli(["--repo-root", utf16Repo.repoDir, "--base", utf16Repo.baseSha, "--head", "WORKTREE", "--json"]);
  assert.notEqual(badBomRun.status, 0);
  assert.match(badBomRun.stderr, /unavailable/i);
});





