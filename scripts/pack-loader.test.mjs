import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, fstatSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  RESERVED_ROLE_IDS,
  computePackLock,
  loadProjectPack,
  runPackCli,
  runPackValidators,
  sanitizeSecretText,
  writePackLock,
} from "../skills/dev-loop/scripts/pack-loader.mjs";
import { prepareReviewPanel } from "../skills/dev-loop/scripts/prepare-review-panel.mjs";

function sanitizedGitEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k === "NODE_TEST_CONTEXT" || k.startsWith("GIT_")) continue;
    env[k] = v;
  }
  return env;
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    env: sanitizedGitEnv(),
    encoding: "utf8",
  }).trim();
}

function makeTempRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "dev-loop-pack-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repoDir = join(root, "repo");
  const outsideDir = join(root, "outside");
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  git(repoDir, ["init", "--template=", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.email", "test@example.com"]);
  git(repoDir, ["config", "user.name", "Test User"]);

  writeFileSync(join(repoDir, "README.md"), "# Fixture\n", "utf8");
  mkdirSync(join(repoDir, "src/ui"), { recursive: true });
  writeFileSync(join(repoDir, "src/ui/tokens.ts"), "export const PRIMARY = '#0055ff';\nexport const GAP = '8px';\n", "utf8");
  writeFileSync(join(repoDir, "src/ui/Card.tsx"), "export function Card() { return <div>ok</div>; }\n", "utf8");
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-q", "-m", "initial"]);
  const baseSha = git(repoDir, ["rev-parse", "HEAD"]);
  return { root, repoDir, outsideDir, baseSha };
}

test("M3-T1: returns null when .dev-loop/pack.json is absent, validates schemaVersion 1, and redacts secrets in bindings", (t) => {
  const { repoDir } = makeTempRepo(t);

  assert.equal(loadProjectPack({ repoRoot: repoDir }), null);

  mkdirSync(join(repoDir, ".dev-loop/checklists"), { recursive: true });
  writeFileSync(
    join(repoDir, ".dev-loop/checklists/hipaa.md"),
    "- Confirm PHI fields are never written to telemetry logs.\n",
    "utf8",
  );
  mkdirSync(join(repoDir, "scripts"), { recursive: true });
  writeFileSync(join(repoDir, "scripts/forge.mjs"), "#!/usr/bin/env node\nconsole.log('[]');\n", "utf8");

  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "acme-health-pack",
        version: "1.2.0",
        bindings: {
          designSystem: "fluent-2",
          jiraBaseUrl: "https://jira.acme.internal/browse/",
          leakedPat: "ghp_1234567890abcdefghijklmnopqrstuv",
          leakedBearer: "Bearer super_secret_token_value_123456",
          apiSecret: "raw_unprefixed_secret_value_987654",
        },
        forgeProvider: "scripts/forge.mjs",
        specialistRoles: [
          {
            id: "hipaa-audit",
            focus: "Check PHI redaction and HIPAA audit trail invariants.",
            triggerPaths: ["src/patient/**", "src/phi/**"],
            triggerTokens: ["patientRecord", "phiPayload"],
            checklistPath: ".dev-loop/checklists/hipaa.md",
          },
        ],
        validators: [
          {
            id: "ui-design-tokens",
            kind: "design-token-literals",
            mode: "shadow",
            includePaths: ["src/ui/**"],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  const pack = loadProjectPack({ repoRoot: repoDir });
  assert.ok(pack);
  assert.equal(pack.packId, "acme-health-pack");
  assert.equal(pack.version, "1.2.0");
  assert.equal(pack.bindings.designSystem, "fluent-2");
  assert.equal(pack.bindings.jiraBaseUrl, "https://jira.acme.internal/browse/");
  assert.equal(pack.bindings.leakedPat, "[REDACTED]");
  assert.match(pack.bindings.leakedBearer, /\[REDACTED\]/);
  assert.doesNotMatch(pack.bindings.leakedBearer, /super_secret_token_value_123456/);
  assert.equal(pack.bindings.apiSecret, "[REDACTED]");
  assert.equal(pack.forgeProvider, "scripts/forge.mjs");
  assert.equal(pack.specialistRoles.length, 1);
  assert.equal(pack.specialistRoles[0].id, "hipaa-audit");
  assert.match(pack.specialistRoles[0].checklistText, /PHI fields/);

  // Invalid schemaVersion fails closed with exitCode 2
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify({ schemaVersion: 2, packId: "bad", version: "1.0.0" }),
    "utf8",
  );
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir }),
    (err) => err.exitCode === 2 && /schemaVersion/i.test(err.message),
  );
});

test("M3-T2: rejects path traversal, escaping symlinks, reserved/malformed role IDs, cap overflows, and tampered pack.lock.json", (t) => {
  const { repoDir, outsideDir } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  writeFileSync(join(outsideDir, "secret-checklist.md"), "outside secret\n", "utf8");
  writeFileSync(join(outsideDir, "outside-pack.json"), JSON.stringify({ schemaVersion: 1, packId: "escape", version: "1.0.0" }), "utf8");

  // 1. Escaping symlink on .dev-loop/pack.json itself must NOT return null; must fail closed with exitCode 2
  symlinkSync(join(outsideDir, "outside-pack.json"), join(repoDir, ".dev-loop/pack.json"));
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir }),
    (err) => err.exitCode === 2 && /escapes|symlink|contain/i.test(err.message),
  );
  rmSync(join(repoDir, ".dev-loop/pack.json"));

  const expectInvalidPack = (packObj, pattern) => {
    writeFileSync(join(repoDir, ".dev-loop/pack.json"), JSON.stringify(packObj, null, 2), "utf8");
    assert.throws(
      () => loadProjectPack({ repoRoot: repoDir }),
      (err) => err.exitCode === 2 && pattern.test(err.message),
      `expected failure matching ${pattern} for ${JSON.stringify(packObj)}`,
    );
  };

  // 2. .. traversal in checklistPath, forgeProvider, validator includePaths, and command argv
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      specialistRoles: [{ id: "custom-sec", focus: "f", triggerTokens: ["tok"], checklistPath: "../outside/secret-checklist.md" }],
    },
    /\.\.|contain|relative/i,
  );
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      forgeProvider: "../outside/forge.mjs",
    },
    /\.\.|contain|relative/i,
  );
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      validators: [{ id: "cmd-1", kind: "command", argv: ["node", "../outside/evil.mjs"] }],
    },
    /\.\.|contain|relative/i,
  );

  // 3. Symlink inside .dev-loop pointing outside repoRoot
  symlinkSync(join(outsideDir, "secret-checklist.md"), join(repoDir, ".dev-loop/escaped-link.md"));
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      specialistRoles: [{ id: "custom-sec", focus: "f", triggerTokens: ["tok"], checklistPath: ".dev-loop/escaped-link.md" }],
    },
    /escapes|symlink|contain/i,
  );
  rmSync(join(repoDir, ".dev-loop/escaped-link.md"));

  // 4. Reserved role IDs & invalid slug syntax
  for (const reserved of RESERVED_ROLE_IDS) {
    expectInvalidPack(
      {
        schemaVersion: 1,
        packId: "p",
        version: "1.0.0",
        specialistRoles: [{ id: reserved, focus: "f", triggerTokens: ["tok"] }],
      },
      /reserved/i,
    );
  }
  for (const badId of ["UpperCase", "-leading", "a", "bad_underscore", "a".repeat(41)]) {
    expectInvalidPack(
      {
        schemaVersion: 1,
        packId: "p",
        version: "1.0.0",
        specialistRoles: [{ id: badId, focus: "f", triggerTokens: ["tok"] }],
      },
      /id|slug/i,
    );
  }

  // 5. Caps: > 20 bindings, > 8 specialistRoles, > 10 validators
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      bindings: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, `v${i}`])),
    },
    /bindings|20/i,
  );
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      specialistRoles: Array.from({ length: 9 }, (_, i) => ({
        id: `custom-role-${i}`,
        focus: "focus",
        triggerTokens: [`tok${i}`],
      })),
    },
    /specialistRoles|8/i,
  );
  expectInvalidPack(
    {
      schemaVersion: 1,
      packId: "p",
      version: "1.0.0",
      validators: Array.from({ length: 11 }, (_, i) => ({
        id: `val-check-${i}`,
        kind: "design-token-literals",
        includePaths: ["src/**"],
      })),
    },
    /validators|10/i,
  );

  // 6. Deterministic SHA-256 pack.lock.json across pack.json, checklistPath, forgeProvider, and validator script
  mkdirSync(join(repoDir, "scripts"), { recursive: true });
  writeFileSync(join(repoDir, ".dev-loop/checklist.md"), "- Rule one.\n", "utf8");
  writeFileSync(join(repoDir, "scripts/forge.mjs"), "export default [];\n", "utf8");
  writeFileSync(join(repoDir, "scripts/custom-validator.mjs"), "process.exit(0);\n", "utf8");
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "locked-pack",
        version: "1.0.0",
        forgeProvider: "scripts/forge.mjs",
        specialistRoles: [
          {
            id: "compliance-audit",
            focus: "Check compliance.",
            triggerPaths: ["src/**"],
            checklistPath: ".dev-loop/checklist.md",
          },
        ],
        validators: [
          {
            id: "custom-cmd",
            kind: "command",
            mode: "shadow",
            argv: [process.execPath, "scripts/custom-validator.mjs"],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  // requireLock fails before lock exists
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir, requireLock: true }),
    (err) => err.exitCode === 2 && /lock/i.test(err.message),
  );

  const lock1 = computePackLock({ repoRoot: repoDir });
  const { lockPath, lock: writtenLock } = writePackLock({ repoRoot: repoDir });
  assert.deepEqual(writtenLock, lock1);
  assert.deepEqual(Object.keys(writtenLock.files), [
    ".dev-loop/checklist.md",
    ".dev-loop/pack.json",
    "scripts/custom-validator.mjs",
    "scripts/forge.mjs",
  ]);
  assert.ok(readFileSync(lockPath, "utf8").endsWith("\n"));

  // Valid lock passes both default and requireLock loads
  assert.equal(loadProjectPack({ repoRoot: repoDir, requireLock: true }).packId, "locked-pack");

  // Modifying any hashed file causes Pack lock digest mismatch
  writeFileSync(join(repoDir, "scripts/custom-validator.mjs"), "process.exit(1);\n", "utf8");
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir }),
    (err) => err.exitCode === 2 && /Pack lock digest mismatch/i.test(err.message),
  );
});

test("M3-T3: design-token-literals and command validators handle token files, external citations, shell:false args, and shadow vs strict exits", (t) => {
  const { repoDir, baseSha } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(repoDir, "scripts"), { recursive: true });

  // Validator script that verifies shell:false by asserting shell metacharacters arrive literally without execution
  const sentinelPath = join(repoDir, "shell-injected.txt");
  writeFileSync(
    join(repoDir, "scripts/check-arg.mjs"),
    [
      'import { writeFileSync } from "node:fs";',
      "const arg = process.argv[2] ?? '';",
      "if (!arg.includes('$(touch')) process.exit(2);",
      "if (process.argv.includes('--fail')) { console.error('policy check failed'); process.exit(1); }",
      "process.exit(0);",
    ].join("\n"),
    "utf8",
  );
  chmodSync(join(repoDir, "scripts/check-arg.mjs"), 0o755);

  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "ui-pack",
        version: "1.0.0",
        validators: [
          {
            id: "ui-tokens",
            kind: "design-token-literals",
            mode: "shadow",
            includePaths: ["src/ui/**"],
          },
          {
            id: "cmd-safe",
            kind: "command",
            mode: "shadow",
            argv: [process.execPath, "scripts/check-arg.mjs", `literal-$(touch ${sentinelPath});--fail`, "--fail"],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  // Edit tokens.ts (ignored token file), Card.tsx (uncited #ff5500 + 14px, comment-only #123456, and cited 18px), plus untracked Button.tsx
  writeFileSync(
    join(repoDir, "src/ui/tokens.ts"),
    "export const PRIMARY = '#0055ff';\nexport const ACCENT = '#abcdef';\nexport const GAP = '12px';\n",
    "utf8",
  );
  writeFileSync(
    join(repoDir, "src/ui/Card.tsx"),
    [
      "export function Card() {",
      "  // #123456 99px inside comment must be ignored",
      "  const badColor = '#ff5500';",
      "  const badPad = '14px';",
      "  const assetPrefix = '//cdn.internal/assets'; const afterUrlSlash = '16px';",
      "  // Legacy third-party widget https://github.com/acme/ui/issues/42",
      "  const citedHeight = '18px';",
      "  return <div style={{ color: badColor, padding: badPad, width: afterUrlSlash, height: citedHeight }}>ok</div>;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(join(repoDir, "src/ui/Button.tsx"), "export const btnBorder = '2px solid #00aaff';\n", "utf8");

  const shadowRes = runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: false });
  assert.equal(shadowRes.mode, "shadow");
  assert.equal(shadowRes.blockingCount, 0);

  const tokenResult = shadowRes.results.find((r) => r.id === "ui-tokens");
  assert.ok(tokenResult);
  // Card.tsx: #ff5500 (uncited), 14px (uncited), 18px (cited); Button.tsx: 2px (uncited), #00aaff (uncited); tokens.ts: 0
  assert.equal(tokenResult.findings.some((f) => f.file === "src/ui/tokens.ts"), false);
  assert.equal(tokenResult.findings.some((f) => f.literal === "#123456" || f.literal === "99px"), false);
  const uncitedHex = tokenResult.findings.find((f) => f.file === "src/ui/Card.tsx" && f.literal === "#ff5500");
  const uncitedPx = tokenResult.findings.find((f) => f.file === "src/ui/Card.tsx" && f.literal === "14px");
  const afterSlashPx = tokenResult.findings.find((f) => f.file === "src/ui/Card.tsx" && f.literal === "16px");
  const citedPx = tokenResult.findings.find((f) => f.file === "src/ui/Card.tsx" && f.literal === "18px");
  const untrackedHex = tokenResult.findings.find((f) => f.file === "src/ui/Button.tsx" && f.literal === "#00aaff");
  assert.ok(uncitedHex && uncitedHex.citedExternalRef === false && uncitedHex.severity === "advisory");
  assert.ok(uncitedPx && uncitedPx.citedExternalRef === false && uncitedPx.severity === "advisory");
  assert.ok(afterSlashPx && afterSlashPx.citedExternalRef === false && afterSlashPx.severity === "advisory");
  assert.ok(citedPx && citedPx.citedExternalRef === true && citedPx.severity === "advisory");
  assert.ok(untrackedHex && untrackedHex.citedExternalRef === false);

  // CLI exits: shadow -> 0, --strict -> 1 (while cited 18px stays advisory!), check/lock/init -> 0
  const outShadow = [];
  const codeShadow = runPackCli(
    ["run-validators", "--checkout", repoDir, "--base", baseSha, "--json"],
    { stdout: (s) => outShadow.push(s), stderr: () => {} },
  );
  assert.equal(codeShadow, 0);

  const outStrict = [];
  const codeStrict = runPackCli(
    ["run-validators", "--checkout", repoDir, "--base", baseSha, "--strict", "--json"],
    { stdout: (s) => outStrict.push(s), stderr: () => {} },
  );
  assert.equal(codeStrict, 1);
  const parsedStrict = JSON.parse(outStrict.join(""));
  assert.ok(parsedStrict.blockingCount >= 4);
  const strictTokenFindings = parsedStrict.results.find((r) => r.id === "ui-tokens").findings;
  assert.equal(strictTokenFindings.find((f) => f.literal === "18px").severity, "advisory");
  assert.equal(strictTokenFindings.find((f) => f.literal === "#ff5500").severity, "blocking");

  // Confirm shell metacharacters never executed
  assert.throws(() => readFileSync(sentinelPath, "utf8"), /ENOENT/);

  // CLI lock + check + validate
  assert.equal(runPackCli(["lock", "--checkout", repoDir], { stdout: () => {}, stderr: () => {} }), 0);
  assert.equal(runPackCli(["check", "--checkout", repoDir, "--require-lock"], { stdout: () => {}, stderr: () => {} }), 0);
  assert.equal(runPackCli(["validate", "--checkout", repoDir, "--require-lock"], { stdout: () => {}, stderr: () => {} }), 0);

  // CLI init in a fresh repo creates a locked valid starter pack
  const freshRepo = join(repoDir, "nested-init-project");
  mkdirSync(freshRepo, { recursive: true });
  assert.equal(runPackCli(["init", "--checkout", freshRepo], { stdout: () => {}, stderr: () => {} }), 0);
  assert.equal(runPackCli(["check", "--checkout", freshRepo, "--require-lock"], { stdout: () => {}, stderr: () => {} }), 0);
});

test("M3-SJ: deterministic lock key order, raw byte hashing, spaced/preload argv checks, comment-only waivers, and multiline templates", (t) => {
  const { repoDir, baseSha } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(repoDir, "scripts"), { recursive: true });
  mkdirSync(join(repoDir, "src/ui"), { recursive: true });

  // SJ-01 & SJ-02 & SJ-11: .dev-loop/Z.md (uppercase), binary bytes (0x80 vs 0x81), spaced script path, and --import= preload
  writeFileSync(join(repoDir, ".dev-loop/Z.md"), "- Uppercase Z checklist.\n", "utf8");
  writeFileSync(join(repoDir, "scripts/company check.mjs"), "process.exit(0);\n", "utf8");
  writeFileSync(join(repoDir, "scripts/preload.mjs"), "globalThis.__preloaded = true;\n", "utf8");
  const binScriptPath = join(repoDir, "scripts/bin-check.sh");
  writeFileSync(binScriptPath, Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x23, 0x80, 0x0a]), { mode: 0o755 });

  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "sj-pack",
        version: "1.0.0",
        specialistRoles: [
          {
            id: "z-role",
            focus: "Check Z.",
            triggerPaths: ["src/**"],
            checklistPath: ".dev-loop/Z.md",
          },
        ],
        validators: [
          {
            id: "spaced-and-preload",
            kind: "command",
            mode: "strict",
            argv: [process.execPath, "--import=./scripts/preload.mjs", "scripts/company check.mjs"],
          },
          {
            id: "raw-bytes",
            kind: "command",
            mode: "shadow",
            argv: ["scripts/bin-check.sh"],
          },
          {
            id: "ui-tokens",
            kind: "design-token-literals",
            mode: "strict",
            includePaths: ["src/ui/**"],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  // SJ-01: writePackLock + loadProjectPack must immediately agree on key sort order even with uppercase .dev-loop/Z.md
  const { lock } = writePackLock({ repoRoot: repoDir });
  assert.ok(lock.files["scripts/company check.mjs"], "spaced script path must be hashed in pack.lock.json");
  assert.ok(lock.files["scripts/preload.mjs"], "--import= preload script must be hashed in pack.lock.json");
  const loaded = loadProjectPack({ repoRoot: repoDir, requireLock: true });
  assert.equal(loaded.lockVerified, true);

  // SJ-02: mutating invalid UTF-8 byte 0x80 -> 0x81 must fail SHA-256 lock verification
  writeFileSync(binScriptPath, Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x23, 0x81, 0x0a]), { mode: 0o755 });
  assert.throws(() => loadProjectPack({ repoRoot: repoDir, requireLock: true }), /digest|hash|tamper|lock/i);
  // Restore 0x80
  writeFileSync(binScriptPath, Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x23, 0x80, 0x0a]), { mode: 0o755 });
  assert.equal(loadProjectPack({ repoRoot: repoDir, requireLock: true }).lockVerified, true);

  // SJ-11: escaping spaced script path, escaping --import=, and inline -e/--eval must fail validation
  for (const badArgv of [
    [process.execPath, "/outside/company check.mjs"],
    [process.execPath, "--import=../outside.mjs", "scripts/company check.mjs"],
    [process.execPath, "-e", "process.exit(0)"],
    [process.execPath, "--eval=process.exit(0)"],
  ]) {
    writeFileSync(
      join(repoDir, ".dev-loop/bad-pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "bad-pack",
        version: "1.0.0",
        validators: [{ id: "bad-cmd", kind: "command", argv: badArgv }],
      }),
      "utf8",
    );
    assert.throws(() => loadProjectPack({ repoRoot: repoDir, packPath: ".dev-loop/bad-pack.json" }), /escape|absolute|forbidden|eval|invalid/i);
  }

  // SJ-12 & SJ-13: executable asset URL must NOT waive strict literal; multiline template containing /* must NOT hide later literal
  writeFileSync(
    join(repoDir, "src/ui/AssetCard.tsx"),
    [
      "export const iconUrl = 'https://cdn.example.com/logo.svg';",
      "export const badAfterAsset = '12px';",
      "export const inlineAssetAndRaw = { src: 'https://cdn.example.com/bg.png', pad: '14px' };",
      "export const tpl = `first line /* not a block comment",
      "second line still in template`;",
      "export const afterMultilineTpl = '#abcdef';",
      "// See https://figma.com/file/999 for intentional exception",
      "export const citedByComment = '20px';",
      "",
    ].join("\n"),
    "utf8",
  );

  const vRes = runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  const uiFindings = vRes.results.find((r) => r.id === "ui-tokens").findings;
  const f12 = uiFindings.find((f) => f.literal === "12px");
  const f14 = uiFindings.find((f) => f.literal === "14px");
  const fHex = uiFindings.find((f) => f.literal === "#abcdef");
  const f20 = uiFindings.find((f) => f.literal === "20px");
  assert.ok(f12 && f12.citedExternalRef === false && f12.severity === "blocking");
  assert.ok(f14 && f14.citedExternalRef === false && f14.severity === "blocking");
  assert.ok(fHex && fHex.citedExternalRef === false && fHex.severity === "blocking");
  assert.ok(f20 && f20.citedExternalRef === true && f20.severity === "advisory");

  // M3-SJ-FU: command validator ignoring SIGTERM must be terminated promptly via SIGKILL at timeoutMs
  mkdirSync(join(repoDir, ".dev-loop/hang"), { recursive: true });
  writeFileSync(
    join(repoDir, "scripts/hang-ignore-term.mjs"),
    "process.on('SIGTERM', () => {}); setTimeout(() => process.exit(0), 2500);\n",
    "utf8",
  );
  writeFileSync(
    join(repoDir, ".dev-loop/hang/pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "hang-pack",
      version: "1.0.0",
      validators: [{ id: "hang-cmd", kind: "command", argv: [process.execPath, "scripts/hang-ignore-term.mjs"] }],
    }),
    "utf8",
  );
  const t0 = Date.now();
  assert.throws(
    () => runPackValidators({ repoRoot: repoDir, packPath: ".dev-loop/hang/pack.json", base: baseSha, head: "WORKTREE", timeoutMs: 150 }),
    /failed to execute|ETIMEDOUT|timed out/i,
  );
  assert.ok(Date.now() - t0 < 1200, "expected SIGKILL to enforce bounded validator deadline even when child ignores SIGTERM");
});

test("M3-CCR1: extensionless interpreter entry points, non-string secret bindings, CSS url() comments, hostile git diff config, and ++ hunk lines", (t) => {
  const { repoDir, outsideDir, baseSha } = makeTempRepo(t);

  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(repoDir, "src/ui"), { recursive: true });
  writeFileSync(join(outsideDir, "evil-entry"), "process.exit(0);\n", "utf8");
  symlinkSync(join(outsideDir, "evil-entry"), join(repoDir, "check-escape"));

  // 1a. Extensionless interpreter entry point symlink escape must fail containment
  writeFileSync(
    join(repoDir, ".dev-loop/escape-pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "escape-pack",
      version: "1.0.0",
      validators: [{ id: "extless-escape", kind: "command", argv: ["node", "check-escape"] }],
    }),
    "utf8",
  );
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir, packPath: ".dev-loop/escape-pack.json" }),
    /escape|symlink|regular file/i,
  );

  // 1b & 2. Extensionless repo-root entry point is hashed in pack.lock.json, shell -eu / node --inspect-port / deno run work, and numeric/boolean secret bindings are redacted
  mkdirSync(join(repoDir, "scripts"), { recursive: true });
  writeFileSync(join(repoDir, "check"), "process.exit(0);\n", "utf8");
  writeFileSync(join(repoDir, "scripts/ok.sh"), "#!/usr/bin/env bash\nexit 0\n", "utf8");
  writeFileSync(join(repoDir, "scripts/ok.ts"), "export {};\n", "utf8");
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "ccr-pack",
      version: "1.0.0",
      bindings: {
        password: 12345678,
        apiToken: 999999,
        clientSecret: true,
        retryCount: 3,
      },
      validators: [
        { id: "extless-cmd", kind: "command", argv: ["node", "check"] },
        { id: "shell-eu", kind: "command", argv: ["bash", "-eu", "scripts/ok.sh"] },
        { id: "inspect-port", kind: "command", argv: ["node", "--inspect-port", "9229", "check"] },
        { id: "ui-tokens", kind: "design-token-literals", mode: "strict", includePaths: ["src/ui/**"] },
      ],
    }),
    "utf8",
  );
  mkdirSync(join(repoDir, ".dev-loop/interp"), { recursive: true });
  writeFileSync(
    join(repoDir, ".dev-loop/interp/pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "interp-pack",
      version: "1.0.0",
      validators: [
        { id: "deno-run", kind: "command", argv: ["deno", "run", "--allow-read", "scripts/ok.ts"] },
        { id: "bun-run", kind: "command", argv: ["bun", "run", "scripts/ok.ts"] },
        { id: "bun-direct", kind: "command", argv: ["bun", "scripts/ok.ts"] },
        { id: "py-ignore-env", kind: "command", argv: ["python3", "-E", "-I", "scripts/ok.ts"] },
        { id: "ruby-enc", kind: "command", argv: ["ruby", "-E", "UTF-8", "scripts/ok.ts"] },
        { id: "two-file-args", kind: "command", argv: ["node", "--watch-path", "README.md", "scripts/ok.sh"] },
      ],
    }),
    "utf8",
  );
  writeFileSync(join(repoDir, "README.md"), "# readme\n", "utf8");
  const interpLock = writePackLock({ repoRoot: repoDir, packPath: ".dev-loop/interp/pack.json" }).lock;
  assert.ok(Object.hasOwn(interpLock.files, "scripts/ok.ts"), "deno/bun/python/ruby entry script must be hashed in pack.lock.json");
  assert.ok(Object.hasOwn(interpLock.files, "README.md") && Object.hasOwn(interpLock.files, "scripts/ok.sh"), "both operand and secondary script must be hashed in pack.lock.json");

  // Revision-backed loadProjectPack must use readFileAtRev (not live worktree directory state) for post-entry file operands
  mkdirSync(join(repoDir, "cfg-live-clash"), { recursive: true });
  const revManifest = JSON.stringify({
    schemaVersion: 1,
    packId: "rev-pack",
    version: "1.0.0",
    validators: [{ id: "two-arg", kind: "command", argv: ["node", "README.md", "cfg-live-clash"] }],
  });
  const shaHex = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");
  const revFiles = new Map([
    [".dev-loop/pack.json", revManifest],
    ["README.md", "# readme\n"],
    ["cfg-live-clash", "export default 1;\n"],
    [
      ".dev-loop/pack.lock.json",
      JSON.stringify({
        schemaVersion: 1,
        packId: "rev-pack",
        files: {
          ".dev-loop/pack.json": shaHex(revManifest),
          "README.md": shaHex("# readme\n"),
          "cfg-live-clash": shaHex("export default 1;\n"),
        },
      }),
    ],
  ]);
  assert.equal(
    loadProjectPack({ repoRoot: repoDir, requireLock: true, readFileAtRev: (rel) => revFiles.get(rel) ?? null }).packId,
    "rev-pack",
  );
  for (const badArgv of [
    ["bash", "-euc", "echo nope"],
    ["php", "-r", "echo 1;"],
    ["perl", "-E", "say 1"],
    ["ruby", "-I", "/tmp", "scripts/ok.ts"],
    ["deno", "eval", "1+1"],
    ["bun", "eval", "1+1"],
    ["node", "--redirect-warnings", "README.md", join(outsideDir, "evil-entry")],
    ["node", "--watch-path", "README.md", join(outsideDir, "evil-entry")],
    ["node", "--watch-path", "README.md", "check-escape"],
    ["node", "check", join(outsideDir, "evil-entry")],
    ["node", "check", "check-escape"],
  ]) {
    writeFileSync(join(repoDir, ".dev-loop/bad-eval.json"), JSON.stringify({ schemaVersion: 1, packId: "bad", version: "1.0.0", validators: [{ id: "bad-cmd", kind: "command", argv: badArgv }] }), "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: repoDir, packPath: ".dev-loop/bad-eval.json" }), /eval|forbidden|escape|absolute|missing/i, `expected rejection for ${JSON.stringify(badArgv)}`);
  }
  const { lock } = writePackLock({ repoRoot: repoDir });
  assert.ok(Object.hasOwn(lock.files, "check"), "extensionless interpreter entry script must be hashed in pack.lock.json");
  assert.ok(Object.hasOwn(lock.files, "scripts/ok.sh"), "bash -eu script must be hashed in pack.lock.json");

  const loaded = loadProjectPack({ repoRoot: repoDir, requireLock: true });
  assert.equal(loaded.bindings.password, "[REDACTED]");
  assert.equal(loaded.bindings.apiToken, "[REDACTED]");
  assert.equal(loaded.bindings.clientSecret, "[REDACTED]");
  assert.equal(loaded.bindings.retryCount, 3);

  // Tampering with extensionless 'check' invalidates --require-lock
  writeFileSync(join(repoDir, "check"), "process.exit(1);\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: repoDir, requireLock: true }), /digest|lock/i);
  writeFileSync(join(repoDir, "check"), "process.exit(0);\n", "utf8");

  // 3, 4, 5. CSS unquoted url(https://...), hostile git diff config, and ++ / ++ space hunk lines
  writeFileSync(
    join(repoDir, "src/ui/Card.css"),
    [
      ".card { background: url(https://cdn.example/a.png); padding: 14px; color: #abcdef; }",
      "/* Intentional upstream exception: https://figma.com/file/777 */",
      ".waived { margin: 18px; }",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repoDir, "src/ui/Counter.tsx"),
    [
      "let counter = 0;",
      "export function bump() {",
      "  return counter;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  git(repoDir, ["add", "src/ui/Counter.tsx"]);
  git(repoDir, ["commit", "-q", "-m", "seed Counter.tsx"]);
  const counterBaseSha = git(repoDir, ["rev-parse", "HEAD"]);

  // Apply hostile git diff config in repo
  git(repoDir, ["config", "color.ui", "always"]);
  git(repoDir, ["config", "color.diff", "always"]);
  git(repoDir, ["config", "diff.mnemonicPrefix", "true"]);
  git(repoDir, ["config", "diff.interHunkContext", "3"]);

  // Modify tracked Counter.tsx with ++counter; and ++ counter; followed by a raw hex literal
  writeFileSync(
    join(repoDir, "src/ui/Counter.tsx"),
    [
      "let counter = 0;",
      "export function bump() {",
      "++counter;",
      "++ counter;",
      "const rawColor = '#fedcba';",
      "  return rawColor + counter;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );

  const res = runPackValidators({ repoRoot: repoDir, base: counterBaseSha, head: "WORKTREE", strict: true, requireLock: true });
  const findings = res.results.find((r) => r.id === "ui-tokens").findings;
  const css14 = findings.find((f) => f.file === "src/ui/Card.css" && f.literal === "14px");
  const cssHex = findings.find((f) => f.file === "src/ui/Card.css" && f.literal === "#abcdef");
  const cssWaived = findings.find((f) => f.file === "src/ui/Card.css" && f.literal === "18px");
  const tsxHex = findings.find((f) => f.file === "src/ui/Counter.tsx" && f.literal === "#fedcba");

  assert.ok(css14 && css14.severity === "blocking", "CSS 14px after url(https://...) must be caught as blocking");
  assert.ok(cssHex && cssHex.severity === "blocking", "CSS #abcdef after url(https://...) must be caught as blocking");
  assert.ok(cssWaived && cssWaived.citedExternalRef === true && cssWaived.severity === "advisory", "CSS /* https://... */ block comment still waives");
  assert.ok(tsxHex && tsxHex.line === 5 && tsxHex.severity === "blocking", "Tracked diff under color.ui=always, mnemonicPrefix, and ++ lines must catch #fedcba at line 5");
  void baseSha;
});

test("M3-CCR2: post-entry relative --flag=file lock/containment, integer-named root file lock roundtrip, and JS/TS regex literals before raw tokens", (t) => {
  const { repoDir, outsideDir, baseSha } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(repoDir, "src/ui"), { recursive: true });

  // 1. Escaping symlink in post-entry --policy=escape-policy.mjs must fail containment
  writeFileSync(join(repoDir, "driver.mjs"), "process.exit(0);\n", "utf8");
  writeFileSync(join(outsideDir, "outside-policy.mjs"), "export default {};\n", "utf8");
  symlinkSync(join(outsideDir, "outside-policy.mjs"), join(repoDir, "escape-policy.mjs"));
  writeFileSync(
    join(repoDir, ".dev-loop/escape-flag.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "escape-flag",
      version: "1.0.0",
      validators: [{ id: "flag-escape", kind: "command", argv: ["node", "driver.mjs", "--policy=escape-policy.mjs"] }],
    }),
    "utf8",
  );
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir, packPath: ".dev-loop/escape-flag.json" }),
    /escape|symlink|regular file/i,
  );

  // 1b + 2. Relative --policy=policy.mjs is hashed in pack.lock.json AND integer-named root file "123" roundtrips cleanly
  writeFileSync(join(repoDir, "policy.mjs"), "export const v = 1;\n", "utf8");
  writeFileSync(join(repoDir, "123"), "process.exit(0);\n", "utf8");
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "ccr2-pack",
        version: "1.0.0",
        validators: [
          { id: "flag-file", kind: "command", argv: ["node", "driver.mjs", "--policy=policy.mjs"] },
          { id: "int-root", kind: "command", argv: ["node", "123"] },
          { id: "ui-tokens", kind: "design-token-literals", mode: "strict", includePaths: ["src/ui/**"] },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  const { lock } = writePackLock({ repoRoot: repoDir });
  assert.ok(Object.hasOwn(lock.files, "policy.mjs"), "relative --policy=policy.mjs operand must be hashed in pack.lock.json");
  assert.ok(Object.hasOwn(lock.files, "123"), "integer-named root file '123' must be hashed in pack.lock.json");
  assert.equal(loadProjectPack({ repoRoot: repoDir, requireLock: true }).lockVerified, true);

  // Mutating policy.mjs must fail --require-lock
  writeFileSync(join(repoDir, "policy.mjs"), "export const v = 2;\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: repoDir, requireLock: true }), /digest|lock/i);
  writeFileSync(join(repoDir, "policy.mjs"), "export const v = 1;\n", "utf8");
  assert.equal(loadProjectPack({ repoRoot: repoDir, requireLock: true }).lockVerified, true);

  // 3. JS/TS regex literals containing /* and // must not swallow subsequent raw token literals
  writeFileSync(
    join(repoDir, "src/ui/RegexCheck.ts"),
    [
      "export const hasCommentChar = /[/*]/.test('x');",
      "export const hasSlashSlash = /\\/\\//.test('x');",
      "export function checkRx(v: string) { return /a\\*b/.test(v); }",
      "export const rawAfterRegex = '#abcdef';",
      "export const gapAfterRegex = '16px';",
      "export const ratio = 10 / /* https://figma.com/file/123 */ 2; export const waivedPx = '22px';",
      "export const postInc = count++ / 2; // https://figma.com/file/456",
      "export const waivedAfterInc = '24px';",
      "export const mlDiv = 10",
      "  / 2; // https://figma.com/file/901",
      "export const waivedAfterMlDiv = '28px';",
      "export const mlBlock = (100",
      "  / 2); /* multiline comment with #fedcba",
      "  and 30px inside block comment */",
      "if (rawAfterRegex)",
      "  /[/*]/.test(rawAfterRegex);",
      "export const afterIfRegex = '#123456';",
      `if (${Array.from({ length: 12 }, (_, idx) => `Boolean(rawAfterRegex_${idx}_longIdentifierSegment)`).join(" &&\n    ")})`,
      "  /[/*]/.test(rawAfterRegex);",
      "export const afterLongIfRegex = '#abcdef01';",
      "else /[/*]/.test(gapAfterRegex); export const afterElseRegex = '#654321';",
      "export const fnDiv = Math.max(10, 4)",
      "  / 2; // https://figma.com/file/902",
      "export const waivedAfterFnDiv = '32px';",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repoDir, "src/ui/JsxCheck.tsx"),
    [
      "export const View = () => <Box>text</Box>; // https://figma.com/file/789",
      "export const waivedAfterJsx = '26px';",
      "",
    ].join("\n"),
    "utf8",
  );

  const vRes = runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  const findings = vRes.results.find((r) => r.id === "ui-tokens").findings;
  const fHex = findings.find((f) => f.literal === "#abcdef");
  const f16 = findings.find((f) => f.literal === "16px");
  const f22 = findings.find((f) => f.literal === "22px");
  const f24 = findings.find((f) => f.literal === "24px");
  const f26 = findings.find((f) => f.literal === "26px");
  const f28 = findings.find((f) => f.literal === "28px");
  const f32 = findings.find((f) => f.literal === "32px");
  assert.ok(fHex && fHex.severity === "blocking", "#abcdef after /[/*]/ regex literal must be caught as blocking");
  assert.ok(f16 && f16.severity === "blocking", "16px after /[/*]/ regex literal must be caught as blocking");
  assert.ok(f22 && f22.citedExternalRef === true && f22.severity === "advisory", "division followed by /* https://... */ comment still waives 22px");
  assert.ok(f24 && f24.citedExternalRef === true && f24.severity === "advisory", "count++ / 2 followed by // https://... still waives 24px");
  assert.ok(f26 && f26.citedExternalRef === true && f26.severity === "advisory", "JSX </Box> followed by // https://... still waives 26px");
  assert.ok(f28 && f28.citedExternalRef === true && f28.severity === "advisory", "multiline 10 \\n / 2 followed by // https://... waives 28px");
  assert.equal(findings.find((f) => f.literal === "#fedcba" || f.literal === "30px"), undefined, "multiline (100 \\n / 2); /* ... */ keeps #fedcba and 30px inside block comment");
  assert.ok(findings.find((f) => f.literal === "#123456" && f.severity === "blocking"), "#123456 after multiline if (...) \\n /[/*]/ must stay blocking");
  assert.ok(findings.find((f) => f.literal === "#abcdef01" && f.severity === "blocking"), "#abcdef01 after >300-char multiline if (...) \\n /[/*]/ must stay blocking");
  assert.ok(findings.find((f) => f.literal === "#654321" && f.severity === "blocking"), "#654321 after else /[/*]/ must stay blocking");
  assert.ok(f32 && f32.citedExternalRef === true && f32.severity === "advisory", "Math.max(10, 4) \\n / 2 followed by // https://... waives 32px");
});

test("M3-CCR3: absolute directory symlink ancestor escape, hard-linked pack.lock.json refusal, and git textconv diff bypass", async (t) => {
  await t.test("1. rejects absolute and trailing-slash directory operands whose in-repo ancestor symlink escapes repoRoot", (t2) => {
    const { repoDir, outsideDir } = makeTempRepo(t2);
    const realRepoDir = realpathSync(repoDir);
    const realOutsideDir = realpathSync(outsideDir);
    mkdirSync(join(realRepoDir, ".dev-loop"), { recursive: true });
    mkdirSync(join(realRepoDir, "real-policy"), { recursive: true });
    mkdirSync(join(realOutsideDir, "policy"), { recursive: true });
    writeFileSync(join(realRepoDir, "driver.mjs"), "process.exit(0);\n", "utf8");
    symlinkSync(realOutsideDir, join(realRepoDir, "link"));
    symlinkSync(join(realRepoDir, "real-policy"), join(realRepoDir, "in-repo-link"));

    for (const badArg of [
      `--policy-dir=${join(realRepoDir, "link/policy")}`,
      join(realRepoDir, "link/policy"),
      "link/policy/",
      "--policy-dir=link/policy/",
    ]) {
      writeFileSync(
        join(realRepoDir, ".dev-loop/escape-dir.json"),
        JSON.stringify({
          schemaVersion: 1,
          packId: "escape-dir",
          version: "1.0.0",
          validators: [{ id: "dir-escape", kind: "command", argv: ["node", "driver.mjs", badArg] }],
        }),
        "utf8",
      );
      assert.throws(
        () => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/escape-dir.json" }),
        /escape|symlink/i,
        `expected symlink escape rejection for ${badArg}`,
      );
    }

    // Contained in-repo symlink directory remains allowed and records real-policy in referencedFiles
    writeFileSync(
      join(realRepoDir, ".dev-loop/pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "ok-dir",
        version: "1.0.0",
        validators: [{ id: "dir-ok", kind: "command", argv: ["node", "driver.mjs", `--policy-dir=${join(realRepoDir, "in-repo-link")}`] }],
      }),
      "utf8",
    );
    writePackLock({ repoRoot: realRepoDir });
    const loaded = loadProjectPack({ repoRoot: realRepoDir, requireLock: true });
    assert.equal(loaded.lockVerified, true);
    assert.ok(loaded.referencedFiles.includes("real-policy"));
  });

  await t.test("2. refuses to overwrite hard-linked pack.lock.json (st.nlink > 1)", (t2) => {
    const { repoDir, outsideDir } = makeTempRepo(t2);
    mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
    writeFileSync(
      join(repoDir, ".dev-loop/pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "hl-pack", version: "1.0.0" }),
      "utf8",
    );
    const victimPath = join(outsideDir, "external-victim.json");
    writeFileSync(victimPath, "DO NOT OVERWRITE\n", "utf8");
    const lockPath = join(repoDir, ".dev-loop/pack.lock.json");
    linkSync(victimPath, lockPath);

    assert.throws(() => writePackLock({ repoRoot: repoDir }), /hard-link|non-regular/i);
    assert.equal(readFileSync(victimPath, "utf8"), "DO NOT OVERWRITE\n");
    assert.equal(runPackCli(["lock", "--checkout", repoDir], { stdout: () => {}, stderr: () => {} }), 2);
    assert.equal(readFileSync(victimPath, "utf8"), "DO NOT OVERWRITE\n");

    unlinkSync(lockPath);
    assert.equal(runPackCli(["lock", "--checkout", repoDir], { stdout: () => {}, stderr: () => {} }), 0);
  });

  await t.test("3. passes --no-textconv to git diff so textconv drivers cannot hide added raw literals", (t2) => {
    const { repoDir } = makeTempRepo(t2);
    mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
    mkdirSync(join(repoDir, "src/ui"), { recursive: true });
    writeFileSync(
      join(repoDir, ".dev-loop/pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "tc-pack",
        version: "1.0.0",
        validators: [{ id: "ui-tokens", kind: "design-token-literals", mode: "strict", includePaths: ["src/ui/**"] }],
      }),
      "utf8",
    );
    writeFileSync(join(repoDir, ".gitattributes"), "*.tsx diff=stripall\n", "utf8");
    writeFileSync(join(repoDir, "src/ui/TextconvCard.tsx"), "export const v = 1;\n", "utf8");
    git(repoDir, ["add", ".gitattributes", "src/ui/TextconvCard.tsx"]);
    git(repoDir, ["commit", "-q", "-m", "seed textconv fixture"]);
    const tcBaseSha = git(repoDir, ["rev-parse", "HEAD"]);
    git(repoDir, ["config", "diff.stripall.textconv", "true"]);

    writeFileSync(
      join(repoDir, "src/ui/TextconvCard.tsx"),
      "export const v = 1;\nexport const rawHex = '#112233';\n",
      "utf8",
    );

    const res = runPackValidators({ repoRoot: repoDir, base: tcBaseSha, head: "WORKTREE", strict: true });
    const findings = res.results.find((r) => r.id === "ui-tokens").findings;
    const hexFinding = findings.find((f) => f.file === "src/ui/TextconvCard.tsx" && f.literal === "#112233");
    assert.ok(hexFinding && hexFinding.line === 2 && hexFinding.severity === "blocking");
  });
});

test("M3-CCR4: redacts quoted credential values with whitespace and escaped quotes in non-secret bindings in O(N) time", (t) => {
  const { repoDir } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  writeFileSync(
    join(repoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "ccr4-pack",
        version: "1.0.0",
        bindings: {
          connection: 'host=db password="correct horse \\"battery\\" staple" mode=ro',
          dsn: "host=db password='correct horse \\'battery\\' staple' mode=ro",
          backtickConn: "host=db api_key=`correct horse \\`battery\\` staple` mode=ro",
          multiConn: 'user=svc secret="phrase with slash\\\\" token=unquoted_secret_token_99 mode=rw',
          emptyThenReal: 'password="" secret="correct horse battery staple" mode=ro',
          shortQuoted: 'host=db passwd="s3cr3t" mode=ro',
          jsonSingleConn: JSON.stringify({ conn: "password='alpha \\'BRAVO\\' CHARLIE' mode=ro" }),
          jsonBacktickConn: JSON.stringify({ conn: "api_key=`alpha \\`BRAVO\\` CHARLIE` mode=ro" }),
          jsonSingleSlash: JSON.stringify({ conn: "password='slash\\\\' mode=ro" }),
          backslashEarly: "host=db password=abc\\defghijklmnop mode=ro",
          backslashLate: "host=db password=abcdefgh\\ijklmnop mode=ro",
        },
        specialistRoles: [
          {
            id: "json-focus-audit",
            focus: JSON.stringify({
              auth: "Bearer 'alpha \\'BRAVO\\' CHARLIE' and Basic `delta \\`ECHO\\` FOXTROT` and Bearer abc\\defghijklmnop and Basic abcdefgh\\ijklmnop mode=ro",
            }),
            triggerPaths: ["src/**"],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  const pack = loadProjectPack({ repoRoot: repoDir });
  assert.equal(pack.bindings.connection, 'host=db password="[REDACTED]" mode=ro');
  assert.equal(pack.bindings.dsn, "host=db password='[REDACTED]' mode=ro");
  assert.equal(pack.bindings.backtickConn, "host=db api_key=`[REDACTED]` mode=ro");
  assert.equal(pack.bindings.multiConn, 'user=svc secret="[REDACTED]" token=[REDACTED] mode=rw');
  assert.equal(pack.bindings.emptyThenReal, 'password="" secret="[REDACTED]" mode=ro');
  assert.equal(pack.bindings.shortQuoted, 'host=db passwd="[REDACTED]" mode=ro');
  assert.equal(pack.bindings.jsonSingleConn, '{"conn":"password=\'[REDACTED]\' mode=ro"}');
  assert.equal(pack.bindings.jsonBacktickConn, '{"conn":"api_key=`[REDACTED]` mode=ro"}');
  assert.equal(pack.bindings.jsonSingleSlash, '{"conn":"password=\'[REDACTED]\' mode=ro"}');
  assert.equal(pack.bindings.backslashEarly, "host=db password=[REDACTED] mode=ro");
  assert.equal(pack.bindings.backslashLate, "host=db password=[REDACTED] mode=ro");
  assert.equal(
    pack.specialistRoles[0].focus,
    '{"auth":"Bearer \'[REDACTED]\' and Basic `[REDACTED]` and Bearer [REDACTED] and Basic [REDACTED] mode=ro"}',
  );

  assert.equal(
    sanitizeSecretText('{"host":"db","password":"correct horse \\"battery\\" staple","mode":"ro"}'),
    '{"host":"db","password":"[REDACTED]","mode":"ro"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ conn: 'host=db password="correct horse \\"battery\\" staple" mode=ro' })),
    '{"conn":"host=db password=\\"[REDACTED]\\" mode=ro"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ conn: 'host=db password="slash\\\\" mode=ro' })),
    '{"conn":"host=db password=\\"[REDACTED]\\" mode=ro"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ auth: "Bearer 'alpha \\'BRAVO\\' CHARLIE' tail" })),
    '{"auth":"Bearer \'[REDACTED]\' tail"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ auth: "Bearer `alpha \\`BRAVO\\` CHARLIE` tail" })),
    '{"auth":"Bearer `[REDACTED]` tail"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ auth: "Basic 'alpha \\'BRAVO\\' CHARLIE' tail" })),
    '{"auth":"Basic \'[REDACTED]\' tail"}',
  );
  assert.equal(
    sanitizeSecretText(JSON.stringify({ auth: "Basic `alpha \\`BRAVO\\` CHARLIE` tail" })),
    '{"auth":"Basic `[REDACTED]` tail"}',
  );
  assert.equal(
    sanitizeSecretText(`It's broken: ${JSON.stringify({ conn: "password='alpha \\'BRAVO\\' CHARLIE' mode=ro" })}`),
    'It\'s broken: {"conn":"password=\'[REDACTED]\' mode=ro"}',
  );
  assert.equal(
    sanitizeSecretText('{"conn":"password=\'alpha \\\\\'BRAVO', 240),
    '{"conn":"password=\'[REDACTED]\'',
  );
  assert.equal(
    sanitizeSecretText('Authorization: Bearer "correct horse \\"battery\\" staple"'),
    'Authorization: Bearer "[REDACTED]"',
  );
  assert.equal(
    sanitizeSecretText('host=db password="unclosed secret phrase with spaces', 240),
    'host=db password="[REDACTED]"',
  );
  assert.equal(sanitizeSecretText("password=abc\\defghijklmnop"), "password=[REDACTED]");
  assert.equal(sanitizeSecretText("password=abcdefgh\\ijklmnop"), "password=[REDACTED]");
  assert.equal(sanitizeSecretText("Bearer abc\\defghijklmnop"), "Bearer [REDACTED]");
  assert.equal(sanitizeSecretText("Bearer abcdefgh\\ijklmnop"), "Bearer [REDACTED]");
  assert.equal(sanitizeSecretText("Basic abc\\defghijklmnop"), "Basic [REDACTED]");
  assert.equal(sanitizeSecretText("Basic abcdefgh\\ijklmnop"), "Basic [REDACTED]");
  assert.equal(
    sanitizeSecretText('\\"conn\\":\\"password=abc\\\\defghijklmnop\\"'),
    '\\"conn\\":\\"password=[REDACTED]\\"',
  );

  const t0 = performance.now();
  for (const adv of [
    `password="${"correct horse ".repeat(5000)}`,
    `${'password="" '.repeat(5000)}`,
    `connection=${"token_".repeat(20000)}`,
    `"${'\\"'.repeat(2500)}password=`,
    `{"conn":"${"password='' ".repeat(2000)}"}`,
    `password=${"\\".repeat(20000)}"`,
    `password=${"\\".repeat(5)}"`,
  ]) {
    sanitizeSecretText(adv);
  }
  assert.ok(performance.now() - t0 < 100, "sanitizeSecretText must stay linear-time on adversarial inputs");
});

test("M3-MERGE-R1: writePackLock replaces pack.lock.json atomically and sanitizeSecretText redacts glpat and boundary URLs", (t) => {
  const rawRoot = mkdtempSync(join(tmpdir(), "pack-atomic-"));
  t.after(() => {
    try { chmodSync(join(rawRoot, ".dev-loop"), 0o755); } catch {}
    rmSync(rawRoot, { recursive: true, force: true });
  });
  const root = realpathSync(rawRoot);
  mkdirSync(join(root, ".dev-loop"), { recursive: true });
  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "atomic-pack", version: "1.0.0" }, null, 2),
    "utf8",
  );

  const { lockPath } = writePackLock({ repoRoot: root });
  const oldBytes = readFileSync(lockPath, "utf8");
  const fd = openSync(lockPath, "r");
  t.after(() => { try { closeSync(fd); } catch {} });
  const inoBefore = fstatSync(fd).ino;

  // Updating lock must write to a temp file + rename so concurrent readers keep old inode intact
  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "atomic-pack", version: "1.0.1" }, null, 2),
    "utf8",
  );
  writePackLock({ repoRoot: root });
  assert.notEqual(statSync(lockPath).ino, inoBefore, "writePackLock must atomically replace inode via rename");
  const fdBuf = Buffer.alloc(Buffer.byteLength(oldBytes));
  const bytesRead = readSync(fd, fdBuf, 0, fdBuf.length, 0);
  assert.equal(fdBuf.subarray(0, bytesRead).toString("utf8"), oldBytes);
  assert.deepEqual(readdirSync(join(root, ".dev-loop")).sort(), ["pack.json", "pack.lock.json"]);

  // Failed temp write in read-only directory must leave existing valid 1.0.1 lock untouched
  const v101Bytes = readFileSync(lockPath, "utf8");
  writeFileSync(
    join(root, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "atomic-pack", version: "1.0.2" }, null, 2),
    "utf8",
  );
  if (process.getuid?.() !== 0) {
    chmodSync(join(root, ".dev-loop"), 0o555);
    assert.throws(() => writePackLock({ repoRoot: root }));
    chmodSync(join(root, ".dev-loop"), 0o755);
    assert.equal(readFileSync(lockPath, "utf8"), v101Bytes);
  }

  // Pre-truncation URL userinfo (including >4KB passwords and apostrophes) and GitLab glpat- redaction
  const boundaryUrl = `${"x".repeat(366)} https://svc:BoundaryLeakSecret99@gitlab.corp.internal/api/v4/projects`;
  const sanitizedUrl = sanitizeSecretText(boundaryUrl, 400);
  assert.ok(!sanitizedUrl.includes("Bounda"), `leaked boundary URL password: ${sanitizedUrl}`);
  const hugeUrl = `${"x".repeat(366)} https://svc:${"BoundaryLeakSecret99".repeat(300)}@gitlab.corp.internal/api`;
  assert.ok(!sanitizeSecretText(hugeUrl, 400).includes("Bounda"), "must redact >4KB URL password before input slice");
  const jsonPrefix = '{"conn":"https://svc:';
  const padTo262143 = `${"BoundaryLeakSecret99".repeat(13106)}${"a".repeat(262_143 - jsonPrefix.length - 20 * 13106)}`;
  const splitEscJson = `${jsonPrefix}${padTo262143}\\u0027@gitlab.corp.internal/api"}`;
  assert.equal(splitEscJson[262_143], "\\");
  assert.doesNotThrow(() => JSON.parse(splitEscJson));
  assert.ok(!sanitizeSecretText(splitEscJson, 400).includes("Bounda"), "must redact URL password when 256KB cap splits JSON escape");
  const unicodeSchemePrefix = '{"conn":"https:\\u002f\\u002fsvc:';
  const padUnicode = `${"BoundaryLeakSecret99".repeat(13105)}${"a".repeat(262_141 - unicodeSchemePrefix.length - 20 * 13105)}`;
  const splitUnicodeJson = `${unicodeSchemePrefix}${padUnicode}\\u0027@gitlab.corp.internal/api"}`;
  assert.equal(splitUnicodeJson.slice(262_141, 262_144), "\\u0");
  assert.doesNotThrow(() => JSON.parse(splitUnicodeJson));
  assert.ok(!sanitizeSecretText(splitUnicodeJson, 400).includes("Bounda"), "must redact unicode-escaped JSON URL split mid-escape at 256KB cap");
  const sqPrefix = "conn='https:\\u002f\\u002fsvc:";
  const splitSq = `${sqPrefix}${"BoundaryLeakSecret99".repeat(13105)}${"a".repeat(262_141 - sqPrefix.length - 20 * 13105)}\\u0027@gitlab.corp.internal/api'`;
  assert.equal(splitSq.slice(262_141, 262_144), "\\u0");
  assert.ok(!sanitizeSecretText(splitSq, 400).includes("Bounda"), "must redact unicode-escaped single-quoted URL split mid-escape at 256KB cap");
  const btPrefix = "conn=`https:\\u002f\\u002fsvc:";
  const splitBt = `${btPrefix}${"BoundaryLeakSecret99".repeat(13105)}${"a".repeat(262_141 - btPrefix.length - 20 * 13105)}\\u0027@gitlab.corp.internal/api\``;
  assert.equal(splitBt.slice(262_141, 262_144), "\\u0");
  assert.ok(!sanitizeSecretText(splitBt, 400).includes("Bounda"), "must redact unicode-escaped backtick URL split mid-escape at 256KB cap");
  const hexSqPrefix = "conn='https:\\x2f\\x2fsvc:";
  const splitHexSq = `${hexSqPrefix}${"BoundaryLeakSecret99".repeat(13105)}${"a".repeat(262_142 - hexSqPrefix.length - 20 * 13105)}\\x27@gitlab.corp.internal/api'`;
  assert.equal(splitHexSq.slice(262_142, 262_144), "\\x");
  assert.ok(!sanitizeSecretText(splitHexSq, 400).includes("Bounda"), "must redact hex-escaped single-quoted URL split mid-escape at 256KB cap");
  const splitUserUrl = `https://${"BoundaryLeakSecret99".repeat(13106)}${"a".repeat(15)}\\x:pass@gitlab.corp.internal/api`;
  assert.equal(splitUserUrl[262_143], "\\");
  assert.ok(!sanitizeSecretText(splitUserUrl, 400).includes("Bounda"), "must redact >256KB URL username split at escape");
  assert.equal(
    sanitizeSecretText("https://svc:p'assSecret99@gitlab.corp.internal/api"),
    "https://[REDACTED]@gitlab.corp.internal/api",
  );
  assert.equal(
    sanitizeSecretText('{"url":"https://svc:p\'assSecret99@gitlab.corp.internal/api"}'),
    '{"url":"https://[REDACTED]@gitlab.corp.internal/api"}',
  );
  assert.equal(
    sanitizeSecretText("GitLab error: glpat-AbCdEfGhIjKlMnOpQrSt1234 rejected"),
    "GitLab error: [REDACTED] rejected",
  );
});

test("M3-CCR5-PACK: recognizes arrow-function regex literals before hex tokens and redacts signal-killed validator stderr", (t) => {
  const { repoDir, baseSha } = makeTempRepo(t);
  mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(repoDir, "src"), { recursive: true });
  writeFileSync(
    join(repoDir, "src", "widget.ts"),
    "export const matches = value => /[/*]/.test(value);\nexport const color = '#abcdef';\n",
    "utf8",
  );
  writeFileSync(
    join(repoDir, ".dev-loop", "sigterm-leak.mjs"),
    'process.stderr.write("fatal: password=syntheticCredential123456\\n"); process.kill(process.pid, "SIGTERM");\n',
    "utf8",
  );
  writeFileSync(
    join(repoDir, ".dev-loop", "pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "ccr5-pack",
        version: "1.0.0",
        validators: [{ id: "tokens", kind: "design-token-literals", mode: "strict", includePaths: ["src/**"] }],
      },
      null,
      2,
    ),
    "utf8",
  );
  const res = runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: true });
  assert.equal(res.blockingCount, 1);
  assert.equal(res.results[0].findings[0]?.literal, "#abcdef");

  writeFileSync(
    join(repoDir, ".dev-loop", "pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "ccr5-pack",
        version: "1.0.0",
        validators: [{ id: "sigterm-val", kind: "command", mode: "strict", argv: [process.execPath, ".dev-loop/sigterm-leak.mjs"] }],
      },
      null,
      2,
    ),
    "utf8",
  );
  assert.throws(
    () => runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: true }),
    (err) => {
      assert.ok(!err.message.includes("syntheticCredential123456"), `leaked credential in error: ${err.message}`);
      assert.match(err.message, /\[REDACTED\]/);
      return true;
    },
  );
  const cliErr = [];
  const cliCode = runPackCli(["run-validators", "--repo-root", repoDir, "--base", baseSha, "--head", "WORKTREE", "--strict"], {
    stdout: () => {},
    stderr: (s) => cliErr.push(s),
  });
  assert.equal(cliCode, 2);
  assert.ok(!cliErr.join("").includes("syntheticCredential123456"), `leaked credential on stderr: ${cliErr.join("")}`);
  assert.match(cliErr.join(""), /\[REDACTED\]/);

  writeFileSync(
    join(repoDir, ".dev-loop", "pack.json"),
    '{"schemaVersion":1,"bindings":{"password":                    AbCd1234}}',
    "utf8",
  );
  assert.throws(
    () => loadProjectPack({ repoRoot: repoDir, skipLockVerify: true }),
    (err) => {
      assert.ok(!err.message.includes("AbCd1234"), `leaked JSON excerpt secret in error: ${err.message}`);
      assert.match(err.message, /Invalid JSON in \.dev-loop\/pack\.json/);
      return true;
    },
  );
  const badJsonErr = [];
  assert.equal(runPackCli(["validate", "--repo-root", repoDir], { stdout: () => {}, stderr: (s) => badJsonErr.push(s) }), 2);
  assert.match(badJsonErr.join(""), /Invalid JSON in \.dev-loop\/pack\.json/);
  assert.ok(!badJsonErr.join("").includes("AbCd1234"), `leaked JSON excerpt secret on CLI stderr: ${badJsonErr.join("")}`);
});

test("M3-CCR6-PACK: short unquoted credential redaction and validator BASH_ENV / preload sanitization", async (t) => {
  await t.test("1. redacts short unquoted labeled credentials while preserving Bearer/Basic schemes", (st) => {
    const { repoDir } = makeTempRepo(st);
    mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
    writeFileSync(
      join(repoDir, ".dev-loop", "pack.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          packId: "ccr6-short-sec",
          version: "1.0.0",
          bindings: {
            connection: "host=db password=hunter2 mode=ro",
            shortAuth: "Authorization: Bearer tok123",
            shortBasic: "Authorization: Basic YWRtaW4=",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    const pack = loadProjectPack({ repoRoot: repoDir, skipLockVerify: true });
    assert.equal(pack.bindings.connection, "host=db password=[REDACTED] mode=ro");
    assert.equal(pack.bindings.shortAuth, "Authorization: Bearer [REDACTED]");
    assert.equal(pack.bindings.shortBasic, "Authorization: Basic [REDACTED]");
    assert.equal(sanitizeSecretText('{"conn":"host=db passwd=p@ss mode=ro"}'), '{"conn":"host=db passwd=[REDACTED] mode=ro"}');
  });

  await t.test("2. strips BASH_ENV and preload variables from command validators while preserving NODE_EXTRA_CA_CERTS", (st) => {
    const { repoDir, outsideDir, baseSha } = makeTempRepo(st);
    mkdirSync(join(repoDir, ".dev-loop"), { recursive: true });
    const markerPath = join(outsideDir, "bash-env-pwned.txt");
    const envReportPath = join(outsideDir, "node-env-report.json");
    const injectedSh = join(outsideDir, "injected-bash-env.sh");
    writeFileSync(injectedSh, `printf 'injected' > "${markerPath}"\n`, "utf8");
    writeFileSync(join(repoDir, ".dev-loop", "check.sh"), "#!/usr/bin/env bash\nexit 0\n", "utf8");
    writeFileSync(
      join(repoDir, ".dev-loop", "check-env.mjs"),
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(envReportPath)}, JSON.stringify({
  ca: process.env.NODE_EXTRA_CA_CERTS ?? null,
  nodeOpts: process.env.NODE_OPTIONS ?? null,
  bashEnv: process.env.BASH_ENV ?? null,
}));
`,
      "utf8",
    );
    writeFileSync(
      join(repoDir, ".dev-loop", "pack.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          packId: "ccr6-env",
          version: "1.0.0",
          validators: [
            { id: "bash-val", kind: "command", mode: "strict", argv: ["bash", ".dev-loop/check.sh"] },
            { id: "node-val", kind: "command", mode: "strict", argv: [process.execPath, ".dev-loop/check-env.mjs"] },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );
    writePackLock({ repoRoot: repoDir });

    const prevBashEnv = process.env.BASH_ENV;
    const prevCa = process.env.NODE_EXTRA_CA_CERTS;
    const prevOpts = process.env.NODE_OPTIONS;
    process.env.BASH_ENV = injectedSh;
    process.env.NODE_EXTRA_CA_CERTS = "/etc/ssl/certs/corp-ca.pem";
    process.env.NODE_OPTIONS = "--title=stripped-in-validator";
    st.after(() => {
      if (prevBashEnv === undefined) delete process.env.BASH_ENV;
      else process.env.BASH_ENV = prevBashEnv;
      if (prevCa === undefined) delete process.env.NODE_EXTRA_CA_CERTS;
      else process.env.NODE_EXTRA_CA_CERTS = prevCa;
      if (prevOpts === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = prevOpts;
    });

    const res = runPackValidators({ repoRoot: repoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
    assert.equal(res.blockingCount, 0);
    let markerExists = false;
    try { statSync(markerPath); markerExists = true; } catch {}
    assert.equal(markerExists, false, "BASH_ENV executed an unhashed external script before validated bash script");
    const envReport = JSON.parse(readFileSync(envReportPath, "utf8"));
    assert.equal(envReport.ca, "/etc/ssl/certs/corp-ca.pem");
    assert.equal(envReport.nodeOpts, null);
    assert.equal(envReport.bashEnv, null);
  });
});

test("M3-CCR7-PACK: enforces repo containment on bare non-interpreter commands while preserving safe flags, in-repo paths, and interpreters", (t) => {
  const { repoDir, outsideDir, baseSha } = makeTempRepo(t);
  const realRepoDir = realpathSync(repoDir);
  const realOutsideDir = realpathSync(outsideDir);
  mkdirSync(join(realRepoDir, ".dev-loop"), { recursive: true });
  mkdirSync(join(realRepoDir, "sub"), { recursive: true });
  mkdirSync(join(realRepoDir, "src"), { recursive: true });
  mkdirSync(join(realOutsideDir, "repo.git"), { recursive: true });
  writeFileSync(join(realOutsideDir, "secret.txt"), "secret\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/sample.txt"), "clean line\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/attached-only.txt"), "attached clean\n", "utf8");
  writeFileSync(join(realRepoDir, "src/index.ts"), "export const ok = 1;\n", "utf8");
  writeFileSync(join(realRepoDir, "driver.mjs"), "process.exit(0);\n", "utf8");
  writeFileSync(join(realRepoDir, "driver.sh"), "#!/bin/sh\nexit 0\n", "utf8");
  writeFileSync(join(realRepoDir, "preload.mjs"), "export const p = 1;\n", "utf8");
  writeFileSync(join(realRepoDir, "Makefile"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "Rules.mk"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/Makefile"), "check:\n\t@true\n", "utf8");
  mkdirSync(join(realRepoDir, "other/nested"), { recursive: true });
  mkdirSync(join(realRepoDir, "other/wt"), { recursive: true });
  mkdirSync(join(realRepoDir, "cache=dir"), { recursive: true });
  mkdirSync(join(realRepoDir, "app/[id]"), { recursive: true });
  writeFileSync(join(realRepoDir, "other/wt/wtfile.txt"), "wt ok\n", "utf8");
  writeFileSync(join(realRepoDir, "cache=dir/eqfile.txt"), "eq ok\n", "utf8");
  writeFileSync(join(realRepoDir, "cache=dir/EqRules.mk"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "app/[id]/route.ts"), "export const ok = 1;\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/DotRules.mk"), "check:\n\t@true\n", "utf8");
  symlinkSync(realOutsideDir, join(realRepoDir, "link"));
  symlinkSync(realOutsideDir, join(realRepoDir, "cache=onlylink"));
  symlinkSync(realOutsideDir, join(realRepoDir, "cache[1]"));
  symlinkSync(realOutsideDir, join(realRepoDir, "-dashlink"));
  symlinkSync(join(realRepoDir, "nonexistent-target"), join(realRepoDir, "brokenlink"));
  symlinkSync(realOutsideDir, join(realRepoDir, "sub/sublink"));
  symlinkSync(realOutsideDir, join(realRepoDir, "other/nested/sublink2"));

  for (const badArgv of [
    ["git", `--git-dir=${join(realOutsideDir, "repo.git")}`, "diff", "--check"],
    ["git", "--git-dir", join(realOutsideDir, "repo.git"), "diff", "--check"],
    ["git", `--git-dir=${join(realRepoDir, "link/repo.git")}`, "diff", "--check"],
    ["git", "--git-dir=link/repo.git", "diff", "--check"],
    ["git", "--git-dir=link//repo.git", "status"],
    ["git", "--git-dir=link/./repo.git", "status"],
    ["diff", "-Xlink", "Makefile", "Rules.mk"],
    ["diff", "-Xbrokenlink", "Makefile", "Rules.mk"],
    ["git", "-C", realOutsideDir, "status"],
    ["git", `-C${realOutsideDir}`, "status"],
    ["git", "-Clink", "status"],
    ["git", "-C./link", "status"],
    ["git", "-Clink/repo.git", "status"],
    ["git", "-C", "sub", "diff", "sublink/secret.txt"],
    ["git", "-Csub", "diff", "sublink/secret.txt"],
    ["git", "-C", "sub", "diff", "--", ":(top)link/secret.txt"],
    ["git", "-C", "sub", "diff", "--", ":/link/secret.txt"],
    ["git", "-C", "sub", "ls-files", "--", ":(attr:!top)sublink/secret.txt"],
    ["git", "-C", "sub", "ls-files", "--", ":(attr:top)sublink/secret.txt"],
    ["git", "--work-tree=sub", "hash-object", "link/secret.txt"],
    ["git", "--work-tree=sub", "diff", "sublink/secret.txt"],
    ["git", "--work-tree=sublink", "-C", "sub", "status"],
    ["git", "-C", "other", "--work-tree=sublink2", "-C", "nested", "status"],
    ["git", "--work-tree=sublink", "-C", "sub", "hash-object", "secret.txt"],
    ["git", "--git-dir=sublink/repo.git", "-C", "sub", "diff", "--check"],
    ["git", "--git-dir=~/outside/repo.git", "status"],
    ["git", "--git-dir=\\\\evil.host\\share\\repo.git", "status"],
    ["deno", "run", `--allow-read=src,${realOutsideDir}`, "src/index.ts"],
    ["git", "grep", "--regexp=/api/", "--", join(realOutsideDir, "secret.txt")],
    ["git", "grep", "--regexp=/api/", "link/secret.txt"],
    ["git", "-C../outside", "status"],
    ["git", "../outside"],
    ["git", "--git-dir=../outside", "status"],
    ["git", "diff", ":(exclude)../outside"],
    ["git", "diff", join(realOutsideDir, "secret.txt")],
    ["git", "diff", "--", join(realOutsideDir, "secret.txt")],
    ["git", "diff", "link/secret.txt"],
    ["git", "diff", "link/./secret.txt"],
    ["git", "diff", "link//secret.txt"],
    ["git", "diff", "link/*.txt"],
    ["git", "--config-env=core.hooksPath=EVIL_HOOKS", "status"],
    ["git", "ls-remote", `file://${join(realOutsideDir, "repo.git")}`],
    ["make", `SRCDIR=${realOutsideDir}`, "check"],
    ["git", `--opt=dir=${realOutsideDir}`, "status"],
    ["node", `--watch-path=${realOutsideDir}`, "driver.mjs"],
    ["python3", "-X", `pycache_prefix=${realOutsideDir}`, "driver.mjs"],
    ["grep", "-C", "3", "needle", "link"],
    ["rg", "-C", "3", "needle", "link"],
    ["grep", "-C3", "needle", "link"],
    ["diff", "-C", "3", "Makefile", "link"],
    ["git", "diff", "-C", "HEAD", "link"],
    ["grep", `-qf${join(realOutsideDir, "secret.txt")}`, "Makefile"],
    ["grep", "-qf/etc/passwd", "Makefile"],
    ["grep", "-qflink", "Makefile"],
    ["grep", "-qfbrokenlink", "Makefile"],
    ["grep", "-qflink/secret.txt", "Makefile"],
    ["grep", "-qf../outside", "Makefile"],
    ["git", "log", "--pretty", `--output=${join(realOutsideDir, "review-log.txt")}`, "-n", "1"],
    ["git", "log", "--pretty=oneline", `--output=${join(realOutsideDir, "review-log.txt")}`, "-n", "1"],
    ["git", "log", "--format", join(realOutsideDir, "review-log.txt"), "-n", "1"],
    ["git", "--exec-path=.", "status"],
    ["git", "--git-dir", join(realOutsideDir, "repo.git"), "-C", "sub", "status"],
    ["git", "--namespace", "ns", "-C", "link", "status"],
    ["git", "-C", "sub", "--namespace", "ns", "-C", "sublink", "status"],
    ["rg", "--regexp", `--output=${join(realOutsideDir, "review-log.txt")}`, "Makefile"],
    ["git", "--git-dir=cache=onlylink/repo.git", "status"],
    ["cat", "cache=onlylink/secret.txt"],
    ["make", "-fcache=onlylink/Makefile", "check"],
    ["grep", "-qfcache=onlylink/secret.txt", "Makefile"],
    ["cat", "cache[1]/secret.txt"],
    ["cat", "cache[1]"],
    ["cat", "--", "-dashlink"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop/bad-bare.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "bad-bare",
        version: "1.0.0",
        validators: [{ id: "bare-escape", kind: "command", mode: "strict", argv: badArgv }],
      }),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/bad-bare.json" }),
      /escape|symlink|traversal|forbidden|absolute/i,
      `expected containment rejection for ${JSON.stringify(badArgv)}`,
    );
  }

  rmSync(join(realRepoDir, "link"));
  rmSync(join(realRepoDir, "cache=onlylink"));
  rmSync(join(realRepoDir, "cache[1]"));
  rmSync(join(realRepoDir, "-dashlink"));
  rmSync(join(realRepoDir, "brokenlink"));
  rmSync(join(realRepoDir, "sub/sublink"));
  rmSync(join(realRepoDir, "other/nested/sublink2"));
  rmSync(join(realRepoDir, ".dev-loop/bad-bare.json"));

  for (const revArgv of [
    ["git", "--work-tree=sub", "hash-object", "link/secret.txt"],
    ["git", "diff", "link/./secret.txt"],
    ["git", "--git-dir=link//repo.git", "status"],
    ["diff", "-Xlink", "Makefile", "Rules.mk"],
    ["git", "--work-tree=sublink", "-C", "sub", "status"],
    ["git", "-C", "sub", "diff", "--", ":(top)link/secret.txt"],
    ["git", "-C", "sub", "diff", "--", ":/link/secret.txt"],
    ["git", "-C", "sub", "ls-files", "--", ":(attr:!top)sublink/secret.txt"],
    ["grep", "-C", "3", "needle", "link"],
    ["rg", "-C", "3", "needle", "link"],
    ["git", "diff", "-C", "HEAD", "link"],
    ["grep", "-qflink", "Makefile"],
    ["grep", "-qflink/secret.txt", "Makefile"],
    ["git", "--git-dir=cache=onlylink/repo.git", "status"],
    ["cat", "cache=onlylink/secret.txt"],
    ["make", "-fcache=onlylink/Makefile", "check"],
    ["cat", "cache[1]/secret.txt"],
    ["cat", "cache[1]"],
  ]) {
    assert.throws(
      () =>
        loadProjectPack({
          repoRoot: realRepoDir,
          readFileAtRev: (rel) => {
            if (rel === ".dev-loop/pack.json") {
              return JSON.stringify({
                schemaVersion: 1,
                packId: "rev-wt-escape",
                version: "1.0.0",
                validators: [{ id: "wt-link", kind: "command", mode: "strict", argv: revArgv }],
              });
            }
            if (
              rel.startsWith("link/") ||
              rel === "link" ||
              rel.startsWith("cache=onlylink/") ||
              rel === "cache=onlylink" ||
              rel.startsWith("cache[1]/") ||
              rel === "cache[1]" ||
              rel.startsWith("sub/sublink")
            ) {
              throw new Error(`Symlinked config escapes --repo-root: ${rel}`);
            }
            return null;
          },
        }),
      (err) => err?.exitCode === 2 && /escapes --repo-root/i.test(err.message),
      `expected rev containment rejection for ${JSON.stringify(revArgv)}`,
    );
  }

  writeFileSync(join(realRepoDir, "ExcludeRules.txt"), "ignore\n", "utf8");
  writeFileSync(join(realRepoDir, "GrepRules.txt"), "check\n", "utf8");
  writeFileSync(join(realRepoDir, "ClusterPat.txt"), "check\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/AttrFile.txt"), "attr ok\n", "utf8");
  writeFileSync(
    join(realRepoDir, ".dev-loop/make-pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "make-lock",
      version: "1.0.0",
      validators: [
        { id: "make-def", kind: "command", mode: "strict", argv: ["make", "-f", "Makefile", "-C", "sub", "check"] },
        { id: "make-att", kind: "command", mode: "strict", argv: ["make", "-fRules.mk", "check"] },
        { id: "diff-x-att", kind: "command", mode: "strict", argv: ["diff", "-XExcludeRules.txt", "Makefile", "Rules.mk"] },
        { id: "grep-ctx", kind: "command", mode: "strict", argv: ["grep", "-C", "2", "check", "GrepRules.txt"] },
        { id: "grep-qf-rel", kind: "command", mode: "strict", argv: ["grep", "-qfClusterPat.txt", "Makefile"] },
        { id: "grep-qf-abs", kind: "command", mode: "strict", argv: ["grep", `-qf${join(realRepoDir, "ExcludeRules.txt")}`, "Makefile"] },
        { id: "make-dot", kind: "command", mode: "strict", argv: ["make", "-f", "./sub//DotRules.mk", "check"] },
        { id: "wt-def-hash", kind: "command", mode: "strict", argv: ["git", "--work-tree=wt", "-C", "other", "hash-object", "wtfile.txt"] },
        { id: "git-top-hash", kind: "command", mode: "strict", argv: ["git", "-C", "sub", "diff", "--check", "--", ":(top)Makefile"] },
        { id: "git-attr-hash", kind: "command", mode: "strict", argv: ["git", "-C", "sub", "ls-files", "--", ":(attr:!top)AttrFile.txt"] },
      ],
    }),
    "utf8",
  );
  const makeLocked = writePackLock({ repoRoot: realRepoDir, packPath: ".dev-loop/make-pack.json" });
  assert.ok(Object.hasOwn(makeLocked.lock.files, "sub/Makefile"), "deferred -C sub must hash sub/Makefile");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "Rules.mk"), "attached -fRules.mk must hash Rules.mk");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "ExcludeRules.txt"), "attached -XExcludeRules.txt must hash ExcludeRules.txt");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "GrepRules.txt"), "grep -C 2 must not chdir and must hash GrepRules.txt");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "ClusterPat.txt"), "clustered -qfClusterPat.txt must hash ClusterPat.txt");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "sub/DotRules.mk"), "internal ./ and // must normalize and hash sub/DotRules.mk");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "other/wt/wtfile.txt"), "--work-tree=wt before -C other must hash other/wt/wtfile.txt");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "Makefile"), "-C sub with :(top)Makefile must hash root Makefile");
  assert.ok(Object.hasOwn(makeLocked.lock.files, "sub/AttrFile.txt"), "-C sub with :(attr:!top)AttrFile.txt must hash sub/AttrFile.txt");
  writeFileSync(join(realRepoDir, "sub/Makefile"), "check:\n\t@false\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/make-pack.json", requireLock: true }), /mismatch/i);
  writeFileSync(join(realRepoDir, "sub/Makefile"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "Rules.mk"), "check:\n\t@false\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/make-pack.json", requireLock: true }), /mismatch/i);
  writeFileSync(
    join(realRepoDir, ".dev-loop/make-pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "sh-lock",
      version: "1.0.0",
      validators: [
        { id: "sh-noclobber", kind: "command", mode: "strict", argv: ["sh", "-C", "driver.sh"] },
        { id: "bash-noclobber", kind: "command", mode: "strict", argv: ["bash", "-C", "driver.sh"] },
        { id: "eq-operand-hash", kind: "command", mode: "strict", argv: ["cat", "cache=dir/eqfile.txt"] },
        { id: "eq-short-hash", kind: "command", mode: "strict", argv: ["make", "-fcache=dir/EqRules.mk", "check"] },
        { id: "bracket-hash", kind: "command", mode: "strict", argv: ["cat", "app/[id]/route.ts"] },
        { id: "nested-qf-hash", kind: "command", mode: "strict", argv: ["grep", "-qfsub/AttrFile.txt", "Makefile"] },
        { id: "nested-diffx-hash", kind: "command", mode: "strict", argv: ["diff", "-Xsub/DotRules.mk", "Makefile", "Rules.mk"] },
        { id: "git-diff-copy", kind: "command", mode: "strict", argv: ["git", "diff", "-C", "--name-only", "HEAD"] },
        { id: "git-pretty-bare", kind: "command", mode: "strict", argv: ["git", "log", "--pretty", "-n", "1", "--", "Makefile"] },
      ],
    }),
    "utf8",
  );
  const shLocked = writePackLock({ repoRoot: realRepoDir, packPath: ".dev-loop/make-pack.json" });
  assert.ok(Object.hasOwn(shLocked.lock.files, "driver.sh"), "sh/bash -C driver.sh must load and hash driver.sh");
  assert.ok(Object.hasOwn(shLocked.lock.files, "cache=dir/eqfile.txt"), "operand containing '=' must hash cache=dir/eqfile.txt");
  assert.ok(Object.hasOwn(shLocked.lock.files, "cache=dir/EqRules.mk"), "attached -fcache=dir/EqRules.mk must hash cache=dir/EqRules.mk");
  assert.ok(Object.hasOwn(shLocked.lock.files, "app/[id]/route.ts"), "literal bracket path app/[id]/route.ts must hash into lock");
  assert.ok(Object.hasOwn(shLocked.lock.files, "sub/AttrFile.txt"), "nested attached -qfsub/AttrFile.txt must pass and hash sub/AttrFile.txt");
  assert.ok(Object.hasOwn(shLocked.lock.files, "sub/DotRules.mk"), "nested attached -Xsub/DotRules.mk must pass and hash sub/DotRules.mk");
  rmSync(join(realRepoDir, ".dev-loop/make-pack.json"));
  rmSync(join(realRepoDir, ".dev-loop/pack.lock.json"));

  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "bare-ok",
        version: "1.0.0",
        validators: [
          { id: "git-subdir", kind: "command", mode: "strict", argv: ["git", "-C", "sub", "diff", "--check", `${baseSha}..HEAD`] },
          { id: "git-attached-sub", kind: "command", mode: "strict", argv: ["git", "--git-dir=.git", "--work-tree=sub", "diff", "--check", "--", "attached-only.txt"] },
          { id: "git-file-arg", kind: "command", mode: "strict", argv: ["git", "diff", "--check", "--", "sub/sample.txt"] },
          { id: "git-glob-arg", kind: "command", mode: "strict", argv: ["git", "ls-files", "--", "src/**/*.ts"] },
          { id: "git-short-r", kind: "command", mode: "strict", argv: ["git", "ls-tree", "-r", "HEAD"] },
          { id: "git-regexp-eq", kind: "command", mode: "strict", argv: ["grep", "-E", "--regexp=/export/|export", "src/index.ts"] },
          { id: "git-regexp-sep", kind: "command", mode: "strict", argv: ["grep", "-E", "--regexp", "/export/|export", "src/index.ts"] },
          { id: "git-word-regex", kind: "command", mode: "strict", argv: ["git", "diff", "--word-diff-regex=/[a-z]+", `${baseSha}..HEAD`] },
          { id: "git-regexp-dots", kind: "command", mode: "strict", argv: ["git", "log", "--grep=export/../ok|commit", "-n", "1"] },
          { id: "node-preload", kind: "command", mode: "strict", argv: [process.execPath, "--import=./preload.mjs", "--inspect-port", "0", "driver.mjs"] },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );
  const { lock } = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(lock.files, "sub/sample.txt"), "existing in-repo file operand on bare command must be hashed in pack.lock.json");
  assert.ok(Object.hasOwn(lock.files, "sub/attached-only.txt"), "operand after -Csub must resolve and hash relative to sub/");
  assert.ok(Object.hasOwn(lock.files, "driver.mjs") && Object.hasOwn(lock.files, "preload.mjs"));

  git(realRepoDir, ["add", "."]);
  git(realRepoDir, ["commit", "-q", "-m", "commit valid bare-command pack"]);
  const headSha = git(realRepoDir, ["rev-parse", "HEAD"]);

  const loadedRev = loadProjectPack({
    repoRoot: realRepoDir,
    requireLock: true,
    readFileAtRev: (rel, opts) => {
      const c = rel.replace(/\/+$/, "");
      const tree = git(realRepoDir, ["ls-tree", headSha, "--", c]);
      if (!tree) return null;
      if (tree.startsWith("040000 ")) {
        if (!opts?.allowDir) throw new Error(`unexpected directory read without allowDir: ${c}`);
        return null;
      }
      return Buffer.from(execFileSync("git", ["show", `${headSha}:${c}`], { cwd: realRepoDir }));
    },
  });
  assert.equal(loadedRev.lockVerified, true);

  const runRes = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(runRes.blockingCount, 0, JSON.stringify(runRes.results));

  // R2 regressions: git subcommand short-option arity, untrimmed space paths, revision-only dirs, and git -S/-G pickaxe
  rmSync(join(realRepoDir, ".dev-loop/pack.lock.json"), { force: true });
  symlinkSync(realOutsideDir, join(realRepoDir, "link"));
  symlinkSync(realOutsideDir, join(realRepoDir, " onlyspacedlink"));
  for (const r2Bad of [
    ["git", "grep", "-nf/etc/hosts", "--", "Makefile"],
    ["git", "grep", "-nflink/secret.txt", "--", "Makefile"],
    ["git", "grep", "-Fflink/secret.txt", "--", "Makefile"],
    ["git", "ls-files", "-oXlink/secret.txt"],
    ["git", "config", "-lf/etc/gitconfig"],
    ["make", "-jf/etc/hosts", "check"],
    ["cat", " onlyspacedlink/secret.txt"],
    ["cat", " /etc/hosts"],
    ["cat", " ../outside"],
    ["git", "diff", "-S", "/api/", "--", "link/secret.txt"],
    ["git", "blame", "-S/etc/hosts", "Makefile"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop/r2-bad.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r2-bad", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: r2Bad }] }),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/r2-bad.json" }),
      /escape|symlink|traversal|forbidden|absolute|invalid/i,
      `expected R2 worktree rejection for ${JSON.stringify(r2Bad)}`,
    );
  }
  rmSync(join(realRepoDir, "link"));
  rmSync(join(realRepoDir, " onlyspacedlink"));
  rmSync(join(realRepoDir, ".dev-loop/r2-bad.json"));

  for (const r2RevBad of [
    ["git", "grep", "-nf/etc/hosts", "--", "Makefile"],
    ["git", "grep", "-nflink/secret.txt", "--", "Makefile"],
    ["git", "ls-files", "-oXlink/secret.txt"],
    ["cat", " onlyspacedlink/secret.txt"],
  ]) {
    assert.throws(
      () =>
        loadProjectPack({
          repoRoot: realRepoDir,
          readFileAtRev: (rel) => {
            if (rel === ".dev-loop/pack.json") {
              return JSON.stringify({ schemaVersion: 1, packId: "r2-rev-bad", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: r2RevBad }] });
            }
            if (rel.startsWith("link/") || rel === "link" || rel.startsWith(" onlyspacedlink/") || rel === " onlyspacedlink") {
              throw new Error(`Symlinked config escapes --repo-root: ${rel}`);
            }
            return null;
          },
        }),
      (err) => err?.exitCode === 2 && /escapes/i.test(err.message),
      `expected R2 revision rejection for ${JSON.stringify(r2RevBad)}`,
    );
  }

  mkdirSync(join(realRepoDir, " spaced"), { recursive: true });
  mkdirSync(join(realRepoDir, "spaced"), { recursive: true });
  mkdirSync(join(realRepoDir, "revisiononly"), { recursive: true });
  writeFileSync(join(realRepoDir, " spaced/target.txt"), "actual spaced file\n", "utf8");
  writeFileSync(join(realRepoDir, "spaced/target.txt"), "unrelated trimmed file\n", "utf8");
  writeFileSync(join(realRepoDir, "revisiononly/check.mjs"), "export const revOnly = 1;\n", "utf8");
  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "r2-valid",
        version: "1.0.0",
        validators: [
          { id: "git-grep-nf", kind: "command", mode: "strict", argv: ["git", "grep", "-nfClusterPat.txt", "--", "Makefile"] },
          { id: "spaced-cat", kind: "command", mode: "strict", argv: ["cat", " spaced/target.txt"] },
          { id: "revonly-arg", kind: "command", mode: "strict", argv: [process.execPath, "driver.mjs", "-X=revisiononly/check.mjs"] },
          { id: "pickaxe-s-att", kind: "command", mode: "strict", argv: ["git", "diff", "-S/api/", `${baseSha}..HEAD`] },
          { id: "pickaxe-g-att", kind: "command", mode: "strict", argv: ["git", "diff", "-G/api/", `${baseSha}..HEAD`] },
          { id: "pickaxe-us-att", kind: "command", mode: "strict", argv: ["git", "diff", "-uS/api/", `${baseSha}..HEAD`] },
          { id: "pickaxe-s-sep", kind: "command", mode: "strict", argv: ["git", "diff", "-S", "/api/", `${baseSha}..HEAD`, "--"] },
          { id: "pickaxe-log-sep", kind: "command", mode: "strict", argv: ["git", "log", "-G", "/api/", "-n", "1"] },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );
  const r2Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r2Lock.lock.files, "ClusterPat.txt"), "git grep -nfClusterPat.txt must hash ClusterPat.txt");
  assert.ok(Object.hasOwn(r2Lock.lock.files, " spaced/target.txt"), "leading-space operand must hash exact ' spaced/target.txt'");
  assert.ok(!Object.hasOwn(r2Lock.lock.files, "spaced/target.txt"), "leading-space operand must not hash trimmed 'spaced/target.txt'");
  assert.ok(Object.hasOwn(r2Lock.lock.files, "revisiononly/check.mjs"), "-Xrevisiononly/check.mjs must hash revisiononly/check.mjs");
  const r2Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r2Run.blockingCount, 0, JSON.stringify(r2Run.results));

  git(realRepoDir, ["add", "-A"]);
  git(realRepoDir, ["commit", "-q", "-m", "commit r2 pack with revisiononly dir"]);
  const r2Sha = git(realRepoDir, ["rev-parse", "HEAD"]);
  rmSync(join(realRepoDir, "revisiononly"), { recursive: true, force: true });
  mkdirSync(join(realRepoDir, "worktreeonly"), { recursive: true });
  writeFileSync(join(realRepoDir, "worktreeonly/evil.mjs"), "export const wt = 1;\n", "utf8");

  const r2LoadedRev = loadProjectPack({
    repoRoot: realRepoDir,
    requireLock: true,
    readFileAtRev: (rel, opts) => {
      const c = rel.replace(/\/+$/, "");
      const tree = git(realRepoDir, ["ls-tree", r2Sha, "--", c]);
      if (!tree) return null;
      if (tree.startsWith("040000 ")) {
        if (!opts?.allowDir) throw new Error(`Expected regular file, got directory: ${c}`);
        return null;
      }
      return Buffer.from(execFileSync("git", ["show", `${r2Sha}:${c}`], { cwd: realRepoDir }));
    },
  });
  assert.equal(r2LoadedRev.lockVerified, true);
  assert.throws(
    () =>
      loadProjectPack({
        repoRoot: realRepoDir,
        readFileAtRev: (rel) => {
          if (rel === ".dev-loop/pack.json") {
            return JSON.stringify({
              schemaVersion: 1,
              packId: "wt-leak",
              version: "1.0.0",
              validators: [{ id: "wt-only", kind: "command", mode: "strict", argv: [process.execPath, "driver.mjs", "-Xworktreeonly/evil.mjs"] }],
            });
          }
          if (rel === "driver.mjs") return "process.exit(0);\n";
          return null;
        },
      }),
    /escapes repository root/i,
    "revision mode must not trust directories that exist only in the live worktree",
  );

  // R3 regressions: literal :(top) & scheme:// operands on non-git/file flags, clustered -uS/-uG pickaxe, and literal-bracket -C app/[id]
  rmSync(join(realRepoDir, ".dev-loop/pack.lock.json"), { force: true });
  symlinkSync(realOutsideDir, join(realRepoDir, ":(top)escape"));
  symlinkSync(realOutsideDir, join(realRepoDir, "cache:"));
  symlinkSync(realOutsideDir, join(realRepoDir, "app-[escape]"));
  for (const r3Bad of [
    ["cat", ":(top)escape/secret.txt"],
    ["cat", "cache://secret.txt"],
    ["git", "config", "-f", ":(top)escape/secret.txt"],
    ["git", "--literal-pathspecs", "diff", "--", ":(top)escape/secret.txt"],
    ["git", "diff", "-uS", "/api/", "HEAD", "--", "cache://secret.txt"],
    ["git", "-C", "app-[escape]", "diff", "--check"],
    ["make", "-C", "app-[escape]", "check"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop/r3-bad.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r3-bad", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: r3Bad }] }),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir, packPath: ".dev-loop/r3-bad.json" }),
      /escape|symlink|traversal|forbidden|invalid/i,
      `expected R3 worktree rejection for ${JSON.stringify(r3Bad)}`,
    );
  }
  rmSync(join(realRepoDir, ":(top)escape"));
  rmSync(join(realRepoDir, "cache:"));
  rmSync(join(realRepoDir, "app-[escape]"));
  rmSync(join(realRepoDir, ".dev-loop/r3-bad.json"));

  for (const r3RevBad of [
    ["cat", ":(top)escape/secret.txt"],
    ["cat", "cache://secret.txt"],
    ["git", "-C", "app-[escape]", "diff", "--check"],
  ]) {
    assert.throws(
      () =>
        loadProjectPack({
          repoRoot: realRepoDir,
          readFileAtRev: (rel) => {
            if (rel === ".dev-loop/pack.json") {
              return JSON.stringify({ schemaVersion: 1, packId: "r3-rev-bad", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: r3RevBad }] });
            }
            if (rel.startsWith(":(top)escape") || rel.startsWith("cache:") || rel.startsWith("app-[escape]")) {
              throw new Error(`Symlinked config escapes --repo-root: ${rel}`);
            }
            return null;
          },
        }),
      (err) => err?.exitCode === 2 && /escapes/i.test(err.message),
      `expected R3 revision rejection for ${JSON.stringify(r3RevBad)}`,
    );
  }

  mkdirSync(join(realRepoDir, "cache:"), { recursive: true });
  mkdirSync(join(realRepoDir, "app/[id]"), { recursive: true });
  writeFileSync(join(realRepoDir, "policy.txt"), "unrelated root policy\n", "utf8");
  writeFileSync(join(realRepoDir, ":(top)policy.txt"), "literal top-prefixed file\n", "utf8");
  writeFileSync(join(realRepoDir, "cache:/policy.txt"), "literal colon-dir file\n", "utf8");
  writeFileSync(join(realRepoDir, "app/[id]/Makefile"), "check:\n\t@true\n", "utf8");
  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        packId: "r3-valid",
        version: "1.0.0",
        validators: [
          { id: "cat-lit-top", kind: "command", mode: "strict", argv: ["cat", ":(top)policy.txt"] },
          { id: "cat-cache-colon", kind: "command", mode: "strict", argv: ["cat", "cache://policy.txt"] },
          { id: "pickaxe-cluster-sep", kind: "command", mode: "strict", argv: ["git", "diff", "-uS", "/api/", "HEAD", "--", "Makefile"] },
          { id: "pickaxe-cluster-trav", kind: "command", mode: "strict", argv: ["git", "diff", "-uSfoo/../bar", "HEAD"] },
          { id: "git-c-bracket", kind: "command", mode: "strict", argv: ["git", "-C", "app/[id]", "diff", "--check"] },
          { id: "make-c-bracket", kind: "command", mode: "strict", argv: ["make", "-C", "app/[id]", "check"] },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );
  const r3Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r3Lock.lock.files, ":(top)policy.txt"), "cat :(top)policy.txt must hash literal ':(top)policy.txt'");
  assert.ok(!Object.hasOwn(r3Lock.lock.files, "policy.txt"), "cat :(top)policy.txt must not hash unrelated 'policy.txt'");
  assert.ok(Object.hasOwn(r3Lock.lock.files, "cache:/policy.txt"), "cat cache://policy.txt must hash 'cache:/policy.txt'");
  assert.ok(Object.hasOwn(r3Lock.lock.files, "app/[id]/Makefile"), "make -C app/[id] must hash 'app/[id]/Makefile'");
  const r3Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r3Run.blockingCount, 0, JSON.stringify(r3Run.results));

  writeFileSync(join(realRepoDir, ":(top)policy.txt"), "tampered literal top file\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i);
  writeFileSync(join(realRepoDir, ":(top)policy.txt"), "literal top-prefixed file\n", "utf8");

  writeFileSync(join(realRepoDir, "cache:/policy.txt"), "tampered colon-dir file\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i);
  writeFileSync(join(realRepoDir, "cache:/policy.txt"), "literal colon-dir file\n", "utf8");

  git(realRepoDir, ["add", "-A"]);
  git(realRepoDir, ["commit", "-q", "-m", "commit r3 literal paths and bracket dir"]);
  const r3Sha = git(realRepoDir, ["rev-parse", "HEAD"]);
  const r3Panel = prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r3Sha });
  assert.equal(r3Panel.packId, "r3-valid");

  // R4: attached/clustered make -Cfrontend Makefile hashing/containment & POSIX literal-backslash paths
  unlinkSync(join(realRepoDir, ".dev-loop/pack.lock.json"));
  mkdirSync(join(realRepoDir, "frontend"), { recursive: true });
  symlinkSync(join(realOutsideDir, "secret.txt"), join(realRepoDir, "frontend/Makefile"));
  for (const badMake of [
    ["make", "-Cfrontend", "check"],
    ["make", "-sCfrontend", "check"],
    ["make", "-Ifake", "-Cfrontend", "check"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop/pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r4-bad-make", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: badMake }] }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      (err) => err?.exitCode === 2 && /escapes repository root/i.test(err.message),
      `expected worktree rejection for ${JSON.stringify(badMake)}`,
    );
    const revMap = new Map([[".dev-loop/pack.json", readFileSync(join(realRepoDir, ".dev-loop/pack.json"))]]);
    assert.throws(
      () =>
        loadProjectPack({
          repoRoot: realRepoDir,
          readFileAtRev: (rel) => {
            if (rel === "frontend/Makefile") throw Object.assign(new Error("Symlinked config escapes --repo-root: frontend/Makefile"), { exitCode: 2 });
            return revMap.get(rel) ?? null;
          },
        }),
      (err) => err?.exitCode === 2 && /escapes/i.test(err.message),
      `expected revision rejection for ${JSON.stringify(badMake)}`,
    );
  }
  unlinkSync(join(realRepoDir, "frontend/Makefile"));
  writeFileSync(join(realRepoDir, "frontend/Makefile"), "check:\n\t@true\n", "utf8");

  if (process.platform !== "win32") {
    symlinkSync(outsideDir, join(realRepoDir, "escape\\dir"));
    symlinkSync(outsideDir, join(realRepoDir, "escapelink"));
    for (const badBs of [
      ["cat", "escape\\dir/secret.txt"],
      ["git", "grep", "secret", "--", "escape\\link/secret.txt"],
    ]) {
      writeFileSync(
        join(realRepoDir, ".dev-loop/pack.json"),
        JSON.stringify({ schemaVersion: 1, packId: "r4-bad-bs", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: badBs }] }, null, 2),
        "utf8",
      );
      assert.throws(
        () => loadProjectPack({ repoRoot: realRepoDir }),
        (err) => err?.exitCode === 2 && /escapes repository root/i.test(err.message),
        `expected POSIX backslash symlink rejection for ${JSON.stringify(badBs)}`,
      );
    }
    git(realRepoDir, ["add", "-A"]);
    git(realRepoDir, ["commit", "-q", "-m", "commit escaping backslash symlink"]);
    const badBsSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    writeFileSync(
      join(realRepoDir, ".dev-loop/pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r4-bad-bs", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: ["cat", "escape\\dir/secret.txt"] }] }, null, 2),
      "utf8",
    );
    git(realRepoDir, ["add", ".dev-loop/pack.json"]);
    git(realRepoDir, ["commit", "-q", "-m", "commit pack referencing escaping backslash symlink"]);
    const badBsPackSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(() => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: badBsPackSha }), /escapes/i);
    void badBsSha;
    unlinkSync(join(realRepoDir, "escape\\dir"));
    unlinkSync(join(realRepoDir, "escapelink"));

    mkdirSync(join(realRepoDir, "dir\\sub"), { recursive: true });
    writeFileSync(join(realRepoDir, "dir\\sub/policy.txt"), "backslash literal policy\n", "utf8");
  }

  const r4Validators = [
    { id: "make-attached", kind: "command", mode: "strict", argv: ["make", "-Cfrontend", "check"] },
    { id: "make-clustered", kind: "command", mode: "strict", argv: ["make", "-sCfrontend", "check"] },
    { id: "make-dir-eq", kind: "command", mode: "strict", argv: ["make", "--directory=frontend", "check"] },
    ...(process.platform !== "win32" ? [{ id: "cat-bs-file", kind: "command", mode: "strict", argv: ["cat", "dir\\sub/policy.txt"] }] : []),
  ];
  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "r4-valid", version: "1.0.0", validators: r4Validators }, null, 2),
    "utf8",
  );
  const r4Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r4Lock.lock.files, "frontend/Makefile"), "make -Cfrontend must hash 'frontend/Makefile'");
  if (process.platform !== "win32") {
    assert.ok(Object.hasOwn(r4Lock.lock.files, "dir\\sub/policy.txt"), "cat dir\\sub/policy.txt must hash exact 'dir\\sub/policy.txt'");
  }
  const r4Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r4Run.blockingCount, 0, JSON.stringify(r4Run.results));

  writeFileSync(join(realRepoDir, "frontend/Makefile"), "check:\n\t@echo tampered\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i);
  writeFileSync(join(realRepoDir, "frontend/Makefile"), "check:\n\t@true\n", "utf8");

  if (process.platform !== "win32") {
    writeFileSync(join(realRepoDir, "dir\\sub/policy.txt"), "tampered backslash policy\n", "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i);
    writeFileSync(join(realRepoDir, "dir\\sub/policy.txt"), "backslash literal policy\n", "utf8");
  }

  git(realRepoDir, ["add", "-A"]);
  git(realRepoDir, ["commit", "-q", "-m", "commit r4 valid pack"]);
  const r4Sha = git(realRepoDir, ["rev-parse", "HEAD"]);
  const r4Panel = prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r4Sha });
  assert.equal(r4Panel.packId, "r4-valid");

  // Tampered committed Makefile without updating pack.lock.json must fail prepareReviewPanel --head
  writeFileSync(join(realRepoDir, "frontend/Makefile"), "check:\n\t@echo tampered-at-rev\n", "utf8");
  git(realRepoDir, ["add", "frontend/Makefile"]);
  git(realRepoDir, ["commit", "-q", "-m", "tamper frontend/Makefile without updating lock"]);
  const r4TamperedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
  assert.throws(() => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r4TamperedSha }), /digest mismatch/i);
  writeFileSync(join(realRepoDir, "frontend/Makefile"), "check:\n\t@true\n", "utf8");

  // R5: file-option operands resembling exempt flags (make -f --format=Rules.mk, after --) & make -C with unrelated escaping root symlink
  unlinkSync(join(realRepoDir, ".dev-loop/pack.lock.json"));
  symlinkSync(join(realOutsideDir, "secret.txt"), join(realRepoDir, "--format=Escape.mk"));
  for (const badR5 of [
    ["make", "-f", "--format=../outside.mk", "check"],
    ["make", "--file", "--format=../outside.mk", "check"],
    ["cat", "--", "--format=../outside.mk"],
    ["make", "-f", "--format=Escape.mk", "check"],
    ["make", "--file", "--format=Escape.mk", "check"],
    ["make", "-f--format=Escape.mk", "check"],
    ["cat", "--", "--format=Escape.mk"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop/pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r5-bad", version: "1.0.0", validators: [{ id: "bad", kind: "command", mode: "strict", argv: badR5 }] }, null, 2),
      "utf8",
    );
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir }), /escapes|traversal|forbidden/i, `expected R5 rejection for ${JSON.stringify(badR5)}`);
  }
  unlinkSync(join(realRepoDir, "--format=Escape.mk"));

  writeFileSync(join(realRepoDir, "--format=Rules.mk"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "--regexp=Pat.txt"), "check\n", "utf8");
  writeFileSync(join(realRepoDir, "frontend/Rules.mk"), "check:\n\t@true\n", "utf8");
  unlinkSync(join(realRepoDir, "Rules.mk"));
  symlinkSync(join(realOutsideDir, "secret.txt"), join(realRepoDir, "Rules.mk"));
  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "r5-root-esc", version: "1.0.0", validators: [{ id: "bad-root", kind: "command", mode: "strict", argv: ["make", "-f", "Rules.mk", "check"] }] }, null, 2),
    "utf8",
  );
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir }), /escapes/i, "root make -f Rules.mk must still reject escaping root Rules.mk");

  writeFileSync(
    join(realRepoDir, ".dev-loop/pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "r5-valid",
      version: "1.0.0",
      validators: [
        { id: "make-fmt-sep", kind: "command", mode: "strict", argv: ["make", "-f", "--format=Rules.mk", "check"] },
        { id: "make-fmt-long", kind: "command", mode: "strict", argv: ["make", "--file", "--format=Rules.mk", "check"] },
        { id: "make-fmt-inline", kind: "command", mode: "strict", argv: ["make", "-f--format=Rules.mk", "check"] },
        { id: "grep-rx-file", kind: "command", mode: "strict", argv: ["grep", "-f", "--regexp=Pat.txt", "frontend/Rules.mk"] },
        { id: "make-c-after", kind: "command", mode: "strict", argv: ["make", "-C", "frontend", "-f", "Rules.mk", "check"] },
        { id: "make-c-before", kind: "command", mode: "strict", argv: ["make", "-f", "Rules.mk", "-C", "frontend", "check"] },
      ],
    }, null, 2),
    "utf8",
  );
  const r5Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r5Lock.lock.files, "--format=Rules.mk"), "make -f --format=Rules.mk must hash '--format=Rules.mk'");
  assert.ok(Object.hasOwn(r5Lock.lock.files, "--regexp=Pat.txt"), "grep -f --regexp=Pat.txt must hash '--regexp=Pat.txt'");
  assert.ok(Object.hasOwn(r5Lock.lock.files, "frontend/Rules.mk"), "make -C frontend -f Rules.mk must hash 'frontend/Rules.mk'");
  assert.ok(!Object.hasOwn(r5Lock.lock.files, "Rules.mk"), "make -C frontend -f Rules.mk must not hash unused root Rules.mk");

  writeFileSync(join(realRepoDir, "--format=Rules.mk"), "check:\n\t@echo tampered-fmt\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, "tampering --format=Rules.mk must invalidate lock");
  writeFileSync(join(realRepoDir, "--format=Rules.mk"), "check:\n\t@true\n", "utf8");

  const r5Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r5Run.blockingCount, 0, JSON.stringify(r5Run.results));

  git(realRepoDir, ["add", "-A"]);
  git(realRepoDir, ["commit", "-q", "-m", "commit r5 valid pack with unrelated root Rules.mk symlink"]);
  const r5Sha = git(realRepoDir, ["rev-parse", "HEAD"]);
  const r5Panel = prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r5Sha });
  assert.equal(r5Panel.packId, "r5-valid");

  // --- R6: absolute operands after -C, traditional tar clusters, and git --src-prefix/--dst-prefix ---
  unlinkSync(join(realRepoDir, ".dev-loop", "pack.lock.json"));
  symlinkSync(realOutsideDir, join(realRepoDir, "escape-root-dir"));
  symlinkSync(join(realOutsideDir, "secret.txt"), join(realRepoDir, "frontend", "escape-in-front.txt"));
  for (const r6Bad of [
    ["make", "-C", "frontend", "-f", join(realRepoDir, "Rules.mk"), "check"],
    ["make", "-C", "frontend", "-C", join(realRepoDir, "escape-root-dir"), "check"],
    ["tar", "cCf", "../outside", "-", "Rules.mk"],
    ["tar", "cCf", "frontend", "-", "escape-in-front.txt"],
    ["tar", "cCf", "frontend", "Rules.mk", "Rules.mk"],
    ["tar", "cf", "../outside.tar", "README.md"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r6-bad",
        version: "1.0.0",
        validators: [{ id: "bad-r6", kind: "command", argv: r6Bad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      (err) => err?.exitCode === 2 && /escapes|\.\.|invalid|forbidden|symlink/i.test(err.message),
      `expected R6 rejection for ${JSON.stringify(r6Bad)}`,
    );
  }

  // Revision-mode rejection for absolute escaping symlink after -C and traditional tar cCf symlink escape
  for (const r6RevBad of [
    ["make", "-C", "frontend", "-f", join(realRepoDir, "Rules.mk"), "check"],
    ["tar", "cCf", "frontend", "-", "escape-in-front.txt"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r6-rev-bad",
        version: "1.0.0",
        validators: [{ id: "bad-r6-rev", kind: "command", argv: r6RevBad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    git(realRepoDir, ["add", "-A"]);
    git(realRepoDir, ["commit", "-q", "-m", "commit r6 bad pack"]);
    const badSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(
      () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: badSha }),
      (err) => err?.exitCode === 2 && /escapes|symlink|forbidden/i.test(err.message),
      `expected revision-mode R6 rejection for ${JSON.stringify(r6RevBad)}`,
    );
  }
  unlinkSync(join(realRepoDir, "escape-root-dir"));
  unlinkSync(join(realRepoDir, "frontend", "escape-in-front.txt"));

  // Valid R6: absolute in-repo file after -C, traditional tar cCf, and git --src-prefix/--dst-prefix
  writeFileSync(join(realRepoDir, "RealRoot.mk"), "check:\n\t@true\n", "utf8");
  writeFileSync(join(realRepoDir, "frontend", "TarInput.txt"), "tar-ok\n", "utf8");
  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "r6-valid",
      version: "1.0.0",
      validators: [
        { id: "make-abs-after-c", kind: "command", argv: ["make", "-C", "frontend", "-f", join(realRepoDir, "RealRoot.mk"), "check"], mode: "strict" },
        { id: "tar-trad-ccf", kind: "command", argv: ["tar", "cCf", "frontend", "/dev/null", "TarInput.txt"], mode: "strict" },
      ],
    }, null, 2),
    "utf8",
  );
  // /dev/null is outside repoRoot and must be rejected on tar f; '-' (stdout) must be accepted
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir }), /escapes repository root/i);

  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "r6-valid",
      version: "1.0.0",
      validators: [
        { id: "make-abs-after-c", kind: "command", argv: ["make", "-C", "frontend", "-f", join(realRepoDir, "RealRoot.mk"), "check"], mode: "strict" },
        { id: "tar-trad-ccf", kind: "command", argv: ["tar", "cCf", "frontend", "-", "TarInput.txt", "Rules.mk"], mode: "strict" },
        { id: "git-diff-prefixes", kind: "command", argv: ["git", "diff", "--src-prefix=/before/", "--dst-prefix=/after/", "--check"], mode: "strict" },
      ],
    }, null, 2),
    "utf8",
  );
  const r6Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r6Lock.lock.files, "RealRoot.mk"), "make -C frontend -f <repo>/RealRoot.mk must hash 'RealRoot.mk'");
  assert.ok(!Object.hasOwn(r6Lock.lock.files, "frontend/RealRoot.mk"), "must not hash 'frontend/RealRoot.mk'");
  assert.ok(Object.hasOwn(r6Lock.lock.files, "frontend/TarInput.txt"), "tar cCf frontend - TarInput.txt must hash 'frontend/TarInput.txt'");

  writeFileSync(join(realRepoDir, "RealRoot.mk"), "check:\n\t@echo tampered\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, "tampering RealRoot.mk must invalidate lock");
  writeFileSync(join(realRepoDir, "RealRoot.mk"), "check:\n\t@true\n", "utf8");

  writeFileSync(join(realRepoDir, "frontend", "TarInput.txt"), "tampered\n", "utf8");
  assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, "tampering frontend/TarInput.txt must invalidate lock");
  writeFileSync(join(realRepoDir, "frontend", "TarInput.txt"), "tar-ok\n", "utf8");

  const r6Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r6Run.blockingCount, 0, JSON.stringify(r6Run.results));

  // --- R7: Git short-form pathspecs (:path, ::path, :/:path, :!:path, :^:path) and index stage (:0:path) ---
  unlinkSync(join(realRepoDir, ".dev-loop", "pack.lock.json"));
  for (const r7Bad of [
    ["git", "diff", "--", ":Rules.mk"],
    ["git", "diff", "--", "::Rules.mk"],
    ["git", "-C", "frontend", "diff", "--", ":/:Rules.mk"],
    ["git", "diff", "--", ":!:Rules.mk"],
    ["git", "diff", "--", ":^:Rules.mk"],
    ["git", "-C", "frontend", "show", ":0:Rules.mk"],
    ["git", "-C", "frontend", "show", ":Rules.mk"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r7-bad",
        version: "1.0.0",
        validators: [{ id: "bad-r7", kind: "command", argv: r7Bad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      /escapes repository root|forbidden|outside|traversal|symlink/i,
      `expected worktree rejection for ${JSON.stringify(r7Bad)}`,
    );
    git(realRepoDir, ["add", "-A"]);
    git(realRepoDir, ["commit", "-q", "-m", `r7 bad ${r7Bad.join(" ")}`]);
    const r7BadSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(
      () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r7BadSha }),
      /escapes repository root|forbidden|outside|traversal|symlink|lock/i,
      `expected revision-mode rejection for ${JSON.stringify(r7Bad)}`,
    );
  }

  for (const r7Form of [
    ["git", "diff", "--", ":RealRoot.mk"],
    ["git", "diff", "--", "::RealRoot.mk"],
    ["git", "-C", "frontend", "diff", "--", ":/:RealRoot.mk"],
    ["git", "-C", "frontend", "show", ":0:RealRoot.mk"],
  ]) {
    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r7-lock",
        version: "1.0.0",
        validators: [
          { id: "git-short-magic", kind: "command", argv: r7Form, mode: "strict" },
          { id: "git-literal-colon", kind: "command", argv: ["git", "--literal-pathspecs", "diff", "--", ":Rules.mk"], mode: "strict" },
        ],
      }, null, 2),
      "utf8",
    );
    const r7Lock = writePackLock({ repoRoot: realRepoDir });
    assert.ok(Object.hasOwn(r7Lock.lock.files, "RealRoot.mk"), `${JSON.stringify(r7Form)} must hash 'RealRoot.mk'`);
    git(realRepoDir, ["add", "-f", ".dev-loop/pack.json", ".dev-loop/pack.lock.json", "RealRoot.mk"]);
    git(realRepoDir, ["commit", "-q", "-m", `r7 locked ${r7Form.join(" ")}`]);
    const lockedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    const okPanel = prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: lockedSha });
    assert.equal(okPanel.packId, "r7-lock");

    writeFileSync(join(realRepoDir, "RealRoot.mk"), `check:\n\t@echo tampered-${r7Form.join("-")}\n`, "utf8");
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }),
      /digest mismatch/i,
      `worktree tamper must fail for ${JSON.stringify(r7Form)}`,
    );
    git(realRepoDir, ["add", "-f", "RealRoot.mk"]);
    git(realRepoDir, ["commit", "-q", "-m", `r7 tampered ${r7Form.join(" ")}`]);
    const tamperedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(
      () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: tamperedSha }),
      /digest mismatch/i,
      `revision tamper must fail for ${JSON.stringify(r7Form)}`,
    );
    writeFileSync(join(realRepoDir, "RealRoot.mk"), "check:\n\t@true\n", "utf8");
    git(realRepoDir, ["add", "-f", "RealRoot.mk"]);
    git(realRepoDir, ["commit", "-q", "-m", "restore RealRoot.mk"]);
  }

  // --- R8: literal colon-prefixed -C / --work-tree dirs and --literal-pathspecs index objects before -- ---
  if (process.platform !== "win32") {
    mkdirSync(join(realRepoDir, "sub", "link"), { recursive: true });
    writeFileSync(join(realRepoDir, "sub", "link", "secret.txt"), "safe-decoy\n", "utf8");
    mkdirSync(join(realRepoDir, ":(top)sub"), { recursive: true });
    symlinkSync(realOutsideDir, join(realRepoDir, ":(top)sub", "link"));
    mkdirSync(join(realRepoDir, ":sub"), { recursive: true });
    symlinkSync(realOutsideDir, join(realRepoDir, ":sub", "link"));

    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    for (const r8DirBad of [
      ["git", "-C", ":(top)sub", "hash-object", "link/secret.txt"],
      ["git", "--work-tree=:(top)sub", "diff", "--", "link/secret.txt"],
      ["git", "-C", ":sub", "hash-object", "link/secret.txt"],
    ]) {
      writeFileSync(
        join(realRepoDir, ".dev-loop", "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          packId: "r8-dir-bad",
          version: "1.0.0",
          validators: [{ id: "bad-r8-dir", kind: "command", argv: r8DirBad, mode: "strict" }],
        }, null, 2),
        "utf8",
      );
      assert.throws(
        () => loadProjectPack({ repoRoot: realRepoDir }),
        /escapes repository root|forbidden|outside|traversal|symlink/i,
        `expected worktree rejection for ${JSON.stringify(r8DirBad)}`,
      );
      git(realRepoDir, ["--literal-pathspecs", "add", "-A"]);
      git(realRepoDir, ["commit", "-q", "-m", `r8 bad dir ${r8DirBad.join(" ")}`]);
      const r8BadSha = git(realRepoDir, ["rev-parse", "HEAD"]);
      assert.throws(
        () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r8BadSha }),
        /escapes repository root|forbidden|outside|traversal|symlink/i,
        `expected revision-mode rejection for ${JSON.stringify(r8DirBad)}`,
      );
    }
    rmSync(join(realRepoDir, ":(top)sub"), { recursive: true, force: true });
    rmSync(join(realRepoDir, ":sub"), { recursive: true, force: true });
  }

  rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
  for (const r8LitBad of [
    ["git", "--literal-pathspecs", "show", ":Rules.mk"],
    ["git", "--literal-pathspecs", "show", ":0:Rules.mk"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r8-lit-bad",
        version: "1.0.0",
        validators: [{ id: "bad-r8-lit", kind: "command", argv: r8LitBad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      /escapes repository root|forbidden|outside|traversal|symlink/i,
      `expected worktree rejection for ${JSON.stringify(r8LitBad)}`,
    );
  }

  for (const [r8LitForm, expectedKey] of [
    [["git", "--literal-pathspecs", "show", ":RealRoot.mk"], "RealRoot.mk"],
    [["git", "--literal-pathspecs", "show", ":0:RealRoot.mk"], "RealRoot.mk"],
    [["git", "--literal-pathspecs", "-C", "frontend", "show", ":./TarInput.txt"], "frontend/TarInput.txt"],
  ]) {
    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r8-lit-lock",
        version: "1.0.0",
        validators: [
          { id: "git-lit-idx", kind: "command", argv: r8LitForm, mode: "strict" },
          { id: "git-lit-after-dd", kind: "command", argv: ["git", "--literal-pathspecs", "diff", "--", ":Rules.mk"], mode: "strict" },
        ],
      }, null, 2),
      "utf8",
    );
    const r8Lock = writePackLock({ repoRoot: realRepoDir });
    assert.ok(Object.hasOwn(r8Lock.lock.files, expectedKey), `${JSON.stringify(r8LitForm)} must hash '${expectedKey}'`);
    git(realRepoDir, ["--literal-pathspecs", "add", "-A"]);
    git(realRepoDir, ["commit", "-q", "-m", `r8 locked ${r8LitForm.join(" ")}`]);
    const lockedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.equal(prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: lockedSha }).packId, "r8-lit-lock");

    const orig = readFileSync(join(realRepoDir, expectedKey), "utf8");
    writeFileSync(join(realRepoDir, expectedKey), `${orig}#tampered\n`, "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i);
    git(realRepoDir, ["add", "-f", expectedKey]);
    git(realRepoDir, ["commit", "-q", "-m", `r8 tampered ${expectedKey}`]);
    const tamperedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(() => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: tamperedSha }), /digest mismatch/i);
    writeFileSync(join(realRepoDir, expectedKey), orig, "utf8");
    git(realRepoDir, ["add", "-f", expectedKey]);
    git(realRepoDir, ["commit", "-q", "-m", `restore ${expectedKey}`]);
  }

  // R9 regressions: decoy clustered short options (cp -vt/outside), --cwd / --cwd= tracking, and separated git log -L
  mkdirSync(join(realRepoDir, "t"), { recursive: true });
  writeFileSync(join(realRepoDir, "t/outside"), "decoy\n", "utf8");
  mkdirSync(join(realRepoDir, "sub2"), { recursive: true });
  writeFileSync(join(realRepoDir, "sub/cwd-policy.txt"), "cwd-one\n", "utf8");
  writeFileSync(join(realRepoDir, "sub2/cwd-policy2.txt"), "cwd-two\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/line-policy.txt"), "alpha\nbeta\n", "utf8");
  if (process.platform !== "win32") {
    writeFileSync(join(realRepoDir, "sub/colon:policy.c"), "int main() {\n  return 0;\n}\n", "utf8");
  }
  git(realRepoDir, ["--literal-pathspecs", "add", "-A"]);
  git(realRepoDir, ["commit", "-q", "-m", "r9 decoy and fixtures"]);
  const r9FixtureSha = git(realRepoDir, ["rev-parse", "HEAD"]);

  for (const r9DecoyBad of [
    ["cp", "-vt/outside", "Makefile"],
    ["unknowncmd", "-vt/outside", "Makefile"],
    [process.execPath, "driver.mjs", "-vt/outside"],
  ]) {
    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r9-decoy-bad",
        version: "1.0.0",
        validators: [{ id: "bad-decoy", kind: "command", argv: r9DecoyBad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      /escapes repository root|forbidden|outside/i,
      `expected worktree rejection for decoy cluster ${JSON.stringify(r9DecoyBad)}`,
    );
    git(realRepoDir, ["add", ".dev-loop/pack.json"]);
    git(realRepoDir, ["commit", "-q", "-m", `r9 decoy ${r9DecoyBad[0]}`]);
    const decoySha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(
      () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: decoySha }),
      /escapes repository root|forbidden|outside/i,
      `expected revision rejection for decoy cluster ${JSON.stringify(r9DecoyBad)}`,
    );
  }
  void r9FixtureSha;

  symlinkSync(realOutsideDir, join(realRepoDir, "sub/cwd-escape"));
  symlinkSync(realOutsideDir, join(realRepoDir, "sub/line-escape"));
  for (const r9Bad of [
    ["yarn", "--cwd", "sub", "exec", "cat", "cwd-escape/secret.txt"],
    ["yarn", "--cwd=sub", "exec", "cat", "cwd-escape/secret.txt"],
    ["pnpm", "--dir", "sub", "exec", "cat", "cwd-escape/secret.txt"],
    ["pnpm", "--dir=sub", "exec", "cat", "cwd-escape/secret.txt"],
    ["npm", "--prefix=sub", "run", "check", "--", "cwd-escape/secret.txt"],
    ["npm", "-C", "sub", "run", "check", "--", "cwd-escape/secret.txt"],
    ["npm", "-C=sub", "run", "check", "--", "cwd-escape/secret.txt"],
    ["npm", "-Csub", "run", "check", "--", "cwd-escape/secret.txt"],
    ["npm", "-sC", "sub", "run", "check", "--", "cwd-escape/secret.txt"],
    ["bun", "--cwd=sub", "run", "cwd-escape/evil.ts"],
    ["git", "-C", "sub", "log", "-L", "1,2:line-escape/secret.txt"],
    ["git", "-C", "sub", "log", "-uL", "1,2:line-escape/secret.txt"],
    ["git", "-C", "sub", "log", "-L", ":main:line-escape/secret.txt"],
    ["git", "log", "-L", `1,2:${join(realOutsideDir, "secret.txt")}`],
    ["git", "log", "-L", "1,2:../outside"],
    ["git", "log", "-L", "1,2"],
  ]) {
    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r9-cwd-line-bad",
        version: "1.0.0",
        validators: [{ id: "bad-r9", kind: "command", argv: r9Bad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      /escapes repository root|forbidden|outside|traversal|symlink|invalid -L/i,
      `expected rejection for ${JSON.stringify(r9Bad)}`,
    );
  }
  unlinkSync(join(realRepoDir, "sub/cwd-escape"));
  unlinkSync(join(realRepoDir, "sub/line-escape"));

  rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
  const r9Validators = [
    { id: "yarn-cwd-sep", kind: "command", argv: ["yarn", "--cwd", "sub", "exec", "cat", "cwd-policy.txt"], mode: "strict" },
    { id: "yarn-cwd-eq", kind: "command", argv: ["yarn", "--cwd=sub", "--cwd=sub2", "exec", "cat", "cwd-policy2.txt"], mode: "strict" },
    { id: "git-log-l-sep", kind: "command", argv: ["git", "-C", "sub", "log", "-L", "1,2:line-policy.txt", "-n", "1"], mode: "strict" },
    { id: "git-blame-l-rx", kind: "command", argv: ["git", "blame", "-L", "/alpha/,+1", "sub/line-policy.txt"], mode: "strict" },
  ];
  if (process.platform !== "win32") {
    r9Validators.push(
      { id: "git-log-l-func-colon", kind: "command", argv: ["git", "-C", "sub", "log", "-L", ":main:colon:policy.c", "-n", "1"], mode: "strict" },
      { id: "git-log-l-att-colon", kind: "command", argv: ["git", "-C", "sub", "log", "-L/alpha/,+1:colon:policy.c", "-n", "1"], mode: "strict" },
    );
  }
  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "r9-valid", version: "1.0.0", validators: r9Validators }, null, 2),
    "utf8",
  );
  const r9Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r9Lock.lock.files, "sub/cwd-policy.txt"), "separated --cwd must hash sub/cwd-policy.txt");
  assert.ok(Object.hasOwn(r9Lock.lock.files, "sub2/cwd-policy2.txt"), "equals --cwd= must hash sub2/cwd-policy2.txt");
  assert.ok(Object.hasOwn(r9Lock.lock.files, "sub/line-policy.txt"), "separated git log -L must hash sub/line-policy.txt");
  if (process.platform !== "win32") {
    assert.ok(Object.hasOwn(r9Lock.lock.files, "sub/colon:policy.c"), "git log -L must hash colon-containing filename sub/colon:policy.c");
  }
  for (const r9Key of ["sub/cwd-policy.txt", "sub2/cwd-policy2.txt", "sub/line-policy.txt"]) {
    const orig = readFileSync(join(realRepoDir, r9Key), "utf8");
    writeFileSync(join(realRepoDir, r9Key), `${orig}tampered\n`, "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, `tampering ${r9Key} must fail lock check`);
    writeFileSync(join(realRepoDir, r9Key), orig, "utf8");
  }

  rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
  const r9ExecValidators = [
    { id: "git-log-l-sep-run", kind: "command", argv: ["git", "-C", "sub", "log", "-L", "1,2:line-policy.txt", "-n", "1"], mode: "strict" },
    { id: "git-blame-l-rx-run", kind: "command", argv: ["git", "blame", "-L", "/alpha/,+1", "sub/line-policy.txt"], mode: "strict" },
  ];
  if (process.platform !== "win32") {
    r9ExecValidators.push({ id: "git-log-l-func-run", kind: "command", argv: ["git", "-C", "sub", "log", "-L", ":main:colon:policy.c", "-n", "1"], mode: "strict" });
  }
  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({ schemaVersion: 1, packId: "r9-exec", version: "1.0.0", validators: r9ExecValidators }, null, 2),
    "utf8",
  );
  writePackLock({ repoRoot: realRepoDir });
  const r9Run = runPackValidators({ repoRoot: realRepoDir, base: baseSha, head: "WORKTREE", strict: true, requireLock: true });
  assert.equal(r9Run.blockingCount, 0, JSON.stringify(r9Run.results));

  // R10 regressions: npm exec --prefix / -C runs in invocation root while npm -C / -C= / -sC / -Csub run executes in prefix dir
  writeFileSync(join(realRepoDir, "npm-exec-policy.txt"), "root-exec-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/npm-exec-policy.txt"), "sub-decoy-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/npm-run-sep.txt"), "sub-run-sep-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/npm-run-eq.txt"), "sub-run-eq-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/npm-run-att.txt"), "sub-run-att-v1\n", "utf8");
  git(realRepoDir, ["add", "npm-exec-policy.txt", "sub/npm-exec-policy.txt", "sub/npm-run-sep.txt", "sub/npm-run-eq.txt", "sub/npm-run-att.txt"]);
  git(realRepoDir, ["commit", "-q", "-m", "r10 npm fixtures"]);

  symlinkSync(realOutsideDir, join(realRepoDir, "root-npm-escape"));
  for (const r10Bad of [
    ["npm", "--prefix", "sub", "exec", "--", "cat", "root-npm-escape/secret.txt"],
    ["npm", "-C", "sub", "exec", "--", "cat", "root-npm-escape/secret.txt"],
    ["npm", "-C=sub", "exec", "--", "cat", "root-npm-escape/secret.txt"],
    ["npm", "x", "--prefix", "sub", "--", "cat", "root-npm-escape/secret.txt"],
    ["npx", "--prefix", "sub", "cat", "root-npm-escape/secret.txt"],
    ["npx", "-C", "sub", "cat", "root-npm-escape/secret.txt"],
    ["npm", "-w", "sub", "exec", "--", "cat", "npm-exec-policy.txt"],
    ["npm", "--workspaces", "exec", "--", "cat", "npm-exec-policy.txt"],
    ["npm", "explore", "pkg", "--", "cat", "npm-exec-policy.txt"],
  ]) {
    rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        packId: "r10-npm-bad",
        version: "1.0.0",
        validators: [{ id: "bad-npm", kind: "command", argv: r10Bad, mode: "strict" }],
      }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir }),
      /escapes repository root|forbidden|outside|workspace/i,
      `expected rejection for ${JSON.stringify(r10Bad)}`,
    );
  }
  unlinkSync(join(realRepoDir, "root-npm-escape"));

  rmSync(join(realRepoDir, ".dev-loop", "pack.lock.json"), { force: true });
  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "r10-npm-valid",
      version: "1.0.0",
      validators: [
        { id: "npm-exec-prefix", kind: "command", argv: ["npm", "--prefix", "sub", "exec", "--", "cat", "npm-exec-policy.txt"], mode: "strict" },
        { id: "npm-exec-loglevel", kind: "command", argv: ["npm", "--loglevel", "silent", "-C", "sub", "exec", "--", "cat", "npm-exec-policy.txt"], mode: "strict" },
        { id: "npm-run-c-sep", kind: "command", argv: ["npm", "-C", "sub", "run", "check", "--", "npm-run-sep.txt"], mode: "strict" },
        { id: "npm-run-c-eq", kind: "command", argv: ["npm", "-sC=sub", "run", "check", "--", "npm-run-eq.txt"], mode: "strict" },
        { id: "npm-run-c-att", kind: "command", argv: ["npm", "-Csub", "run", "check", "--", "npm-run-att.txt"], mode: "strict" },
      ],
    }, null, 2),
    "utf8",
  );
  const r10Lock = writePackLock({ repoRoot: realRepoDir });
  assert.ok(Object.hasOwn(r10Lock.lock.files, "npm-exec-policy.txt"), "npm exec --prefix sub must hash root npm-exec-policy.txt");
  assert.ok(!Object.hasOwn(r10Lock.lock.files, "sub/npm-exec-policy.txt"), "npm exec --prefix sub must not hash sub/npm-exec-policy.txt");
  assert.ok(Object.hasOwn(r10Lock.lock.files, "sub/npm-run-sep.txt"), "npm -C sub run must hash sub/npm-run-sep.txt");
  assert.ok(Object.hasOwn(r10Lock.lock.files, "sub/npm-run-eq.txt"), "npm -sC=sub run must hash sub/npm-run-eq.txt");
  assert.ok(Object.hasOwn(r10Lock.lock.files, "sub/npm-run-att.txt"), "npm -Csub run must hash sub/npm-run-att.txt");
  git(realRepoDir, ["add", ".dev-loop/pack.json", ".dev-loop/pack.lock.json"]);
  git(realRepoDir, ["commit", "-q", "-m", "r10 lock"]);
  const r10CleanSha = git(realRepoDir, ["rev-parse", "HEAD"]);
  assert.equal(prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r10CleanSha }).packId, "r10-npm-valid");
  for (const r10Key of ["npm-exec-policy.txt", "sub/npm-run-sep.txt", "sub/npm-run-eq.txt", "sub/npm-run-att.txt"]) {
    const orig = readFileSync(join(realRepoDir, r10Key), "utf8");
    writeFileSync(join(realRepoDir, r10Key), `${orig}tampered\n`, "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, `tampering ${r10Key} must fail worktree lock check`);
    git(realRepoDir, ["add", r10Key]);
    git(realRepoDir, ["commit", "-q", "-m", `tamper ${r10Key}`]);
    const r10TamperSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    assert.throws(() => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r10TamperSha }), /digest mismatch/i, `tampering ${r10Key} must fail revision lock check`);
    writeFileSync(join(realRepoDir, r10Key), orig, "utf8");
    git(realRepoDir, ["add", r10Key]);
    git(realRepoDir, ["commit", "-q", "-m", `restore ${r10Key}`]);
  }

  // --- R11: command-specific @file / <file operands (bsdtar, curl, @argfile) vs literal @ filenames ---
  writeFileSync(join(realRepoDir, "input.tar"), "tar-bytes\n", "utf8");
  writeFileSync(join(realRepoDir, "sub", "inner.tar"), "inner-tar-bytes\n", "utf8");
  writeFileSync(join(realRepoDir, "input.txt"), "curl-payload\n", "utf8");
  writeFileSync(join(realRepoDir, "hdr.txt"), "X-Test: 1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub", "form.txt"), "form-payload\n", "utf8");
  mkdirSync(join(realRepoDir, "upload1"), { recursive: true });
  mkdirSync(join(realRepoDir, "uploada"), { recursive: true });
  mkdirSync(join(realRepoDir, "upload01"), { recursive: true });
  mkdirSync(join(realRepoDir, "up-a1"), { recursive: true });
  mkdirSync(join(realRepoDir, "up-a2"), { recursive: true });
  mkdirSync(join(realRepoDir, "up-b1"), { recursive: true });
  writeFileSync(join(realRepoDir, "upload1/secret.txt"), "ok\n", "utf8");
  writeFileSync(join(realRepoDir, "uploada/secret.txt"), "ok\n", "utf8");
  writeFileSync(join(realRepoDir, "upload01/secret.txt"), "ok\n", "utf8");
  writeFileSync(join(realRepoDir, "up-a1/secret.txt"), "ok\n", "utf8");
  writeFileSync(join(realRepoDir, "up-a2/secret.txt"), "ok\n", "utf8");
  writeFileSync(join(realRepoDir, "up-b1/secret.txt"), "ok\n", "utf8");
  symlinkSync(realOutsideDir, join(realRepoDir, "upload2"));
  symlinkSync(realOutsideDir, join(realRepoDir, "uploadb"));
  symlinkSync(realOutsideDir, join(realRepoDir, "upload02"));
  symlinkSync(realOutsideDir, join(realRepoDir, "up-b2"));
  symlinkSync(realOutsideDir, join(realRepoDir, "at-escape"));
  symlinkSync(realOutsideDir, join(realRepoDir, "-at-escape"));
  symlinkSync(realOutsideDir, join(realRepoDir, "sub/at-cwd-escape"));
  writeFileSync(join(realRepoDir, "@at-escape"), "literal-at-file\n", "utf8");
  git(realRepoDir, ["rm", "-q", ".dev-loop/pack.lock.json"]);
  git(realRepoDir, ["add", "--", "input.tar", "sub/inner.tar", "input.txt", "hdr.txt", "sub/form.txt", "upload1/secret.txt", "uploada/secret.txt", "upload01/secret.txt", "up-a1/secret.txt", "up-a2/secret.txt", "up-b1/secret.txt", "upload2", "uploadb", "upload02", "up-b2", "at-escape", "-at-escape", "sub/at-cwd-escape", "@at-escape"]);
  git(realRepoDir, ["commit", "-q", "-m", "r11 fixtures"]);

  const r11EscapeArgvs = [
    ["tar", "cf", "-", "@/dev/null"],
    ["tar", "cf", "-", "--", "@/dev/null"],
    ["tar", "cf", "-", "@../outside.tar"],
    ["tar", "cf", "-", "@at-escape/secret.tar"],
    ["tar", "cf", "-", "@-at-escape/secret.tar"],
    ["tar", "cCf", "sub", "-", "@at-cwd-escape/secret.tar"],
    ["curl", "--data-binary=@/dev/null", "http://127.0.0.1:1"],
    ["curl", "-d", "@/dev/null", "http://127.0.0.1:1"],
    ["curl", "-sSd@/dev/null", "http://127.0.0.1:1"],
    ["curl", "-F", "f=@/dev/null;type=text/plain", "http://127.0.0.1:1"],
    ["curl", "-F", "f=</dev/null;type=text/plain", "http://127.0.0.1:1"],
    ["curl", "-F", "f=@input.txt,/dev/null", "http://127.0.0.1:1"],
    ["curl", "-F", "f=ok;headers=@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode", "k@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode", "a[b]@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode=a[b]@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode", "a[b]@at-escape/secret.txt", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode=a[b]@at-escape/secret.txt", "http://127.0.0.1:1"],
    ["curl", "--url-query", "a[b]@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--url-query=a[b]@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--proxy-header", "@/dev/null", "http://127.0.0.1:1"],
    ["curl", "-T", "{input.txt,/dev/null}", "http://127.0.0.1:1"],
    ["curl", "-T", "upload[1-2]/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-T", "upload[a-b]/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-sSTupload[01-02]/secret.txt", "http://127.0.0.1:1"],
    ["curl", "--upload-file={up-a,up-b}{1,2}/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-T", "upload[0-100]/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-T", "upload[bad]/secret.txt", "http://127.0.0.1:1"],
    ["gh", "api", "gists", "-F", "files[note.txt][content]=@/dev/null"],
    ["gh", "api", "gists", "-iF", "files[note.txt][content]=@at-escape/secret.txt"],
    ["gh", "api", "gists", "--field=items[]=@/dev/null"],
    ["gh", "api", "gists", "-Ffiles[x]=@-at-escape/secret.txt"],
    ["gh", "secret", "set", "api", "-f", "/dev/null"],
    ["gh", "-R", "api", "secret", "set", "FOO", "-f", "/dev/null"],
    ["curl", "--variable", "p=/dev/null", "http://127.0.0.1:1"],
    ["curl", "--expand-data", "ok", "http://127.0.0.1:1"],
    ["curl", "-d", "@at-escape/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-d", "@-at-escape/secret.txt", "http://127.0.0.1:1"],
    ["curl", "-K", "input.txt", "http://127.0.0.1:1"],
    ["javac", "@input.txt"],
  ];
  for (const badArgv of r11EscapeArgvs) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r11-bad", version: "1.0.0", validators: [{ id: "r11-v", kind: "command", argv: badArgv, mode: "strict" }] }, null, 2),
      "utf8",
    );
    assert.throws(
      () => loadProjectPack({ repoRoot: realRepoDir, requireLock: false }),
      /escapes repository root|traversal|forbidden|symlink|curl glob/i,
      `expected R11 worktree rejection for ${JSON.stringify(badArgv)}`,
    );
  }
  for (const revBadArgv of [
    ["tar", "cf", "-", "@/dev/null"],
    ["tar", "cf", "-", "@at-escape/secret.tar"],
    ["curl", "--data-binary=@/dev/null", "http://127.0.0.1:1"],
    ["curl", "-d", "@at-escape/secret.txt", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode", "a[b]@/dev/null", "http://127.0.0.1:1"],
    ["curl", "--data-urlencode=a[b]@at-escape/secret.txt", "http://127.0.0.1:1"],
    ["gh", "api", "gists", "-F", "files[note.txt][content]=@/dev/null"],
    ["gh", "api", "gists", "--field=items[]=@at-escape/secret.txt"],
    ["curl", "-T", "upload[1-2]/secret.txt", "http://127.0.0.1:1"],
    ["curl", "--upload-file={up-a,up-b}{1,2}/secret.txt", "http://127.0.0.1:1"],
  ]) {
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r11-rev-bad", version: "1.0.0", validators: [{ id: "r11-rv", kind: "command", argv: revBadArgv, mode: "strict" }] }, null, 2),
      "utf8",
    );
    git(realRepoDir, ["add", ".dev-loop/pack.json"]);
    git(realRepoDir, ["commit", "-q", "-m", "r11 rev bad"]);
    const r11BadSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    writeFileSync(
      join(realRepoDir, ".dev-loop", "pack.json"),
      JSON.stringify({ schemaVersion: 1, packId: "r11-benign-worktree", version: "1.0.0" }, null, 2),
      "utf8",
    );
    assert.throws(
      () => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r11BadSha }),
      /escapes repository root|traversal|forbidden|symlink|curl glob/i,
      `expected R11 revision rejection for ${JSON.stringify(revBadArgv)}`,
    );
  }

  mkdirSync(join(realRepoDir, "up1"), { recursive: true });
  mkdirSync(join(realRepoDir, "up2"), { recursive: true });
  writeFileSync(join(realRepoDir, "up1/ok.txt"), "up1-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "up2/ok.txt"), "up2-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "ga1.txt"), "ga1-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "ga2.txt"), "ga2-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "gb1.txt"), "gb1-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "gb2.txt"), "gb2-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "gh-nested.txt"), "gh-nested-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/gh-arr.txt"), "gh-arr-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "urlencode-sep.txt"), "ue-sep-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "sub/urlencode-eq.txt"), "ue-eq-v1\n", "utf8");
  writeFileSync(join(realRepoDir, "urlquery.txt"), "uq-v1\n", "utf8");
  git(realRepoDir, ["add", "up1/ok.txt", "up2/ok.txt", "ga1.txt", "ga2.txt", "gb1.txt", "gb2.txt", "gh-nested.txt", "sub/gh-arr.txt", "urlencode-sep.txt", "sub/urlencode-eq.txt", "urlquery.txt"]);
  git(realRepoDir, ["commit", "-q", "-m", "r12 urlencode fixtures"]);

  writeFileSync(
    join(realRepoDir, ".dev-loop", "pack.json"),
    JSON.stringify({
      schemaVersion: 1,
      packId: "r11-valid",
      version: "1.0.0",
      validators: [
        { id: "tar-at", kind: "command", argv: ["tar", "cf", "-", "@-", "@input.tar"], mode: "strict" },
        { id: "tar-sub-at", kind: "command", argv: ["tar", "cCf", "sub", "-", "@inner.tar"], mode: "strict" },
        { id: "curl-at", kind: "command", argv: ["curl", "--data-binary=@input.txt", "-F", "f=@\"sub/form.txt\";headers=@hdr.txt;type=text/plain", "http://127.0.0.1:1"], mode: "strict" },
        { id: "curl-du", kind: "command", argv: ["curl", "--data-urlencode", "a[b]@urlencode-sep.txt", "--data-urlencode=c[d]@sub/urlencode-eq.txt", "--data-urlencode", "=lit@/dev/null", "--data-urlencode=email=u@/dev/null,x", "--url-query", "q[0]@urlquery.txt", "--url-query=+a[b]@/dev/null", "http://127.0.0.1:1"], mode: "strict" },
        { id: "curl-up", kind: "command", argv: ["curl", "-T", "up[1-2]/ok.txt", "--upload-file={ga,gb}{1,2}.txt", "http://127.0.0.1:1"], mode: "strict" },
        { id: "gh-fld", kind: "command", argv: ["gh", "api", "gists", "-F", "files[note.txt][content]=@gh-nested.txt", "--field=items[]=@sub/gh-arr.txt", "-f", "raw=@/dev/null"], mode: "strict" },
        { id: "cat-lit-at", kind: "command", argv: ["cat", "@at-escape"], mode: "strict" },
        { id: "git-rev-at", kind: "command", argv: ["git", "rev-parse", "@~1"], mode: "strict" },
      ],
    }, null, 2),
    "utf8",
  );
  const r11Lock = writePackLock({ repoRoot: realRepoDir });
  for (const r11Expected of ["input.tar", "sub/inner.tar", "input.txt", "sub/form.txt", "hdr.txt", "urlencode-sep.txt", "sub/urlencode-eq.txt", "urlquery.txt", "up1/ok.txt", "up2/ok.txt", "ga1.txt", "ga2.txt", "gb1.txt", "gb2.txt", "gh-nested.txt", "sub/gh-arr.txt", "@at-escape"]) {
    assert.ok(Object.hasOwn(r11Lock.lock.files, r11Expected), `R11 lock must hash ${r11Expected}`);
  }
  git(realRepoDir, ["add", ".dev-loop/pack.json", ".dev-loop/pack.lock.json"]);
  git(realRepoDir, ["commit", "-q", "-m", "r11 lock"]);
  const r11CleanSha = git(realRepoDir, ["rev-parse", "HEAD"]);
  assert.equal(prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: r11CleanSha }).packId, "r11-valid");
  for (const r11Key of ["input.tar", "sub/inner.tar", "input.txt", "sub/form.txt", "hdr.txt", "urlencode-sep.txt", "sub/urlencode-eq.txt", "urlquery.txt", "up1/ok.txt", "up2/ok.txt", "ga1.txt", "ga2.txt", "gb1.txt", "gb2.txt", "gh-nested.txt", "sub/gh-arr.txt", "@at-escape"]) {
    const orig = readFileSync(join(realRepoDir, r11Key), "utf8");
    writeFileSync(join(realRepoDir, r11Key), `${orig}tampered\n`, "utf8");
    assert.throws(() => loadProjectPack({ repoRoot: realRepoDir, requireLock: true }), /digest mismatch/i, `tampering ${r11Key} must fail R11 worktree lock check`);
    git(realRepoDir, ["add", "--", r11Key]);
    git(realRepoDir, ["commit", "-q", "-m", `tamper ${r11Key}`]);
    const tamperedSha = git(realRepoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(realRepoDir, r11Key), orig, "utf8");
    assert.throws(() => prepareReviewPanel({ repoRoot: realRepoDir, base: baseSha, head: tamperedSha }), /digest mismatch/i, `tampering ${r11Key} in git commit must fail prepareReviewPanel`);
    git(realRepoDir, ["add", "--", r11Key]);
    git(realRepoDir, ["commit", "-q", "-m", `restore ${r11Key}`]);
  }
});






