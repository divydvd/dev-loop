import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runDevLoopCli } from "./dev-loop-cli.mjs";

function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_"))
  );
}

function makePackRepo(t) {
  const rawRoot = mkdtempSync(join(tmpdir(), "dev-loop-cli-pack-"));
  t.after(() => rmSync(rawRoot, { recursive: true, force: true }));
  const root = realpathSync(rawRoot);
  execFileSync("git", ["init", "-b", "main"], { cwd: root, env: cleanEnv(), stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root, env: cleanEnv() });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root, env: cleanEnv() });
  writeFileSync(join(root, "README.md"), "# Demo\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: root, env: cleanEnv() });
  execFileSync("git", ["commit", "-m", "init"], { cwd: root, env: cleanEnv() });
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, env: cleanEnv(), encoding: "utf8" }).trim();
  return { root, baseSha };
}

function writeFile(root, relPath, content, executable = false) {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  if (executable) chmodSync(full, 0o755);
  return full;
}

test("M3-T5: dev-loop pack subcommands work end-to-end and dev-loop metrics auto-wires pack.forgeProvider", (t) => {
  const { root, baseSha } = makePackRepo(t);

  // Unknown subcommand lists init, metrics, and pack
  const errLines = [];
  assert.equal(runDevLoopCli(["bogus"], { stderr: (s) => errLines.push(s) }), 1);
  assert.match(errLines.join("\n"), /pack/);

  // 1. dev-loop pack init + validate --dir
  const initOut = [];
  assert.equal(runDevLoopCli(["pack", "init", "--dir", root, "--json"], { stdout: (s) => initOut.push(s) }), 0);
  const initJson = JSON.parse(initOut.join("\n"));
  assert.equal(initJson.status, "initialized");

  // Configure forgeProvider + design-token-literals validator and re-lock via dev-loop pack lock
  const forgeAbs = writeFile(
    root,
    ".dev-loop/forge.mjs",
    `#!/usr/bin/env node
const payload = {
  truncated: false,
  prs: [
    {
      number: 42,
      title: "feat: internal portal route",
      url: "https://gitlab.corp.example/corp/service/-/merge_requests/42",
      body: "Summary",
      createdAt: "2026-12-10T10:00:00Z",
      mergedAt: "2026-12-10T12:00:00Z",
      updatedAt: "2026-12-10T12:00:00Z",
      headRefOid: "${baseSha}",
      mergeCommit: { oid: "${baseSha}" },
      filesTruncated: false,
      files: [{ path: "src/app.ts", additions: 12, deletions: 2 }],
      commits: [{ committedDate: "2026-12-10T09:50:00Z" }]
    }
  ]
};
process.stdout.write(JSON.stringify(payload));
`,
    true
  );

  writeFile(
    root,
    ".dev-loop/pack.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "corp-pack",
        version: "1.0.0",
        forgeProvider: ".dev-loop/forge.mjs",
        validators: [
          {
            id: "ui-tokens",
            kind: "design-token-literals",
            mode: "shadow",
            includePaths: ["src/ui/**"],
          },
        ],
      },
      null,
      2
    )
  );

  assert.equal(runDevLoopCli(["pack", "lock", "--dir", root], { stdout: () => {} }), 0);

  const valOut = [];
  assert.equal(runDevLoopCli(["pack", "validate", "--dir", root, "--require-lock", "--json"], { stdout: (s) => valOut.push(s) }), 0);
  assert.deepEqual(JSON.parse(valOut.join("\n")), {
    present: true,
    packId: "corp-pack",
    version: "1.0.0",
    lockVerified: true,
  });

  // 2. dev-loop pack run-validators
  writeFile(root, "src/ui/Card.tsx", "export const Card = () => <div style={{ color: '#ff0055' }} />;\n");
  const rvShadow = [];
  assert.equal(
    runDevLoopCli(["pack", "run-validators", "--dir", root, "--base", baseSha, "--json"], { stdout: (s) => rvShadow.push(s) }),
    0
  );
  assert.equal(JSON.parse(rvShadow.join("\n")).findingsCount, 1);

  assert.equal(
    runDevLoopCli(["pack", "run-validators", "--dir", root, "--base", baseSha, "--strict", "--json"], { stdout: () => {} }),
    1
  );

  // 3. dev-loop metrics forwards --forge-provider to injected metricsRunner unless --forge-provider or --prs-file is explicit
  const capturedArgs = [];
  assert.equal(
    runDevLoopCli(["metrics", "--checkout", root, "--repo", "corp/service"], {
      metricsRunner: (args) => {
        capturedArgs.push(args);
        return 0;
      },
    }),
    0
  );
  assert.deepEqual(capturedArgs[0], [
    "--checkout",
    root,
    "--repo",
    "corp/service",
    "--forge-provider",
    forgeAbs,
  ]);

  // Explicit --prs-file or --forge-provider is never overridden
  capturedArgs.length = 0;
  runDevLoopCli(["metrics", "--checkout", root, "--prs-file", "custom.json"], {
    metricsRunner: (args) => (capturedArgs.push(args), 0),
  });
  assert.equal(capturedArgs[0].includes("--forge-provider"), false);

  capturedArgs.length = 0;
  runDevLoopCli(["metrics", "--checkout", root, "--forge-provider", "/custom/fp.mjs"], {
    metricsRunner: (args) => (capturedArgs.push(args), 0),
  });
  assert.deepEqual(capturedArgs[0], ["--checkout", root, "--forge-provider", "/custom/fp.mjs"]);

  // 4. End-to-end standalone run against real runMetricsCli consumes .dev-loop/forge.mjs without gh
  const metricsOut = [];
  const metricsErr = [];
  const emptyDir = join(root, ".empty-copilot");
  mkdirSync(emptyDir, { recursive: true });
  const exit = runDevLoopCli(
    [
      "metrics",
      "--checkout",
      root,
      "--repo",
      "corp/service",
      "--ledger-dir",
      emptyDir,
      "--sessions-dir",
      emptyDir,
      "--format",
      "json",
    ],
    { stdout: (s) => metricsOut.push(s), stderr: (s) => metricsErr.push(s) }
  );
  assert.equal(exit, 0, metricsErr.join("\n"));
  const report = JSON.parse(metricsOut.join("\n"));
  assert.equal(report.mergedPrCount, 1);
  assert.equal(report.repo, "corp/service");
});
