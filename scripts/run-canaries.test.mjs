import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkRepo } from "./check.mjs";
import { runCanaries, runCanariesCli } from "./run-canaries.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function cleanChildEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

function listCanaryTempDirs() {
  return readdirSync(tmpdir()).filter((entry) => entry.startsWith("dev-loop-canary-"));
}

test("M1-T5: runCanaries passes all 4 planted-fault safety canaries in <3s, cleans up tmpdir, and fails closed when a guard regresses", () => {
  const beforeDirs = new Set(listCanaryTempDirs());

  const result = runCanaries({ rootDir: REPO_ROOT });
  assert.equal(result.ok, true, `expected all canaries ok, got: ${JSON.stringify(result)}`);
  assert.ok(result.durationMs < 3000, `expected durationMs < 3000, got ${result.durationMs}`);
  assert.deepEqual(
    result.canaries.map((c) => c.id),
    [
      "canary-shallow-clone-metrics",
      "canary-untrusted-secret-redaction",
      "canary-symlink-and-outdir-containment",
      "canary-startup-budget-ceiling",
    ],
  );
  for (const canary of result.canaries) {
    assert.equal(canary.ok, true, `canary ${canary.id} failed: ${canary.detail}`);
  }

  // CLI --json returns 0 and valid JSON
  const outLines = [];
  const errLines = [];
  const exitOk = runCanariesCli(["--json"], {
    stdout: (l) => outLines.push(l),
    stderr: (l) => errLines.push(l),
  });
  assert.equal(exitOk, 0);
  assert.equal(errLines.length, 0);
  const parsedCli = JSON.parse(outLines.join("\n"));
  assert.equal(parsedCli.ok, true);
  assert.equal(parsedCli.canaries.length, 4);

  // When a guard regresses (e.g., computeCodeSurvival returns 100% survival on shallow clone), canary catches it and exits 1
  const regressed = runCanaries({
    rootDir: REPO_ROOT,
    guards: {
      computeCodeSurvival: () => ({ status: "ok", rate: 1.0, coverage: "complete", unknownBecause: [] }),
    },
  });
  assert.equal(regressed.ok, false);
  assert.equal(regressed.canaries.find((c) => c.id === "canary-shallow-clone-metrics")?.ok, false);

  const failErrs = [];
  const exitFail = runCanariesCli([], {
    stdout: () => {},
    stderr: (l) => failErrs.push(l),
    guards: {
      computeCodeSurvival: () => ({ status: "ok", rate: 1.0 }),
    },
  });
  assert.equal(exitFail, 1);
  assert.match(failErrs.join("\n"), /canary-shallow-clone-metrics/);

  // Zero leaked dev-loop-canary-* temp directories after passing and failing runs
  const leaked = listCanaryTempDirs().filter((d) => !beforeDirs.has(d));
  assert.deepEqual(leaked, [], `leaked temp dirs: ${leaked.join(", ")}`);
});

test("M1-T6: checkRepo runs safety canaries when requested and CLI check.mjs succeeds while over-budget fixtures fail without recursing", () => {
  const repoFaults = checkRepo(REPO_ROOT, { runSafetyCanaries: true });
  assert.deepEqual(repoFaults, []);

  const cliStdout = execFileSync(process.execPath, [join(REPO_ROOT, "scripts/check.mjs")], {
    cwd: REPO_ROOT,
    env: cleanChildEnv(),
    encoding: "utf8",
  });
  assert.match(cliStdout, /check: no faults/);

  // Over-budget fixture via default checkRepo(fixtureDir) reports budget faults quickly without running recursive canaries
  const fixtureDir = mkdtempSync(join(tmpdir(), "dev-loop-overbudget-"));
  try {
    for (const rel of [
      "plugin.json",
      "package.json",
      "CHANGELOG.md",
      "gemini-extension.json",
      ".github/plugin",
      ".claude-plugin",
      "com.github.copilot",
    ]) {
      cpSync(join(REPO_ROOT, rel), join(fixtureDir, rel), { recursive: true });
    }
    mkdirSync(join(fixtureDir, "skills"), { recursive: true });
    const bloatedRule = [
      "---",
      "description: bloated rule",
      "alwaysApply: true",
      "---",
      ...Array.from({ length: 65 }, (_, i) => `Rule line ${i + 1}`),
    ].join("\n");
    writeFileSync(join(fixtureDir, "com.github.copilot/rules/core.mdc"), `${bloatedRule}\n`);
    writeFileSync(join(fixtureDir, "dev-loop-context.md"), `${"x".repeat(16_000)}\n`);

    const faults = checkRepo(fixtureDir);
    assert.ok(faults.some((f) => f.includes("the limit is 60")), `expected MAX_RULE_LINES fault in ${JSON.stringify(faults)}`);
    assert.ok(faults.some((f) => f.includes("the 15 KB limit is 15000")), `expected MAX_ALWAYS_LOADED_BYTES fault in ${JSON.stringify(faults)}`);

    const missingCanaryFaults = checkRepo(fixtureDir, { runSafetyCanaries: true });
    assert.ok(
      missingCanaryFaults.some((f) => f.includes("missing safety canary runner")),
      `expected missing safety canary runner fault in ${JSON.stringify(missingCanaryFaults)}`,
    );
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});
